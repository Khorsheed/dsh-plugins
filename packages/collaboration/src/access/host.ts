import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { browserTransport } from '../page-carrier.ts'
import { guestRoute, guestAccount } from './guest.ts'
import { handleJoin } from './join.ts'
import { accountId, type Applicant } from './members.ts'
import type { MachineRegistry } from '../registry.ts'
import type { CollaborationMembers } from './service.ts'
import { workspacePreview, isWorkspacePreview } from './workspace-preview.ts'
import { MemberStreams } from './stream.ts'

export const HOST_PREFIX = '/collaboration/host'
/** Supplied by a deployment's account integration. Production ships no hostname/header-based identity fallback. */
export interface VerifiedAccount extends Applicant { sessionKey?: string; expiresAt?: number; signal?: AbortSignal }
export interface AdmissionProvider {
  label: string
  publicOrigin: string
  browserLogin?: boolean
  authenticate(request: Request): Promise<VerifiedAccount | undefined>
  accounts?(): Promise<{ account: Applicant; name: string }[]>
}
export function installMemberHost(ctx: any, registry: MachineRegistry): void {
  ctx.inject(['webServer', 'connection', 'typertGateway', 'collaborationMembers'], (scope: any) => {
    if (!scope.webServer?.readResource || !scope.connection?.createSharedFetchHandler || !scope.typertGateway?.wireStream) return
    const members: CollaborationMembers = scope.get('collaborationMembers')
    const shared = scope.connection.createSharedFetchHandler('/api')
    const mux = new MemberStreams(scope.typertGateway.wireStream)
    // RPC event replies and WebSocket events must share the same verified Peer.
    // Accounts never share a Peer; grant changes dispose it before re-admission.
    const admitted = new Map<string, { peer: ReturnType<CollaborationMembers['admitVerifiedAccount']>; timer: ReturnType<typeof setTimeout> }>()
    scope.effect(() => () => { for (const { peer, timer } of admitted.values()) { clearTimeout(timer); void peer.dispose() }; admitted.clear() })
    const authenticatedAccount = async (req: IncomingMessage): Promise<VerifiedAccount | undefined> => {
      await members.ready
      const provider: AdmissionProvider | undefined = scope.get('collaborationAdmission')
      if (req.headers.authorization?.startsWith('DSH-Guest ')) return guestAccount(req, members.store)
      if (!provider) return
      const headers = new Headers()
      for (const [key, value] of Object.entries(req.headers)) if (typeof value === 'string') headers.set(key, value)
      return provider.authenticate(new Request(new URL(req.url!, provider.publicOrigin), { method: req.method!, headers }))
    }
    const admit = async (req: IncomingMessage) => {
      const account = await authenticatedAccount(req)
      if (!account) return
      const id = account.sessionKey ?? accountId(account), existing = admitted.get(id)
      // Recheck persisted authorization even when reusing the event carrier.
      members.store.principalForVerifiedAccount(account)
      if (existing && !existing.peer.signal.aborted) return existing.peer
      if (existing) clearTimeout(existing.timer)
      const peer = members.admitVerifiedAccount(account)
      const timer = setTimeout(() => { admitted.delete(id); void peer.dispose() }, Math.min(8 * 3600_000, account.expiresAt === undefined ? Infinity : Math.max(0, account.expiresAt - Date.now()))); timer.unref()
      if (account.signal) {
        const close = () => { void peer.dispose() }
        account.signal.addEventListener('abort', close, { once: true })
        peer.signal.addEventListener('abort', () => account.signal?.removeEventListener('abort', close), { once: true })
      }
      admitted.set(id, { peer, timer })
      return peer
    }
    for (const path of ['/collaboration/once', '/collaboration/membership']) {
      scope.effect(() => scope.webServer.register({ kind: 'prefix', path, handler: async (req: IncomingMessage, res: ServerResponse) => {
        try { await members.ready; await guestRoute(req, res, (await registry.read()).entry.id, members.store) }
        catch { res.writeHead(503).end('成员服务暂不可用。') }
      } }))
    }
    scope.effect(() => scope.webServer.register({ kind: 'prefix', path: '/collaboration/join', handler: async (req: IncomingMessage, res: ServerResponse) => {
      try {
        await members.ready
        await handleJoin(req, res, (await registry.read()).entry, members.store, scope.get('collaborationAdmission'), () => authenticatedAccount(req))
      } catch { res.writeHead(503, { 'cache-control': 'no-store' }).end('协作服务暂不可用。') }
    } }))
    scope.effect(() => scope.webServer.register({ kind: 'prefix', path: HOST_PREFIX, handler: async (req: IncomingMessage, res: ServerResponse) => {
      let peer: ReturnType<CollaborationMembers['admitVerifiedAccount']> | undefined
      const controller = new AbortController(); res.once('close', () => controller.abort())
      try {
        const provider: AdmissionProvider | undefined = scope.get('collaborationAdmission')
        const direct = !req.headers.authorization?.startsWith('DSH-Guest ') && provider?.browserLogin && req.headers.host === new URL(provider.publicOrigin).host
        if (direct && req.method === 'POST' && req.headers.origin !== provider!.publicOrigin) { res.writeHead(403).end(); return }
        peer = await admit(req)
        if (!peer) { res.writeHead(401, { 'cache-control': 'no-store' }).end('请先完成账号认证。'); return }
        const path = req.url!.slice(HOST_PREFIX.length) || '/'
        const url = new URL(path, 'http://resource.invalid')
        if (url.origin !== 'http://resource.invalid' || url.searchParams.has('token') || !['GET', 'HEAD', 'POST'].includes(req.method!)) { res.writeHead(403).end(); return }
        if (path === '/context' && req.method === 'GET') {
          res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify({ host: (await registry.read()).entry, principal: peer.principal })); return
        }
        if (path === '/plugins/events' && req.method === 'GET') {
          const modules = scope.get('clientModules')
          if (!modules?.onGraphChanged || !modules?.onRebuilt) { res.writeHead(404).end(); return }
          res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' })
          const send = (value: unknown) => { if (!res.write('data: ' + JSON.stringify(value) + '\n\n') && res.writableLength > 1024 * 1024) res.destroy() }
          const graph = () => send({ type: 'graph', graph: modules.graph() })
          const ungraph = modules.onGraphChanged(graph), unbuilt = modules.onRebuilt((id: string, rev: number) => send({ type: 'rebuilt', id, rev }))
          const end = () => res.destroy()
          peer.signal.addEventListener('abort', end, { once: true })
          res.once('close', () => { ungraph(); unbuilt(); peer!.signal.removeEventListener('abort', end) })
          res.write(': connected\n\n'); graph(); return
        }
        let bytes = 0
        const bounded = new Transform({ transform(chunk, _encoding, done) { bytes += chunk.length; done(bytes > 32 * 1024 * 1024 ? Error('request-too-large') : null, chunk) } })
        const signal = AbortSignal.any([controller.signal, peer.signal])
        const request = new Request(url, { method: req.method!, headers: { 'content-type': req.headers['content-type'] ?? 'application/json' }, signal,
          ...(req.method === 'POST' ? { body: Readable.toWeb(req.pipe(bounded)) as ReadableStream<Uint8Array>, duplex: 'half' } : {}) } as RequestInit)
        let response: Response
        if (isWorkspacePreview(url.pathname) || url.pathname === '/api/session/attachment') {
          const principal = peer.principal
          const member = members.store.effectiveMember(principal.memberId)
          if (!member || accountId(member.account) !== accountId(principal.actor)) { res.writeHead(403).end(); return }
          const workspaces = member.grant.memberWorkspaces.map(id => scope.get('workspaceRegistry')?.get(id)).filter(Boolean)
          const sessionIds = member.grant.sharedSessions
          const eventsOf = async (id: string) => scope.get('sessions')?.get(id)?.snapshotEvents() ?? (await scope.get('sessionQuery')?.readSession(id, signal))?.events ?? []
          if (url.pathname === '/api/session/attachment') {
            const body = await request.json()
            const args = body.payload?.args?.request
            if (body.type !== 'client-request' || body.method !== 'session/attachment' || typeof body.rpcId !== 'string') { res.writeHead(403).end(); return }
            if (sessionIds.includes(args?.sessionId) || workspaces.some(w => w.sessionIds.includes(args?.sessionId))) {
              let ref
              for (const event of await eventsOf(args.sessionId)) {
                const blocks = event.type === 'user/message' ? event.data.content : event.type === 'tool/result' ? event.data.message?.content : undefined
                if (Array.isArray(blocks)) ref = blocks.find(b => b?.type === 'image' && b.attachment?.attachmentId === args.attachment?.attachmentId)?.attachment
                if (ref) break
              }
              const stored = ref && await scope.get('attachments')?.readImage(ref, signal)
              response = Response.json({ type: 'server-response', rpcId: body.rpcId, result: stored
                ? { ok: true, value: { attachment: stored.ref, data: Buffer.from(stored.data).toString('base64') } }
                : { ok: false, error: { code: 'session/attachment-invalid', message: '此会话中没有这张图片。', details: {} } } })
            } else response = new Response(null, { status: 403 })
          } else {
            const roots = workspaces.filter(w => w?.path && scope.get('fs')?.processPathFromHostPath?.(w.path) === w.path)
            response = await workspacePreview(request, roots)
            // A session guest receives the saved attachment even if its original path has changed.
            const path = url.pathname === '/api/file' && req.method === 'GET' && url.searchParams.get('path')
            if (response.status === 403 && path) for (const id of sessionIds) {
              signal.throwIfAborted()
              const events = await eventsOf(id)
              const result = events.findLast((e: any) => e.type === 'tool/result' && e.data.meta?.path === path &&
                e.data.message?.content?.some((b: any) => b.type === 'image' && b.attachment))
              const ref = result?.data.message.content.find((b: any) => b.type === 'image' && b.attachment)?.attachment
              if (!ref) continue
              const stored = await scope.get('attachments')?.readImage(ref, signal)
              if (stored && ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif'].includes(stored.ref.mediaType)) {
                response = new Response(new Uint8Array(stored.data), { headers: { 'content-type': stored.ref.mediaType } })
                break
              }
            }
          }
          signal.throwIfAborted()
        } else if (url.pathname.startsWith('/api/collaborationMembers/')) response = await members.fetch(request, peer)
        else if (url.pathname.startsWith('/api/')) response = await shared.fetch(request, peer)
        else if (url.pathname === '/open-in-app/apps' && req.method === 'GET') response = Response.json({ apps: [] })
        else if (req.method !== 'POST' && url.pathname.startsWith('/plugins/')) response = await scope.get('clientModules')?.fetchBundle(request) ?? new Response(null, { status: 404 })
        else if (req.method !== 'POST' && (url.pathname === '/' || url.pathname.startsWith('/assets/') || ['/favicon.ico', '/favicon.svg', '/favicon-dark.svg', '/manifest.json', '/manifest.webmanifest'].includes(url.pathname))) response = await scope.webServer.readResource(request, peer)
        else response = new Response(null, { status: 403 })
        if (direct && path === '/' && req.method === 'GET' && response.ok && response.headers.get('content-type')?.includes('text/html')) {
          const html = (await response.text()).replace('<link rel="manifest"', '<link crossorigin="use-credentials" rel="manifest"').replace('<head>', '<head><script>globalThis.__DSH_COLLABORATION_BROWSER__=true</script>' + browserTransport(HOST_PREFIX))
          res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'same-origin', 'x-frame-options': 'DENY' }).end(html); return
        }
        res.writeHead(response.status, { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'content-type': response.headers.get('content-type') ?? 'application/octet-stream',
          ...(url.pathname === '/api/file' ? { 'x-content-type-options': 'nosniff', 'content-security-policy': "sandbox; default-src 'none'" } : {}) })
        if (response.body) await pipeline(Readable.fromWeb(response.body as any), res, { signal }); else res.end()
      } catch {
        if (!res.headersSent) res.writeHead(403, { 'cache-control': 'no-store' })
        res.end('当前账号授权不可用，请联系宿主管理员。')
      }
    } }))
    scope.effect(() => scope.webServer.registerUpgrade({ path: HOST_PREFIX + '/api/remote.mux', handler: async (req: IncomingMessage, socket: any, head: Buffer) => {
      let peer: any
      try {
        const provider: AdmissionProvider | undefined = scope.get('collaborationAdmission')
        if (!req.headers.authorization?.startsWith('DSH-Guest ') && provider?.browserLogin && req.headers.origin !== provider.publicOrigin) { socket.destroy(); return }
        peer = await admit(req); if (!peer) { socket.destroy(); return }; mux.upgrade(req, socket, head, peer, false) }
      catch { socket.destroy() }
    } }))
    scope.effect(() => () => mux.close())
  })
}
