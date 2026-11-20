import { appendPluginRecord } from '@deepseek-ai/dsh-session'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { realpathSync } from 'node:fs'
import { TargetMembers, MemberError, accountId, type Account, type MemberPrincipal, type MemberState } from './members.ts'
import { parseGrant, type PermissionGrant, type ResourceDirectory } from './permissions.ts'
import type { MachineRegistry } from '../registry.ts'
import type { AdmissionProvider } from './host.ts'

const feedbackRecord = 'plugin:collaboration/feedback'
declare module '@deepseek-ai/dsh-session' {
  interface PluginRecordMap {
    'plugin:collaboration/feedback': { id: string; actor: string; author: string; text: string }
  }
}

interface Peer { principal: any; signal: AbortSignal; dispose(): Promise<void> }
/** Optional server-side admission contract. This is not an HTTP identity assertion endpoint. */
export interface CollaborationMembers {
  ready: Promise<void>
  store: TargetMembers
  admitVerifiedAccount(account: Account): Peer
  fetch(request: Request, peer: Peer): Promise<Response>
  handle(endpoint: string, payload: unknown, signal: AbortSignal, peer: Peer): Promise<any>
}
function included(candidate: PermissionGrant, ceiling: PermissionGrant, resources: ResourceDirectory): boolean {
  if (!candidate.memberWorkspaces.every(id => ceiling.memberWorkspaces.includes(id))) return false
  if (!candidate.sharedSessions.every(id => ceiling.sharedSessions.includes(id) || ceiling.memberWorkspaces.some(w => resources.sessionsIn(w).includes(id)))) return false
  return candidate.permissions.every(p => ceiling.permissions.includes(p)) && candidate.settings.every(ns => ceiling.settings.includes(ns))
    && candidate.credentials.every(ref => ceiling.credentials.includes(ref))
}

