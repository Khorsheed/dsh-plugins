import { RegistryError, type MachineRegistry } from './registry.ts'
import { invitationAddress } from './client/connections.ts'

/** Optional account adapter. Implementations authenticate as this entry's user, never as the share owner. */
export interface ParticipantConnector {
  connect(invitation: string, signal: AbortSignal): Promise<{
    request(path: string, init: RequestInit): Promise<Response>
  }>
}

/** Pins every read/write to one invitation and retains the official viewer transport and policy. */
export class ParticipantAccess {
  constructor(private registry: MachineRegistry, private connector: () => ParticipantConnector | undefined) {}

  async connect(address: string, signal: AbortSignal) {
    const invitation = new URL(invitationAddress(address))
    const adapter = this.connector()
    if (!adapter) throw new RegistryError('participant-sign-in-required', '当前实例尚未接入分享账号授权，请先完成账号连接。')
    const connected = await adapter.connect(invitation.href, signal)
    const shareId = invitation.searchParams.get('shareId')!
    const request = async (path: string, init: RequestInit = {}): Promise<Response> => {
      const url = new URL(path, invitation.origin)
      const method = init.method ?? 'GET'
      const ids = url.searchParams.getAll('shareId')
      if (url.origin !== invitation.origin || url.username || url.password || url.hash || url.searchParams.has('token')
        || ids.length > 1 || ids.some(id => id !== shareId)
        || (method === 'POST' ? url.pathname !== '/__share/rpc' : !['GET', 'HEAD'].includes(method)
          || !(url.pathname === '/' || url.pathname === '/__liveshare/context' || url.pathname.startsWith('/assets/') || url.pathname.startsWith('/plugins/') || ['/favicon.ico', '/manifest.json'].includes(url.pathname)))) {
        throw new RegistryError('participant-path-denied', '此连接只能访问获邀请的会话。')
      }
      if (['/', '/__share/rpc', '/__liveshare/context'].includes(url.pathname)) url.searchParams.set('shareId', shareId)
      const headers = new Headers()
      const incoming = new Headers(init.headers)
      for (const key of ['content-type', 'accept', 'range']) if (incoming.has(key)) headers.set(key, incoming.get(key)!)
      return connected.request(url.pathname + url.search, { ...init, headers, redirect: 'manual' })
    }
    return { participant: true as const, origin: invitation.origin, expiresAt: Date.now() + 8 * 3600_000, request }
  }

  async inspect(address: string, signal: AbortSignal): Promise<{ displayName: string }> {
    const connection = await this.connect(address, signal)
    const response = await connection.request('/__liveshare/context', { signal })
    if (!response.ok) {
      await response.body?.cancel()
      throw new RegistryError('participant-unavailable', response.status === 410 ? '邀请已停止或失效，请向协作方获取新的邀请。' : '此账号尚未获准加入，或分享暂不可用。')
    }
    const context = await response.json()
    if (typeof context?.viewer?.subjectId !== 'string' || !context.viewer.subjectId) throw new RegistryError('participant-unverified', '分享服务未确认当前账号，无法接受邀请。')
    return { displayName: typeof context.viewer.displayName === 'string' ? context.viewer.displayName.slice(0, 80) : context.viewer.subjectId.slice(0, 80) }
  }

  async carrier(id: string, signal: AbortSignal) {
    const machine = (await this.registry.read()).machines.find(m => m.id === id && m.kind === 'share')
    if (!machine) throw new RegistryError('not-found', '协作入口已移除。')
    return this.connect(machine.address, signal)
  }
}
