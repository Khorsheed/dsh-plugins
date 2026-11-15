/** Private loopback handoff page; establishes an HTTP site before Strict-cookie login. */
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { readFile, writeFile, mkdir } from 'node:fs/promises'

export async function startAcceptanceEntry(port = 4699) {
  const root = new URL('./lib/', import.meta.url)
  await mkdir(root, { recursive: true })
  const path = '/acceptance/' + randomBytes(32).toString('base64url')
  const origin = `http://127.0.0.1:${port}`
  const server = createServer(async (req, res) => {
    const headers = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY', 'content-type': 'text/html; charset=utf-8' }
    if (req.method !== 'GET' || req.headers.host !== `127.0.0.1:${port}` || req.url !== path
      || req.headers.origin && req.headers.origin !== origin) { res.writeHead(404, headers).end(); return }
    try { res.writeHead(200, headers).end(await readFile(new URL('acceptance-content.html', root))) }
    catch { res.writeHead(503, headers).end('验收入口正在准备，请稍后刷新。') }
  })
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve) })
  const url = origin + path
  // This file is private and ignored. No owner token is served at a public fixed route.
  await writeFile(new URL('acceptance.html', root), `<!doctype html><meta charset="utf-8"><title>打开多人协作验收</title><meta name="referrer" content="no-referrer"><p><a href="${url}">打开多人协作验收入口</a></p><script>location.replace(${JSON.stringify(url)})</script>`, { mode: 0o600 })
  return { url, close: () => server.close() }
}
