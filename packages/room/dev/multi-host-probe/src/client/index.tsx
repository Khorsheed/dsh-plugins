import { Context } from '@deepseek-ai/cordis'
import { createElement, useEffect, useState } from 'react'
import roomRemote from '../../../../lib/typert.remote-client.js'
import gameRemote from '../../../../../game/lib/typert.remote-client.js'
import sessionRemote from '@deepseek-ai/dsh-api-session-controller/remote'
import { GameTab } from '../../../../../game/src/client/GameTab.tsx'
import { zh } from '../../../../../game/src/client/locales.ts'
import css from './probe.module.css'
import { installNativePageEntry } from './native-page-entry.tsx'

export const inject = ['slots', 'loader', 'uiWorkspace']
const sessionId = '11111111-1111-4111-8111-111111111111'
const t = (key: string, args: Record<string, unknown> = {}) => Object.entries(args).reduce((value, [name, argument]) => value.replaceAll(`{${name}}`, String(argument)), (zh as any)[key] ?? key)

async function connect(host: any, actor: any, modules: any[], nativeMode = false) {
  const ctx = new Context()
  const listeners = new Set<(id: string) => void>()
  const controller = new AbortController()
  const streamOpens: Record<string, number> = {}
  const request = (path: string, init: RequestInit = {}) => fetch(new URL(`multi-host-probe/${path}`, host.origin), {
    ...init, signal: init.signal ?? controller.signal,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${actor.token}`, ...init.headers },
  })
  modules[0].installConnection(ctx, { interactions: nativeMode ? 'answer' : 'none', location: new URL(host.origin), transport: {
    fetch: (input: string, init: RequestInit) => request(input, init),
    openStream: async function* (endpoint: string, payload: unknown, signal: AbortSignal) {
      if (!nativeMode) throw new Error('Native streams are outside this probe')
      streamOpens[endpoint] = (streamOpens[endpoint] ?? 0) + 1
      try {
        const response = await request('stream', { method: 'POST', body: JSON.stringify({ endpoint, payload }), signal: AbortSignal.any([signal, controller.signal]) })
        if (!response.ok) {
          const body = await response.json()
          if (body.failure) throw Object.assign(new Error(body.failure.message), { dshRemoteStreamFailure: { kind: 'remote', code: body.failure.code, details: body.failure.details } })
          throw new Error(`Stream HTTP ${response.status}`)
        }
        const reader = response.body!.getReader(); const decoder = new TextDecoder(); let pending = ''
        try {
          for (;;) {
            const chunk = await reader.read(); if (chunk.done) break
            pending += decoder.decode(chunk.value, { stream: true })
            let newline: number
            while ((newline = pending.indexOf('\n')) >= 0) {
              const frame = JSON.parse(pending.slice(0, newline)); pending = pending.slice(newline + 1)
              if (frame.failure) throw Object.assign(new Error(frame.failure.message), { dshRemoteStreamFailure: { kind: 'remote', code: frame.failure.code, details: frame.failure.details } })
              yield frame.value
            }
          }
        } finally { await reader.cancel().catch(() => {}); reader.releaseLock() }
      } catch (error: any) {
        if (!error.dshRemoteStreamFailure) error.dshRemoteStreamFailure = { kind: 'carrier' }
        throw error
      }
    },
  } })
  await ctx.plugin(modules[1])
  await ctx.plugin(modules[2])
  await ctx.remote.$mount(roomRemote)
  await ctx.remote.$mount(gameRemote)
  if (nativeMode) await ctx.remote.$mount(sessionRemote)
  const remote = ctx.get('remote.game') as any
  const room = ctx.get('remote.room') as any
  let notifications = 0
  const notify = () => { notifications++; for (const listener of listeners) listener(sessionId) }
  const api: any = {
    state: (id: string) => remote.state(id), liveVersion: (id: string) => remote.liveVersion(id),
    projectCards: () => remote.projectCards(), turnReport: (id: string, turn: number) => remote.turnReport(id, { turn }),
    bundle: (projectId: string, which: string) => remote.bundle({ projectId, which }),
    workingFile: (projectId: string, path: string) => remote.workingFile({ projectId, path }),
    changes: (projectId: string) => remote.changes({ projectId }),
    setOnePager: (id: string, projectId: string, patch: object) => remote.setOnePager(id, { projectId, ...patch }),
    writeChapter: (id: string, projectId: string, chapterId: string, text: string) => remote.writeChapter(id, { projectId, chapterId, text }),
    setAutoConfirm: (id: string, projectId: string, on: boolean) => remote.setAutoConfirm(id, { projectId, on }),
    versionBundle: (projectId: string, version: number) => remote.versionBundle({ projectId, version }),
  }
  // Mutations outside this experiment fail explicitly; they never fall back to local APIs.
  for (const name of ['bind', 'deleteProject', 'confirm', 'commit', 'reject', 'rollback', 'diff', 'checkShot', 'logPlay', 'setParam', 'finalizeParams', 'resetParams', 'editElement', 'pickProposal', 'requestRestyle', 'dropPending']) {
    api[name] = async () => ({ ok: false, error: { message: `${name}: outside this probe` } })
  }
  let online = false
  let revision = -1
  let nativeEntries: any[] = []
  const nativeChanges: string[] = []
  const nativeErrors: string[] = []
  let nativeStream: any
  let stopConnection: (() => void) | undefined
  if (nativeMode) {
    const connection = ctx.get('connection') as any
    stopConnection = connection.state.subscribe(() => { online = connection.state.getSnapshot() === 'connected'; notify() })
    online = connection.state.getSnapshot() === 'connected'
    nativeStream = new modules[3].SessionEventStream(ctx.remote, { kind: 'session', sessionId }, {
      publish(change: any) {
        nativeChanges.push(change.type)
        if (change.type === 'replace') nativeEntries = [...change.entries]
        else if (change.type === 'prepend') nativeEntries = [...change.entries, ...nativeEntries]
        else if (change.type === 'append') nativeEntries = [...nativeEntries, change.entry]
        revision++; notify()
      },
      failed(error: unknown) { nativeErrors.push(String(error)); notify() },
    })
    void nativeStream.open({ maxMessages: 100 }).catch((error: unknown) => { nativeErrors.push(String(error)); notify() })
  }
  const pump = async () => {
    while (!controller.signal.aborted) {
      try {
        const response = await request('changes')
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        online = true; notify()
        const reader = response.body!.getReader(); const decoder = new TextDecoder(); let pending = ''
        try {
          for (;;) {
            const next = await reader.read(); if (next.done) break
            pending += decoder.decode(next.value, { stream: true })
            let newline: number
            while ((newline = pending.indexOf('\n')) >= 0) {
              revision = JSON.parse(pending.slice(0, newline)).revision
              pending = pending.slice(newline + 1); notify()
            }
          }
        } finally { await reader.cancel().catch(() => {}); reader.releaseLock() }
      } catch { /* the pane retains its last view and retries this host only */ }
      online = false; notify()
      if (!controller.signal.aborted) await new Promise(resolve => setTimeout(resolve, 500))
    }
  }
  if (!nativeMode) void pump()
  return {
    key: `${host.id}:${actor.name}`, host: host.id, actor: actor.name, ctx, api, room,
    canRun: actor.canRun === true, agentEnabled: host.actors.some((actor: any) => actor.canRun),
    nativeMode, nativeChanges, nativeErrors, streamOpens, get nativeEntries() { return nativeEntries }, draft: '',
    get online() { return online }, get revision() { return revision },
    get listenerCount() { return listeners.size },
    get notifications() { return notifications },
    subscribe(listener: (id: string) => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
    notify,
    async messages() {
      if (nativeMode) return nativeEntries.map(row => row.event).filter(event => event.type === 'user/message').map(event => ({ id: event.data.id, text: event.data.content.filter((part: any) => part.type === 'text').map((part: any) => part.text).join(''), author: event.data.source?.roomDiscussion?.author?.displayName }))
      const r = await request('messages'); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json()
    },
    async post(text: string, requestId = crypto.randomUUID(), runAgent = false) {
      if (!online) throw new Error('Host offline; draft retained')
      const r = await request('discussion', { method: 'POST', body: JSON.stringify({ sessionId, requestId, text, runAgent }) })
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      return r.json()
    },
    async trace() { return (await request('trace')).json() },
    async agentSnapshot() { return (await request('agent-state')).json() },
    async dispose() { controller.abort(); stopConnection?.(); await nativeStream?.dispose(); listeners.clear(); await ctx.fiber.dispose() },
  }
}

function Pane({ scope }: { scope: Awaited<ReturnType<typeof connect>> }) {
  const [revision, setRevision] = useState(0)
  const [messages, setMessages] = useState<any[]>([])
  const [draft, updateDraft] = useState(scope.draft)
  const setDraft = (next: string | ((current: string) => string)) => { updateDraft(current => { const value = typeof next === 'function' ? next(current) : next; scope.draft = value; return value }) }
  const [error, setError] = useState('')
  const [roomState, setRoomState] = useState<any>()
  const [agentState, setAgentState] = useState<any>()
  useEffect(() => scope.subscribe(() => setRevision(n => n + 1)), [scope])
  useEffect(() => {
    let active = true
    void scope.messages().then(value => { if (active) setMessages(value) }).catch(() => {})
    void scope.room.getState({ sessionId }).then((value: any) => { if (active) setRoomState(value) }).catch(() => {})
    if (scope.agentEnabled) void scope.agentSnapshot().then(value => { if (active) setAgentState(value) }).catch(() => {})
    return () => { active = false }
  }, [scope, revision])
  const submit = async (runAgent = false) => {
    const submitted = draft
    try { const result = await scope.post(submitted, crypto.randomUUID(), runAgent); if (!result.ok) throw new Error(JSON.stringify(result)); setDraft(current => current === submitted ? '' : current); setError('') }
    catch (e) { setError(String(e)) }
  }
  return <section className={css.pane} data-scope={scope.key} data-revision={revision}>
    <h2>{scope.host === 'local' ? '本地 Room' : '云端 Room'} · {scope.actor}</h2>
    <p>{scope.online ? '已连接' : '离线，保留上次内容'} · 相同会话 ID · {roomState?.value?.value?.members?.length ?? 0} 位 Agent 成员</p>
    {scope.nativeMode && <p data-native-stream>原生 Session 流：{scope.nativeEntries.length} 条记录 · {scope.nativeErrors.join('; ')}</p>}
    <div className={css.messages}>{messages.map(message => <p key={message.id}><b>{message.author}</b>：{message.text}</p>)}</div>
    <textarea aria-label={`${scope.key} 消息`} value={draft} onChange={event => setDraft(event.target.value)} />
    <button onClick={() => void submit()} disabled={!scope.online || !draft.trim()}>发送讨论</button>
    {scope.canRun && <button onClick={() => void submit(true)} disabled={!scope.online || !draft.trim()}>交给 Builder</button>}
    <p role="status">{error}</p>
    {agentState?.ok && <div data-agent-monitor>
      <p data-agent-run-state>Builder：{agentState.runs?.find((run: any) => run.member === 'Builder')?.state ?? 'idle'} · {agentState.executions?.length ?? 0} 次执行</p>
      <p data-agent-tools>{agentState.toolEvents?.length ?? 0} 条真实工具事件</p>
      <ol>{agentState.toolEvents?.slice(-6).map((event: any) => <li key={event.seq}>{event.type} · {event.name}</li>)}</ol>
      {agentState.speeches?.map((speech: any, i: number) => <p key={i} data-agent-reply>{speech.text}</p>)}
    </div>}
    <div className={css.game}><GameTab {...{
      sessionId, t, api: scope.api, touch: scope.notify, subscribeSessionEvents: scope.subscribe,
      insertDraft: (_: unknown, text: string) => { setDraft(text); return true }, insertRef: () => false, go: () => {},
    } as any} /></div>
  </section>
}

function Probe({ scopes }: { scopes: Awaited<ReturnType<typeof connect>>[] }) {
  const [cloudActor, setCloudActor] = useState('Alice')
  return <main className={css.root}>
    <h1>本地与云端 · 同页连接验证</h1>
    <p>真实 Room、游戏服务与游戏面板。实验身份；{scopes.some(scope => scope.canRun) ? '已启用真实 Agent 执行' : '未连接模型'}；云端由本机第二个独立进程模拟。</p>
    <label>云端成员 <select aria-label="云端成员" value={cloudActor} onChange={event => setCloudActor(event.target.value)}><option>Alice</option><option>Bob</option></select></label>
    <div className={css.columns}><Pane key="local" scope={scopes[0]!} /><Pane key={cloudActor} scope={scopes.find(scope => scope.host === 'cloud' && scope.actor === cloudActor)!} /></div>
  </main>
}

export async function apply(ctx: any) {
  if ((globalThis as any).__nativePageProbeMeta) { installNativePageEntry(ctx); return }
  const response = await fetch('/multi-host-probe/config')
  if (!response.ok) return
  const config = await response.json()
  if (config.pageMode) { installNativePageEntry(ctx, config); return }
  const modules = await Promise.all(['@deepseek-ai/dsh-client-connection/client', '@deepseek-ai/dsh-typert-registry/client', '@deepseek-ai/dsh-api-gateway/client', ...(config.nativeMode ? ['@deepseek-ai/dsh-api-session-controller/client'] : [])].map(name => ctx.loader.import(name)))
  const scopes = []
  for (const host of config.hosts) for (const actor of host.actors) scopes.push(await connect(host, actor, modules, config.nativeMode))
  ;(globalThis as any).__multiHostProbe = { scopes, sessionId }
  ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'multi-host-probe' }, () => createElement(Probe, { scopes })))
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: 'multi-host-probe', order: 1, label: () => '双宿主验证' }, () => createElement('span', null, '⇄')))
  return async () => { delete (globalThis as any).__multiHostProbe; await Promise.all(scopes.map(scope => scope.dispose())) }
}
