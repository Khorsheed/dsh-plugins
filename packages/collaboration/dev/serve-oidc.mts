/** Real local OpenID Connect sign-in against Dex. Only member routes are forwarded to DSH. */
import { randomBytes, randomUUID } from 'node:crypto'
import { spawn, execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer, request } from 'node:http'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const root = fileURLToPath(new URL('./lib/oidc-acceptance/', import.meta.url))
await mkdir(root, { recursive: true, mode: 0o700 })
const loginFile = join(root, 'test-accounts.json')
let accounts: { email: string; name: string; password: string; userID: string }[]
try { accounts = JSON.parse(await readFile(loginFile, 'utf8')) } catch (e: any) {
  if (e.code !== 'ENOENT') throw e
  accounts = ['Alice', 'Bob'].map(name => ({ email: name.toLowerCase() + '@example.test', name, password: randomBytes(16).toString('base64url'), userID: randomUUID() }))
  await writeFile(loginFile, JSON.stringify(accounts, null, 2), { mode: 0o600, flag: 'wx' })
}
const staticPasswords = accounts.map(a => ({ email: a.email, username: a.name, userID: a.userID,
  hash: execFileSync('htpasswd', ['-niBC', '12', 'user'], { input: a.password + '\n', encoding: 'utf8' }).trim().slice(5) }))
const config = join(root, 'dex.json')
await writeFile(config, JSON.stringify({ issuer: 'http://127.0.0.1:5200/dex', web: { http: '127.0.0.1:5200' }, storage: { type: 'memory' },
  oauth2: { skipApprovalScreen: true }, enablePasswordDB: true, staticPasswords,
  staticClients: [{ id: 'dsh-collaboration', name: 'DSH 协作', public: true, redirectURIs: ['http://localhost:5199/collaboration/login/callback'] }],
}), { mode: 0o600 })
const memberOrigin = 'localhost:5199'
const server = createServer((req, res) => {
  const url = new URL(req.url!, 'http://' + memberOrigin)
  if (req.headers.host !== memberOrigin || !/^\/collaboration\/(?:join\/|login(?:\/|$)|host\/)/.test(url.pathname) || req.url !== url.pathname + url.search) { res.writeHead(404).end(); return }
  const proxy = request({ hostname: '127.0.0.1', port: 5198, path: req.url, method: req.method, headers: req.headers }, reply => {
    res.writeHead(reply.statusCode!, reply.headers); reply.pipe(res)
  })
  proxy.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end() })
  res.on('close', () => proxy.destroy()); req.pipe(proxy)
})
server.on('upgrade', (req, socket, head) => {
  if (req.headers.host !== memberOrigin || req.url !== '/collaboration/host/api/remote.mux') { socket.destroy(); return }
  const outgoing = request({ hostname: '127.0.0.1', port: 5198, path: req.url, headers: req.headers })
  outgoing.on('error', () => socket.destroy()); outgoing.on('response', r => { r.resume(); socket.destroy() })
  outgoing.on('upgrade', (reply, upstream, extra) => {
    socket.write('HTTP/1.1 101 Switching Protocols\r\n' + Object.entries(reply.headers).map(([k,v]) => k + ': ' + v).join('\r\n') + '\r\n\r\n')
    if (head.length) upstream.write(head)
    if (extra.length) socket.write(extra)
    socket.on('error', () => upstream.destroy()); upstream.on('error', () => socket.destroy())
    socket.once('close', () => upstream.destroy()); upstream.once('close', () => socket.destroy())
    socket.pipe(upstream).pipe(socket)
  })
  outgoing.end()
})
server.listen(5199, '127.0.0.1')
const guideFile = join(root, 'guide.json')
let guide: string
try { guide = JSON.parse(await readFile(guideFile, 'utf8')).url } catch (e: any) {
  if (e.code !== 'ENOENT') throw e
  guide = 'http://127.0.0.1:5201/try/' + randomBytes(24).toString('base64url')
  await writeFile(guideFile, JSON.stringify({ url: guide }), { mode: 0o600, flag: 'wx' })
}
const privatePath = new URL(guide).pathname
const guideServer = createServer(async (req, res) => {
  res.setHeader('cache-control', 'no-store'); res.setHeader('referrer-policy', 'no-referrer'); res.setHeader('x-frame-options', 'DENY')
  if (req.method !== 'GET' || req.headers.host !== '127.0.0.1:5201' || ![privatePath, privatePath + '/owner', privatePath + '/bob'].includes(req.url ?? '')) { res.writeHead(404).end(); return }
  try {
    if (req.url !== privatePath) {
      const { processes } = JSON.parse(await readFile(join(root, 'runtime.json'), 'utf8'))
      const bob = req.url === privatePath + '/bob'
      const owner = new URL(bob ? processes.bob.url : processes.target.url)
      if (owner.origin !== (bob ? 'http://127.0.0.1:5197' : 'http://127.0.0.1:5198')) throw Error('unexpected target')
      res.writeHead(303, { location: owner.href }).end(); return
    }
    const info = JSON.parse(await readFile(join(root, 'try-invite.json'), 'utf8'))
    const invitation = new URL(info.url)
    if (invitation.origin !== 'http://localhost:5199' || !/^\/collaboration\/join\/[\w/-]+$/.test(invitation.pathname)) throw Error('unexpected invite')
    const esc = (v: string) => v.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
    const logins = accounts.map(a => '<p>' + esc(a.name) + ' · <code>' + esc(a.email) + '</code><br>密码 · <code>' + esc(a.password) + '</code></p>').join('')
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>本机协作邀请验收</title><style>body{font:16px/1.65 system-ui;color-scheme:light dark;max-width:40rem;margin:9vh auto;padding:1.5rem}a{display:inline-block;margin-right:1.2rem}summary{cursor:pointer}code{user-select:all}</style><main><h1>工作区邀请</h1><p>打开成员邀请，用 Alice 登录并申请加入。再到宿主的「插件 → 开发机连接 → 邀请其他人」选择「账号邀请验收」，确认 Alice。回到申请页刷新即可进入。</p><p><a href="${esc(invitation.href)}" target="_blank" rel="noreferrer">打开成员邀请</a><a href="${privatePath}/owner" target="_blank" rel="noreferrer">打开宿主</a></p><h2>在 Bob 的本地宿主保存会话</h2><p>复制下方邀请，在 Bob 的「插件 → 开发机连接 → 接受协作邀请」中粘贴。点开保存的入口后，用 Bob 的测试账号登录。</p><p><code style="overflow-wrap:anywhere">${esc(info.namedLink + '#title=' + encodeURIComponent('账号邀请验收'))}</code></p><a href="${privatePath}/bob" target="_blank" rel="noreferrer">打开 Bob 的本地宿主</a><details><summary>本机测试账号和密码</summary>${logins}</details></main></html>`)
  } catch { res.writeHead(503).end('本机验收入口正在准备中。') }
})
guideServer.listen(5201, '127.0.0.1')
const dex = spawn(process.env.DEX_BIN ?? 'dex', ['serve', config], { stdio: ['ignore', 'ignore', 'inherit'] })
dex.on('error', () => { console.error('Dex could not start. Set DEX_BIN to the dexidp/dex server executable.'); server.close(); guideServer.close(); process.exitCode = 1 })
const stop = () => { server.close(); guideServer.close(); dex.kill('SIGTERM') }
process.once('SIGTERM', stop); process.once('SIGINT', stop)
dex.once('exit', code => { server.close(); guideServer.close(); process.exitCode = code ?? 0 })
