import { memberLink } from './member-link.ts'
import { RegistryError, type MachineRegistry } from './registry.ts'

/** Host-side account carrier: credentials never reach the browser or destination registry. */
export interface MemberConnector {
  connect(address: string, signal: AbortSignal): Promise<{ headers(path: string, method: string): Promise<Record<string, string>> }>
}
export class MemberAccess {
  constructor(private registry: MachineRegistry, private connector: () => MemberConnector | undefined) {}
  async connect(address: string, signal: AbortSignal) {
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
