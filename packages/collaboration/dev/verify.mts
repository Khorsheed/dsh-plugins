import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
const require = createRequire(new URL('../../game/package.json', import.meta.url))
const port = Number(process.env.COLLABORATION_DEV_PORT ?? 4296)
const development = process.env.COLLABORATION_DEV_PORT ? `development-${port}` : 'development'
const runtime = JSON.parse(await readFile(new URL(`../lib/${development}/runtime.json`, import.meta.url), 'utf8'))
const browser = await require('puppeteer-core').launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
const page = await browser.newPage(), errors: string[] = [], results: string[] = []
await page.setViewport({ width: 1440, height: 1000 })
page.on('pageerror', (e: Error) => errors.push(e.message))
await page.evaluateOnNewDocument('globalThis.__name = (value) => value')
const pass = (name: string) => { results.push(name); console.log('PASS', name) }
const rpc = (channel: string, method: string, payload: object) => page.evaluate(async ({ channel, method, payload }: any) => {
  if (channel === '/collaboration') {
    const response = await fetch('/api/collaboration.registry', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ method, payload }) })
    return response.json()
  }
  const response = await fetch(channel + '/' + method, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'client-request', rpcId: crypto.randomUUID(), method, payload }) })
  return (await response.json()).result
}, { channel, method, payload })
const manager = async () => {
  await page.click('[aria-label="插件"]')
  await page.waitForSelector('[aria-label="查看 开发机连接"]')
  await page.click('[aria-label="查看 开发机连接"]')
  await page.waitForSelector('[data-collaboration-manager]')
}
const click = (label: string, id?: string) => page.evaluate((label: string, id?: string) => {
  const root = id ? [...document.querySelectorAll('[data-connection-id]')].find(e => e.getAttribute('data-connection-id') === id)! : document.querySelector('[data-collaboration-manager]')!
  const button = [...root.querySelectorAll('button')].find(b => b.textContent === label)
  if (!button) throw Error('Missing ' + label)
  button.click()
}, label, id)
try {
  await page.goto(runtime.url, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[aria-label="切换开发机"]')
  await page.waitForFunction(() => (globalThis as any).__DSH_COLLABORATION_ENTRY__ === true)
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/collaboration.registry`, { method: 'POST' })).status, 401)
  const initial = await rpc('/collaboration', 'state', {})
  assert.equal(initial.ok, true)
  pass('native browser login admits the entry owner; unauthenticated requests are rejected')
  await manager()
  await page.click(`[data-connection-id="${initial.value.entry.id}"] [aria-haspopup="menu"]`)
  await click('重命名', initial.value.entry.id)
  await page.$eval('[aria-label="连接新名称"]', (e: HTMLInputElement) => e.select())
  await page.type('[aria-label="连接新名称"]', '开发验收入口'); await click('保存名称', initial.value.entry.id)
  await page.waitForFunction(() => !document.querySelector('[aria-label="连接新名称"]'))
  const existing = await rpc('/collaboration', 'state', {})
  for (const m of existing.value.machines) if (m.address === 'https://acceptance.example.test/') await rpc('/collaboration', 'update', { revision: (await rpc('/collaboration', 'state', {})).value.revision, action: 'remove', id: m.id })
  await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForSelector('[aria-label="插件"]'); await manager()
  await click('添加开发机')
  await page.type('[aria-label="开发机名称"]', '验收开发机')
  await page.type('[aria-label="开发机访问地址"]', 'https://acceptance.example.test/')
  await click('保存开发机')
  await page.waitForFunction(() => [...document.querySelectorAll('[data-connection-id]')].some(e => e.textContent?.includes('验收开发机')))
  const state = (await rpc('/collaboration', 'state', {})).value
  assert.equal(state.entry.name, '开发验收入口')
  assert.equal(await page.evaluate(() => localStorage.getItem('dsh.collaboration.connections.v1')), null)
  const context2 = await browser.createBrowserContext(), fresh = await context2.newPage()
  fresh.on('pageerror', (e: Error) => errors.push('fresh: ' + e.message))
  await fresh.setViewport({ width: 1440, height: 1000 })
  await fresh.goto(runtime.url, { waitUntil: 'domcontentloaded' })
  try {
    await fresh.waitForFunction(() => [...document.querySelectorAll('[aria-label="切换开发机"] option')].some(e => e.textContent === '开发验收入口'))
    await fresh.waitForFunction(() => [...document.querySelectorAll('[aria-label="切换开发机"] option')].some(e => e.textContent === '验收开发机'))
  } catch (error) {
    const freshState = await fresh.evaluate(() => ({
      path: location.pathname, width: innerWidth, body: document.body.innerText,
      entry: (globalThis as any).__DSH_COLLABORATION_ENTRY__,
      picker: document.querySelector('[aria-label="切换开发机"]')?.outerHTML,
    }))
    console.error('fresh context state:', JSON.stringify(freshState), errors)
    throw error
  }
  await context2.close()
  pass('native Plugins manages entry-owned names and addresses, visible in a fresh browser context')
  const conflict = await rpc('/collaboration', 'update', { revision: state.revision - 1, action: 'rename', id: state.entry.id, name: 'Stale' })
  assert.equal(conflict.error.code, 'conflict')
  pass('stale configuration writes cannot overwrite newer entry state')
  // A disposable non-provider credential checks actual authorization/storage,
  // not API-key validity. No existing model credential is read or replaced.
  const ref = 'COLLABORATION_ACCEPTANCE_' + crypto.randomUUID().replaceAll('-', '_')
  try {
    assert.equal((await rpc('/api', 'credentials/set', { args: { ref, value: 'disposable-acceptance-value' } })).ok, true)
    assert.equal((await rpc('/api', 'credentials/describe', { args: { refs: [ref] } })).ok, true)
  } finally { assert.equal((await rpc('/api', 'credentials/unset', { args: { ref } })).ok, true) }
  pass('real native owner can save and remove a disposable credential without remote-access rejection')
  const [created] = await Promise.all([
    page.waitForResponse((r: any) => new URL(r.url()).pathname === '/api/session/create' && r.request().method() === 'POST'),
    page.click('[data-slot="sidebar.session.action"] [aria-label="新建会话"]'),
  ])
  const creation = (await created.json()).result
  assert.equal(creation.ok, true)
  assert.equal(typeof creation.value.sessionId, 'string')
  await page.waitForSelector('[contenteditable="true"], textarea', { visible: true })
  assert.equal(await page.$('[data-collaboration-manager]'), null)
  const listed = await rpc('/api', 'session/list', { args: { _request: {} } })
  assert.equal(listed.ok, true)
  assert.ok(listed.value.items.some((s: any) => s.sessionId === creation.value.sessionId || s.id === creation.value.sessionId))
  pass('the untouched native New Session button opens an ordinary conversation in the isolated instance')
  assert.deepEqual(errors, [])
  await writeFile(new URL(`../lib/${development}/results.json`, import.meta.url), JSON.stringify({ results, errors }, null, 2))
} catch (error) {
  await writeFile(new URL(`../lib/${development}/failure.json`, import.meta.url), JSON.stringify({ results, errors, error: String(error), body: await page.evaluate(() => document.body.innerText) }, null, 2))
  throw error
} finally { await browser.close() }
