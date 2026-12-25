/** Private loopback launcher. Each click exchanges the actor's saved connection for a fresh member handoff. */
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { readFile, writeFile } from 'node:fs/promises'
import { emptyGrant } from '../src/access/permissions.ts'
import { seedGame } from './seed-game.mts'

const root = new URL('./lib/canvas-demo/', import.meta.url)
const { processes } = JSON.parse(await readFile(new URL('runtime.json', root), 'utf8'))
const target = processes.target
assert.equal(target.origin, 'http://127.0.0.1:5098')
async function post(host: typeof target, path: string, body: object) {
  const response = await fetch(host.origin + '/api/' + path, {
    method: 'POST', headers: { cookie: host.cookie, 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
  const json = await response.json()
  const result = json.result ?? json
  assert.equal(result.ok, true, path + ' ' + JSON.stringify(result.error ?? {}))
  return result.value
}
const rpc = (method: string, args: object) => post(target, method, { type: 'client-request', rpcId: crypto.randomUUID(), method, payload: { args } })
async function setup() {
  const shared = await seedGame(target.home, rpc, '捕捉流星')
  const { sessionId, workspaceId } = shared
  await rpc('workspace/rename', { request: { workspaceId, title: '游戏设计室' } })
  await rpc('session/rename', { request: { sessionId, title: '流星试玩会' } })
  await rpc('workspace/pinSession', { request: { sessionId } })
  const board = await rpc('canvas/createCanvas', { sessionId, request: { title: '捕捉流星 · 试玩笔记' } })
  assert.ok(board.ok)
  const canvasId = board.board.id
  for (const [kind, text] of [
    ['fragment', '第一轮试玩：流星经过光圈时按空格。'],
    ['question', '下一轮想试什么？可以在这张卡上记下你的想法。'],
  ]) assert.ok((await rpc('canvas/putCard', { sessionId, request: { canvasId, kind, text } })).ok)
  assert.ok((await rpc('canvas/bindCanvas', { sessionId, request: { canvasId } })).ok)
  const privateBoard = await rpc('canvas/createCanvas', { sessionId, request: { title: '我的私人草稿' } })
  assert.ok(privateBoard.ok)
  const context = await rpc('collaborationMembers/context', {})
  assert.ok(context.sharedCanvas && context.workspaceGames)
  let state = await rpc('collaborationMembers/state', {})
  const update = async (patch: object) => { state = await rpc('collaborationMembers/update', { request: { revision: state.revision, ...patch } }) }
  await update({ action: 'enable', enabled: true })
  const connections: Record<string, string> = {}
  for (const actor of ['alice', 'bob']) {
    const who = context.accounts.find((a: any) => a.account.subjectId === actor)
    await update({ action: 'put', ...who, expiresAt: null, grant: { ...emptyGrant(),
      ...(actor === 'bob' ? { memberWorkspaces: [workspaceId] } : { sharedSessions: [sessionId] }) } })
    const member = state.members.find((m: any) => m.account.subjectId === actor)
    const entry = processes[actor]
    const registry = await post(entry, 'collaboration.registry', { method: 'state' })
    const address = context.origin + '/?collaborationHost=' + context.host.id + '&member=' + member.id
    const existing = registry.machines.find((m: any) => m.address === address)
    const joined = existing ?? (await post(entry, 'collaboration.participant', { method: 'join', revision: registry.revision, address, name: '游戏设计室' })).machines.find((m: any) => m.address === address)
    assert.ok(joined)
    connections[actor] = joined.id
  }
  return { connections, canvasId, privateCanvasId: privateBoard.board.id, sessionId, workspaceId }
}
const fixtureFile = new URL('demo.json', root)
let fixture
try { fixture = JSON.parse(await readFile(fixtureFile, 'utf8')) } catch (e: any) {
  if (e.code !== 'ENOENT') throw e
  fixture = await setup()
  await writeFile(fixtureFile, JSON.stringify(fixture), { mode: 0o600 })
}
const origin = 'http://127.0.0.1:5099'
// A separate private owner bookmark keeps member links suitable for sharing locally.
async function bookmark(file: string, prefix: string): Promise<string> {
  const location = new URL(file, root)
  try {
    const previous = new URL(JSON.parse(await readFile(location, 'utf8')).url)
    if (previous.origin === origin && previous.pathname.startsWith(prefix) && /^[A-Za-z0-9_-]{32}$/.test(previous.pathname.slice(prefix.length))) return previous.pathname
  } catch (e: any) { if (e.code !== 'ENOENT') throw e }
  const pathname = prefix + randomBytes(24).toString('base64url')
  await writeFile(location, JSON.stringify({ url: origin + pathname }), { mode: 0o600 })
  return pathname
}
const path = await bookmark('guide.json', '/demo/')
const ownerPath = await bookmark('owner-guide.json', '/owner/')
const page = `<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>游戏设计室 · 协作体验</title>
<style>:root{color-scheme:dark;font:16px/1.6 system-ui;color:#e3ecf6;background:#131b28}main{max-width:720px;margin:12vh auto;padding:24px}h1{font-size:2.4rem;letter-spacing:-.04em}p{color:#c2cddb}.roles{display:flex;gap:16px;flex-wrap:wrap}.roles a{flex:1;min-width:180px;padding:20px;background:#203347;color:#eef7ff;border-radius:12px;text-decoration:none}.roles a:hover,.roles a:focus{outline:2px solid #80dbc5}small{display:block;color:#bddcd8}li{margin:.7em 0}</style>
<main><h1>游戏设计室</h1><p>在两个标签页里打开同一场试玩会。</p><div class="roles">
<a href="${path}/alice" target="_blank" rel="noreferrer"><b>以 Alice 身份进入 ↗</b><small>看画布、试玩游戏</small></a>
<a href="${path}/bob" target="_blank" rel="noreferrer"><b>以 Bob 身份进入 ↗</b><small>改文字卡片、调游戏速度</small></a></div>
<ol><li>Alice 点击「打开共享会话」。Bob 展开「游戏设计室」进入「流星试玩会」。首次初始化时，工作区的「新建会话」会打开已有的空白会话。</li><li>打开右侧栏，选择「画布」。在 Bob 页点开一张文字卡片，选择「编辑」并保存，再看 Alice 页。</li><li>从右侧工具切到「游戏开发」，点击「开始试玩」。用 Bob 调整速度，Alice 的游戏也会更新。</li></ol></main></html>`
const server = createServer(async (req, res) => {
  const headers = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY' }
  if (req.method !== 'GET' || req.headers.host !== '127.0.0.1:5099') { res.writeHead(404, headers).end(); return }
  if (req.url === path) { res.writeHead(200, { ...headers, 'content-type': 'text/html; charset=utf-8' }).end(page); return }
  if (req.url === ownerPath + '/invitations') {
    try {
      const sessions = JSON.parse(await readFile(new URL('guest-sessions.json', root), 'utf8'))
      const links = JSON.parse(await readFile(new URL('guest-invites.json', root), 'utf8'))
      const fields = sessions.map((s: { id: string; room: boolean }) => {
        const url = new URL(links[s.id])
        assert.equal(url.origin, 'http://127.0.0.1:5098')
        assert.match(url.pathname, /^\/collaboration\/once\/[\w-]+\/[\w-]+$/)
        return '<label>' + (s.room ? 'Room · 设计讨论' : '普通对话 · 试玩交流') + '<input readonly onclick="this.select()" value="' + url.origin + url.pathname + '"></label>'
      }).join('')
      res.writeHead(200, { ...headers, 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>加入会话</title><style>:root{color-scheme:light dark}body{font:16px/1.65 system-ui;max-width:38rem;margin:8vh auto;padding:1.5rem}label,input{display:block}label{margin:1.5rem 0;font-weight:600}input{width:100%;box-sizing:border-box;padding:.7rem}a{margin-right:1rem}</style><h1>加入会话</h1><p>复制一条邀请，在 Bob 宿主的「插件 → 开发机连接 → 接受协作邀请」粘贴，填名字后点「加入」。</p>${fields}<a href="${ownerPath}/bob" target="_blank" rel="noreferrer">打开 Bob 的本地宿主</a><a href="${ownerPath}" target="_blank" rel="noreferrer">打开分享方宿主</a><p>每条链接限一人使用。需要再次邀请时，在分享方的「邀请其他人 → 会话分享」生成新链接。</p></html>`)
    } catch { res.writeHead(503, headers).end('体验邀请尚未准备好。') }
    return
  }
  if (req.url === ownerPath || req.url === ownerPath + '/bob') {
    try {
      const { processes } = JSON.parse(await readFile(new URL('runtime.json', root), 'utf8'))
      const bob = req.url.endsWith('/bob')
      const targetUrl = new URL(bob ? processes.bob.url : processes.target.url)
      assert.equal(targetUrl.origin, bob ? 'http://127.0.0.1:5097' : 'http://127.0.0.1:5098')
      res.writeHead(303, { ...headers, location: targetUrl.href }).end()
    } catch { res.writeHead(503, headers).end() }
    return
  }
  const actor = ['alice', 'bob'].find(role => req.url === path + '/' + role)
  if (!actor) { res.writeHead(404, headers).end(); return }
  try {
    const runtime = JSON.parse(await readFile(new URL('runtime.json', root), 'utf8'))
    const entry = runtime.processes[actor]
    const r = await fetch(entry.origin + '/api/collaboration.open?id=' + encodeURIComponent(fixture.connections[actor]), {
      headers: { cookie: entry.cookie }, redirect: 'manual',
    })
    const location = new URL(r.headers.get('location')!)
    assert.ok(r.status === 303 && location.hostname === 'machine-' + fixture.connections[actor] + '.localhost' && location.protocol === 'http:' && !!location.port && location.port !== String(entry.port) && location.pathname === '/collaboration/view/')
    res.writeHead(303, { ...headers, location: location.href }).end()
  } catch { res.writeHead(503, { ...headers, 'content-type': 'text/plain; charset=utf-8' }).end('协作入口暂不可用，请检查本机实例与授权。') }
})
server.listen(5099, '127.0.0.1', async () => {
  console.log('Private Canvas demo ready on 5099')
})
