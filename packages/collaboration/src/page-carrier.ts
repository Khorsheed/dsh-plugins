import { randomBytes } from 'node:crypto'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import type { MachineRegistry } from './registry.ts'
import { RegistryError } from './registry.ts'
import type { TargetAccess } from './target-access.ts'
import type { ParticipantAccess } from './participant-access.ts'
import type { MemberAccess } from './member-access.ts'
import { connectionFailureStatus, recoveryPage } from './recovery.ts'

const PREFIX = '/collaboration/view'
const PACKAGE = '@khorsheed/dsh-collaboration'
const COOKIE = 'dsh-collaboration-view'
const json = (value: unknown) => JSON.stringify(value).replaceAll('<', '\\u003c')
const token = () => randomBytes(32).toString('base64url')
const secureHeaders = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY' }
interface Admission { id: string; origin: string; entryOrigin: string; expiresAt: number }

/** Per-target, HttpOnly browser admissions. These never contain target secrets. */
export class ViewAdmissions {
  private tickets = new Map<string, Admission>()
  private sessions = new Map<string, Admission>()
  issue(id: string, entryOrigin: string): string {
    const entry = new URL(entryOrigin)
    if (entry.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(entry.hostname)) throw new RegistryError('routing-unavailable', '公网入口需要配置隔离域名后才能打开目标工作区。')
    if (!/^[a-zA-Z0-9-]+$/.test(id)) throw Error('Invalid target id')
    this.prune()
    if (this.tickets.size >= 1000 || this.sessions.size >= 1000) throw Error('Too many view admissions')
    const key = token(), origin = `http://machine-${id}.localhost:${entry.port || '80'}`
    this.tickets.set(key, { id, origin, entryOrigin, expiresAt: Date.now() + 60_000 })
    return `${origin}${PREFIX}/?handoff=${key}`
  }
  exchange(key: string, origin: string): { key: string; admission: Admission } | undefined {
    this.prune()
    const value = this.tickets.get(key)
    if (!value || value.origin !== origin) return
    this.tickets.delete(key)
    const session = token(), admission = { ...value, expiresAt: Date.now() + 8 * 3600_000 }
    this.sessions.set(session, admission)
    return { key: session, admission }
  }
  admit(key: string, origin: string): Admission | undefined {
    this.prune()
    const value = this.sessions.get(key)
    return value?.origin === origin ? value : undefined
  }
  revoke(id: string): void {
    for (const entries of [this.tickets, this.sessions]) for (const [key, value] of entries) if (value.id === id) entries.delete(key)
  }
  private prune(): void {
    for (const entries of [this.tickets, this.sessions]) for (const [key, value] of entries) if (value.expiresAt <= Date.now()) entries.delete(key)
  }
}

function requestOrigin(req: IncomingMessage): string {
  const value = new URL('http://' + req.headers.host)
  if (value.host !== req.headers.host || value.username || value.password || value.pathname !== '/') throw Error('Invalid authority')
  return value.origin
}
function cookie(req: IncomingMessage): string {
  return (req.headers.cookie ?? '').split(';').map(s => s.trim()).find(s => s.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1) ?? ''
}
function isSameOrigin(req: IncomingMessage, origin: string): boolean {
  return !req.headers.origin || req.headers.origin === origin
}

/** Adds only the entry extension to the original target bootstrap. */
export function composeGraph(graph: any, row: any): any {
  const next = structuredClone(graph)
  // A host derives rev from local filesystem metadata. Its own registered client
  // and batches must stay together, including when that client is hot-reloaded.
  if (next.entries.some((entry: any) => entry.id === row.id)) return next
  next.entries.push({ ...row, url: '__entry/client.js' })
  next.batches.push({ phase: 'application', url: '__entry/client.js', rev: row.rev, entries: [row.id] })
  next.rev += ':entry:' + row.rev
  return next
}

