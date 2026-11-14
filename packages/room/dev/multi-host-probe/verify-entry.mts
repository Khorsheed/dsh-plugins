import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { request } from 'node:http'
const require = createRequire(new URL('../../../game/package.json', import.meta.url))
const entryId = process.argv.includes('--cloud') ? 'cloud' : 'local'
const runtime = JSON.parse(await readFile(new URL(`./lib/entry-${entryId}-runtime.json`, import.meta.url), 'utf8'))
const entry = runtime.hosts.find((h: any) => h.id === entryId)
const port = new URL(entry.origin).port
const sid = '11111111-1111-4111-8111-111111111111'
const url = (id: string) => `http://entry-${id}.localhost:${port}/entry/${id}/?access=${entry.actors[0].token}#session=${sid}`
const registryStatus = (method: string, headers: Record<string, string> = {}) => new Promise<number>((resolve, reject) => {
  const req = request({ hostname: '127.0.0.1', port, path: '/entry/' + entryId + '/control/registry', method, headers: { host: `entry-${entryId}.localhost:${port}`, ...headers } }, res => { res.resume(); res.on('end', () => resolve(res.statusCode!)) })
  req.on('error', reject); req.end()
})
const browser = await require('puppeteer-core').launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
const page = await browser.newPage(), errors: string[] = [], results: string[] = []
const creates: any[] = []
page.on('response', async (r: any) => { if (r.url().includes('session%2Fcreate') || r.url().includes('session/create')) creates.push({ path: new URL(r.url()).pathname, status: r.status(), body: await r.text() }) })
page.on('pageerror', (e: Error) => errors.push(e.message))
await page.evaluateOnNewDocument('globalThis.__name = (value) => value')
const pass = (name: string) => { results.push(name); console.log('PASS', entryId, name) }
const ready = async (host: string) => {
  await page.waitForSelector('[aria-label="切换开发机"]')
  await page.waitForFunction((id: string) => (globalThis as any).__nativePageProbe?.opened && (globalThis as any).__nativePageProbe?.meta.currentId === id, {}, host)
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="切换开发机"] option').length === 4)
}
const switchTo = async (id: string) => {
  await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), page.select('[aria-label="切换开发机"]', id)])
  await ready(id)
}
const manager = async () => {
  await page.click('[aria-label="插件"]')
  await page.waitForFunction(() => document.querySelector('[aria-label="查看 开发机连接"]') || document.querySelector('[data-plugin-item-detail="collaboration"]'))
  if (await page.$('[data-plugin-item-detail="collaboration"]')) await page.click('[aria-label="返回插件"]')
  await page.click('[aria-label="查看 开发机连接"]')
  await page.waitForSelector('[data-collaboration-manager]')
}
const click = (label: string, id: string) => page.evaluate((label: string, id: string) => {
  const root = [...document.querySelectorAll('[data-connection-id]')].find(e => e.getAttribute('data-connection-id') === id)!
  const button = [...root.querySelectorAll('button')].find(e => e.textContent === label)
  if (!button) throw Error('Missing ' + label)
  button.click()
}, label, id)
const active = () => page.evaluate(() => Object.values((globalThis as any).__nativePageProbe.ctx.get('sessions').list.getSnapshot().byId).find((s: any) => s.retainedBy?.mainView > 0) as any)
const room = (id: string) => page.evaluate(async (id: string) => {
  const prefix = (globalThis as any).__nativePageProbe.meta.prefix
  const response = await fetch(prefix + '/api/room/isRoom', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'client-request', rpcId: crypto.randomUUID(), method: 'room/isRoom', payload: { args: { request: { sessionId: id } } } }), signal: AbortSignal.timeout(10000) })
  const r = (await response.json()).result
  if (!r.ok) throw Error('Room check failed')
  return r.value
}, id)
try {
  for (const host of runtime.hosts) {
    const profile = JSON.parse(await readFile(runtime.processes[host.id].home + '/profiles/probe/package.json', 'utf8'))
    assert.equal(!!profile.dependencies['@khorsheed/dsh-collaboration'], host.id === entryId)
  }
  pass('only the entry installs collaboration; both targets omit it')
  assert.equal(await registryStatus('GET'), 401)
  assert.equal(await registryStatus('POST', { origin: 'http://untrusted.invalid', cookie: `unified-entry-${port}=${entry.actors[0].token}` }), 403)
  pass('entry metadata rejects missing admission and cross-origin mutation')
  await page.setViewport({ width: 1440, height: 1000 })
  await page.goto(url(entryId), { waitUntil: 'domcontentloaded' }); await ready(entryId)
  await manager(); await click('重命名', entryId)
  await page.$eval('[aria-label="连接新名称"]', (e: HTMLInputElement) => e.select())
  await page.type('[aria-label="连接新名称"]', entryId === 'local' ? '我的入口' : '团队云端入口')
  await click('保存名称', entryId)
  await page.waitForFunction(() => !document.querySelector('[aria-label="连接新名称"]'))
  const names = JSON.parse(await readFile(runtime.processes[entryId].home + '/entry-names.json', 'utf8'))
  assert.equal(names[entryId], entryId === 'local' ? '我的入口' : '团队云端入口')
  assert.equal(await page.evaluate(() => localStorage.getItem('dsh.collaboration.connections.v1')), null)
  pass('the current entry can be renamed through Plugins; one entry file owns its name')
  for (const host of runtime.hosts.filter((h: any) => h.id !== entryId)) {
    await switchTo(host.id)
    await page.waitForFunction((text: string) => document.body.innerText.includes(text), {}, host.id.toUpperCase() + '_NATIVE_HISTORY')
    assert.equal(await page.$$eval('iframe', (rows: Element[]) => rows.length), 0)
    assert.ok(await page.$('[aria-label="工作区“CapCut”的操作"]'))
    assert.ok(await page.$('[aria-label="设置"]'))
    assert.equal(await page.$eval(`[aria-label="切换开发机"] option[value="${entryId}"]`, (e: Element) => e.textContent), names[entryId])
    assert.equal(await page.evaluate(() => localStorage.getItem('dsh.collaboration.connections.v1')), null)
  }
  pass('both unmodified targets retain native history, workspace actions, settings and the entry selector in one window')
  await page.waitForSelector('textarea', { visible: true }); await page.type('textarea', 'ENTRY_CLOUD2_DRAFT')
  await page.waitForFunction((id: string) => localStorage.getItem('dsh.conversation.' + id)?.includes('ENTRY_CLOUD2_DRAFT'), {}, sid)
  await switchTo(entryId); await page.waitForSelector('textarea', { visible: true })
  assert.equal(await page.$eval('textarea', (e: HTMLTextAreaElement) => e.value), '')
  await switchTo('cloud2')
  await page.waitForFunction(() => (document.querySelector('textarea') as HTMLTextAreaElement)?.value === 'ENTRY_CLOUD2_DRAFT')
  pass('identical Session IDs keep separate native drafts across entry and target origins')
  // Exercise the actual native button, not a custom create button.
  assert.equal(await room(sid), true)
  const [response] = await Promise.all([
    page.waitForResponse((r: any) => new URL(r.url()).pathname.endsWith('/api/session/create') && r.request().method() === 'POST'),
    page.click('[data-slot="sidebar.session.action"] [aria-label="新建会话"]'),
  ])
  assert.equal((await response.json()).result.ok, true)
  await page.waitForFunction((id: string) => Object.values((globalThis as any).__nativePageProbe.ctx.get('sessions').list.getSnapshot().byId).some((s: any) => s.retainedBy?.mainView > 0 && s.id !== id), {}, sid)
  const reused = await active()
  assert.equal(await room(reused.id), true)
  pass('KNOWN GAP: native New Session reuses a discussion-only Room reported as blank; the carrier preserves its request')
  // A workspace without a Room candidate follows native ordinary creation.
  const newWorkspace = await page.evaluateHandle(() => [...document.querySelectorAll('[data-row-key^="workspace:"]')].find(e => e.textContent?.includes('新项目'))!)
  await newWorkspace.hover(); await page.click('[aria-label="在“新项目”中新建会话"]')
  await page.waitForFunction((id: string) => Object.values((globalThis as any).__nativePageProbe.ctx.get('sessions').list.getSnapshot().byId).some((s: any) => s.retainedBy?.mainView > 0 && s.id !== id), {}, reused.id)
  const created = await active()
  assert.equal(await room(created.id), false)
  assert.equal(await room(sid), true)
  const [again] = await Promise.all([
    page.waitForResponse((r: any) => new URL(r.url()).pathname.endsWith('/api/session/create') && r.request().method() === 'POST'),
    page.click('[data-slot="sidebar.session.action"] [aria-label="新建会话"]'),
  ])
  assert.equal((await again.json()).result.ok, true)
  assert.equal((await active()).id, created.id)
  pass('native New Session creates an ordinary Session without promoting it; a later click reuses that ordinary blank')
  assert.equal((await browser.pages()).length, 2)
  assert.deepEqual(errors, [])
  await page.screenshot({ path: new URL(`./lib/entry-${entryId}.png`, import.meta.url).pathname })
  await writeFile(new URL(`./lib/entry-${entryId}-results.json`, import.meta.url), JSON.stringify({ results, errors, ordinarySession: created.id }, null, 2))
} catch (error) {
  await writeFile(new URL(`./lib/entry-${entryId}-failure.json`, import.meta.url), JSON.stringify({ results, errors, creates, error: String(error), body: await page.evaluate(() => document.body.innerText) }, null, 2))
  throw error
} finally { await browser.close() }
