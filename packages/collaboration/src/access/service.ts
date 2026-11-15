import { TargetMembers, MemberError, accountId, type Account, type MemberPrincipal, type MemberState } from './members.ts'
import { parseGrant, type PermissionGrant, type ResourceDirectory } from './permissions.ts'

interface Peer { principal: any; signal: AbortSignal; dispose(): Promise<void> }
/** Optional server-side admission contract. This is not an HTTP identity assertion endpoint. */
export interface CollaborationMembers {
  ready: Promise<void>
  store: TargetMembers
  admitVerifiedAccount(account: Account): Peer
  handle(endpoint: string, payload: unknown, signal: AbortSignal, peer: Peer): Promise<any>
}
function included(candidate: PermissionGrant, ceiling: PermissionGrant, resources: ResourceDirectory): boolean {
  const sessions = new Set([...ceiling.sessions, ...ceiling.workspaces.flatMap(id => [...resources.sessionsIn(id)])])
  return candidate.permissions.every(p => ceiling.permissions.includes(p)) && candidate.sessions.every(id => sessions.has(id))
    && candidate.workspaces.every(id => ceiling.workspaces.includes(id)) && candidate.settings.every(ns => ceiling.settings.includes(ns))
    && candidate.credentials.every(ref => ceiling.credentials.includes(ref))
}

/** Native Gateway policy and owner/delegated membership RPCs; no transport authentication is invented here. */
export function installMemberAccess(ctx: any, directory: string): void {
  ctx.inject(['remoteAccess', 'connection'], (scope: any) => {
    if (!scope.remoteAccess?.registerPolicy || !scope.connection?.rpc?.intercept || !scope.connection?.createPeer) return
    const peers = new Map<string, Set<Peer>>()
    const resources: ResourceDirectory = { sessionsIn: id => scope.get('workspaceRegistry')?.get(id)?.sessionIds ?? [] }
    const store = new TargetMembers(directory, resources, async ids => {
      // Invalidation never reissues a broader identity. Existing connections must re-admit.
      scope.remoteAccess.invalidate()
      await Promise.all(ids.flatMap(id => [...(peers.get(id) ?? [])]).map(peer => peer.dispose()))
    })
    const ready = store.load()
    void ready.catch(() => {}) // Keep existing owner/local functionality usable on damaged membership storage.
    scope.remoteAccess.registerPolicy('collaboration-member', { bindings: (p: MemberPrincipal) => store.bindings(p) })
    const deny = () => { throw new MemberError('access-denied', '当前账号无权执行此操作。') }
    const authorizeChange = (principal: any, input: any, current: MemberState) => {
      if (principal.kind === 'owner') return
      const caller = current.enabled && current.members.find(m => m.id === principal.memberId && accountId(m.account) === accountId(principal.actor))
      if (!caller || (caller.expiresAt !== null && caller.expiresAt <= Date.now()) || !caller.grant.permissions.includes('members.manage')) return deny()
      // Only the owner enables/disables host access. Delegation is bounded by the caller's own authority.
      if (input.action === 'enable') return deny()
      const target = input.action === 'revoke' ? current.members.find(m => m.id === input.id)
        : current.members.find(m => accountId(m.account) === accountId(input.account ?? {}))
      if (target && !included(target.grant, caller.grant, resources)) return deny()
      if (input.action === 'put') {
        if (!included(parseGrant(input.grant), caller.grant, resources)) return deny()
        if (caller.expiresAt !== null && (input.expiresAt === null || input.expiresAt > caller.expiresAt)) return deny()
      }
    }
    const service: CollaborationMembers = {
      ready, store,
      admitVerifiedAccount(account) {
        const principal = store.principalForVerifiedAccount(account)
        const peer: Peer = scope.connection.createPeer({ principal, interactions: 'none' })
        const set = peers.get(principal.memberId) ?? new Set(); set.add(peer); peers.set(principal.memberId, set)
        const expiresAt = store.snapshot().members.find(m => m.id === principal.memberId)!.expiresAt
        let timer: ReturnType<typeof setTimeout> | undefined
        const expire = () => {
          if (expiresAt === null || peer.signal.aborted) return
          const remaining = expiresAt - Date.now()
          if (remaining <= 0) { scope.remoteAccess.invalidate(principal); void peer.dispose(); return }
          timer = setTimeout(expire, Math.min(remaining, 2_147_483_647)); timer.unref?.()
        }
        const remove = () => { if (timer) clearTimeout(timer); set.delete(peer); if (!set.size) peers.delete(principal.memberId) }
        peer.signal.addEventListener('abort', remove, { once: true }); expire()
        return peer
      },
      async handle(endpoint, payload: any, signal, peer) {
        try {
          await ready; signal.throwIfAborted(); peer.signal.throwIfAborted()
          if (peer.principal.kind !== 'owner' && peer.principal.kind !== 'collaboration-member') return deny()
          if (!['collaborationMembers/state', 'collaborationMembers/update'].includes(endpoint)) throw new MemberError('not-found', '不支持的成员操作。')
          if (scope.remoteAccess.decide({ principal: peer.principal, action: endpoint, resources: [{ kind: 'global' }] }).kind !== 'allow') return deny()
          const value = endpoint.endsWith('/state') ? store.snapshot() : await store.update(payload?.args?.request, current => {
            signal.throwIfAborted(); peer.signal.throwIfAborted()
            authorizeChange(peer.principal, payload?.args?.request, current)
          })
          return { ok: true, value }
        } catch (error) {
          return { ok: false, error: { code: error instanceof MemberError ? error.code : 'request-failed', message: error instanceof MemberError ? error.message : '成员操作未完成，请刷新后重试。', details: {} } }
        }
      },
    }
    scope.provide('collaborationMembers', service)
    // Other processes sharing this state directory must also terminate already-open streams after a grant change.
    scope.effect(() => {
      const timer = setInterval(() => store.refresh(), 1000); timer.unref?.()
      return () => clearInterval(timer)
    })
    scope.effect(() => scope.connection.rpc.intercept('/api', (endpoint: string) => endpoint.startsWith('collaborationMembers/'), service.handle))
    scope.effect(() => () => Promise.all([...peers.values()].flatMap(set => [...set]).map(peer => peer.dispose())))
    scope.on('webserver/index-inject', (table: any[], peer: Peer) => {
      if (peer.principal.kind === 'collaboration-member') table.push({ kind: 'global', name: '__DSH_COLLABORATION_MEMBER__', value: peer.principal })
    })
    // The native queue persists the trusted caller. Recheck when a queued turn is about to execute.
    scope.on('agent/pre-step', async ({ agent }: any, next: () => Promise<any>) => {
      const decision = await next()
      if (decision.kind !== 'enter') return decision
      for (const message of decision.messages) {
        const principal = message.source.kind === 'user' ? message.source.principal : undefined
        if (principal?.kind !== 'collaboration-member') continue
        if (scope.remoteAccess.decide({ principal, action: 'session/prompt', resources: [{ kind: 'session', id: agent.session.id }] }).kind !== 'allow') return { kind: 'reject' }
      }
      return decision
    })
  })
}
