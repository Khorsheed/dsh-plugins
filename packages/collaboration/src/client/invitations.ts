/** Narrow structural face of the optional, official liveshareShares Remote. */
type Result<T> = { ok: true; value: T } | { ok: false; error: { message?: string; code?: string } }
export interface ShareAccess {
  mode: 'open' | 'selected'
  shareAllowedSubjectIds: readonly string[]
  deploymentAllowedSubjectIds: readonly string[]
  broadenedByDeploymentSubjects: boolean
  identityKeyAcl: boolean
}
export interface SharePolicy { plugin: string; mode: 'selected' | 'none' | 'all'; endpoints?: readonly string[] }
export interface InvitationShare {
  shareId: string
  sessionId: string
  sessionIds: readonly string[]
  link: string
  sessionMode: 'view' | 'write'
  allowsFork: boolean
  viewerPluginAccess?: string
  viewerPlugins: readonly SharePolicy[]
  access?: ShareAccess
  online: boolean
  expiresAt?: string
}
export interface ShareRemote {
  relay(): Promise<Result<{ effective?: string }>>
  identity(request: object): Promise<Result<{ state: string; displayName?: string }>>
  capabilities(): Promise<Result<{ capabilities: readonly { plugin: string; endpoints: readonly string[] }[] }>>
  list(): Promise<Result<{ shares: readonly InvitationShare[] }>>
  create(request: { sessionId: string; sessionTitle: string; accessMode: 'selected'; allowedSubjectIds: string[]; sessionMode: 'write'; allowsFork: false; ttlMinutes: number }): Promise<Result<{ shareId: string; link: string; access: ShareAccess }>>
  addSessions(request: { shareId: string; sessionIds: string[] }): Promise<Result<{ sessionIds: readonly string[] }>>
  setCapabilities(request: { shareId: string; viewerPluginAccess: 'custom'; viewerPlugins: SharePolicy[] }): Promise<Result<unknown>>
  stop(request: { shareId: string }): Promise<Result<{ ok: true; relay?: 'unreachable' }>>
}
export interface RoomScope {
  room: boolean
  /** Only durable Room members whose registry parent is the requested Session. */
  children: string[]
}
export interface InvitationRead {
  relay?: string
  identity: string
  shares: readonly InvitationShare[]
}

export function unwrap<T>(result: Result<T>): T {
  if (!result.ok) {
    if (['liveshareShares/session-workspace-unknown', 'liveshareShares/session-workspace-mismatch'].includes(result.error.code ?? '')) {
      throw Error('当前宿主要求 Room 和成员会话属于同一工作区。请确认成员使用该工作区目录，并已完成一次对话；不同目录的成员暂不能一起分享。')
    }
    throw Error(result.error.message ?? result.error.code ?? '分享操作失败，请重试。')
  }
  return result.value
}

/** Never select entire plugins: future endpoints must not silently become participant grants. */
const ENDPOINTS = new Set([
  'room/isRoom', 'room/getState', 'room/postMessage', 'room/getParticipants',
  'localAgentGateway/memberOf', 'localAgentGateway/memberModel', 'localAgentGateway/memberContext',
  'localAgentGateway/memberInbox', 'localAgentGateway/memberConfiguration', 'localAgentGateway/memberDirectory',
  'localAgentGateway/memberBackgroundTasks', 'localAgentGateway/memberTools',
  'localAgentGateway/followMemberOutput', 'localAgentGateway/followMemberConfiguration', 'localAgentGateway/followMembers',
  'localAgentGateway/promptMember', 'localAgentGateway/stopMember', 'localAgentGateway/controlMemberInbox',
])

export function identityKey(input: string): string {
  const text = input.trim()
  if (text.length > 2048) throw Error('身份标识过长。')
  try {
    const parts = text.split(':').map(decodeURIComponent)
    if (parts.length !== 3 || parts.some(part => !part || /[\x00-\x1f\x7f]/.test(part))) throw Error()
    return parts.map(encodeURIComponent).join(':')
  } catch { throw Error('请填写完整的账号身份标识（提供方:租户:账号），不能使用显示名称。') }
}

export function singleRecipient(access: ShareAccess | undefined): string | undefined {
  if (!access || access.mode !== 'selected' || access.identityKeyAcl !== true || access.broadenedByDeploymentSubjects
    || access.deploymentAllowedSubjectIds.length || access.shareAllowedSubjectIds.length !== 1) return
  try {
    const key = identityKey(access.shareAllowedSubjectIds[0]!)
    return key === access.shareAllowedSubjectIds[0] ? key : undefined
  } catch { return }
}

export function participationPolicies(offers: readonly { plugin: string; endpoints: readonly string[] }[], scope: RoomScope): SharePolicy[] {
  const groups = offers.map(offer => ({ plugin: offer.plugin, mode: 'selected' as const,
    endpoints: offer.endpoints.filter(endpoint => ENDPOINTS.has(endpoint)
      && (endpoint.startsWith('room/') ? scope.room : scope.children.length > 0)) }))
    .filter(group => group.endpoints.length > 0)
  const selected = new Set(groups.flatMap(group => group.endpoints))
  if (scope.room && ['room/isRoom', 'room/getState', 'room/postMessage'].some(endpoint => !selected.has(endpoint))) throw Error('当前宿主尚未提供 Room 对话分享能力。')
  if (scope.children.length && ['localAgentGateway/memberOf', 'localAgentGateway/promptMember', 'localAgentGateway/followMembers'].some(endpoint => !selected.has(endpoint))) throw Error('当前宿主尚未提供成员续聊分享能力。')
  return groups
}

