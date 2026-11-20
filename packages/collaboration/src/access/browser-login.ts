import type { IncomingMessage, ServerResponse } from 'node:http'
import { authorizationCodeGrant, allowInsecureRequests, buildAuthorizationUrl, calculatePKCECodeChallenge, discovery, enableNonRepudiationChecks, randomNonce, randomPKCECodeVerifier, randomState, type Configuration } from 'openid-client'
import { applicationPath } from '../member-link.ts'
import { accountOf } from './members.ts'
import type { AdmissionProvider, VerifiedAccount } from './host.ts'

export interface BrowserLoginConfig {
  issuer: string
  clientId: string
  /** Optional environment variable for a confidential client. */
  clientSecretEnv?: string
  publicOrigin: string
}
const path = '/collaboration/login'
const cookie = (header: string, name: string) => header.split(';').map(part => part.trim()).find(part => part.startsWith(name + '='))?.slice(name.length + 1)
function endpoint(value: string) {
  const url = new URL(value)
  const loopback = ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname) || url.hostname.endsWith('.localhost')
  if (url.username || url.password || url.search || url.hash || !(url.protocol === 'https:' || url.protocol === 'http:' && loopback)) throw Error('协作登录需要 HTTPS 或本机回环地址。')
  return url
}
/** One browser login per participant; only the verified actor and its deadline survive the code exchange. */
export function installBrowserLogin(ctx: any, options: BrowserLoginConfig) {
  const issuer = endpoint(options.issuer), publicUrl = endpoint(options.publicOrigin)
  if (publicUrl.pathname !== '/' || !options.clientId) throw Error('协作登录的成员入口或客户端 ID 无效。')
  const secret = options.clientSecretEnv ? process.env[options.clientSecretEnv] : undefined
  if (options.clientSecretEnv && !secret) throw Error('协作登录缺少已配置的客户端凭据。')
  const origin = publicUrl.origin, callback = origin + path + '/callback'
  const sessionName = 'dsh-collaboration-account'
  let config: Promise<Configuration> | undefined
  const configuration = () => config ??= discovery(issuer, options.clientId, secret, undefined, {
    execute: [...(issuer.protocol === 'http:' ? [allowInsecureRequests] : []), enableNonRepudiationChecks],
  }).catch(error => { config = undefined; throw error })
  const attempts = new Map<string, { state: string; nonce: string; verifier: string; destination: string; end: number }>()
  const sessions = new Map<string, VerifiedAccount & { expiresAt: number; logout: AbortController }>()
  const cleanup = () => {
    for (const [id, a] of attempts) if (a.end <= Date.now()) attempts.delete(id)
    for (const [id, a] of sessions) if (a.expiresAt <= Date.now()) { a.logout.abort(); sessions.delete(id) }
  }
  const setCookie = (name: string, value: string, seconds: number) => name + '=' + value + '; Path=/collaboration/; HttpOnly; SameSite=Lax; Max-Age=' + seconds + (publicUrl.protocol === 'https:' ? '; Secure' : '')
  const provider: AdmissionProvider = { publicOrigin: origin, browserLogin: true, label: issuer.hostname,
    async authenticate(request) {
      if (request.headers.get('host') !== publicUrl.host) return
      const actor = sessions.get(cookie(request.headers.get('cookie') ?? '', sessionName) ?? '')
      return actor && actor.expiresAt > Date.now() ? actor : undefined
    } }
  ctx.inject(['webServer'], (scope: any) => {
    scope.provide('collaborationAdmission', provider)
    scope.effect(() => { const timer = setInterval(cleanup, 60_000); timer.unref(); return () => { clearInterval(timer); attempts.clear(); sessions.clear() } })
    scope.effect(() => scope.webServer.register({ kind: 'prefix', path, handler: async (req: IncomingMessage, res: ServerResponse) => {
      res.setHeader('cache-control', 'no-store'); res.setHeader('referrer-policy', 'no-referrer')
      try {
        if (req.headers.host !== publicUrl.host) { res.writeHead(404).end(); return }
        const url = new URL(req.url!, origin)
        if (url.origin !== origin) { res.writeHead(400).end(); return }
        cleanup()
        const previous = cookie(req.headers.cookie ?? '', sessionName) ?? ''
        const signOut = () => { sessions.get(previous)?.logout.abort(); sessions.delete(previous) }
        if (url.pathname === path + '/logout' && req.method === 'POST' && req.headers.origin === origin) {
          signOut()
          res.writeHead(200, { 'set-cookie': setCookie(sessionName, '', 0), 'content-type': 'text/plain; charset=utf-8' }).end('已退出此协作空间。'); return
        }
        if (req.method !== 'GET') { res.writeHead(405).end(); return }
        if (url.pathname === path) {
          const destination = url.searchParams.get('invite') ?? ''
          if (!applicationPath.test(destination) || attempts.size >= 1000) { res.writeHead(400).end(); return }
          const state = randomState(), nonce = randomNonce(), verifier = randomPKCECodeVerifier(), key = randomState()
          const to = buildAuthorizationUrl(await configuration(), { redirect_uri: callback, scope: 'openid profile', state, nonce,
            ...(url.searchParams.has('switch') ? { prompt: 'login' } : {}),
            code_challenge: await calculatePKCECodeChallenge(verifier), code_challenge_method: 'S256' })
          attempts.set(key, { state, nonce, verifier, destination, end: Date.now() + 600_000 })
          res.writeHead(303, { 'set-cookie': setCookie('dsh-collaboration-login', key, 600), location: to.href }).end(); return
        }
        if (url.pathname !== path + '/callback') { res.writeHead(404).end(); return }
        const key = cookie(req.headers.cookie ?? '', 'dsh-collaboration-login') ?? ''
        const tx = attempts.get(key)
        if (!tx || url.searchParams.get('state') !== tx.state || sessions.size >= 2000) { res.writeHead(400).end('登录已失效，请从邀请重新登录。'); return }
        attempts.delete(key)
        const token = await authorizationCodeGrant(await configuration(), url, { expectedState: tx.state, expectedNonce: tx.nonce, pkceCodeVerifier: tx.verifier, idTokenExpected: true })
        const claims = token.claims()
        if (!claims) throw Error('missing-identity')
        const account = accountOf({ providerId: 'oidc', tenantId: claims.iss, subjectId: claims.sub })
        const session = randomState(), expiresAt = Math.min(claims.exp * 1000, Date.now() + 8 * 3600_000)
        if (expiresAt <= Date.now()) throw Error('expired-identity')
        const label = typeof claims.name === 'string' ? claims.name : claims.preferred_username
        const displayName = typeof label === 'string' ? label.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 80) : undefined
        signOut()
        const logout = new AbortController()
        sessions.set(session, { ...account, logout, signal: logout.signal, ...(displayName ? { displayName } : {}), sessionKey: session, expiresAt })
        res.writeHead(303, { location: tx.destination, 'set-cookie': [setCookie('dsh-collaboration-login', '', 0), setCookie(sessionName, session, Math.floor((expiresAt - Date.now()) / 1000))] }).end()
      } catch { res.writeHead(401, { 'content-type': 'text/plain; charset=utf-8' }).end('协作账号登录失败，请从邀请链接重试。') }
    } }))
  })
}
