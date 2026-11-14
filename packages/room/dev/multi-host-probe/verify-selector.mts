import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
const require = createRequire(new URL('../../../game/package.json', import.meta.url))
const runtime = JSON.parse(await readFile(new URL('./lib/runtime.json', import.meta.url), 'utf8'))
assert.equal(runtime.selectorMode, true)
const browser = await require('puppeteer-core').launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
const results: string[] = [], errors: string[] = []
const pass = (name: string) => { results.push(name); console.log('PASS', name) }
const sid = '11111111-1111-4111-8111-111111111111'
const page = await browser.newPage()
page.on('pageerror', (e: Error) => errors.push(e.message))
const active = () => page.evaluate(() => Object.values((globalThis as any).__nativePageProbe.ctx.get('sessions').list.getSnapshot().byId).find((s: any) => s.retainedBy.mainView > 0) as any)
const ready = async (host: string, actor: string) => {
  await page.waitForSelector('[data-native-selector-shell]')
  await page.waitForFunction((host: string, actor: string) => {
    const p = (globalThis as any).__nativePageProbe
    return p?.meta.host === host && p?.meta.actor === actor && p.opened && p.ctx.get('workspaces').list.getSnapshot().phase === 'ready'
  }, {}, host, actor)
  await page.waitForSelector('[aria-label="工作区“CapCut”的操作"]')
}
const switchTo = async (host: string, actor: string) => {
  await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), page.select('[aria-label="当前工作环境"]', `${host}/${actor}`)])
  await ready(host, actor)
}
const rowHandle = async (name: string) => {
  const button = await page.$(`[aria-label="工作区“${name}”的操作"]`)
  assert.ok(button)
  return (await button.evaluateHandle((e: Element) => e.closest('[role="treeitem"]'))).asElement()!
}
try {
  await page.setViewport({ width: 1440, height: 1000 })
  await page.goto(`http://local-alice.localhost:3196/native-switch/local/?access=${runtime.hosts[0].actors[0].token}`, { waitUntil: 'domcontentloaded' })
  await ready('local', 'Alice')
  assert.equal(await page.$('[data-catalog-list]'), null)
  assert.equal(await page.$('[data-switch-list]'), null)
  assert.equal(await page.$$eval('[data-row-key^="workspace:"]', (rows: Element[]) => rows.length), 3)
  assert.ok(await page.$('[aria-label="插件"]')); assert.ok(await page.$('[aria-label="设置"]'))
  assert.equal(await page.evaluate(() => document.body.innerText.includes('PRIVATE_')), false)
  pass('native multi-workspace browser and shell remain; no aggregate list or hidden resources')

  const writing = await rowHandle('Writing')
  const beforeFold = await writing.evaluate((e: Element) => e.getAttribute('aria-expanded'))
  await writing.click()
  assert.notEqual(await writing.evaluate((e: Element) => e.getAttribute('aria-expanded')), beforeFold)
  await page.reload({ waitUntil: 'domcontentloaded' }); await ready('local', 'Alice')
  assert.notEqual(await (await rowHandle('Writing')).evaluate((e: Element) => e.getAttribute('aria-expanded')), beforeFold)
  pass('native folder collapse persists after reload')

  await (await rowHandle('Writing')).hover(); await page.click('[aria-label="工作区“Writing”的操作"]')
  await page.waitForSelector('[role="menuitem"]')
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('[role="menuitem"]')].some(e => e.textContent === '重命名')), true)
  await page.evaluate(() => ([...document.querySelectorAll('[role="menuitem"]')].find(e => e.textContent === '重命名') as HTMLElement).click())
  await page.waitForSelector('[role="dialog"] input')
  await page.$eval('[role="dialog"] input', (e: HTMLInputElement) => e.select()); await page.keyboard.type('Writing renamed')
  await page.keyboard.press('Enter')
  await page.waitForSelector('[aria-label="工作区“Writing renamed”的操作"]')
  pass('original workspace context menu and rename dialog write through the current host')

  await page.click('[aria-label="视图选项"]')
  await page.waitForFunction(() => document.body.innerText.includes('仅显示已归档'))
  await page.keyboard.press('Escape')
  await page.click('[aria-label="搜索会话"]')
  await page.waitForSelector('input[placeholder="搜索会话名称"]', { visible: true })
  await page.type('input[placeholder="搜索会话名称"]', 'does-not-exist')
  await page.$eval('input[placeholder="搜索会话名称"]', (e: HTMLInputElement) => e.select()); await page.keyboard.press('Backspace')
  await page.keyboard.press('Escape')
  pass('original view options and search input remain interactive (Room search visibility is not accepted)')

  await page.waitForSelector('textarea', { visible: true }); await page.type('textarea', 'LOCAL_SELECTOR_DRAFT')
  await page.waitForFunction((sid: string) => localStorage.getItem('dsh.conversation.' + sid)?.includes('LOCAL_SELECTOR_DRAFT'), {}, sid)
  const attachmentId = await page.evaluate(async (sid: string) => {
    const c = (globalThis as any).__nativePageProbe.ctx, conversation = c.get('conversation')
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1
    const blob = await new Promise<Blob>(resolve => canvas.toBlob(value => resolve(value!)))
    const [attachment] = conversation.createDrafts(sid, [new File([blob], 'unsent.png', { type: 'image/png' })], false)
    conversation.input.for(c.get('sessions').scope(sid)).addAttachments([attachment.id])
    return attachment.id
  }, sid)
  await page.select('[aria-label="当前工作环境"]', 'cloud/Bob')
  await page.waitForFunction(() => document.querySelector('[role="alert"]')?.textContent?.includes('未发送的附件'))
  assert.equal(new URL(page.url()).hostname, 'local-alice.localhost')
  await page.evaluate((sid: string, attachmentId: string) => {
    const c = (globalThis as any).__nativePageProbe.ctx, conversation = c.get('conversation')
    conversation.input.for(c.get('sessions').scope(sid)).removeAttachment(attachmentId)
    conversation.releaseDraftAttachment(attachmentId)
  }, sid, attachmentId)
  pass('a real unsent image draft blocks the host selector until removed')
  await switchTo('cloud', 'Bob')
  await page.waitForSelector('textarea', { visible: true })
  assert.equal(await page.$eval('textarea', (e: HTMLTextAreaElement) => e.value), '')
  assert.equal(await page.$('[aria-label="在“Writing”中新建会话"]'), null)
  assert.equal(await page.evaluate(() => document.body.innerText.includes('Writing renamed')), false)
  await page.type('textarea', 'BOB_SELECTOR_DRAFT')
  await page.waitForFunction((sid: string) => localStorage.getItem('dsh.conversation.' + sid)?.includes('BOB_SELECTOR_DRAFT'), {}, sid)
  await switchTo('cloud', 'Alice'); await page.waitForSelector('textarea', { visible: true })
  assert.equal(await page.$eval('textarea', (e: HTMLTextAreaElement) => e.value), '')
  await switchTo('local', 'Alice'); await page.waitForSelector('textarea', { visible: true })
  assert.equal(await page.$eval('textarea', (e: HTMLTextAreaElement) => e.value), 'LOCAL_SELECTOR_DRAFT')
  assert.ok(await page.$('[aria-label="工作区“Writing renamed”的操作"]'))
  assert.equal((await browser.pages()).length, 2) // Chrome's initial blank page plus this one.
  assert.equal(await page.$$eval('iframe', (e: Element[]) => e.length), 0)
  pass('same-window host/principal switching isolates drafts, workspace changes and create permissions')

  // Preserve the negative finding instead of faking a turn/start for discussion Rooms.
  assert.equal((await active()).blank, true)
  await page.click('[data-native-selector-shell] [aria-label="新建会话"]')
  await page.waitForFunction((id: string) => Object.values((globalThis as any).__nativePageProbe.ctx.get('sessions').list.getSnapshot().byId).some((s: any) => s.retainedBy.mainView > 0 && s.id !== id), {}, sid)
  const reused = await active()
  assert.ok(['33333333', '44444444'].some(prefix => reused.id.startsWith(prefix)))
  assert.equal(reused.blank, true)
  const [reuseResponse] = await Promise.all([
    page.waitForResponse((r: any) => new URL(r.url()).pathname.endsWith('/api/session/create') && r.request().method() === 'POST'),
    page.click('[data-native-selector-shell] [aria-label="新建会话"]'),
  ])
  assert.equal((await reuseResponse.json()).result.ok, true)
  assert.equal((await active()).id, reused.id)
  pass('KNOWN GAP reproduced: discussion-only Room is blank; native New Session reuses it')

  await (await rowHandle('新项目')).hover(); await page.click('[aria-label="在“新项目”中新建会话"]')
  await page.waitForFunction(() => {
    const c = (globalThis as any).__nativePageProbe.ctx, w = c.get('workspaces').list.getSnapshot().items.find((w: any) => w.title === '新项目')
    return Object.values(c.get('sessions').list.getSnapshot().byId).some((s: any) => s.retainedBy.mainView > 0 && w.sessionIds.includes(s.id))
  })
  const blank = await active(); assert.equal(blank.blank, true)
  await switchTo('cloud', 'Bob'); await switchTo('local', 'Alice')
  await page.waitForFunction((id: string) => Object.values((globalThis as any).__nativePageProbe.ctx.get('sessions').list.getSnapshot().byId).some((s: any) => s.id === id && s.retainedBy.mainView > 0), {}, blank.id)
  pass('workspace New Session targets current host; returning restores its selected native blank')
  await page.screenshot({ path: new URL('./lib/selector-desktop.png', import.meta.url).pathname })
  await page.setViewport({ width: 860, height: 950 })
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await page.evaluate(() => (globalThis as any).__nativePageProbe.ctx.get('layout').toggleSidebar())
  await page.waitForFunction(() => !document.querySelector('[data-animating]'))
  await page.screenshot({ path: new URL('./lib/selector-narrow.png', import.meta.url).pathname })
  assert.deepEqual(errors, [])
  pass('wide and narrow browser smoke completes with zero page exceptions')
  await writeFile(new URL('./lib/selector-results.json', import.meta.url), JSON.stringify({ results, errors, knownGap: 'discussion-only Rooms remain blank and can be reused or hidden by native workspace UI' }, null, 2))
} catch (error) {
  console.log(await page.evaluate(() => document.body.innerText.slice(0,2200)).catch(() => 'page unavailable'))
  throw error
} finally { await browser.close() }
