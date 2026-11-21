import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { targetCredentialKey } from '../src/target-access.ts'

const require = createRequire(new URL('../../game/package.json', import.meta.url))
const yaml = createRequire(new URL('../../../package.json', import.meta.url))('yaml')
const entry = JSON.parse(await readFile(new URL('../lib/development/runtime.json', import.meta.url), 'utf8'))
const target = JSON.parse(await readFile(new URL('../lib/development-target/runtime.json', import.meta.url), 'utf8'))
const origin = new URL(target.url).origin
const browser = await require('puppeteer-core').launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
const page = await browser.newPage(), results: string[] = [], errors: string[] = []
await page.setViewport({ width: 1440, height: 1000 })
await page.evaluateOnNewDocument('globalThis.__name = (value) => value')
page.on('pageerror', (e: Error) => errors.push(e.message))
const pass = (label: string) => { results.push(label); console.log('PASS', label) }
const call = (path: string, body: object) => page.evaluate(async ({ path, body }: any) => {
  const response = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return response.json()
}, { path, body })
const registry = (method: string, payload: object = {}) => call('/api/collaboration.registry', { method, payload })
const access = (method: string, id: string) => call('/api/collaboration.access', { method, id })
const click = (text: string, id: string) => page.evaluate(({ text, id }: any) => {
  const root = [...document.querySelectorAll('[data-connection-id]')].find(e => e.getAttribute('data-connection-id') === id)!
  const button = [...root.querySelectorAll('button')].find(e => e.textContent === text)
  if (!button) throw Error('Missing button: ' + text)
  button.click()
}, { text, id })
const manager = async () => {
  await page.click('[aria-label="插件"]')
  await page.waitForSelector('[aria-label="查看 开发机连接"]')
  await page.click('[aria-label="查看 开发机连接"]')
  await page.waitForSelector('[data-collaboration-manager]')
}
let id: string | undefined
try {
  assert.equal((await fetch(new URL('/api/collaboration.access', entry.url), { method: 'POST' })).status, 401)
  await page.goto(entry.url, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[aria-label="切换开发机"]')
  let state = (await registry('state')).value
  for (const machine of state.machines) if (new URL(machine.address).origin === origin) {
    assert.equal((await registry('update', { revision: state.revision, action: 'remove', id: machine.id })).ok, true)
    state = (await registry('state')).value
  }
  const added = await registry('update', { revision: state.revision, action: 'add', name: '原生目标验收', address: origin + '/' })
  assert.equal(added.ok, true)
  id = added.value.machines.find((m: any) => new URL(m.address).origin === origin).id
  assert.equal((await access('check', id!)).value.state, 'sign-in-required')
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[aria-label="插件"]'); await manager()
  await page.click(`[data-connection-id="${id}"] [aria-haspopup="menu"]`)
  await click('授权连接', id!)
  await page.type('[aria-label="目标启动登录链接"]', target.url)
  const [authorized] = await Promise.all([
    page.waitForResponse((r: any) => new URL(r.url()).pathname === '/api/collaboration.access' && r.request().postData()?.includes('"authorize"')),
    click('确认授权', id!),
  ])
  const authorization = await authorized.json()
  assert.equal(authorization.ok, true, authorization.error?.message)
  assert.equal(authorization.value.state, 'authenticated', authorization.value.detail)
  await page.waitForFunction((id: string) => [...document.querySelectorAll('[data-connection-id]')].find(e => e.getAttribute('data-connection-id') === id)?.textContent?.includes('认证已验证'), {}, id)
  assert.equal(await page.$('[aria-label="目标启动登录链接"]'), null)
  const browserStorage = await page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }))
  assert.equal(browserStorage.includes(new URL(target.url).searchParams.get('token')!), false)
  pass('entry owner authorizes an unmodified target through native Plugins; launch secret leaves the form and is absent from browser storage')

  await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForSelector('[aria-label="切换开发机"]')
  assert.equal((await access('check', id!)).value.state, 'authenticated')
  // Read only this test entry's isolated credential file, without emitting it.
  // This verifies what the future page carrier can do with the actual grant;
  // it is not a browser API for reading credentials.
  const credentialDocument = yaml.parse(await readFile(entry.home + '/credentials.yaml', 'utf8'))
  const grant = credentialDocument.records[targetCredentialKey(id!)]?.payload
  assert.equal(grant.origin, origin)
  assert.equal(JSON.stringify(grant).includes(new URL(target.url).searchParams.get('token')!), false)
  const native = await fetch(origin + '/', { headers: { cookie: grant.cookie }, redirect: 'manual' })
  assert.equal(native.status, 200)
  const html = await native.text()
  assert.ok(html.includes('__DSH_BOOT__'))
  assert.equal(html.includes('@khorsheed/dsh-collaboration'), false)
  const profile = JSON.parse(await readFile(target.home + '/profiles/collaboration-dev/package.json', 'utf8'))
  assert.ok(!profile.dsh.profile.bundles.some((id: string) => id.includes('collaboration') || id.includes('probe')))
  pass('persisted target-issued grant survives entry refresh and loads native HTML from a target with no collaboration plugin')

  const rpc = async (method: string, args: object) => {
    const response = await fetch(origin + '/api/' + method, { method: 'POST', redirect: 'manual', headers: { cookie: grant.cookie, 'content-type': 'application/json' }, body: JSON.stringify({ type: 'client-request', rpcId: crypto.randomUUID(), method, payload: { args } }) })
    assert.equal(response.status, 200)
    return (await response.json()).result
  }
  const created = await rpc('session/create', { request: {} })
  assert.equal(created.ok, true)
  const listed = await rpc('session/list', { _request: {} })
  assert.equal(listed.ok, true)
  assert.ok(listed.value.items.some((s: any) => (s.sessionId ?? s.id) === created.value.sessionId))
  const ref = 'COLLABORATION_ACCESS_ACCEPTANCE_' + crypto.randomUUID().replaceAll('-', '_')
  try { assert.equal((await rpc('credentials/set', { ref, value: 'disposable-acceptance-value' })).ok, true) }
  finally { assert.equal((await rpc('credentials/unset', { ref })).ok, true) }
  pass('the stored grant creates a native session and saves/removes a disposable target credential without remote-access policy bypasses')

  await manager()
  await page.click(`[data-connection-id="${id}"] [aria-haspopup="menu"]`)
  await click('断开授权', id!)
  await page.waitForFunction((id: string) => [...document.querySelectorAll('[data-connection-id]')].find(e => e.getAttribute('data-connection-id') === id)?.textContent?.includes('需要授权'), {}, id)
  assert.equal((await access('check', id!)).value.state, 'sign-in-required')
  assert.equal(yaml.parse(await readFile(entry.home + '/credentials.yaml', 'utf8')).records[targetCredentialKey(id!)], undefined)
  assert.equal((await rpc('session/list', { _request: {} })).ok, true, 'disconnecting the entry is not global revocation of other target browsers')
  pass('disconnect deletes the entry credential without changing remote sessions or claiming global logout')
  assert.deepEqual(errors, [])
  await writeFile(new URL('../lib/development/access-results.json', import.meta.url), JSON.stringify({ results, errors }, null, 2))
} catch (error) {
  await writeFile(new URL('../lib/development/access-failure.json', import.meta.url), JSON.stringify({ results, errors, error: String(error), body: await page.evaluate(() => document.body.innerText) }, null, 2))
  throw error
} finally {
  if (id) {
    const state = (await registry('state')).value
    const removed = await registry('update', { revision: state.revision, action: 'remove', id })
    assert.equal(removed.ok, true)
  }
  await browser.close()
}
