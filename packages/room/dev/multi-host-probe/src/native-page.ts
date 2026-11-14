import type { Context } from '@deepseek-ai/cordis'
import type { IncomingMessage, ServerResponse } from 'node:http'

/** Loopback-only page carrier. The actual page, bundles and Remote dispatch stay native. */
export function installNativePage(ctx: Context, config: any, peers: Map<string, any>, sessionId: string, traces: object[]) {
  const prefix = '/native-page-probe'
  const cookieName = `native-page-probe-${config.id}`
  const shared = ctx.connection.createSharedFetchHandler('/api')
  const cookie = (req: IncomingMessage) => (req.headers.cookie ?? '').split(';').map(x => x.trim()).find(x => x.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1)
  const respond = async (res: ServerResponse, response: Response) => {
    res.writeHead(response.status, { 'content-type': response.headers.get('content-type') ?? 'application/octet-stream' })
    res.end(Buffer.from(await response.arrayBuffer()))
  }
  return ctx.webServer.register({ kind: 'prefix', path: prefix, handler: async (req, res) => {
    res.setHeader('cache-control', 'no-store')
    const url = new URL(req.url ?? '/', config.origin)
    if (req.headers.host !== new URL(config.origin).host || req.headers.origin && req.headers.origin !== new URL(config.origin).origin) { res.writeHead(403).end(); return }
    const ticket = url.searchParams.get('ticket')
    const admitted = peers.get(ticket ?? cookie(req) ?? '')
    if (!admitted || admitted.peer.signal?.aborted) { res.writeHead(401).end(); return }
    const { peer, actor } = admitted
    if (ticket) res.setHeader('set-cookie', `${cookieName}=${ticket}; Path=${prefix}/; HttpOnly; SameSite=Strict`)
    const abort = new AbortController()
    res.on('close', () => abort.abort())
    try {
      const path = url.pathname.slice(prefix.length)
      if (config.catalogMode && path === '/catalog' && req.method === 'GET') {
        const streamAbort = new AbortController()
        const stream = await ctx.typertGateway.wireStream.open('workspace/follow', { args: {} }, (async function* () {})(), peer, AbortSignal.any([abort.signal, streamAbort.signal]))
        let baseline: any
        try { for await (const frame of stream) { baseline = (frame as any).value; streamAbort.abort(); break } }
        finally { streamAbort.abort() }
        const response = await shared.fetch(new Request(new URL('/api/session/list', config.origin), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'client-request', rpcId: 'catalog', method: 'session/list', payload: { args: { _request: {} } } }) }), peer)
        const envelope = await response.json() as any
        if (!envelope.result?.ok || !baseline) throw Error('catalog unavailable')
        const allowed = (action: string, resource: any) => ctx.remoteAccess.decide({ principal: peer.principal, action: action as any, resources: [resource] }).kind === 'allow'
        const workspaceRows = baseline.items.map((w: any) => ({ ...w, canCreate: allowed('session/create', { kind: 'workspace', id: w.workspaceId }), canRename: allowed('workspace/rename', { kind: 'workspace', id: w.workspaceId }) }))
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ...baseline, workspaces: workspaceRows, items: envelope.result.value.items }))
        return
      }
      if (path === '/' && req.method === 'GET') {
        // Public resource API renders the opening access snapshot for this non-owner Peer.
        const response = await ctx.webServer.readResource(new Request(new URL('/', config.origin)), peer)
        if (!response.ok) { await respond(res, response); return }
        const meta = { actor: actor.name, host: config.id, sessionId, prefix, switchMode: config.switchMode, catalogMode: config.catalogMode, selectorMode: config.selectorMode, connectionsMode: config.connectionsMode }
        const boot = `window.__nativePageProbeMeta=${JSON.stringify(meta)};(${nativeCarrier.toString()})();`
        let html = await response.text()
        // Initial shell scripts are resources too; subsequent bundles use loadBundle below.
        html = html.replace(/\b(src|href)="((?:\.\/|\/)?(?:assets|plugins)\/[^\"]*)"/g, (_all, attr, value) => `${attr}="${prefix}/asset/${value.replace(/^(?:\.\/|\/)/, '')}"`)
        html = html.replace(/href="\.\/(manifest\.webmanifest|apple-touch-icon\.png|favicon(?:-dark)?\.svg)"/g, (_all, value) => `href="${prefix}/asset/${value}"`)
        html = html.replace('<head>', `<head><script>${boot}</script>`)
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(html)
        return
      }
      if (path.startsWith('/asset/') && req.method === 'GET') {
        const resourcePath = path.slice('/asset'.length) + url.search
        const request = new Request(new URL(resourcePath, config.origin))
        const response = resourcePath.startsWith('/plugins/')
          ? await (ctx.get('clientModules') as any).fetchBundle(request)
          : await ctx.webServer.readResource(request, peer)
        await respond(res, response); return
      }
      if (req.method !== 'POST') { res.writeHead(405).end(); return }
      let body = ''; for await (const chunk of req) { body += chunk; if (body.length > 256_000) throw new Error('body too large') }
      const value = JSON.parse(body)
      if (path === '/stream') {
        traces.push({ actor: actor.name, action: value.endpoint, host: config.id, nativePage: true })
        const stream = await ctx.typertGateway.wireStream.open(value.endpoint, value.payload, (async function* () {})(), peer, abort.signal)
        res.writeHead(200, { 'content-type': 'application/x-ndjson' })
        try { for await (const item of stream) { if (abort.signal.aborted) break; res.write(JSON.stringify({ value: item }) + '\n') } }
        catch (error) { if (!abort.signal.aborted) res.write(JSON.stringify({ failure: ctx.typertGateway.wireStream.failure(error) }) + '\n') }
        res.end(); return
      }
      if (path.startsWith('/api/') && value.method === path.slice(5)) {
        traces.push({ actor: actor.name, action: value.method, host: config.id, nativePage: true })
        // No owner fallback and no response synthesis: Gateway enforces the lab Peer policy.
        const response = await shared.fetch(new Request(new URL(path, config.origin), {
          method: 'POST', headers: { 'content-type': 'application/json' }, body, signal: abort.signal,
        }), peer)
        if (config.catalogMode && value.method === 'session/create') ctx.remoteAccess.invalidate()
        await respond(res, response); return
      }
      res.writeHead(404).end()
    } catch (error) {
      const failure = ctx.typertGateway.wireStream.failure(error)
      if (!res.headersSent) res.writeHead(failure.code === 'remote-access/denied' ? 403 : 400, { 'content-type': 'application/json' }).end(JSON.stringify({ failure }))
      else res.end()
    }
  } })
}

