/** Run after test:conversation; one real follow-up through the original child composer. */
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
const require = createRequire(new URL('../../../game/package.json', import.meta.url))
const runtime = JSON.parse(await readFile(new URL(process.env.PROBE_PARTICIPANTS === '1' ? './lib/participants-runtime.json' : './lib/runtime.json', import.meta.url), 'utf8'))
const cloud = runtime.hosts.find((h: any) => h.id === 'cloud')
const state = await (await fetch(new URL('multi-host-probe/agent-state', cloud.origin), { headers: { authorization: `Bearer ${cloud.actors[0].token}` } })).json()
assert.ok(state.childSessionId)
const browser = await require('puppeteer-core').launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
const results: string[] = [], errors: string[] = []
const pass = (name: string) => { results.push(name); console.log('PASS', name) }
const open = async (name: string) => {
  const context = await browser.createBrowserContext(), page = await context.newPage()
  page.on('pageerror', (e: Error) => errors.push(e.message))
  await page.goto(`http://cloud-${name.toLowerCase()}.localhost:${new URL(runtime.hosts[0].origin).port}/native-switch/cloud/?access=${cloud.actors.find((a: any) => a.name === name).token}#session=${state.childSessionId}`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => document.body.innerText.includes('BOB_DONE'))
  return page
}
try {
  const alice = await open('Alice'), bob = await open('Bob'), viewer = await open('Viewer')
  for (const page of [alice, bob]) await page.waitForSelector('textarea[placeholder="给成员发消息，继续同一会话…"]', { visible: true })
  await viewer.waitForFunction(() => document.body.innerText.includes('当前身份只能查看成员会话，没有发送权限。'))
  assert.equal(await viewer.$('textarea'), null)
  pass('Alice and Bob receive the original member composer; Viewer receives accurate read-only copy')
  const denied = await viewer.evaluate(async (id: string) => (await (globalThis as any).__nativePageProbe.ctx.get('remote.localAgentGateway').promptMember(id, 'MUST_NOT_RUN', 'viewer-denied')).ok, state.childSessionId)
  assert.equal(denied, false)
  const foreign = await alice.evaluate(async () => {
    const gateway = (globalThis as any).__nativePageProbe.ctx.get('remote.localAgentGateway')
    const id = '22222222-2222-4222-8222-222222222222'
    return [(await gateway.memberOf(id)).ok, (await gateway.promptMember(id, 'MUST_NOT_RUN', 'foreign-denied')).ok]
  })
  assert.deepEqual(foreign, [false, false])
  const feedStatus = await alice.evaluate(async (id: string) => (await fetch('/native-switch/cloud/stream', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endpoint: 'localAgentGateway/followMembers', payload: { args: { requests: [{ memberId: id, channel: 'output' }, { memberId: '22222222-2222-4222-8222-222222222222', channel: 'output' }] } } }) })).status, state.childSessionId)
  assert.equal(feedStatus, 403)
  pass('Gateway denies Viewer sends, foreign child reads/writes and mixed private member feeds')
  await alice.type('textarea', 'Do not modify files. Read game.json and reply with DIRECT_MEMBER_REPLY plus its pitch value. Continue this same session.')
  const [response] = await Promise.all([
    alice.waitForResponse((r: any) => new URL(r.url()).pathname.endsWith('/api/localAgentGateway/promptMember') && r.request().method() === 'POST'),
    alice.click('button[aria-label="发送"]'),
  ])
  assert.equal((await response.json()).result?.value?.ok, true)
  // The prompt contains the marker once; require the actual reply as well.
  for (const page of [alice, bob]) await page.waitForFunction(() => (document.body.innerText.match(/DIRECT_MEMBER_REPLY/g) ?? []).length >= 2, { timeout: 120_000 })
  await alice.reload({ waitUntil: 'domcontentloaded' })
  await alice.waitForSelector('textarea[placeholder="给成员发消息，继续同一会话…"]')
  if (runtime.participantsMode) {
    const snapshot = await (await fetch(new URL('multi-host-probe/agent-state', cloud.origin), { headers: { authorization: `Bearer ${cloud.actors[0].token}` } })).json()
    assert.equal(snapshot.childAuthors.at(-1)?.principal?.actor, 'Alice')
    pass('direct child follow-up retains Alice as its authenticated author')
  }
  const current = await alice.evaluate(() => location.hash)
  assert.ok(current.includes(state.childSessionId))
  pass('original child composer continues the same real Kimi session; another participant sees the reply and refresh retains the child')
  await alice.click('[aria-label="设置"]')
  await alice.waitForFunction(() => document.body.innerText.includes('通用设置') && document.body.innerText.includes('权限'))
  const catalog = await alice.evaluate(async () => (await (globalThis as any).__nativePageProbe.ctx.get('remote.permissionPresets').catalog()).ok)
  assert.equal(catalog, true)
  await alice.waitForFunction(() => !document.body.innerText.includes('permissionPresets/catalog') && !document.body.innerText.includes('access denied'))
  const deniedWrite = await alice.evaluate(async () => {
    const ctx = (globalThis as any).__nativePageProbe.ctx
    const catalog = await ctx.get('remote.permissionPresets').catalog()
    return ctx.get('remote.settings').mutate('permission', [{ op: 'set', path: ['defaultPreset'], value: catalog.value.defaultPreset }], 0)
  })
  assert.equal(deniedWrite.error?.code, 'remote-access/denied')
  await alice.screenshot({ path: new URL('./lib/member-settings.png', import.meta.url).pathname, fullPage: true })
  pass('native general settings loads the permission preset catalog; settings writes stay ungranted')
  assert.deepEqual(errors, [])
  await writeFile(new URL('./lib/member-results.json', import.meta.url), JSON.stringify({ results, errors, childSessionId: state.childSessionId }, null, 2))
} catch (error) {
  const pages = await Promise.all((await browser.pages()).map((p: any) => p.evaluate(() => document.body.innerText.slice(-5000)).catch(() => 'unavailable')))
  await writeFile(new URL('./lib/member-failure.json', import.meta.url), JSON.stringify({ results, errors, error: String(error), pages }, null, 2))
  throw error
} finally { await browser.close() }
