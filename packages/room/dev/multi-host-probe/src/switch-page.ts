import type { Context } from '@deepseek-ai/cordis'

/** Local-owner-only, loopback lab relay; not a production sharing authority. */
export function installSwitchPage(ctx: Context, config: any) {
  return ctx.webServer.register({ kind: 'prefix', path: '/native-switch', handler: async (req, res) => {
    const admitted = ctx.connection.admit(req)
    if ('rejection' in admitted) { res.writeHead(401).end('Open the local owner login first.'); return }
    if (req.headers.origin && req.headers.origin !== new URL(config.origin).origin) { res.writeHead(403).end(); return }
    const url = new URL(req.url ?? '/', config.origin)
    const match = /^\/native-switch\/(local|cloud)(\/.*)$/.exec(url.pathname)
    if (!match) { res.writeHead(404).end(); return }
    const host = config.hosts.find((h: any) => h.id === match[1])
    const actor = host.actors.find((a: any) => a.name === (host.id === 'local' ? 'Alice' : 'Bob'))
    const destination = new URL('native-page-probe' + match[2], host.origin)
    destination.search = url.search
    const abort = new AbortController(); res.once('close', () => abort.abort())
    try {
      let body = ''; if (req.method === 'POST') for await (const part of req) { body += part; if (body.length > 256_000) throw Error('body too large') }
      const response = await fetch(destination, { method: req.method, headers: { 'content-type': req.headers['content-type'] ?? 'application/json', cookie: `native-page-probe-${host.id}=${actor.token}` }, ...(req.method === 'POST' ? { body } : {}), signal: abort.signal })
      const type = response.headers.get('content-type') ?? 'application/octet-stream'
      res.writeHead(response.status, { 'content-type': type, 'cache-control': 'no-store' })
      if (type.includes('text/html') && match[2] === '/') {
        res.end((await response.text()).replaceAll('/native-page-probe', `/native-switch/${host.id}`)); return
      }
      if (!response.body) { res.end(); return }
      for await (const chunk of response.body as any) {
        res.write(Buffer.from(chunk))
      }
      res.end()
    } catch { if (!res.headersSent) res.writeHead(502); res.end() }
  } })
}