/** Each recipient has an official selected share, so stopping it cannot revoke a different recipient. */
export class SessionInvitations {
  private busy = false
  constructor(private readonly remote: ShareRemote, readonly sessionId: string,
    private readonly scope: () => Promise<RoomScope>) {}

  async read(): Promise<InvitationRead> {
    const relay = unwrap(await this.remote.relay()).effective
    const shares = unwrap(await this.remote.list()).shares.filter(share => share.sessionId === this.sessionId)
    if (!relay) return { identity: 'unconfigured', shares }
    const identity = await this.remote.identity({ relay }).catch(() => undefined)
    return { relay, identity: identity?.ok ? identity.value.state : 'unavailable', shares }
  }

  private async exclusive<T>(action: () => Promise<T>): Promise<T> {
    if (this.busy) throw Error('上一项分享操作尚未完成。')
    this.busy = true
    try { return await action() } finally { this.busy = false }
  }

  async invite(recipient: string, title: string, ttlMinutes = 1440): Promise<string> {
    return this.exclusive(async () => {
      const key = identityKey(recipient)
      if (!Number.isSafeInteger(ttlMinutes) || ttlMinutes <= 0 || ttlMinutes > 10080) throw Error('请选择有效的邀请时长。')
      const state = await this.read()
      if (!state.relay || state.identity !== 'verified') throw Error('请先在原生分享界面配置分享服务并完成登录。')
      if (state.shares.some(share => singleRecipient(share.access) === key)) throw Error('此账号已有分享授权，请检查现有邀请，或先停止旧分享。')
      const scope = await this.scope()
      const policies = participationPolicies(unwrap(await this.remote.capabilities()).capabilities, scope)
      const created = unwrap(await this.remote.create({ sessionId: this.sessionId, sessionTitle: title,
        accessMode: 'selected', allowedSubjectIds: [key], sessionMode: 'write', allowsFork: false, ttlMinutes }))
      try {
        if (singleRecipient(created.access) !== key) throw Error('分享服务扩大了邀请范围，不能作为单人授权。')
        const url = new URL(created.link)
        if (url.origin !== new URL(state.relay).origin || url.username || url.password || url.searchParams.get('shareId') !== created.shareId) throw Error('分享服务返回了不匹配的邀请地址。')
        if (scope.children.length) unwrap(await this.remote.addSessions({ shareId: created.shareId, sessionIds: scope.children }))
        unwrap(await this.remote.setCapabilities({ shareId: created.shareId, viewerPluginAccess: 'custom', viewerPlugins: policies }))
        return created.link
      } catch (error) {
        try { unwrap(await this.remote.stop({ shareId: created.shareId })) }
        catch { throw Error(`邀请未完成，且无法确认停止分享 ${created.shareId}。请在分享列表中停止后再试。`) }
        throw error
      }
    })
  }

  async syncMembers(shareId: string): Promise<void> {
    return this.exclusive(async () => {
      const share = (await this.read()).shares.find(row => row.shareId === shareId)
      if (!share || !singleRecipient(share.access) || share.sessionMode !== 'write' || share.allowsFork) throw Error('此分享不是可单独管理的协作者授权。')
      // Never silently replace capabilities that the owner customized in the native panel.
      if (share.viewerPluginAccess === 'all' || share.viewerPlugins.some(policy => policy.mode === 'all' || policy.endpoints?.some(endpoint => !ENDPOINTS.has(endpoint)))) throw Error('此分享已有自定义权限，请使用原生分享界面管理。')
      const scope = await this.scope()
      const expected = new Set([this.sessionId, ...scope.children])
      if (share.sessionIds.some(id => !expected.has(id))) throw Error('此分享包含额外或已移除的会话，请停止后重新邀请。')
      const policies = participationPolicies(unwrap(await this.remote.capabilities()).capabilities, scope)
      if (scope.children.length) unwrap(await this.remote.addSessions({ shareId, sessionIds: scope.children }))
      unwrap(await this.remote.setCapabilities({ shareId, viewerPluginAccess: 'custom', viewerPlugins: policies }))
    })
  }

  async stop(shareId: string): Promise<{ relay?: 'unreachable' }> {
    return this.exclusive(async () => {
      // Stopping must still work when identity refresh or the Relay is unavailable.
      // The official owner-only endpoint owns authorization and local revocation.
      return unwrap(await this.remote.stop({ shareId }))
    })
  }
}

/** Optional Room/local-agent integrations; ordinary Sessions need neither package. */
export async function currentRoomScope(ctx: any, sessionId: string): Promise<RoomScope> {
  const room = ctx.get('remote:room')
  if (!room || !unwrap<boolean>(await room.isRoom({ sessionId }))) return { room: false, children: [] }
  const state = unwrap<any>(await room.getState({ sessionId }))
  if (!state.ok) throw Error('无法读取当前 Room 成员，请刷新后重试。')
  const ids: string[] = [...new Set<string>(state.value.members.map((member: any) => member.childSessionId).filter((id: unknown): id is string => typeof id === 'string' && id !== sessionId))]
  const members = ctx.get('remote:localAgentGateway')
  if (ids.length && !members) throw Error('成员会话信息暂不可用，尚未创建邀请。')
  for (const id of ids) {
    const member = unwrap<{ parentSessionId: string } | null>(await members.memberOf(id))
    if (!member || member.parentSessionId !== sessionId) throw Error('无法确认成员会话归属，尚未创建邀请。')
  }
  return { room: true, children: ids }
}
