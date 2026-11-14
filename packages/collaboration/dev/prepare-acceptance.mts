/** Keep the isolated first acceptance entry usable after the automated checks. */
import { readFile, writeFile } from 'node:fs/promises'
const runtime = async (name: string) => JSON.parse(await readFile(new URL(`../lib/${name}/runtime.json`, import.meta.url), 'utf8'))
const entry = await runtime('development'), target = await runtime('development-target')
const login = await fetch(entry.url, { redirect: 'manual' })
const cookie = login.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
const call = async (path: string, body: object) => {
  const response = await fetch(new URL(path, entry.url), { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const result = await response.json()
  if (!response.ok || !result.ok) throw Error('Acceptance preparation failed')
  return result.value
}
let state = await call('/api/collaboration.registry', { method: 'state' })
const update = async (patch: object) => { state = await call('/api/collaboration.registry', { method: 'update', payload: { ...patch, revision: state.revision } }) }
for (const machine of state.machines) if (new URL(machine.address).hostname === 'acceptance.example.test') await update({ action: 'remove', id: machine.id })
await update({ action: 'rename', id: state.entry.id, name: '本机入口 · 验收' })
const machine = state.machines.find((m: any) => new URL(m.address).origin === new URL(target.url).origin)
if (!machine) throw Error('Run the journey preparation first')
await update({ action: 'rename', id: machine.id, name: '云端开发机 · 验收' })
await call('/api/collaboration.access', { method: 'authorize', id: machine.id, loginUrl: target.url })
const conversation = JSON.parse(await readFile(new URL('../lib/development/conversation-results.json', import.meta.url), 'utf8'))
for (const current of [entry, target]) {
  const response = await fetch(current.url, { redirect: 'manual' })
  const nativeCookie = response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
  const rpc = async (method: string, args: object) => {
    const response = await fetch(new URL('/api/' + method, current.url), { method: 'POST', headers: { cookie: nativeCookie, 'content-type': 'application/json' }, body: JSON.stringify({ type: 'client-request', rpcId: crypto.randomUUID(), method, payload: { args } }) })
    const result = (await response.json()).result
    if (!result.ok) throw Error(method + ': ' + result.error?.code)
    return result.value
  }
  await rpc('settings/update', { ns: 'agent-preset-registry', patch: { selectedDefault: 'collaboration-acceptance' } })
  if (current === target) await rpc('session/rename', { request: { sessionId: conversation.sessionId, title: '验收示例：普通会话升级 Room' } })
}
// A private launcher survives copy/paste and does not expose credentials in tracked docs.
const escaped = entry.url.replaceAll('&', '&amp;').replaceAll('"', '&quot;')
await writeFile(new URL('../lib/development/open.html', import.meta.url), `<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>开发机连接验收</title><p><a href="${escaped}">打开开发机连接验收入口</a></p>`, { mode: 0o600 })
console.log('Acceptance ready: entry 4296, target 4297; private launch link in lib/development/open.html')
