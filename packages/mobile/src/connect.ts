import type { Context } from '@deepseek-ai/cordis'
import type { HostConnectionHandle } from '@deepseek-ai/dsh-client-connection'
import type { MobileConnectInfo } from './protocol.ts'
import { publicOriginReachable } from './reachability.ts'

const headers = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }

/** Deployment-owned destination only: a browser cannot choose where a bearer is sent. */
export function connectInfo(connection: HostConnectionHandle, configured?: string): MobileConnectInfo {
  if (!configured) return { state: 'not-configured', origin: null }
  let url: URL
  try {
    url = new URL(configured)
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/'
      || ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw new Error('invalid')
  } catch { return { state: 'invalid-origin', origin: null } }
  if (typeof connection.admit !== 'function') return { state: 'unsupported', origin: url.origin }
  // Probe the public Host/Origin fence without credentials. 401 is expected;
  // accepting the destination does not authenticate this synthetic request.
  const admission = connection.admit({ headers: { host: url.host, origin: url.origin } })
  if ('rejection' in admission && admission.rejection === 403) {
    return { state: 'untrusted-origin', origin: url.origin }
  }
  return { state: 'ready', origin: url.origin }
}

/** Explicit same-origin action guard. The official HTTP bridge uses an
 * internal Request URL; compare the preserved Host/Origin headers, as the
 * official trust fence does, so an HTTPS reverse proxy does not turn a valid
 * action into a false 403. A navigation/form must never reveal a login URL. */
export function sameOriginAction(request: Request): boolean {
  try {
    const origin = new URL(request.headers.get('origin') ?? '')
    const host = request.headers.get('host')
    return !!host && ['http:', 'https:'].includes(origin.protocol) && origin.host === new URL(`http://${host}`).host
  } catch { /* opaque or absent origin */ }
  return false
}

/** Called only behind the official authenticated Fetch registry. The origin
 * getter is re-read on every request: a managed tunnel can rotate the
 * advertised origin without re-applying this plugin. */
export function connectResponse(connection: HostConnectionHandle, configured: () => string | undefined, loginUrl: (origin: string) => string | undefined | Promise<string | undefined>, reachable: (origin: string) => Promise<boolean> = publicOriginReachable) {
  return async (request: Request): Promise<Response> => {
    const info = connectInfo(connection, configured())
    const checked = async (): Promise<MobileConnectInfo> => info.state === 'ready' && info.origin && !await reachable(info.origin)
      ? { ...info, state: 'unreachable' } : info
    if (request.method === 'GET') return Response.json(await checked(), { headers })
    if (!sameOriginAction(request) || request.headers.get('content-type') !== 'application/json') {
      return Response.json({ error: 'forbidden' }, { status: 403, headers })
    }
    if (info.state !== 'ready' || !info.origin) return Response.json(info, { status: 409, headers })
    const live = await checked()
    if (live.state !== 'ready') return Response.json(live, { status: 503, headers })
    try {
      const href = await loginUrl(info.origin)
      if (href === undefined) throw new Error('unavailable')
      const login = new URL(href)
      if (login.origin !== info.origin || login.pathname !== '/' || login.username || login.password || login.hash
        || !login.searchParams.get('token') || [...login.searchParams].length !== 1) throw new Error('unsupported')
      return Response.json({ origin: info.origin, loginUrl: login.href }, { headers })
    } catch {
      // Never echo a provider error that might contain the launch credential.
      return Response.json({ error: 'unavailable' }, { status: 503, headers })
    }
  }
}

/** Read the token-bearing browser entry contributed by the host's authentication provider. */
export function officialLoginUrl(ctx: Context, origin: string): string | undefined {
  const server = ctx.get('webServer')
  if (server === undefined) return undefined
  const entries: { url: string }[] = []
  ctx.emit(server, 'webserver/entry-url', origin, entries)
  return entries.find(entry => {
    try { return new URL(entry.url).searchParams.has('token') } catch { return false }
  })?.url
}