export function composePage(html: string, row: any, meta: object, participant = false): string {
  const marker = '<script>(globalThis.__DSH_BOOT_READY__'
  if (!html.includes(marker)) throw Error('Unsupported native bootstrap')
  const boot = /<script>globalThis\["__DSH_BOOT__"\] = ([\s\S]*?)<\/script>/
  const match = boot.exec(html)
  if (!match) throw Error('Unsupported native graph injection')
  html = html.replace(boot, `<script>globalThis["__DSH_BOOT__"] = ${json(composeGraph(JSON.parse(match[1]!), row))}</script>`)
  html = html.replace('<link rel="manifest"', '<link crossorigin="use-credentials" rel="manifest"')
  const injection = `<script>globalThis.__DSH_COLLABORATION_ENTRY__=false;globalThis.__DSH_COLLABORATION_VIEW__=${json(meta)}</script>`
  // The native document already has a relative base, assets and bundle graph.
  // Keeping its mount also gives the native RPC and WebSocket a common base.
  const transport = browserTransport(PREFIX)
  if (!participant) return html.replace('<head>', '<head>' + transport).replace(marker, injection + marker)
  if (!html.includes('__DSH_LIVESHARE_VIEWER__')) throw Error('Unsupported participant bootstrap')
  // Keep the official Relay carrier's fetch and streams. Only mount local page routes.
  const mount = `<script>{const mount=${json(PREFIX)},original=globalThis.fetch;const route=value=>{const u=new URL(value,document.baseURI);return u.origin===location.origin&&!u.pathname.startsWith(mount+'/')?mount+u.pathname+u.search:u.href};globalThis.fetch=(input,init)=>original(input instanceof Request?new Request(route(input.url),input):route(input),init);globalThis.__DSH_COLLABORATION_ROUTE__=route;history.replaceState(null,'',mount+'/'+location.hash)}</script>`
  const assets = `<script>{const t=globalThis.__DSH_TRANSPORT__,route=globalThis.__DSH_COLLABORATION_ROUTE__;if(!t||!t.openStream)throw Error('Official participant carrier unavailable');t.resolveAsset=route;t.loadBundle=url=>new Promise((resolve,reject)=>{const s=document.createElement('script');s.src=route(url);s.onload=resolve;s.onerror=()=>reject(Error('协作模块加载失败'));document.head.append(s)});addEventListener('pageshow',e=>{if(e.persisted)location.reload()})}</script>`
  return html.replace('<head>', '<head>' + mount).replace(marker, injection + assets + marker)
}

/** Mount the original DSH browser transport under a restricted member path. */
export function browserTransport(prefix: string): string {
  return `<script>{const mount=${json(prefix)};history.replaceState(null,'',mount+'/'+location.hash);const route=value=>{const u=new URL(value,location.origin);return mount+u.pathname+u.search};globalThis.__DSH_TRANSPORT__={fetch:(input,init)=>fetch(route(input),init),resolveAsset:route,loadBundle:url=>new Promise((resolve,reject)=>{const s=document.createElement('script');s.src=route(url);s.onload=resolve;s.onerror=()=>reject(Error('开发机模块加载失败'));document.head.append(s)})};addEventListener('pageshow',e=>{if(e.persisted)location.reload()})}</script>`
}

