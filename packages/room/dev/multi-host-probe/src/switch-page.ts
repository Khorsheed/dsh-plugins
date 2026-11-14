import type { Context } from '@deepseek-ai/cordis'

/** Loopback-only origin-isolation probe. Fixture admission is not release authentication. */
export function installSwitchPage(ctx: Context, config: any) {
  const port = new URL(config.origin).port
  const destinations = config.hosts.flatMap((host: any) => host.actors.map((actor: any) => ({
    host: host.id, actor: actor.name, token: actor.token,
    origin: `http://${host.id}-${actor.name.toLowerCase()}.localhost:${port}`,
  })))
  const defaults = (host: string) => destinations.find((d: any) => d.host === host && d.actor === (host === 'local' ? 'Alice' : 'Bob'))
  const cookieName = config.localOnlyMode ? 'local-only-probe-admission' : config.connectionsMode ? 'connections-probe-admission' : 'native-switch-admission'
  return ctx.webServer.register({ kind: 'prefix', path: '/native-switch', handler: async (req, res) => {
    const authority = req.headers.host
    const scope = destinations.find((d: any) => new URL(d.origin).host === authority)
    const url = new URL(req.url ?? '/', scope?.origin ?? config.origin)
    const match = /^\/native-switch\/(local|cloud)(\/.*)$/.exec(url.pathname)
    if (!match) { res.writeHead(404).end(); return }
    if (!scope) {
      if (authority !== new URL(config.origin).host || 'rejection' in ctx.connection.admit(req)) { res.writeHead(401).end('Open the local owner login first.'); return }
      if (req.method !== 'GET' || match[2] !== '/') { res.writeHead(400).end(); return }
      const target = defaults(match[1])
      res.writeHead(302, { location: `${target.origin}/native-switch/${target.host}/?access=${target.token}`, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }).end(); return
    }
    const cookie = (req.headers.cookie ?? '').split(';').map(v => v.trim()).find(v => v.startsWith(cookieName + '='))?.slice(cookieName.length + 1)
    const ticket = url.searchParams.get('access')
    if ((ticket ?? cookie) !== scope.token || req.headers.origin && req.headers.origin !== scope.origin) { res.writeHead(403).end(); return }
    if (ticket) res.setHeader('set-cookie', `${cookieName}=${scope.token}; Path=/native-switch/; HttpOnly; SameSite=Strict`)
    // A page and its writes belong to exactly one destination. Only the two
    // explicitly granted lab catalogs can be read across that boundary.
    const catalogRead = req.method === 'POST' && ['/api/session/list', ...(config.catalogMode ? ['/api/session/search'] : [])].includes(match[2])
      || config.catalogMode && req.method === 'GET' && match[2] === '/catalog'
    if (match[1] !== scope.host && !catalogRead) { res.writeHead(403).end(); return }
    const identity = match[1] === scope.host ? scope : defaults(match[1])
    const host = config.hosts.find((h: any) => h.id === match[1])
    const destination = new URL('native-page-probe' + match[2], host.origin)
    // Preserve raw bundle queries. Only page admission has a disposable query.
    if (!ticket) destination.search = url.search
    const abort = new AbortController(); res.once('close', () => abort.abort())
    try {
      let body = ''; if (req.method === 'POST') for await (const part of req) { body += part; if (body.length > 256_000) throw Error('body too large') }
      const response = await fetch(destination, { method: req.method, headers: { 'content-type': req.headers['content-type'] ?? 'application/json', cookie: `native-page-probe-${host.id}=${identity.token}` }, ...(req.method === 'POST' ? { body } : {}), signal: abort.signal })
      const type = response.headers.get('content-type') ?? 'application/octet-stream'
      res.writeHead(response.status, { 'content-type': type, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
      if (type.includes('text/html') && match[2] === '/') {
        const links = destinations.map((d: any) => ({ host: d.host, actor: d.actor, href: `${d.origin}/native-switch/${d.host}/?access=${d.token}` }))
        const html = (await response.text()).replaceAll('/native-page-probe', `/native-switch/${host.id}`)
          .replace(/window\.__nativePageProbeMeta=([^;]+);/, (_all, json) => `window.__nativePageProbeMeta=${JSON.stringify({ ...JSON.parse(json), actor: scope.actor, destinations: links, isolatedOrigin: true })};`)
        res.end(html); return
      }
      if (!response.body) { res.end(); return }
      for await (const chunk of response.body as any) res.write(Buffer.from(chunk))
      res.end()
    } catch { if (!res.headersSent) res.writeHead(502); res.end() }
  } })
}
