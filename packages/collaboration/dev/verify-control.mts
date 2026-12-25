import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
const require = createRequire(new URL('../../game/package.json', import.meta.url))
const entry = JSON.parse(await readFile(new URL('../lib/development/runtime.json', import.meta.url), 'utf8'))
const target = JSON.parse(await readFile(new URL('../lib/development-target/runtime.json', import.meta.url), 'utf8'))
const browser = await require('puppeteer-core').launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
const owner = await browser.newPage(), page = await browser.newPage(), results: string[] = []
for (const p of [owner, page]) { await p.evaluateOnNewDocument('globalThis.__name = value => value'); await p.setViewport({ width: 1440, height: 1000 }) }
const call = (p: any, path: string, body: object) => p.evaluate(async ({ path, body }: any) => (await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json(), { path, body })
const rpc = async (p: any, method: string, args: object) => {
  const result = (await call(p, 'api/' + method, { type: 'client-request', rpcId: crypto.randomUUID(), method, payload: { args } })).result
  assert.equal(result.ok, true, result.error?.message); return result.value
}
const pass = (s: string) => { results.push(s); console.log('PASS', s) }
let machine: any
try {
  for (const p of [owner, page]) { await p.goto(entry.url, { waitUntil: 'domcontentloaded' }); await p.waitForSelector('[aria-label="切换开发机"]') }
  const state = (await call(owner, '/api/collaboration.registry', { method: 'state' })).value
  machine = state.machines.find((m: any) => new URL(m.address).origin === new URL(target.url).origin)
  const authorize = () => call(owner, '/api/collaboration.access', { method: 'authorize', id: machine.id, loginUrl: target.url })
  assert.equal((await authorize()).value.state, 'authenticated')
  await page.select('[aria-label="切换开发机"]', machine.id)
  await page.waitForFunction((id: string) => (document.querySelector('[aria-label="切换开发机"]') as HTMLSelectElement)?.value === id, {}, machine.id)
  // Preserve the selected host's existing model credentials; use an otherwise absent reference.
  const ref = 'COLLABORATION_ACCEPTANCE_' + crypto.randomUUID().replaceAll('-', '').toUpperCase()
  assert.equal((await rpc(owner, 'credentials/describe', { refs: [ref] }))[ref].configured, false)
  await rpc(page, 'credentials/set', { ref, value: 'acceptance-disposable-value' })
  assert.equal((await rpc(page, 'credentials/describe', { refs: [ref] }))[ref].configured, true)
  assert.equal((await rpc(owner, 'credentials/describe', { refs: [ref] }))[ref].configured, false)
  await rpc(page, 'credentials/unset', { ref })
  pass('native credentials/set writes only the selected target and can be removed without affecting entry credentials')
  await page.evaluate(() => { Array.from(document.querySelectorAll('button')).filter(b => b.textContent?.trim() === '更多').at(-1)?.click() })
  await page.waitForFunction(() => Array.from(document.querySelectorAll('[role="menuitem"]')).some(e => e.textContent?.includes('设置')))
  await page.evaluate(() => { (Array.from(document.querySelectorAll('[role="menuitem"]')).find(e => e.textContent?.includes('设置')) as HTMLElement).click() })
  await page.waitForFunction(() => document.body.innerText.includes('通用设置'))
  for (const label of ['模型', 'Agent 预设', '通用设置']) {
    await page.evaluate((label: string) => { Array.from(document.querySelectorAll('button')).find(b => b.textContent?.trim() === label)?.click() }, label)
    await new Promise(resolve => setTimeout(resolve, 700))
    const body = await page.evaluate(() => document.body.innerText)
    assert.ok(!body.includes('access denied') && !body.includes('remote-access/denied'))
  }
  await rpc(page, 'agentPresets/list', {})
  await rpc(page, 'permissionPresets/catalog', {})
  pass('native model, Agent preset and permission settings load under the selected host owner authority')
  const viewUrl = page.url(), cookies = await page.cookies(), admission = cookies.find((c: any) => c.name === 'dsh-collaboration-view')
  assert.ok(admission?.httpOnly && admission.sameSite === 'Strict')
  assert.ok(!cookies.some((c: any) => c.name.startsWith('dsh-auth-')))
  const anonymous = await browser.createBrowserContext(), stranger = await anonymous.newPage()
  assert.equal((await stranger.goto(viewUrl))?.status(), 401)
  await anonymous.close()
  const headers = { cookie: admission.name + '=' + admission.value }
  assert.equal((await fetch(new URL('api/session/list', viewUrl), { method: 'POST', headers: { ...headers, origin: 'https://untrusted.example.test', 'content-type': 'application/json' }, body: '{}' })).status, 403)
  assert.ok([401, 403].includes((await fetch(new URL('/api/collaboration.registry', viewUrl), { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ method: 'state' }) })).status))
  pass('isolated view keeps owner cookies off the browser and rejects anonymous, foreign-origin and entry-administration requests')
  const cdp = await page.createCDPSession(); await cdp.send('Network.enable')
  let closed = 0; cdp.on('Network.webSocketClosed', () => closed++)
  assert.equal((await call(owner, '/api/collaboration.access', { method: 'disconnect', id: machine.id })).ok, true)
  for (let i = 0; i < 30 && !closed; i++) await new Promise(resolve => setTimeout(resolve, 100))
  assert.ok(closed > 0, 'Disconnect must close the active native WebSocket')
  assert.equal((await page.evaluate(async () => (await fetch('api/session/list', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status)), 401)
  assert.equal((await authorize()).value.state, 'authenticated')
  // A revoked browser admission stays revoked even after reauthorization.
  assert.equal((await fetch(new URL('api/session/list', viewUrl), { method: 'POST', headers, body: '{}' })).status, 401)
  await page.goto(new URL('/api/collaboration.open?id=' + machine.id, entry.url).href)
  await page.waitForFunction((id: string) => (document.querySelector('[aria-label="切换开发机"]') as HTMLSelectElement)?.value === id, {}, machine.id)
  assert.ok((await rpc(page, 'session/list', { _request: {} })).items.length)
  pass('disconnect closes live RPC, revoked admissions stay invalid, and reopening after authorization restores native history')
  await writeFile(new URL('../lib/development/control-results.json', import.meta.url), JSON.stringify({ results }, null, 2))
} catch (error) {
  await writeFile(new URL('../lib/development/control-failure.json', import.meta.url), JSON.stringify({ results, error: String(error), body: await page.evaluate(() => document.body.innerText) }, null, 2)); throw error
} finally {
  if (machine) await call(owner, '/api/collaboration.access', { method: 'authorize', id: machine.id, loginUrl: target.url }).catch(() => {})
  await browser.close()
}