export function installPageCarrier(ctx: any, registry: MachineRegistry, access: () => TargetAccess | undefined, participants?: ParticipantAccess, members?: MemberAccess) {
  const admissions = new ViewAdmissions()
  const sockets = new Map<string, Set<Duplex>>()
  const requests = new Map<string, Set<AbortController>>()
  const revoke = (id: string) => { admissions.revoke(id); for (const socket of sockets.get(id) ?? []) socket.destroy(); sockets.delete(id); for (const controller of requests.get(id) ?? []) controller.abort(); requests.delete(id) }
  const carrier = async (id: string) => {
    const kind = (await registry.read()).machines.find(m => m.id === id)?.kind
    if (kind === 'member') {
      if (!members) throw new RegistryError('participant-unavailable', '协作账号连接不可用。')
      return members.carrier(id, AbortSignal.timeout(15_000))
    }
    if (kind === 'share') {
      if (!participants) throw new RegistryError('participant-unavailable', '协作账号连接不可用。')
      return participants.carrier(id, AbortSignal.timeout(15_000))
    }
    if (!access()) throw Error('Credential service unavailable')
    return { ...await access()!.carrier(id), participant: false as const }
  }
  const entryRow = () => {
    const modules = ctx.get('clientModules'), row = modules?.graph().entries.find((e: any) => e.id === PACKAGE)
    if (!row) throw Error('Entry module unavailable')
    return { modules, row }
  }
  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: '/collaboration/return', handler: (req: IncomingMessage, res: ServerResponse) => {
    // A top-level document establishes the entry's site before native Strict
    // cookies are used on the next navigation. No credential is minted here.
    const origin = requestOrigin(req), url = new URL(req.url!, origin)
    const id = url.pathname.slice('/collaboration/return/'.length)
    if (req.method === 'GET' && url.pathname === '/collaboration/return/') {
      res.writeHead(200, { ...secureHeaders, 'content-type': 'text/html; charset=utf-8' })
      res.end('<!doctype html><html lang="zh"><meta name="referrer" content="no-referrer"><body>正在返回入口…<script>location.replace("/")</script></body></html>'); return
    }
    if (req.method !== 'GET' || !/^[a-zA-Z0-9-]+$/.test(id)) { res.writeHead(400).end(); return }
    const destination = '/api/collaboration.open?id=' + encodeURIComponent(id)
    res.writeHead(200, { ...secureHeaders, 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "frame-ancestors 'none'" })
    res.end(`<html><head><meta name="referrer" content="no-referrer"></head><body>正在切换开发机…<script>location.replace(${json(destination)})</script></body></html>`)
  } }))
  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: PREFIX, handler: async (req: IncomingMessage, res: ServerResponse) => {
    const abort = new AbortController(); res.once('close', () => abort.abort())
    let admittedEntry: string | undefined
    let participant = false
    const documentRequest = req.method === 'GET' && new URL(req.url!, 'http://localhost').pathname === PREFIX + '/'
    try {
      const origin = requestOrigin(req), url = new URL(req.url!, origin)
      if (!isSameOrigin(req, origin)) { res.writeHead(403).end(); return }
      let admissionKey = cookie(req)
      let admitted = admissions.admit(admissionKey, origin)
      const handoff = url.searchParams.get('handoff')
      if (handoff && req.method === 'GET' && url.pathname === PREFIX + '/') {
        const exchanged = admissions.exchange(handoff, origin)
        if (!exchanged) { res.writeHead(401, secureHeaders).end('连接入口已过期，请返回入口重新打开。'); return }
        admitted = exchanged.admission; admissionKey = exchanged.key
        res.setHeader('set-cookie', `${COOKIE}=${exchanged.key}; HttpOnly; SameSite=Strict; Path=${PREFIX}/; Max-Age=28800`)
        url.searchParams.delete('handoff')
      }
      if (!admitted) { res.writeHead(401, secureHeaders).end('连接已失效，请返回入口重新打开开发机。'); return }
      admittedEntry = admitted.entryOrigin
      const auth = await carrier(admitted.id)
      participant = auth.participant
      // Authorization can be revoked while its credential is being read.
      if (!admissions.admit(admissionKey, origin)) throw Error('Admission revoked')
      const group = requests.get(admitted.id) ?? new Set<AbortController>(); requests.set(admitted.id, group); group.add(abort)
      const expiry = setTimeout(() => abort.abort(), Math.max(0, Math.min(admitted.expiresAt, auth.expiresAt) - Date.now()))
      expiry.unref()
      res.once('close', () => { clearTimeout(expiry); group.delete(abort); if (!group.size) requests.delete(admitted!.id) })
      const path = url.pathname.slice(PREFIX.length) || '/'
      if (path === '/__entry/state' && req.method === 'GET') {
        const state = await registry.read()
        res.writeHead(200, { ...secureHeaders, 'content-type': 'application/json' }).end(JSON.stringify({ currentId: admitted.id, entryId: state.entry.id, entryOrigin: admitted.entryOrigin, destinations: [{ ...state.entry, address: admitted.entryOrigin + '/' }, ...state.machines] })); return
      }
      if (path === '/__entry/client.js' && req.method === 'GET') {
        const { modules, row } = entryRow()
        const response = await modules.fetchBundle(new Request(new URL(row.url, admitted.entryOrigin)))
        res.writeHead(response.status, { ...secureHeaders, 'content-type': 'text/javascript' }).end(Buffer.from(await response.arrayBuffer())); return
      }
      // Only this saved target is reachable. Never forward browser cookies,
      // authorization, Host, Origin, Set-Cookie or an upstream redirect.
      if (!['GET', 'HEAD', 'POST'].includes(req.method!) || path === '/connect' || url.searchParams.has('token') || path.startsWith('/collaboration/')) { res.writeHead(403).end(); return }
      const destination = new URL(auth.origin + ('prefix' in auth ? auth.prefix : '') + path + url.search)
      if (destination.origin !== auth.origin) throw Error('Target escaped origin')
      const headers = new Headers('headers' in auth ? await auth.headers(path + url.search, req.method!) : auth.participant ? {} : { cookie: auth.cookie })
      for (const key of ['content-type', 'accept', 'range']) if (typeof req.headers[key] === 'string') headers.set(key, req.headers[key])
      const init = { method: req.method!, headers, redirect: 'manual' as const, signal: documentRequest ? AbortSignal.any([abort.signal, AbortSignal.timeout(15_000)]) : abort.signal, ...(req.method === 'POST' ? { body: Readable.toWeb(req) as ReadableStream<Uint8Array>, duplex: 'half' as const } : {}) }
      const response = auth.participant ? await auth.request(path + url.search, init) : await fetch(destination, init)
      if (response.status >= 300 && response.status < 400) { await response.body?.cancel(); res.writeHead(502, secureHeaders).end('目标返回了不支持的重定向。'); return }
      const outgoing = new Headers(secureHeaders)
      for (const key of ['content-type', 'content-disposition', 'content-range', 'accept-ranges']) if (response.headers.has(key)) outgoing.set(key, response.headers.get(key)!)
      if (path === '/api/file') {
        outgoing.set('x-content-type-options', 'nosniff')
        outgoing.set('content-security-policy', "sandbox; default-src 'none'")
      }
      if (path === '/' && req.method === 'GET' && response.ok) {
        const { row } = entryRow()
        const html = composePage(await response.text(), row, { currentId: admitted.id, entryOrigin: admitted.entryOrigin, guest: 'guest' in auth }, auth.participant)
        res.writeHead(200, Object.fromEntries(outgoing)).end(html); return
      }
      if (path === '/' && req.method === 'GET' && !response.ok) {
        await response.body?.cancel()
        res.writeHead(response.status, { ...secureHeaders, 'content-type': 'text/html; charset=utf-8' }).end(recoveryPage(response.status, auth.participant, admitted.entryOrigin)); return
      }
      if (path === '/plugins/events' && response.ok && response.body) {
        // HMR's initial snapshot would otherwise remove the entry extension.
        // Reconcile the same composed graph at boot and on every target update.
        const transform = new TransformStream<string, Uint8Array>({
          transform(chunk, controller) {
            pending += chunk
            let end: number
            while ((end = pending.indexOf('\n\n')) >= 0) {
              const frame = pending.slice(0, end); pending = pending.slice(end + 2)
              const data = frame.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n')
              if (!data) { controller.enqueue(encoder.encode(frame + '\n\n')); continue }
              const value = JSON.parse(data)
              if (value.type === 'graph') value.graph = composeGraph(value.graph, entryRow().row)
              controller.enqueue(encoder.encode('data: ' + JSON.stringify(value) + '\n\n'))
            }
          },
        })
        let pending = ''; const encoder = new TextEncoder()
        res.writeHead(response.status, Object.fromEntries(outgoing))
        await pipeline(Readable.fromWeb(response.body.pipeThrough(new TextDecoderStream()).pipeThrough(transform) as any), res); return
      }
      res.writeHead(response.status, Object.fromEntries(outgoing))
      if (response.body) await pipeline(Readable.fromWeb(response.body as any), res)
      else res.end()
    } catch (error) {
      if (!res.headersSent && documentRequest && admittedEntry) {
        const code = error instanceof RegistryError ? error.code : undefined
        const status = connectionFailureStatus(code)
        res.writeHead(status, { ...secureHeaders, 'content-type': 'text/html; charset=utf-8' }).end(recoveryPage(status, participant || !!code?.startsWith('participant-'), admittedEntry)); return
      }
      if (!res.headersSent) res.writeHead(502, { ...secureHeaders, 'content-type': 'text/plain; charset=utf-8' })
      res.end('开发机连接暂不可用，请返回入口检查或重新授权。')
    }
  } }))
  ctx.effect(() => ctx.webServer.registerUpgrade({ path: PREFIX + '/api/remote.mux', handler: async (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on('error', () => socket.destroy())
    try {
      const origin = requestOrigin(req), admitted = admissions.admit(cookie(req), origin)
      if (!admitted || req.headers.origin !== origin) throw Error('Denied')
      const auth = await carrier(admitted.id), destination = new URL(('prefix' in auth ? auth.prefix : '') + '/api/remote.mux', auth.origin)
      if (auth.participant) throw Error('Participants use the official Relay stream carrier')
      if (!admissions.admit(cookie(req), origin)) throw Error('Admission revoked')
      const expiry = setTimeout(() => socket.destroy(), Math.max(0, Math.min(admitted.expiresAt, auth.expiresAt) - Date.now()))
      expiry.unref(); socket.once('close', () => clearTimeout(expiry))
      const headers: Record<string, string> = 'headers' in auth ? await auth.headers('/api/remote.mux', 'GET') : { cookie: auth.cookie, origin: auth.origin }
      for (const key of ['upgrade', 'connection', 'sec-websocket-key', 'sec-websocket-version', 'sec-websocket-protocol', 'sec-websocket-extensions']) if (typeof req.headers[key] === 'string') headers[key] = req.headers[key]
      const outgoing = (destination.protocol === 'https:' ? httpsRequest : httpRequest)(destination, { headers })
      const timer = setTimeout(() => { outgoing.destroy(); socket.destroy() }, 10_000)
      const group = sockets.get(admitted.id) ?? new Set<Duplex>(); sockets.set(admitted.id, group); group.add(socket)
      socket.once('close', () => { clearTimeout(timer); outgoing.destroy(); group.delete(socket); if (!group.size) sockets.delete(admitted.id) })
      outgoing.on('error', () => { clearTimeout(timer); socket.destroy() })
      outgoing.on('response', response => { clearTimeout(timer); response.resume(); socket.destroy() })
      outgoing.on('upgrade', (response, upstream, upstreamHead) => {
        clearTimeout(timer)
        const lines = ['HTTP/1.1 101 Switching Protocols']
        for (const key of ['upgrade', 'connection', 'sec-websocket-accept', 'sec-websocket-protocol', 'sec-websocket-extensions']) if (typeof response.headers[key] === 'string') lines.push(key + ': ' + response.headers[key])
        socket.write(lines.join('\r\n') + '\r\n\r\n')
        if (upstreamHead.length) socket.write(upstreamHead)
        if (head.length) upstream.write(head)
        upstream.on('error', () => socket.destroy()); socket.on('error', () => upstream.destroy())
        socket.once('close', () => upstream.destroy()); upstream.once('close', () => socket.destroy())
        socket.pipe(upstream).pipe(socket)
      })
      outgoing.end()
    } catch { socket.destroy() }
  } }))
  ctx.effect(() => () => { for (const id of new Set([...sockets.keys(), ...requests.keys()])) revoke(id) })
  return {
    revoke,
    async open(id: string, origin: string): Promise<string> {
      const state = await registry.read()
      if (id === state.entry.id) return origin + '/'
      const machine = state.machines.find(m => m.id === id)
      if (machine?.kind === 'bookmark') return machine.address
      await carrier(id)
      return admissions.issue(id, origin)
    },
  }
}
