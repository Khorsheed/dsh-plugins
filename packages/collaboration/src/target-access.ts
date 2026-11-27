import { createHash, randomUUID } from 'node:crypto'
import { credentialKey, type CredentialProvider } from '@deepseek-ai/dsh-credentials'
import type { MachineRegistry, Machine } from './registry.ts'
import { RegistryError } from './registry.ts'
import type { ConnectionStatus } from './client/connections.ts'

type Vault = Pick<CredentialProvider, 'readRecord' | 'modifyRecord' | 'deleteRecord'>
interface Grant { version: 1; origin: string; cookie: string; expiresAt: number }
const required = (): ConnectionStatus => ({ state: 'sign-in-required', detail: '请使用目标宿主的启动登录链接授权此入口。' })
const unsupported = (): ConnectionStatus => ({ state: 'unsupported', detail: '此阶段支持根路径上的原生 DSH 宿主；分享链接和路径挂载尚未接入。' })
const invalid = () => new RegistryError('invalid-login', '请提供与开发机地址一致的原生启动登录链接。')

/** Scope-owned secret records are separate from the public destination registry. */
export function targetCredentialKey(id: string) {
  const letters = createHash('sha256').update(id).digest('hex').replace(/\d/g, n => 'ghijklmnop'[Number(n)]!)
  return credentialKey('collaboration', 'machine-' + letters)
}

function originOf(machine: Machine): string | undefined {
  const url = new URL(machine.address)
  return url.pathname === '/' ? url.origin : undefined
}

/** Accept only a pinned target's native launch URL, never a redirect destination. */
export function targetLoginUrl(origin: string, input: unknown): URL {
  try {
    if (typeof input !== 'string' || input.length > 4096) throw invalid()
    const url = new URL(input.trim())
    if (url.origin !== origin || url.pathname !== '/' || url.username || url.password || url.hash
      || [...url.searchParams].length !== 1 || !url.searchParams.get('token')) throw invalid()
    return url
  } catch { throw invalid() }
}

/** Uses only credentials issued by the target's normal browser login flow.
 * The launch token is consumed in memory and never stored or echoed. */
export class TargetAccess {
  constructor(private registry: MachineRegistry, private vault: Vault, private request: typeof fetch = fetch) {}

  private async machine(id: unknown): Promise<Machine> {
    const machine = (await this.registry.read()).machines.find(m => m.id === id)
    if (!machine) throw new RegistryError('not-found', '开发机已移除。')
    return machine
  }

  private async grant(machine: Machine): Promise<Grant | undefined> {
    const record = await this.vault.readRecord(targetCredentialKey(machine.id))
    const value = record?.kind === 'grant' ? record.payload as Partial<Grant> | null : undefined
    if (value?.version !== 1 || value.origin !== originOf(machine) || typeof value.cookie !== 'string'
      || !/^dsh-auth-[a-zA-Z0-9_-]+=[a-zA-Z0-9._-]+$/.test(value.cookie)
      || typeof value.expiresAt !== 'number' || !Number.isSafeInteger(value.expiresAt) || value.expiresAt <= Date.now()) return undefined
    return value as Grant
  }

  /** The pinned owner grant permits this entry to reconnect with its enrolled task key.
   * A cookie expiring ends browser access. Explicit disconnect also stops the task link. */
  async taskOrigin(machine: Machine): Promise<string | undefined> {
    if (machine.kind) return
    const record = await this.vault.readRecord(targetCredentialKey(machine.id))
    const grant = record?.kind === 'grant' ? record.payload as Partial<Grant> | null : null
    const origin = originOf(machine)
    if (grant?.version === 1 && origin && grant.origin === origin) return origin
  }

  /** Host-only carrier input. Never return this through a browser endpoint. */
  async carrier(id: string): Promise<{ origin: string; cookie: string; expiresAt: number }> {
    const machine = await this.machine(id), grant = await this.grant(machine)
    if (!grant) throw new RegistryError('sign-in-required', '目标需要重新授权，请返回入口配置连接。')
    return { origin: grant.origin, cookie: grant.cookie, expiresAt: grant.expiresAt }
  }