/** Native Gateway policy and owner/delegated membership RPCs; no transport authentication is invented here. */
export function installMemberAccess(ctx: any, directory: string, registry?: MachineRegistry): void {
  ctx.inject(['remoteAccess', 'connection'], (scope: any) => {
    if (!scope.remoteAccess?.registerPolicy || !scope.connection?.fetch?.register || !scope.connection?.createPeer) return
    const peers = new Map<string, Set<Peer>>()
    const activeTurns = new Map<any, Map<string, MemberPrincipal>>()
    const allowed = (principal: MemberPrincipal, sessionId: string, action = 'session/prompt', args?: object) =>
      scope.remoteAccess.decide({ principal, action, resources: [{ kind: 'session', id: sessionId }], ...(args ? { args } : {}) }).kind === 'allow'
    const stopUnauthorizedWork = () => {
      for (const [agent, principals] of activeTurns) if ([...principals.values()].some(p => !allowed(p, agent.session.id))) agent.cancel?.({ kind: 'user' })
      if (!store.needsQueueSweep) return
      const local = scope.get('localAgent')
      if (!local?.readMemberInbox || !local?.cancelExecution) return
      for (const session of scope.get('sessions')?.list?.() ?? []) headers.set(session.id, { ...session.header, id: session.id })
      // Paused queues can belong to a cold child after restart; persisted headers are authoritative too.
      for (const session of headers.values()) {
        if (session.origin !== 'subagent') continue
        let rows: any[]
        try { rows = local.readMemberInbox(session.id).messages } catch { continue }
        for (const row of rows) {
          if (!['queued', 'running'].includes(row.status) || !row.authority) continue
          try {
            const p = JSON.parse(row.authority.principal)
            if (p.kind === 'collaboration-member' && !allowed(p, row.authority.sessionId, row.authority.action, JSON.parse(row.authority.args))) local.cancelExecution(session.id, row.id)
          } catch { /* Invalid provider ledger data is handled by its own admission boundary. */ }
        }
      }
    }
    scope.on('agent/status', ({ agent, status }: any) => { if (status === 'idle') activeTurns.delete(agent) })
    const headers = new Map<string, { id: string; parentSession?: string; cwd?: string; origin?: string }>()
    scope.on('session/created', (session: any) => { headers.set(session.id, session.header) })
    const resources: ResourceDirectory = {
      sessionsIn: id => scope.get('workspaceRegistry')?.get(id)?.sessionIds ?? [],
      workspacesOfSessions: ids => (scope.get('workspaceRegistry')?.list?.() ?? []).filter((w: any) => w.sessionIds.some((id: string) => ids.includes(id))).map((w: any) => w.id),
      fileRequestInWorkspace(workspaces, id, args) {
        const registry = scope.get('workspaceRegistry')
        const workspace = workspaces.map(w => registry?.get(w)).find(w => w?.sessionIds.includes(id))
        if (!workspace?.path) return false
        if (args.path === undefined) return true // search uses the session root
        if (typeof args.path !== 'string') return false
        try {
          const path = realpathSync(resolve(workspace.path, args.path))
          const rel = relative(workspace.path, path)
          return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)
        } catch { return false }
      },
      relatedSessions(ids) {
        for (const session of scope.get('sessions')?.list?.() ?? []) headers.set(session.id, session.header)
        const result = new Set(ids)
        let added = true
        while (added) {
          added = false
          for (const row of headers.values()) if (!result.has(row.id) && row.origin === 'subagent' && row.parentSession && result.has(row.parentSession)
            && row.cwd !== undefined && row.cwd === headers.get(row.parentSession)?.cwd) { result.add(row.id); added = true }
        }
        return [...result]
      },
    }
    const store = new TargetMembers(directory, resources, async ids => {
      // Invalidation never reissues a broader identity. Existing connections must re-admit.
      scope.remoteAccess.invalidate()
      stopUnauthorizedWork()
      await Promise.all(ids.flatMap(id => [...(peers.get(id) ?? [])]).map(peer => peer.dispose()))
    })
    const ready = (async () => {
      for (const stored of await scope.get('sessionPersistence')?.list?.() ?? []) if (stored.header) headers.set(stored.header.id, stored.header)
      await store.load()
    })()
    void ready.catch(() => {}) // Keep existing owner/local functionality usable on damaged membership storage.
    scope.remoteAccess.registerPolicy('collaboration-member', { bindings: (p: MemberPrincipal) => store.bindings(p) })
    const deny = () => { throw new MemberError('access-denied', '当前账号无权执行此操作。') }
    const authorizeChange = (principal: any, input: any, current: MemberState) => {
      if (['claim', 'guest-claim', 'guest-leave'].includes(input.action)) return deny()
      if (input.action === 'invite') {
        const directory = scope.get('workspaceRegistry')
        const exists = input.kind === 'workspace' ? directory?.get(input.resource)
          : directory?.list?.().some((w: any) => w.sessionIds.includes(input.resource))
        if (!exists) throw new MemberError('invalid-resource', '请选择宿主上已有的工作区或会话。')
      }
      if (input.action === 'put' && input.account?.providerId === 'dsh-guest') return deny()
      if (principal.kind === 'owner') return
      const caller = current.enabled && current.members.find(m => m.id === principal.memberId && accountId(m.account) === accountId(principal.actor))
      if (!caller || (caller.expiresAt !== null && caller.expiresAt <= Date.now()) || !caller.grant.permissions.includes('members.manage')) return deny()
      // Only the owner enables/disables host access. Delegation is bounded by the caller's own authority.
      if (!['put', 'revoke'].includes(input.action)) return deny()
      const target = input.action === 'revoke' ? current.members.find(m => m.id === input.id)
        : current.members.find(m => accountId(m.account) === accountId(input.account ?? {}))
      if (target && (!included(target.grant, caller.grant, resources) || input.action === 'revoke' && current.invites?.some(i => !i.revoked && (i.memberId === target.id || i.recipient && accountId(i.recipient) === accountId(target.account))))) return deny()
      if (input.action === 'put') {
        if (!included(parseGrant(input.grant), caller.grant, resources)) return deny()
        if (caller.expiresAt !== null && (input.expiresAt === null || input.expiresAt > caller.expiresAt)) return deny()
      }
    }
    const visibleState = (state: MemberState, owner: boolean) => {
      if (!owner) delete state.invites
      return state
    }
    const service: CollaborationMembers = {
      ready, store,
      admitVerifiedAccount(account) {
        const principal = store.principalForVerifiedAccount(account)
        const peer: Peer = scope.connection.createPeer({ principal, interactions: 'answer' })
        const set = peers.get(principal.memberId) ?? new Set(); set.add(peer); peers.set(principal.memberId, set)
        const expiresAt = store.effectiveMember(principal.memberId)!.expiresAt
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
      async fetch(request, peer) {
        const endpoint = new URL(request.url).pathname.slice('/api/'.length)
        if (request.method !== 'POST' || request.headers.get('content-type')?.split(';')[0] !== 'application/json') return new Response(null, { status: 415 })
        // Membership changes are small documents; do not buffer an unbounded body.
        let text = ''
        const reader = request.body?.getReader()
        if (!reader) return new Response(null, { status: 400 })
        const decoder = new TextDecoder(); let bytes = 0
        try {
          while (true) { const item = await reader.read(); if (item.done) break; bytes += item.value.byteLength; if (bytes > 65536) { await reader.cancel(); return new Response(null, { status: 413 }) }; text += decoder.decode(item.value, { stream: true }) }
          text += decoder.decode()
          const body = JSON.parse(text)
          if (body.type !== 'client-request' || body.method !== endpoint || typeof body.rpcId !== 'string' || body.rpcId.length > 200) return new Response(null, { status: 400 })
          return Response.json({ type: 'server-response', rpcId: body.rpcId, result: await service.handle(endpoint, body.payload, request.signal, peer) }, { headers: { 'cache-control': 'no-store' } })
        } catch { return new Response(null, { status: 400 }) }
        finally { reader.releaseLock() }
      },
      async handle(endpoint, payload: any, signal, peer) {
        try {
          await ready; signal.throwIfAborted(); peer.signal.throwIfAborted()
          if (peer.principal.kind !== 'owner' && peer.principal.kind !== 'collaboration-member') return deny()
          if (!['collaborationMembers/state', 'collaborationMembers/update', 'collaborationMembers/context', 'collaborationMembers/people', 'collaborationMembers/feedback', 'collaborationMembers/addFeedback'].includes(endpoint)) throw new MemberError('not-found', '不支持的成员操作。')
          const request = payload?.args?.request
          const sessionId = request?.sessionId
          const feedback = endpoint.endsWith('/feedback') || endpoint.endsWith('/addFeedback')
          if ((endpoint.endsWith('/people') || feedback) && (typeof sessionId !== 'string' || !sessionId || sessionId.length > 200)) return deny()
          if (scope.remoteAccess.decide({ principal: peer.principal, action: endpoint, resources: endpoint.endsWith('/people') || feedback ? [{ kind: 'session', id: sessionId }] : [{ kind: 'global' }] }).kind !== 'allow') return deny()
          if (feedback) {
            const live = scope.get('sessions')?.get(sessionId)
            if (endpoint.endsWith('/addFeedback')) {
              const text = request.text?.trim()
              if (typeof text !== 'string' || !text || text.length > 4000 || typeof request.id !== 'string' || !/^[a-f0-9-]{36}$/i.test(request.id)) throw new MemberError('invalid', '留言内容或标识无效。')
              const session = live ?? (await scope.get('sessionController')?.resolveAgent(sessionId))?.agent?.session
              signal.throwIfAborted(); peer.signal.throwIfAborted()
              if (!session) throw new MemberError('unavailable', '此会话暂时无法保存留言。')
              const author = peer.principal.kind === 'owner' ? '宿主用户' : peer.principal.actor.displayName
              const actor = peer.principal.kind === 'owner' ? 'owner' : accountId(peer.principal.actor)
              if (!session.snapshotEvents().some((e: any) => e.type === feedbackRecord && e.data.id === request.id && e.data.actor === actor)) {
                appendPluginRecord(session, feedbackRecord, { id: request.id, actor, author, text })
              }
              return { ok: true, value: true }
            }
            const events = live?.snapshotEvents() ?? (await scope.get('sessionQuery')?.readSession(sessionId, signal))?.events ?? []
            return { ok: true, value: events.filter((e: any) => e.type === feedbackRecord).slice(-100).map((e: any) => ({ seq: e.seq, text: e.data.text, author: e.data.author })) }
          }
          if (endpoint.endsWith('/people')) {
            const state = store.snapshot()
            const now = Date.now()
            const joined = new Set(state.invites?.filter(i => i.kind === 'session' && i.resource === sessionId && !i.revoked && (i.expiresAt === null || i.expiresAt > now)).map(i => i.memberId))
            const people = state.enabled ? state.members.flatMap(member => {
              if (!store.effectiveMember(member.id)) return []
              if (!joined.has(member.id) && !member.grant.sharedSessions.includes(sessionId)) return []
              const principal = { kind: 'collaboration-member', memberId: member.id, actor: { ...member.account, displayName: member.name } }
              const can = (action: string) => scope.remoteAccess.decide({ principal, action, resources: [{ kind: 'session', id: sessionId }] }).kind === 'allow'
              return can('session/list') ? [{ identityKey: accountId(member.account), label: member.name, mode: can('session/prompt') ? 'write' : 'view' }] : []
            }) : []
            return { ok: true, value: { available: state.enabled, people, additionalAccess: false, ...(peer.principal.kind === 'collaboration-member' ? { currentIdentityKey: accountId(peer.principal.actor) } : {}) } }
          }
          if (endpoint.endsWith('/context')) {
            const provider: AdmissionProvider | undefined = scope.get('collaborationAdmission')
            const owner = peer.principal.kind === 'owner'
            const canManage = owner || scope.remoteAccess.decide({ principal: peer.principal, action: 'collaborationMembers/update', resources: [{ kind: 'global' }] }).kind === 'allow'
            const directory = scope.get('workspaceRegistry')
            const workspaces = (directory?.list?.() ?? []).filter((row: any) => owner || scope.remoteAccess.decide({ principal: peer.principal, action: 'workspace/follow', resources: [{ kind: 'workspace', id: row.id }] }).kind === 'allow').map((row: any) => ({ id: row.id, name: row.title ?? row.name ?? row.path,
              sessions: (row.sessionIds ?? []).filter((id: string) => owner || scope.remoteAccess.decide({ principal: peer.principal, action: 'session/list', resources: [{ kind: 'session', id }] }).kind === 'allow')
                .map((id: string) => ({ id, name: id })) }))
            const sessionRows = workspaces.flatMap((w: any) => w.sessions)
            const titles = await scope.get('sessionQuery')?.readTitleSnapshots?.(sessionRows.map((s: any) => s.id), signal) ?? []
            const names = new Map(titles.filter((t: any) => t.status === 'fulfilled' && t.value.title).map((t: any) => [t.value.session.id, t.value.title.title]))
            for (const row of sessionRows) row.name = names.get(row.id) ?? row.id
            return { ok: true, value: { host: registry ? (await registry.read()).entry : undefined, origin: provider?.publicOrigin,
              sharedCanvas: typeof scope.get('canvasBoard')?.sharedBoard === 'function',
              workspaceGames: typeof scope.get('gameStore')?.workspaceGames === 'function',
              accountSource: provider?.label, accounts: canManage ? await provider?.accounts?.() ?? [] : [], workspaces,
              settings: owner ? (scope.get('settings')?.describe({ redactSecrets: true }) ?? []).map((row: any) => row.ns).filter((ns: string) => !/collaboration/i.test(ns)) : [],
              owner, canManage, state: visibleState(store.snapshot(), owner) } }
          }
          const value = endpoint.endsWith('/state') ? store.snapshot() : await store.update(payload?.args?.request, current => {
            signal.throwIfAborted(); peer.signal.throwIfAborted()
            authorizeChange(peer.principal, payload?.args?.request, current)
          })
          return { ok: true, value: visibleState(value, peer.principal.kind === 'owner') }
        } catch (error) {
          return { ok: false, error: { code: error instanceof MemberError ? error.code : 'request-failed', message: error instanceof MemberError ? error.message : '成员操作未完成，请刷新后重试。', details: {} } }
        }
      },
    }
    scope.provide('collaborationMembers', service)
    // Other processes sharing this state directory must also terminate already-open streams after a grant change.
    scope.effect(() => {
      const timer = setInterval(() => { store.refresh(); stopUnauthorizedWork() }, 1000); timer.unref?.()
      return () => clearInterval(timer)
    })
    // Gateway owns the shared /api interceptor. Exact owner routes coexist with it;
    // authenticated member transport calls the same handler with its verified Peer.
    for (const method of ['state', 'update', 'context', 'people', 'feedback', 'addFeedback']) scope.connection.fetch.register({
      path: '/api/collaborationMembers/' + method, methods: ['POST'], requestBody: 'buffered',
      fetch: (request: Request) => service.fetch(request, scope.connection.browserPeer),
    })
    scope.effect(() => () => Promise.all([...peers.values()].flatMap(set => [...set]).map(peer => peer.dispose())))
    scope.on('webserver/index-inject', (table: any[], peer: Peer) => {
      if (peer.principal.kind !== 'collaboration-member') return
      const grant = store.effectiveMember(peer.principal.memberId)?.grant
      table.push({ kind: 'global', name: '__DSH_COLLABORATION_MEMBER__', value: { ...peer.principal, sharedSessions: grant?.sharedSessions ?? [] } })
    })
    // The native queue persists the trusted caller. Recheck when a queued turn is about to execute.
    scope.on('agent/pre-step', async ({ agent }: any, next: () => Promise<any>) => {
      const decision = await next()
      if (decision.kind !== 'enter') return decision
      const principals = activeTurns.get(agent) ?? new Map<string, MemberPrincipal>()
      for (const message of decision.messages) {
        const principal = message.source.kind === 'user' ? message.source.principal : undefined
        if (principal?.kind !== 'collaboration-member') continue
        if (!allowed(principal, agent.session.id)) return { kind: 'reject' }
        principals.set(principal.memberId, principal)
      }
      if ([...principals.values()].some(p => !allowed(p, agent.session.id))) return { kind: 'reject' }
      if (principals.size) activeTurns.set(agent, principals)
      return decision
    })
  })
}
