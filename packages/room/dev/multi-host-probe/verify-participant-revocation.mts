/** Run last: this deliberately revokes Alice in the isolated participant fixture. */
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
const require = createRequire(new URL('../../../game/package.json', import.meta.url))
const runtime = JSON.parse(await readFile(new URL('./lib/participants-runtime.json', import.meta.url), 'utf8'))
assert.equal(runtime.participantsMode, true)
const cloud = runtime.hosts.find((host: any) => host.id === 'cloud')
const actor = (name: string) => cloud.actors.find((entry: any) => entry.name === name)
const read = async (name: string) => fetch(new URL('multi-host-probe/agent-state', cloud.origin), { headers: { authorization: `Bearer ${actor(name).token}` } })
const before = await (await read('Bob')).json()
const child = before.childSessionId
assert.ok(child)
const browser = await require('puppeteer-core').launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
const results: string[] = []
const pass = (text: string) => { results.push(text); console.log('PASS', text) }
const open = async (name: string) => {
  const context = await browser.createBrowserContext(), page = await context.newPage()
  await page.goto(`http://cloud-${name.toLowerCase()}.localhost:${new URL(runtime.hosts[0].origin).port}/native-switch/cloud/?access=${actor(name).token}#session=${child}`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('textarea[placeholder="给成员发消息，继续同一会话…"]')
  return page
}
const call = (page: any, method: string, args: unknown[]) => page.evaluate(async ({ method, args }: any) => {
  // Dynamic calls do not receive the generated client's compile-time optional-argument padding.
  if (method === 'controlMemberInbox') args.length = 5
  return (globalThis as any).__nativePageProbe.ctx.get('remote:localAgentGateway')[method](...args)
}, { method, args })
const key = `revocation-${Date.now()}`
try {
  const alice = await open('Alice'), bob = await open('Bob')
  assert.equal((await call(alice, 'controlMemberInbox', [child, 'pause'])).value?.ok, true)
  assert.equal((await call(alice, 'promptMember', [child, 'Do not change files. Reply with REVOKED_INPUT_MUST_NOT_EXECUTE.', key])).value?.ok, true)
  const queued = (await call(bob, 'memberInbox', [child])).value.messages.find((entry: any) => entry.key === key)
  assert.equal(queued.status, 'queued')
  assert.equal(JSON.parse(queued.authority.principal).actor, 'Alice')
  pass('native child input is queued with Alice authority, visible to Bob')
  const owner = await (await browser.createBrowserContext()).newPage()
  await owner.goto(runtime.processes.cloud.url, { waitUntil: 'domcontentloaded' })
  const revoked = await owner.evaluate(async () => (await fetch('/multi-host-probe/revoke', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Alice' }) })).status)
  assert.equal(revoked, 200)
  assert.equal((await read('Alice')).status, 401)
  const denied = await alice.evaluate(async () => (await fetch('/native-switch/cloud/stream', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endpoint: 'session/follow', payload: { args: { request: { address: { kind: 'session', sessionId: location.hash.slice('#session='.length) }, activate: true } } } }) })).status)
  assert.ok([401, 403].includes(denied), `revoked stream status ${denied}`)
  pass('revoked Alice cannot reconnect to the native Session or use her fixture credential')
  assert.equal((await call(bob, 'controlMemberInbox', [child, 'resume'])).value?.ok, true)
  let row: any
  for (let attempt = 0; attempt < 100; attempt++) {
    row = (await call(bob, 'memberInbox', [child])).value.messages.find((entry: any) => entry.key === key)
    if (row.status === 'failed') break
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  assert.equal(row.status, 'failed')
  assert.match(JSON.stringify(row), /revoked|unavailable/)
  const after = await (await read('Bob')).json()
  assert.equal(after.childAuthors.length, before.childAuthors.length)
  assert.equal(after.toolEvents.length, before.toolEvents.length)
  assert.equal(after.files['index.html'], before.files['index.html'])
  pass('releasing the queue rejects revoked work before Kimi admission; no prompt, tool or project change')
  assert.equal((await call(bob, 'memberOf', [child])).ok, true)
  pass('Bob retains access after another participant is revoked')
  await writeFile(new URL('./lib/participant-revocation-results.json', import.meta.url), JSON.stringify({ results, rejectedStatus: row.status }, null, 2))
} finally { await browser.close() }
