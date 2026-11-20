import { applicationPath, memberLink, membershipPath, guestLink } from './member-link.ts'
import { guestHeaders } from './access/guest.ts'
import { RegistryError, type MachineRegistry } from './registry.ts'

/** Host-side account carrier: credentials never reach the browser or destination registry. */
export interface MemberConnector {
  connect(address: string, signal: AbortSignal): Promise<{ headers(path: string, method: string): Promise<Record<string, string>> }>
}
export class MemberAccess {
  constructor(private registry: MachineRegistry, private connector: () => MemberConnector | undefined) {}
  async invitation(address: string, method: 'GET' | 'POST', signal: AbortSignal) {
    const link = memberLink(address), match = applicationPath.exec(link.pathname)
    if (!match) throw new RegistryError('invalid-invitation', '邀请地址无效。')
    const connector = this.connector()
    if (!connector) throw new RegistryError('participant-sign-in-required', '请在自己的入口连接协作账号。')
    const connection = await connector.connect(link.origin, signal)
    const response = await fetch(link.href, { method, signal, redirect: 'manual',
      headers: { ...await connection.headers(link.pathname, method), accept: 'application/json', 'content-type': 'application/json' } })
    if (!response.ok) {
      await response.body?.cancel()
      throw new RegistryError('invitation-unavailable', response.status === 401 ? '请先登录协作账号。' : response.status === 409 ? '宿主正在保存其他申请，请重试。' : '此账号无法使用该邀请，请检查账号或联系分享者。')
    }
    const result = await response.json()
    if (result.hostId !== match[1]) throw new RegistryError('participant-unverified', '邀请宿主不匹配。')
    if (result.status === 'pending' && result.memberId === null) return null
    if (result.status !== 'approved' || typeof result.memberId !== 'string' || !/^[\w-]{1,100}$/.test(result.memberId)) throw new RegistryError('participant-unverified', '宿主还未确认此账号。')
    return link.origin + '/?collaborationHost=' + match[1] + '&member=' + result.memberId
  }
  async connect(address: string, signal: AbortSignal) {
    if (membershipPath.test(new URL(address).pathname)) {
      const url = guestLink(address, true)
      const proof = await guestHeaders(this.registry.directory, url)
      const response = await fetch(url.origin + '/collaboration/host/context', { headers: proof, signal, redirect: 'error' })
      if (!response.ok) throw new RegistryError('participant-unavailable', '已退出或已被移除。')
      const context = await response.json()
      if (context.host?.id !== membershipPath.exec(url.pathname)?.[1] || context.principal?.actor?.tenantId !== membershipPath.exec(url.pathname)?.[2]) throw new RegistryError('participant-unverified', '成员入口不匹配。')
      return { guest: true, participant: false as const, member: true as const, origin: url.origin, prefix: '/collaboration/host', cookie: '', expiresAt: Date.now() + 8 * 3600_000, headers: async () => proof, name: context.principal.actor.displayName as string }
    }
    if (applicationPath.test(memberLink(address).pathname)) {
      const approved = await this.invitation(address, 'GET', signal)
      if (!approved) throw new RegistryError('invitation-pending', '申请已提交，等待宿主确认。')
      address = approved
    }
    const link = memberLink(address), adapter = this.connector()
    if (!adapter) throw new RegistryError('participant-sign-in-required', '此入口尚未配置协作账号连接。')
    const connection = await adapter.connect(link.origin, signal)
    const headers = async (path: string, method: string) => connection.headers('/collaboration/host' + path, method)
    const response = await fetch(link.origin + '/collaboration/host/context', { headers: await headers('/context', 'GET'), signal, redirect: 'manual' })
    if (!response.ok) { await response.body?.cancel(); throw new RegistryError('participant-unavailable', '账号未获授权，或邀请已撤销。') }
    const context = await response.json()
    if (context.host?.id !== link.searchParams.get('collaborationHost') || context.principal?.kind !== 'collaboration-member' || context.principal.memberId !== link.searchParams.get('member')) throw new RegistryError('participant-unverified', '邀请与当前账号或目标宿主不匹配。')
    return { participant: false as const, member: true as const, origin: link.origin, cookie: '', prefix: '/collaboration/host', expiresAt: Date.now() + 8 * 3600_000, headers, name: context.principal.actor.displayName as string }
  }
  async carrier(id: string, signal: AbortSignal) {
    const machine = (await this.registry.read()).machines.find(m => m.id === id && m.kind === 'member')
    if (!machine) throw new RegistryError('not-found', '协作入口已移除。')
    return this.connect(machine.address, signal)
  }
}
