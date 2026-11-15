import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { Context } from '@deepseek-ai/cordis'
import { installAgentProbe, observeAgentProbe } from './agent-probe.ts'
import { installSwitchPage } from './switch-page.ts'
import { installEntryPage } from './entry-page.ts'
import { installNativePage } from './native-page.ts'
import { seedCatalog } from './catalog-fixture.ts'
import { nativeExecutionBindings, nativeMemberBindings } from './native-execution.ts'

export const inject = ['room', 'gameStore', 'agents', 'sessions', 'connection', 'typertGateway', 'remoteAccess', 'webServer', 'workspaceRegistry']
const sessionId = SessionId('11111111-1111-4111-8111-111111111111')

/** Loopback experiment only. No owner impersonation and no production credentials. */
export async function apply(ctx: Context): Promise<void> {
  try { await start(ctx) } catch (error) { console.error('[multi-host-probe]', error); throw error }
}

async function start(ctx: Context): Promise<void> {
  console.log('[multi-host-probe] services ready')
  const configFile = process.env.DSH_MULTI_HOST_PROBE_CONFIG
  if (!configFile) return
  const config = JSON.parse(await readFile(configFile, 'utf8'))
  const { id, origin, projectRoot, hosts } = config
  if (new URL(origin).hostname !== '127.0.0.1') throw new Error('Probe requires loopback')
  await mkdir(projectRoot, { recursive: true })
  if (config.officialMode) {
    const saved = await readFile(join(projectRoot, '../official-fixture.json'), 'utf8').catch((error) => { if (error.code === 'ENOENT') return undefined; throw error })
    if (saved) {
      const fixture = JSON.parse(saved)
      await ctx.agents.resume({ resumeSessionId: sessionId })
      const session = ctx.sessions.get(sessionId)!
      const agent = observeAgentProbe(ctx, session, { root: fixture.projectRoot, id: fixture.projectId }, () => {}, fixture.targetId)
      await readyOfficialCoordinator(ctx, agent.targetId)
      installOfficialDiagnostics(ctx, origin, agent)
      return
    }
  }
  await ctx.agents.create({ sessionId, meta: { cwd: projectRoot } })
  console.log('[multi-host-probe] session ready')
  const promoted = await ctx.room.ensureRoom(sessionId, config.participantsMode ? undefined : { routing: { mode: 'discussion' } })
  if (!promoted.ok) throw new Error(JSON.stringify(promoted))
  const project = await ctx.gameStore.create({ title: `${id} game`, pitch: `${id} original`, elementTypes: '角色', artStyle: 'pixel' }, promoted.session)
  if (!project.ok) throw new Error(JSON.stringify(project))
  console.log('[multi-host-probe] project ready')
  const title = ctx.get('sessionTitle') as any
  title?.rename?.(promoted.session, `${id} Room`)
  if (config.pageMode) {
    if (!config.participantsMode) await ctx.room.postDiscussionMessage({ sessionId, requestId: 'native-page-seed', text: `${id.toUpperCase()}_NATIVE_HISTORY`, author: { source: 'multi-host-probe', id: 'Alice', displayName: 'Alice' } })
    await ctx.agents.create({ sessionId: SessionId('22222222-2222-4222-8222-222222222222'), meta: { cwd: projectRoot } })
    const hiddenSession = ctx.sessions.get(SessionId('22222222-2222-4222-8222-222222222222'))!
    title?.rename?.(hiddenSession, `${id} PRIVATE_UNGRANTED`)
    await ctx.sessions.flush(hiddenSession)
  }
  await ctx.sessions.flush(promoted.session)
  console.log('[multi-host-probe] flushed')
  await writeFile(join(project.project.root, 'index.html'), '<canvas id="game" width="480" height="240"></canvas><script>const c=document.querySelector("canvas");const x=c.getContext("2d");x.fillStyle="#102c35";x.fillRect(0,0,480,240);x.fillStyle="#60dab5";x.fillRect(210,90,60,60);window.dshGame={ready:true,step(){},input(){},state(){return {}}}</script>')
  // Official acceptance uses only the host's Liveshare policy and transport.
  // This branch seeds content and exposes owner-only diagnostics; no lab participant policy.
  if (config.officialMode) {
    const workspace = await ctx.workspaceRegistry.create(projectRoot, '多人协作验收')
    await workspace.attachSession(sessionId)
    const agent = await installAgentProbe(ctx, promoted.session, project.project, () => {}, config.agentProvider, projectRoot)
    await readyOfficialCoordinator(ctx, agent.targetId)
    await ctx.sessions.flush(promoted.session)
    await writeFile(join(projectRoot, '../official-fixture.json'), JSON.stringify({ sessionId, projectId: project.project.id, projectRoot: project.project.root, targetId: agent.targetId }), { mode: 0o600 })
    installOfficialDiagnostics(ctx, origin, agent)
    return
  }
  const peers = new Map<string, any>()
  const revoked = new Set<string>()
  console.log('[multi-host-probe] fixture written')
  const traces: object[] = []
  const actions = ['room/isRoom', 'room/getState', 'game/state', 'game/liveVersion', 'game/projectCards', 'game/bundle', 'game/workingFile', 'game/changes', 'game/setOnePager', 'game/setAutoConfirm', 'game/writeChapter', 'game/turnReport', 'game/versionBundle']
  const sessionActions = ['session/follow', 'session/page', 'session/observeEvent', 'session/observeProjections', 'session/observeState']
  const nativeGlobals = config.pageMode ? ['commands/list', 'llm/listConfigurableProviders', 'llm/listProviders', 'session/canOpenWorkspacePath', 'session/control', 'session/list', 'session/modelCatalog', 'workspace/follow'] : []
  const nativeSession = config.pageMode ? ['session/control', 'session/list', 'session/state', 'session/events', 'session/projections', 'session/wait', 'workspace/follow', 'skills/list', 'toolResults/watch', 'event:api-session/activity', 'event:api-session/added', 'event:api-session/error', 'event:api-session/removed', 'event:api-session/status'] : []
  const catalog = config.catalogMode ? await seedCatalog(ctx, config, sessionId) : undefined
  // Sharing the parent does not implicitly authorize its child histories.
  // Read only children durably named by this Room and belonging to this parent.
  const sharedChildren = () => [...new Set(promoted.session.snapshotEvents()
    .filter((event: any) => event.type === 'room/member-updated' && event.data.childSessionId)
    .map((event: any) => event.data.childSessionId as string))]
    .filter(childId => ctx.sessions.get(SessionId(childId))?.header.parentSession === sessionId)
  ctx.on('session/event', (session: any, event: any) => {
    if (config.agentMode && config.selectorMode && session.id === sessionId && event.type === 'room/member-updated') ctx.remoteAccess.invalidate()
  })
  ctx.remoteAccess.registerPolicy('multi-host-probe' as never, {
    bindings: (principal: any) => revoked.has(principal.actor) ? [] : [
      { role: { name: 'probe-member', resource: 'global', actions: [...actions, ...nativeGlobals] }, resource: { kind: 'global' } },
      { role: { name: 'probe-room', resource: 'session', actions: [...actions, ...nativeSession, ...(config.nativeMode ? sessionActions : [])] }, resource: { kind: 'session', id: sessionId } },
      ...catalog?.bindings(principal, [...actions, ...nativeSession, ...sessionActions]) ?? [],
      ...nativeExecutionBindings(config, principal, sessionId),
      ...nativeMemberBindings(config, principal, sharedChildren),
      ...(config.agentMode && config.selectorMode ? sharedChildren().map(childId => ({
        role: { name: 'shared-room-child-read', resource: 'session', actions: [...sessionActions, 'session/list', 'session/state', 'session/events', 'session/projections', 'session/wait', 'toolResults/watch'] },
        resource: { kind: 'session', id: childId },
      })) : []),
    ],
  } as never)
  for (const actor of config.actors) {
    peers.set(actor.token, { actor, peer: ctx.connection.createPeer({ principal: { kind: 'multi-host-probe', actor: actor.name } as never, interactions: config.nativeMode ? 'answer' : 'none' }) })
  }
  const allowedOrigins = new Set(hosts.map((host: any) => new URL(host.origin).origin))
  let revision = 0
  const listeners = new Set<() => void>()
  const streamResponses = new Map<string, Set<import('node:http').ServerResponse>>()
  const changed = () => { revision++; for (const listener of listeners) listener() }
  const agentProbe = config.agentMode ? await installAgentProbe(ctx, promoted.session, project.project, changed, config.agentProvider) : undefined
  const unsubscribe = ctx.gameStore.subscribe(changed)
  const shared = ctx.connection.createSharedFetchHandler('/api')
  if (config.entryMode && id === config.entryHost) ctx.effect(() => installEntryPage(ctx, config), 'multi-host-probe: single entry')
  if (config.switchMode && id === 'local') ctx.effect(() => installSwitchPage(ctx, config), 'multi-host-probe: same-window relay')
  if (config.pageMode) ctx.effect(() => installNativePage(ctx, config, peers, sessionId, traces), 'multi-host-probe: native page')
  const off = ctx.webServer.register({ kind: 'prefix', path: '/multi-host-probe', handler: async (req, res) => {
    const url = new URL(req.url ?? '/', origin)
    const requestOrigin = req.headers.origin
    if (req.headers.host !== new URL(origin).host || requestOrigin && !allowedOrigins.has(requestOrigin)) { res.writeHead(403).end(); return }
    if (requestOrigin) res.setHeader('access-control-allow-origin', requestOrigin)
    res.setHeader('vary', 'Origin')
    res.setHeader('cache-control', 'no-store')
    if (req.method === 'OPTIONS') {
      res.setHeader('access-control-allow-methods', 'POST, GET, OPTIONS')
      res.setHeader('access-control-allow-headers', 'authorization, content-type')
      res.writeHead(204).end(); return
    }
    const send = (value: unknown, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value)) }
    if (url.pathname === '/multi-host-probe/config') {
      const admission = ctx.connection.admit(req)
      if ('rejection' in admission) { send({ error: 'owner-required' }, 401); return }
      send({ hosts, sessionId, origin, id, nativeMode: config.nativeMode, pageMode: config.pageMode, switchMode: config.switchMode }); return
    }
    if (config.participantsMode && url.pathname === '/multi-host-probe/revoke' && req.method === 'POST') {
      if ('rejection' in ctx.connection.admit(req)) { send({ error: 'owner-required' }, 401); return }
      let input = ''; for await (const chunk of req) { input += chunk; if (input.length > 1024) throw new Error('body too large') }
      const { name } = JSON.parse(input)
      const entry = [...peers.entries()].find(([, value]) => value.actor.name === name)
      if (!entry) { send({ error: 'unknown-actor' }, 404); return }
      revoked.add(name); peers.delete(entry[0]); ctx.remoteAccess.invalidate()
      await entry[1].peer.dispose()
      send({ ok: true }); return
    }
    const admitted = peers.get((req.headers.authorization ?? '').replace(/^Bearer /, ''))
    if (!admitted || admitted.peer.signal?.aborted) { send({ error: 'member-required' }, 401); return }
    const { peer, actor } = admitted
    const controller = new AbortController()
    res.on('close', () => controller.abort())
    try {
      if (url.pathname === '/multi-host-probe/changes') {
        res.writeHead(200, { 'content-type': 'application/x-ndjson' })
        let wake: (() => void) | undefined
        const notify = () => wake?.()
        listeners.add(notify)
        controller.signal.addEventListener('abort', notify, { once: true })
        try {
          while (!controller.signal.aborted) {
            const ready = new Promise<void>(resolve => { wake = resolve })
            res.write(JSON.stringify({ revision }) + '\n')
            await ready
          }
        } finally { listeners.delete(notify) }
        return
      }
      if (url.pathname === '/multi-host-probe/messages') {
        send(promoted.session.snapshotEvents().filter((event: any) => event.type === 'user/message').map((event: any) => ({ id: event.data.id, text: event.data.content.filter((part: any) => part.type === 'text').map((part: any) => part.text).join(''), author: event.data.source.roomDiscussion?.author?.displayName }))); return
      }
      if (url.pathname === '/multi-host-probe/trace') { send(traces); return }
      if (url.pathname === '/multi-host-probe/agent-state') { send(agentProbe ? await agentProbe.snapshot() : { ok: false, error: 'agent-probe-disabled' }); return }
      let body = ''; for await (const chunk of req) { body += chunk; if (body.length > 256_000) throw new Error('body too large') }
      if (req.method !== 'POST') { send({ error: 'method' }, 405); return }
      const payload = JSON.parse(body)
      if (config.nativeMode && url.pathname === '/multi-host-probe/disconnect-streams') {
        // Fault injection for this authenticated lab actor only. CDP's offline
        // flag alone does not reliably terminate existing HTTP response bodies.
        const streams = streamResponses.get(actor.name)
        const count = streams?.size ?? 0
        for (const response of streams ?? []) response.destroy()
        send({ disconnected: count }); return
      }
      if (config.nativeMode && url.pathname === '/multi-host-probe/stream') {
        if (!['$events', 'session/follow'].includes(payload.endpoint)) { send({ error: 'stream-denied' }, 403); return }
        // Public Gateway carrier API: authentication stays in this lab adapter;
        // Session framing, resource authorization and replay belong to the host.
        let stream: AsyncIterable<unknown>
        try { stream = await ctx.typertGateway.wireStream.open(payload.endpoint, payload.payload, (async function* () {})(), peer, controller.signal) }
        catch (error) { const failure = ctx.typertGateway.wireStream.failure(error); send({ failure }, failure.code === 'remote-access/denied' ? 403 : 500); return }
        const streams = streamResponses.get(actor.name) ?? new Set()
        streamResponses.set(actor.name, streams); streams.add(res)
        res.once('close', () => streams.delete(res))
        res.writeHead(200, { 'content-type': 'application/x-ndjson' })
        try {
          for await (const value of stream) {
            if (!res.write(JSON.stringify({ value }) + '\n')) {
              await new Promise<void>(resolve => { const done = () => { res.off('drain', done); controller.signal.removeEventListener('abort', done); resolve() }; res.once('drain', done); controller.signal.addEventListener('abort', done, { once: true }); if (controller.signal.aborted) done() })
            }
          }
        } catch (error) { if (!controller.signal.aborted) res.write(JSON.stringify({ failure: ctx.typertGateway.wireStream.failure(error) }) + '\n') }
        res.end(); return
      }
      if (url.pathname === '/multi-host-probe/discussion') {
        if (payload.sessionId !== sessionId) { send({ error: 'wrong-room' }, 403); return }
        if (payload.runAgent && (!agentProbe || actor.canRun !== true)) { send({ error: 'execution-denied' }, 403); return }
        if (payload.agentIds !== undefined && (!payload.runAgent || !Array.isArray(payload.agentIds) || payload.agentIds.length !== 1 || payload.agentIds[0] !== agentProbe?.targetId)) { send({ error: 'target-denied' }, 403); return }
        const result = await ctx.room.postDiscussionMessage({ sessionId, requestId: payload.requestId, text: payload.text, agentIds: payload.runAgent ? [agentProbe!.targetId] : [], author: { source: 'multi-host-probe', id: actor.name, displayName: actor.name } })
        traces.push({ actor: actor.name, action: 'discussion', host: id, text: payload.text })
        changed(); send(result); return
      }
      const endpoint = url.pathname.split('/api/')[1]
      if (!endpoint || ![...actions, ...(config.nativeMode ? ['session/page'] : [])].includes(endpoint) || payload.method !== endpoint) { send({ error: 'endpoint-denied' }, 403); return }
      // A delay reproduces switching hosts while a save is still in flight.
      if (endpoint === 'game/setOnePager' && JSON.stringify(payload).includes('DELAY:')) await new Promise(resolve => setTimeout(resolve, 700))
      traces.push({ actor: actor.name, action: endpoint, host: id, payload: payload.payload })
      const response = await shared.fetch(new Request(new URL(`/api/${endpoint}`, origin), { method: 'POST', body, headers: { 'content-type': 'application/json' }, signal: controller.signal }), peer)
      res.writeHead(response.status, { 'content-type': response.headers.get('content-type') ?? 'application/json' })
      res.end(Buffer.from(await response.arrayBuffer()))
    } catch (error) { if (!res.headersSent) send({ error: String(error) }, 500); else res.end() }
  } })
  ctx.effect(() => async () => { off(); unsubscribe(); for (const { peer } of peers.values()) await peer.dispose() }, 'multi-host-probe')
  console.log('[multi-host-probe] route registered')
}

async function readyOfficialCoordinator(ctx: Context, targetId: string): Promise<void> {
  const state = await ctx.room.getState({ sessionId })
  if (!state.ok) throw Error('Cannot read acceptance Room')
  if (state.value.coordinator?.memberId === targetId) return
  const result = await ctx.room.setCoordinator({ sessionId, memberId: targetId, expectedRevision: state.value.coordinator?.revision ?? 0 })
  if (!result.ok) throw Error(`Acceptance coordinator is not ready: ${JSON.stringify(result.error)}`)
}

function installOfficialDiagnostics(ctx: Context, origin: string, agent: ReturnType<typeof observeAgentProbe>): void {
  const off = ctx.webServer.register({ kind: 'prefix', path: '/multi-host-probe', handler: async (req, res) => {
    if (req.url !== '/multi-host-probe/agent-state') { res.writeHead(404).end(); return }
    if (req.headers.host !== new URL(origin).host || 'rejection' in ctx.connection.admit(req)) { res.writeHead(403).end(); return }
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(await agent.snapshot()))
  } })
  ctx.effect(() => off, 'official-acceptance-diagnostics')
}