  private async probe(grant: Grant, signal: AbortSignal): Promise<ConnectionStatus> {
    // A 200 landing page alone does not prove that DSH accepted this identity.
    const rpcId = randomUUID()
    const response = await this.request(grant.origin + '/api/session/list', {
      method: 'POST', redirect: 'manual', signal,
      headers: { cookie: grant.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'client-request', rpcId, method: 'session/list', payload: { args: { _request: {} } } }),
    })
    if (response.status === 401 || response.status === 403) { await response.body?.cancel(); return required() }
    if (!response.ok) { await response.body?.cancel(); return { state: 'unavailable', detail: '目标宿主暂不可用，请稍后检查连接。' } }
    const result = await response.json()
    if (result?.type !== 'server-response' || result.rpcId !== rpcId || result.result?.ok !== true || !Array.isArray(result.result.value?.items)) return unsupported()
    return { state: 'authenticated', detail: '目标认证有效，可以打开原生工作区。' }
  }

  /** Read only the target's admission flag using its stored owner authorization. */
  async admission(id: unknown, signal: AbortSignal): Promise<boolean | null> {
    const machine = await this.machine(id)
    if (machine.kind) throw new RegistryError('invalid-action', '请在自己的开发机查看接入设置。')
    const grant = await this.grant(machine)
    if (!grant) return null
    const method = 'collaborationMembers/context', rpcId = randomUUID()
    const response = await this.request(grant.origin + '/api/' + method, {
      method: 'POST', redirect: 'manual', signal, headers: { cookie: grant.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'client-request', rpcId, method, payload: { args: { request: { view: 'panel', admissionOnly: true, includeTitles: false } } } }),
    })
    if (!response.ok) { await response.body?.cancel(); return null }
    const reply = await response.json()
    if (reply?.type !== 'server-response' || reply.rpcId !== rpcId || !reply.result?.ok) return null
    // Earlier collaboration hosts return the authorized panel snapshot.
    const enabled = reply.result.value?.enabled ?? reply.result.value?.state?.enabled
    return typeof enabled === 'boolean' ? enabled : null
  }

  async check(id: unknown, signal: AbortSignal): Promise<ConnectionStatus> {
    const machine = await this.machine(id)
    if (!originOf(machine)) return unsupported()
    const grant = await this.grant(machine)
    if (!grant) return required()
    try { return await this.probe(grant, signal) }
    catch { return { state: 'unavailable', detail: '连接检查未完成，请检查网络后重试。' } }
  }

  async authorize(id: unknown, input: unknown, signal: AbortSignal): Promise<ConnectionStatus> {
    const machine = await this.machine(id), origin = originOf(machine)
    if (!origin) return unsupported()
    const url = targetLoginUrl(origin, input)
    let response: Response
    try { response = await this.request(url, { redirect: 'manual', signal }) }
    catch { throw new RegistryError('connection-failed', '无法连接目标宿主，请检查地址和网络。') }
    await response.body?.cancel()
    if (response.status === 401 || response.status === 403) throw new RegistryError('login-rejected', '目标拒绝了登录，请重新获取其启动登录链接。')
    const location = response.headers.get('location')
    if (response.status !== 303 || !location || new URL(location, url).href !== origin + '/') throw new RegistryError('unsupported-login', '目标没有返回受支持的原生登录响应。')
    const cookies = response.headers.getSetCookie().filter(c => /^dsh-auth-[a-zA-Z0-9_-]+=/.test(c))
    if (cookies.length !== 1) throw new RegistryError('unsupported-login', '目标没有返回受支持的登录凭据。')
    const raw = cookies[0]!, cookie = raw.split(';')[0]!
    const maxAge = /(?:^|;)\s*Max-Age=(\d+)(?:;|$)/i.exec(raw)?.[1]
    if (!/^dsh-auth-[a-zA-Z0-9_-]+=[a-zA-Z0-9._-]+$/.test(cookie) || !maxAge || !/;\s*HttpOnly(?:;|$)/i.test(raw)) throw new RegistryError('unsupported-login', '目标没有返回受支持的登录凭据。')
    const expiresAt = Date.now() + Number(maxAge) * 1000
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) throw new RegistryError('unsupported-login', '目标返回的登录凭据已失效。')
    const grant: Grant = { version: 1, origin, cookie, expiresAt }
    let status: ConnectionStatus
    try { status = await this.probe(grant, signal) }
    catch { throw new RegistryError('connection-failed', '目标登录后的连接检查未完成，请重试。') }
    if (status.state !== 'authenticated') return status
    signal.throwIfAborted()
    await this.machine(id)
    await this.vault.modifyRecord(targetCredentialKey(machine.id), async () => ({ kind: 'grant', payload: grant }))
    return status
  }

  /** Forgets this entry's copy; it does not revoke other target browser logins. */
  async disconnect(id: unknown): Promise<ConnectionStatus> {
    const machine = await this.machine(id)
    await this.forget(machine.id)
    return required()
  }

  async forget(id: string): Promise<void> { await this.vault.deleteRecord(targetCredentialKey(id)) }
}
