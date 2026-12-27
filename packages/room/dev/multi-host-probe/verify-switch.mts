import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
const require = createRequire(new URL('../../../game/package.json', import.meta.url))
const runtime = JSON.parse(await readFile(new URL('./lib/runtime.json', import.meta.url), 'utf8'))
assert.equal(runtime.switchMode, true)
const browser = await require('puppeteer-core').launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
const results: string[] = [], errors: string[] = []
const pass = (name: string) => { results.push(name); console.log('PASS', name) }
const sid = '11111111-1111-4111-8111-111111111111'
try {
  const page = await browser.newPage(); page.on('dialog', (dialog: any) => { console.log('DIALOG', dialog.type()); void dialog.accept() }); page.on('pageerror', (e: Error) => errors.push(e.message))
  page.on('request', (r: any) => { if(r.isNavigationRequest()) console.log('NAV', new URL(r.url()).hostname + new URL(r.url()).pathname) });
  await page.setViewport({ width: 1400, height: 950 })
  await page.goto(runtime.processes.local.url, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => (globalThis as any).__nativePageProbe?.opened)
  await page.goto(runtime.hosts[0].origin + 'native-switch/local/', { waitUntil: 'domcontentloaded' })
  const ready = async (host: string) => {
    await page.waitForFunction((h: string) => (globalThis as any).__nativePageProbe?.meta.host === h && (globalThis as any).__nativePageProbe?.opened, {}, host)
    await page.evaluate(() => ([...document.querySelectorAll('button')].find(b => b.textContent?.trim() === '继续') as HTMLElement)?.click())
    await page.waitForSelector('[data-switch-host="cloud"]')
    await page.waitForFunction((h: string) => document.body.innerText.includes(h.toUpperCase() + '_NATIVE_HISTORY'), {}, host)
    await page.waitForSelector('textarea', { visible: true })
  }
  await ready('local')
  assert.equal(await page.$$eval('[data-switch-host]', (items: Element[]) => items.length), 2)
  pass('two real authorized catalogs occupy the public workspace slot')
  await page.waitForSelector('textarea'); await page.type('textarea', 'LOCAL_DRAFT_SAME_ID')
  await page.waitForFunction(() => localStorage.getItem('dsh.conversation.11111111-1111-4111-8111-111111111111')?.includes('LOCAL_DRAFT_SAME_ID'))
  assert.equal(await page.evaluate((sid: string) => {
    const ctx = (globalThis as any).__nativePageProbe.ctx
    return ctx.get('conversation').input.for(ctx.get('sessions').scope(sid)).insertQuote('LOCAL_QUOTED_CONTENT')
  }, sid), true)
  await page.waitForFunction(() => localStorage.getItem('dsh.conversation.11111111-1111-4111-8111-111111111111')?.includes('LOCAL_QUOTED_CONTENT'))
  const localDraft = await page.evaluate((sid: string) => JSON.parse(localStorage.getItem('dsh.conversation.' + sid)!).draft, sid)
  const attachmentId = await page.evaluate(async (sid: string) => {
    const ctx = (globalThis as any).__nativePageProbe.ctx
    const conversation = ctx.get('conversation')
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1
    const blob = await new Promise<Blob>(resolve => canvas.toBlob(value => resolve(value!)))
    const [attachment] = conversation.createDrafts(sid, [new File([blob], 'unsent.png', { type: 'image/png' })], false)
    conversation.input.for(ctx.get('sessions').scope(sid)).addAttachments([attachment.id])
    return attachment.id
  }, sid)
  await page.click('[data-switch-host="cloud"]')
  await page.waitForFunction(() => document.querySelector('[role="alert"]')?.textContent?.includes('未发送的附件'))
  assert.equal(new URL(page.url()).hostname, 'local-alice.localhost')
  await page.evaluate((sid: string, id: string) => {
    const ctx = (globalThis as any).__nativePageProbe.ctx, conversation = ctx.get('conversation')
    conversation.input.for(ctx.get('sessions').scope(sid)).removeAttachment(id)
    conversation.releaseDraftAttachment(id)
  }, sid, attachmentId)
  pass('an unsent real image draft blocks destination navigation')
  console.log('SWITCH click'); await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), page.click('[data-switch-host="cloud"]')]); await ready('cloud')
  assert.equal(new URL(page.url()).hostname, 'cloud-bob.localhost')
  assert.equal(await page.evaluate(() => window.top === window && document.querySelectorAll('iframe').length === 0), true)
  assert.equal((await browser.pages()).length, 2)
  assert.equal(await page.evaluate(() => document.body.innerText.includes('LOCAL_NATIVE_HISTORY')), false)
  pass('same window with isolated destination origins, original cloud history, no new tab or frame')
  await page.waitForSelector('textarea')
  const cloudDraft = await page.$eval('textarea', (e: HTMLTextAreaElement) => e.value ?? e.textContent)
  assert.equal(cloudDraft, '')
  pass('same Session ID does not import the local draft into cloud')
  await page.type('textarea', 'BOB_CLOUD_DRAFT')
  await page.waitForFunction(() => localStorage.getItem('dsh.conversation.11111111-1111-4111-8111-111111111111')?.includes('BOB_CLOUD_DRAFT'))
  await page.reload({ waitUntil: 'domcontentloaded' }); await ready('cloud')
  assert.equal(await page.$eval('textarea', (e: HTMLTextAreaElement) => e.value ?? e.textContent), 'BOB_CLOUD_DRAFT')
  await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), page.click('[data-switch-actor]')]); await ready('cloud')
  assert.equal(new URL(page.url()).hostname, 'cloud-alice.localhost')
  assert.equal(await page.$eval('textarea', (e: HTMLTextAreaElement) => e.value ?? e.textContent), '')
  await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), page.click('[data-switch-actor]')]); await ready('cloud')
  assert.equal(await page.$eval('textarea', (e: HTMLTextAreaElement) => e.value ?? e.textContent), 'BOB_CLOUD_DRAFT')
  pass('refresh and changing principals preserve only their own draft')
  const saved = await page.evaluate(async (sid: string) => {
    const api = (globalThis as any).__nativePageProbe.ctx.get('remote:game')
    const before = await api.state(sid)
    const write = await api.setOnePager(sid, { projectId: before.value.bound.id, pitch: 'SAME_WINDOW_CLOUD_WRITE' })
    return { before: before.value.bound.manifest.pitch, write, after: (await api.state(sid)).value.bound.manifest.pitch }
  }, sid)
  assert.equal(saved.after, 'SAME_WINDOW_CLOUD_WRITE')
  await page.evaluate(() => (globalThis as any).__nativePageProbe.ctx.get('sidebarRight').openTab('game', { params: {} }))
  await page.waitForFunction(() => document.body.innerText.includes('cloud game'))
  pass('cloud game write and original game panel use the selected remote host')
  console.log('SWITCH click'); await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), page.click('[data-switch-host="local"]')]); await ready('local')
  const localPitch = await page.evaluate(async (sid: string) => (await (globalThis as any).__nativePageProbe.ctx.get('remote:game').state(sid)).value.bound.manifest.pitch, sid)
  assert.deepEqual(await page.evaluate((sid: string) => JSON.parse(localStorage.getItem('dsh.conversation.' + sid)!).draft, sid), localDraft)
  assert.equal(await page.evaluate((sid: string) => {
    const ctx = (globalThis as any).__nativePageProbe.ctx
    return ctx.get('conversation').input.for(ctx.get('sessions').scope(sid)).state.getSnapshot().draft.includes('LOCAL_QUOTED_CONTENT')
  }, sid), true)
  assert.equal(localPitch, 'local original'); pass('returning to local keeps its project unchanged')
  pass('native structured quote and text draft restore together')
  await page.goBack({ waitUntil: 'domcontentloaded' }); await ready('cloud')
  assert.equal(await page.$eval('textarea', (e: HTMLTextAreaElement) => e.value), 'BOB_CLOUD_DRAFT')
  assert.equal(await page.evaluate(async (sid: string) => (await (globalThis as any).__nativePageProbe.ctx.get('remote:game').state(sid)).value.bound.manifest.pitch, sid), 'SAME_WINDOW_CLOUD_WRITE')
  await page.goForward({ waitUntil: 'domcontentloaded' }); await ready('local')
  assert.deepEqual(await page.evaluate((sid: string) => JSON.parse(localStorage.getItem('dsh.conversation.' + sid)!).draft, sid), localDraft)
  pass('browser back and forward restore drafts and a usable connection')
  const denials = await page.evaluate(async () => Promise.all([
    fetch('/native-switch/cloud/api/game/setOnePager', { method: 'POST', body: '{}' }).then(r => r.status),
    fetch('/native-switch/local/api/session/list', { method: 'POST', body: '{}', credentials: 'omit' }).then(r => r.status),
  ]))
  assert.deepEqual(denials, [403, 403])
  pass('wrong-destination writes and unauthenticated catalog requests are refused')
  await page.setRequestInterception(true)
  const failCloudCatalog = (request: any) => {
    if (new URL(request.url()).pathname === '/native-switch/cloud/api/session/list') void request.abort('connectionfailed')
    else void request.continue()
  }
  page.on('request', failCloudCatalog)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-switch-host="local"]')
  await page.waitForFunction(() => document.querySelector('[data-host-group="cloud"]')?.textContent?.includes('暂时无法读取'))
  assert.equal(await page.$$eval('[data-switch-host="cloud"]', (items: Element[]) => items.length), 0)
  assert.equal(await page.evaluate(async (sid: string) => (await (globalThis as any).__nativePageProbe.ctx.get('remote:game').state(sid)).value.bound.manifest.pitch, sid), 'local original')
  await page.setRequestInterception(false); page.off('request', failCloudCatalog)
  await page.reload({ waitUntil: 'domcontentloaded' }); await ready('local')
  pass('one failed catalog does not hide the healthy host and reload recovers it')
  await page.click('[data-restore-list]'); await page.waitForSelector('[data-switch-list]', { hidden: true })
  assert.ok(await page.evaluate(() => document.body.innerText.includes('工作区'))); pass('disposing override restores original workspace browser')
  assert.deepEqual(errors, [])
  await writeFile(new URL('./lib/switch-results.json', import.meta.url), JSON.stringify({ results, errors, cloudDraft, draftIsolationPassed: cloudDraft === '', desktopRuntimeTested: false }, null, 2))
} catch (error) { console.log(await Promise.all((await browser.pages()).map((p: any) => p.evaluate(() => ({ text: document.body.innerText.slice(0,1500), storage: Object.keys(localStorage).filter(k => k.includes('conversation')).map(k => [k,localStorage.getItem(k)]) })).catch(() => null)))); throw error } finally { await browser.close() }