/** Serialized into the independent document before the official boot kernel runs. */
function nativeCarrier() {
  const win = window as any
  const { prefix } = win.__nativePageProbeMeta
  const lifetime = new AbortController()
  win.__nativePageClose = () => lifetime.abort()
  window.addEventListener('pagehide', win.__nativePageClose, { once: true })
  // A restored document cannot reuse its aborted connection lifetime.
  window.addEventListener('pageshow', event => { if (event.persisted) location.reload() })
  history.replaceState(null, '', prefix + '/' + location.hash)
  const asset = (value: string) => prefix + '/asset' + new URL(value, location.origin).pathname + new URL(value, location.origin).search
  win.__DSH_TRANSPORT__ = {
    fetch: (input: string, init: RequestInit) => fetch(`${prefix}/${input.replace(/^\//, '')}`, { ...init, signal: init.signal ? AbortSignal.any([init.signal, lifetime.signal]) : lifetime.signal }),
    resolveAsset: asset,
    loadBundle: (url: string) => new Promise<void>((resolve, reject) => {
      const script = document.createElement('script'); script.src = asset(url)
      script.onload = () => resolve(); script.onerror = () => reject(new Error('native-page bundle failed'))
      document.head.append(script)
    }),
    openStream: async function* (endpoint: string, payload: unknown, signal: AbortSignal) {
      const response = await fetch(`${prefix}/stream`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endpoint, payload }), signal: AbortSignal.any([signal, lifetime.signal]) })
      const fail = (failure: any) => Object.assign(new Error(failure.message ?? failure.code ?? 'stream failed'), { dshRemoteStreamFailure: failure })
      if (!response.ok) throw fail((await response.json()).failure)
      const reader = response.body!.getReader(), decoder = new TextDecoder(); let pending = ''
      try {
        for (;;) {
          const part = await reader.read(); if (part.done) break
          pending += decoder.decode(part.value, { stream: true }); let end: number
          while ((end = pending.indexOf('\n')) >= 0) {
            const row = JSON.parse(pending.slice(0, end)); pending = pending.slice(end + 1)
            if (row.failure) throw fail(row.failure)
            yield row.value
          }
        }
      } finally { await reader.cancel().catch(() => {}); reader.releaseLock() }
    },
  }
}
