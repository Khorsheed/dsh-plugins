/**
 * Room against the REAL local-agent core (batch 5 S5): the real
 * LocalAgentRegistry with its `run()` entry, per-member ledger,
 * MemberControls admission and `local-agent/execution` records, on real JSONL
 * persistence in temp directories. Only the provider is fake: it behaves like
 * a family provider (takes its staged intent, admits through
 * `withMemberConfigurationRound` with the intent's execution facts, creates a
 * first round's child, mirrors one turn with the shared writer) and holds each
 * round open until the test releases it. No CLI, no model call.
 */
import { appendRoomEvent } from '../src/append.ts'
import { roomEvents } from '../src/records.ts'
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import type { TokenUsage } from '@deepseek-ai/dsh-llm'
import { KNOWN_SESSION_EVENT_TYPES, SessionId, type SessionEvent } from '@deepseek-ai/dsh-session'
import * as sessionStoreModule from '@deepseek-ai/dsh-session-store'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import { assertReleasedV4Relationships } from '@deepseek-ai/dsh-session-format-v3-to-v4'
import type { SubagentActivationSpec, SubagentResult, SubagentRun, SubagentStartRequest } from '@deepseek-ai/dsh-subagent'
import * as localAgent from '@khorsheed/dsh-local-agent'
import type { LocalAgentDelegationIntent, LocalAgentExecutionEndEvent, LocalAgentExecutionStartEvent, LocalAgentRegistry } from '@khorsheed/dsh-local-agent'
import { appendMirrorStep, closeMirrorTurn, openMirrorTurn } from '../../local-agent/src/mirror-step.ts'
import RoomService from '../src/index.ts'
import { executionRows } from '../src/client/executions.ts'

import { interruptedRounds } from '../src/restart-continue.ts'
import { stubAgents } from './agents-stub.ts'
import { createRoom } from './promote.ts'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { createLiveSession } from '../../build/session-test.ts'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'


const PROVIDER = 'fake-cli'
const EXEC = 'local-agent/execution'

type ExecutionRecord = LocalAgentExecutionStartEvent | LocalAgentExecutionEndEvent
const records = (events: readonly SessionEvent[]): ExecutionRecord[] =>
  events.map(localAgent.localAgentEventOf).filter(event => event.type === EXEC).map(event => event.data as ExecutionRecord)

interface Round {
  readonly kind: 'fresh' | 'resume'
  readonly prompt: string
  readonly childSessionId: string
  release(stop?: SubagentResult['stopReason']): void
}

const mounted: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const dispose of mounted.splice(0).reverse()) await dispose()
  delete current.reportedTotal
  // Back to this test process's own start (crashAndRestart stands in a new one).
  delete (performance as { timeOrigin?: number }).timeOrigin
})

/**
 * A new host process: `performance.timeOrigin` (when the process started) is
 * the core's process identity and start time, so a "restart" inside one test
 * process moves it to now.
 */
function newHostProcess(): void {
  const startedAt = Date.now()
  Object.defineProperty(performance, 'timeOrigin', { get: () => startedAt, configurable: true })
}

/** Mount the local-agent core (again, after a "crash") on a context that already carries the host and room. */
const current: { registry?: LocalAgentRegistry; rounds: Round[]; suppressSettlement: boolean; reportedTotal?: TokenUsage; cwd: string } = { rounds: [], suppressSettlement: false, cwd: '/home/user/work' }

async function mountCore(ctx: Context, homes: string, rounds: Round[], options: { prepareMember?: () => Promise<void>; cwd?: string } = {}): Promise<{ registry: LocalAgentRegistry; dispose: () => Promise<void> }> {
  const fiber = ctx.plugin(localAgent, { homesRoot: homes })
  await fiber.await()
  const registry = ctx.get('localAgent') as LocalAgentRegistry
  registry.register({
    name: 'fake', displayName: 'Fake', homeEnvVar: 'FAKE_HOME', delegationProvider: PROVIDER,
    ...options.prepareMember === undefined ? {} : { prepareMember: options.prepareMember },
    records: { listSessions: async () => [] }, isAuthenticated: async () => true,
    modelBroker: { modelInfo: () => ({ choices: [], switchable: true }), configurationAdapter: () => ({
      validate: async () => {}, prepare: async () => ({ model: 'm' }), apply: async () => ({ model: 'm' }),
      reconcile: async () => ({ active: false, matches: 'current', resolved: { model: 'm' } }),
    }) },
  } as never)
  // The host's subagents service outlives a core restart: it starts rounds
  // on whichever core is mounted now.
  current.registry = registry
  current.rounds = rounds
  current.suppressSettlement = false
  current.cwd = options.cwd ?? '/home/user/work'
  if (ctx.get('subagents') === undefined) {
    ctx.provide('subagents', {
      getProvider: (name: string) => name === PROVIDER ? { name } : undefined,
      startActivation: async (spec: SubagentActivationSpec) => {
        const run = await providerStart(current.registry!, ctx, { ...spec.request, signal: spec.signal } as SubagentStartRequest, current.rounds)
        return { childId: run.id, result: run.result, dispose: () => run.dispose() }
      },
    })
  }
  let disposed = false
  const dispose = async (): Promise<void> => { if (!disposed) { disposed = true; await fiber.dispose() } }
  mounted.push(dispose)
  return { registry, dispose }
}

/** The fake family provider: one mirrored turn per round, held until released. */
async function providerStart(registry: LocalAgentRegistry, ctx: Context, request: SubagentStartRequest, rounds: Round[]): Promise<SubagentRun> {
  const parentSessionId = String((request as unknown as { parent: { id: string } }).parent.id)
  const intent = registry.takeDelegationIntent(parentSessionId, PROVIDER) as LocalAgentDelegationIntent
  const childSessionId = intent.preparedMemberId ?? intent.childSessionId!
  const prompt = request.prompt.map(block => (block as { text?: string }).text ?? '').join('')
  return registry.withMemberConfigurationRound({ childSessionId, provider: PROVIDER, parentSessionId, cwd: current.cwd }, async () => {
    const child = ctx.sessions.get(SessionId(childSessionId))
      ?? (await createLiveSession(ctx, SessionId(childSessionId), { meta: { cwd: current.cwd, parentSession: SessionId(parentSessionId), origin: 'subagent', delegationDepth: 1 } } as never))
    if (intent.kind === 'fresh') appendRoomEvent(child, 'subagent/descriptor', { version: 1, mode: 'one-shot', provider: PROVIDER, label: 'Fake' } as never)
    const turn = roomEvents(child).filter(event => event.type === 'turn/start').length + 1
    openMirrorTurn(child, turn, 'exec')
    let settle!: (result: SubagentResult) => void
    const result = new Promise<SubagentResult>((resolve) => { settle = resolve })
    let done = false
    const release = (stop: SubagentResult['stopReason'] = 'completed'): void => {
      if (current.suppressSettlement || done) return
      done = true
      appendMirrorStep(child, turn, 1, { blocks: [{ kind: 'text', text: `answer to ${prompt.slice(-12)}` }], usage: { inputTokens: 10, outputTokens: 2 } as TokenUsage }, { provider: PROVIDER, model: 'm' })
      closeMirrorTurn(child, turn, stop, 'stopped')
      if (intent.kind === 'fresh') registry.recordDelegation({ childSessionId, provider: PROVIDER, parentSessionId, cliSessionId: 'native', cwd: current.cwd })
      void registry.syncChildSession(child).then(() => {
        registry.recordRoundSettled(childSessionId, { observedModel: 'm', ...current.reportedTotal === undefined ? {} : { providerReportedUsage: current.reportedTotal } })
        settle({ stopReason: stop, output: [{ type: 'text', text: `answer to ${prompt.slice(-12)}` }] })
      })
    }
    request.signal.addEventListener('abort', () => release('aborted'))
    rounds.push({ kind: intent.kind, prompt, childSessionId, release })
    return { id: SessionId(childSessionId), result, dispose: async () => { release('aborted') } }
  }, request.signal, intent.onAdmitted, intent.execution)
}

async function mount(options: { prepareMember?: () => Promise<void>; cwd?: string } = {}) {
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(CommandRuntime)
  const store = mkdtempSync(join(tmpdir(), 'room-real-core-store-'))
  const persistence = ctx.plugin(JsonlSessionPersistence, { root: store, compression: 'none' })
  await persistence.await()
  stubAgents(ctx)
  const homes = mkdtempSync(join(tmpdir(), 'room-'))
  const rounds: Round[] = []
  const core = await mountCore(ctx, homes, rounds, options)
  const roomFiber = ctx.plugin(RoomService)
  await roomFiber.await()
  const service = ctx.get('room') as RoomService
  const sessionId = await createRoom(ctx, service, options.cwd === undefined ? {} : { cwd: options.cwd })
  mounted.push(async () => { await persistence.dispose() })
  const room = () => ctx.sessions.get(sessionId)!
  const stored = async (id: string): Promise<readonly SessionEvent[]> => {
    const reader = await ctx.sessionPersistence.open(SessionId(id), 'read')
    try { return (await reader.read(0)).events } finally { await reader.close() }
  }
  return { ctx, homes, rounds, core, service, roomFiber, sessionId, room, stored, store, persistence }
}

type Bench = Awaited<ReturnType<typeof mount>>

/**
 * The host process dies (batch 5 S7): the core's ledger file stays as written
 * (a round running, rounds queued), nothing settles, and neither the old core
 * nor the old room writes another event. Then both come back: a fresh core
 * reads the ledger (running → uncertain, queued room rows dropped) and a
 * fresh room service recovers from the journal and the core.
 */
async function crashAndRestart(bench: Bench, childSessionId: string): Promise<{ registry: LocalAgentRegistry; rounds: Round[]; service: RoomService }> {
  current.suppressSettlement = true
  const child = bench.ctx.sessions.get(SessionId(childSessionId))
  if (child !== undefined) await bench.core.registry.syncChildSession(child, true)
  await bench.roomFiber.dispose()
  await bench.core.dispose()
  await bench.persistence.dispose()
  newHostProcess()

  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(CommandRuntime)
  const persistence = ctx.plugin(JsonlSessionPersistence, { root: bench.store, compression: 'none' })
  await persistence.await()
  const data = await ctx.sessionData.open(bench.sessionId, { mode: 'write' })
  const cold = data.snapshotEvents()
  const room = ctx.sessions.prepare(data, { mode: 'restore' })
  const unstored = room.snapshotEvents().slice(cold.length)
  if (unstored.length > 0) await data.flush()
  ctx.sessions.enter(room)
  ctx.sessions.announce(room)
  const parent = { id: bench.sessionId, session: room }
  ctx.provide('agents', { get: (id: SessionId) => id === bench.sessionId ? parent : undefined } as never)
  const rounds: Round[] = []
  const core = await mountCore(ctx, bench.homes, rounds)
  core.registry.recordDelegation({ childSessionId, provider: PROVIDER, parentSessionId: bench.sessionId, cliSessionId: 'native', cwd: '/home/user/work' })
  const sessionStoreSource = join(process.env.DSH_HARNESS!, 'packages/core/session-store/src/index.ts')
  expect(room).toBeInstanceOf(sessionStoreModule.Session)
  vi.resetModules()
  vi.doMock(sessionStoreSource, () => sessionStoreModule)
  vi.doMock('@deepseek-ai/dsh-session-store', () => sessionStoreModule)
  expect((await import(sessionStoreSource)).Session).toBe(sessionStoreModule.Session)
  const { default: RestartedRoomService } = await import('../src/index.ts')
  vi.doUnmock(sessionStoreSource)
  vi.doUnmock('@deepseek-ai/dsh-session-store')
  const fiber = ctx.plugin(RestartedRoomService)
  await fiber.await()
  mounted.push(async () => {
    await fiber.dispose()
    await core.dispose()
    await data.close()
    await persistence.dispose()
  })
  const stored = async (id: string): Promise<readonly SessionEvent[]> => {
    const reader = await ctx.sessionPersistence.open(SessionId(id), 'read')
    try { return (await reader.read(0)).events } finally { await reader.close() }
  }
  Object.assign(bench, { ctx, core, roomFiber: fiber, persistence, room: () => ctx.sessions.get(bench.sessionId)!, stored })
  return { registry: core.registry, rounds, service: ctx.get('room') as RoomService }
}

const deliveryStates = (bench: Bench, id: string) => roomEvents(bench.room()).flatMap(event => event.type === 'room/delivery-state' && event.data.id === id ? [event.data.state] : [])

async function roundsReach(bench: Bench, count: number): Promise<void> {
  await vi.waitFor(() => expect(bench.rounds).toHaveLength(count))
}

/** Invite `ada` (no first task) and return its room member id. */
async function invite(bench: Bench): Promise<string> {
  const invited = await bench.service.invite({ sessionId: bench.sessionId, provider: PROVIDER, name: 'ada' })
  expect(invited).toMatchObject({ ok: true })
  const state = await bench.service.getState({ sessionId: bench.sessionId })
  if (!state.ok) throw new Error('room unavailable')
  return state.value.members.find(member => member.name === 'ada')!.id!
}

const runStates = (bench: Bench) => roomEvents(bench.room()).flatMap(event => event.type === 'room/run-state' ? [event.data] : [])

/** The child's stored log: released-valid against the host's V4 rules, nothing quarantined. */
async function releasedLog(bench: Bench, childSessionId: string, ends: number): Promise<readonly SessionEvent[]> {
  let events: readonly SessionEvent[] = []
  await vi.waitFor(async () => {
    events = await bench.stored(childSessionId)
    expect(records(events).filter(record => record.phase === 'end')).toHaveLength(ends)
  })
  expect(() => assertReleasedV4Relationships({
    header: { version: 4, id: childSessionId, createdAt: 0, isSeeded: false, delegationDepth: 1 },
    inheritedEventCount: 0,
    events,
  } as unknown as Parameters<typeof assertReleasedV4Relationships>[0], KNOWN_SESSION_EVENT_TYPES)).not.toThrow()
  expect(existsSync(join(bench.homes, 'quarantine', `${childSessionId}.jsonl`))).toBe(false)
  return events
}

describe('room on the real local-agent core', () => {
  it('prepares a newly invited coordinator from its roster provider before any binding or paid round', async () => {
    const prepare = vi.fn(async () => {})
    const bench = await mount({ prepareMember: prepare, cwd: mkdtempSync(join(tmpdir(), 'room-prepare-cwd-')) })
    const ada = await invite(bench)
    expect(bench.core.registry.capabilitiesOf(ada).prepare).toBe(false)
    expect(await bench.service.setCoordinator({ sessionId: bench.sessionId, memberId: ada, expectedRevision: 0 })).toMatchObject({ ok: true, value: { memberId: ada, revision: 1 } })
    expect(prepare).toHaveBeenCalledTimes(1)
    expect(bench.rounds).toHaveLength(0)

    await bench.service.postMessage({ sessionId: bench.sessionId, text: '@ada first task' })
    await roundsReach(bench, 1)
    expect(bench.rounds[0]).toMatchObject({ kind: 'fresh', childSessionId: ada })
    bench.rounds[0]!.release()
    await bench.service.engine.idle()
  })

  it('a human dispatch runs as one recorded execution: cause, key, executionId and childTurn line up', async () => {
    const bench = await mount()
    const ada = await invite(bench)
    await bench.service.postMessage({ sessionId: bench.sessionId, text: '@ada 搭骨架' })
    await roundsReach(bench, 1)
    // The first round creates the child under the member's own id.
    expect(bench.rounds[0]).toMatchObject({ kind: 'fresh', childSessionId: ada })
    expect(bench.rounds[0]!.prompt).toContain('【房间简报】')
    const dispatch = roomEvents(bench.room()).find(event => event.type === 'room/dispatch')!
    await vi.waitFor(() => expect(runStates(bench).map(edge => edge.state)).toEqual(['running']))
    bench.rounds[0]!.release()
    await bench.service.engine.idle()

    const edges = runStates(bench)
    expect(edges.map(edge => edge.state)).toEqual(['running', 'done'])
    const executionId = edges[0]!.executionId!
    expect(executionId).toEqual(expect.any(String))
    expect(edges[1]).toMatchObject({ executionId, childTurn: 1, childSessionId: ada, runId: `${dispatch.seq}:${ada}` })
    const child = roomEvents(bench.ctx.sessions.get(SessionId(ada))!)
    const [start, end] = records(child) as [LocalAgentExecutionStartEvent, LocalAgentExecutionEndEvent]
    expect(start).toMatchObject({ phase: 'start', executionId, caller: 'room', callerRef: `${dispatch.seq}:${ada}`, parentSessionId: bench.sessionId,
      cause: { kind: 'human', sessionId: bench.sessionId, via: 'room', dispatchSeq: dispatch.seq }, task: { sessionId: bench.sessionId } })
    expect(end).toMatchObject({ phase: 'end', executionId, outcome: 'done', turns: [1] })
    const ledger = bench.core.registry.readMemberInbox(ada).messages
    expect(ledger.map(row => [row.id, row.caller, row.key, row.status])).toEqual([[executionId, 'room', `${dispatch.seq}:${ada}`, 'done']])
    // The members page's queue row reads the message's own words (display only).
    expect(ledger[0]!.preview).toBe('搭骨架')
    expect(await bench.service.getState({ sessionId: bench.sessionId })).toMatchObject({ ok: true, value: { members: [{ name: 'dsh' }, { name: 'ada', childSessionId: ada }] } })
    await releasedLog(bench, ada, 1)
  })

  it('a queued human message withdrawn: the core row is cancelled, the delivery reads 已撤回, the next message still runs; an admitted one cannot be withdrawn', async () => {
    const bench = await mount()
    const ada = await invite(bench)
    await bench.service.postMessage({ sessionId: bench.sessionId, text: '@ada 第一件' })
    await roundsReach(bench, 1)
    await bench.service.postMessage({ sessionId: bench.sessionId, text: '@ada 第二件' })
    await bench.service.postMessage({ sessionId: bench.sessionId, text: '@ada 第三件' })
    const dispatches = roomEvents(bench.room()).filter(event => event.type === 'room/dispatch')
    const [first, second, third] = dispatches.map(event => event.seq) as [number, number, number]
    // Both wait in the core's queue behind the first round.
    await new Promise(resolve => setTimeout(resolve, 20))

    expect(await bench.service.withdrawDelivery({ sessionId: bench.sessionId, dispatchSeq: first, memberId: ada })).toEqual({ ok: false, error: { code: 'not-queued' } })
    expect(await bench.service.withdrawDelivery({ sessionId: bench.sessionId, dispatchSeq: second, memberId: ada })).toEqual({ ok: true, value: { withdrawn: true } })
    const { WITHDRAWN_TEXT } = await import('../src/delivery-notes.ts')
    expect(roomEvents(bench.room()).filter(event => event.type === 'room/delivery-state' && event.data.id === `${second}:${ada}`).map(event => [event.data.state, event.data.text]))
      .toEqual([['cancelled', WITHDRAWN_TEXT]])

    bench.rounds[0]!.release()
    await roundsReach(bench, 2)
    expect(bench.rounds[1]!.prompt).toContain('第三件')
    expect(bench.rounds[1]!.prompt).not.toContain('第二件')
    bench.rounds[1]!.release()
    await bench.service.engine.idle()
    expect(deliveryStates(bench, `${second}:${ada}`)).toEqual(['cancelled'])
    expect(bench.core.registry.readMemberInbox(ada).messages.find(row => row.key === `${second}:${ada}`)?.status).toBe('cancelled')
    expect(deliveryStates(bench, `${third}:${ada}`)).toEqual(['running', 'done'])
    // The withdrawn delivery never opened a run of its own.
    expect(runStates(bench).filter(edge => edge.runId === `${second}:${ada}`)).toEqual([])
  })

  it('the same delivery submitted twice is one execution', async () => {
    const bench = await mount()
    const ada = await invite(bench)
    await bench.service.postMessage({ sessionId: bench.sessionId, text: '@ada 只做一次' })
    await roundsReach(bench, 1)
    const dispatch = roomEvents(bench.room()).find(event => event.type === 'room/dispatch')!
    // A second engine (a recovery pass that does not know this process's work) submits it again.
    const { DispatchEngine } = await import('../src/dispatch.ts')
    const replayed = new DispatchEngine(bench.ctx)
    replayed.dispatch(bench.room(), 'ada', '只做一次', { dispatchSeq: dispatch.seq })
    await new Promise(resolve => setTimeout(resolve, 20))
    bench.rounds[0]!.release()
    await bench.service.engine.idle()
    await replayed.idle()
    expect(bench.rounds).toHaveLength(1)
    expect(bench.core.registry.readMemberInbox(ada).messages).toHaveLength(1)
    expect(roomEvents(bench.room()).filter(event => event.type === 'room/delivery-state').map(event => event.data.state)).toEqual(['running', 'done'])
    await releasedLog(bench, ada, 1)
  })

  it('a host-tool round and a room round share one queue; the room shows the tool round as its own card', async () => {
    const bench = await mount()
    const ada = await invite(bench)
    await bench.service.postMessage({ sessionId: bench.sessionId, text: '@ada 第一轮' })
    await roundsReach(bench, 1)
    bench.rounds[0]!.release()
    await bench.service.engine.idle()

    // The room's own agent continues ada with the host `subagent` tool: the
    // tool calls run() as caller `tool` (what tool-factory does).
    const tool = await bench.core.registry.run({ parentSessionId: bench.sessionId, provider: PROVIDER, member: { childSessionId: ada },
      input: [{ type: 'text', text: '主 agent 直接续聊' }], caller: 'tool', cause: { kind: 'tool-call', sessionId: bench.sessionId, callId: 'call-1' },
      task: { sessionId: bench.sessionId, id: 'turn:3' }, callerRef: 'call-1' })
    await roundsReach(bench, 2)
    await vi.waitFor(() => expect(runStates(bench).at(-1)).toMatchObject({ state: 'running', runId: `execution:${tool.executionId}`, executionId: tool.executionId }))
    expect(await bench.service.getState({ sessionId: bench.sessionId })).toMatchObject({ ok: true, value: { runs: [{ member: 'ada', state: 'running' }] } })
    // A room message meanwhile waits in the member's ledger: never concurrent.
    await bench.service.postMessage({ sessionId: bench.sessionId, text: '@ada 第二轮' })
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(bench.rounds).toHaveLength(2)
    expect(bench.core.registry.readMemberInbox(ada).messages.map(row => [row.caller, row.status])).toEqual([['room', 'done'], ['tool', 'running'], ['room', 'queued']])
    bench.rounds[1]!.release()
    await tool.settled
    await roundsReach(bench, 3)
    expect(bench.rounds[2]).toMatchObject({ kind: 'resume' })
    expect(bench.rounds[2]!.prompt).toContain('第二轮')
    bench.rounds[2]!.release()
    await bench.service.engine.idle()
    await vi.waitFor(() => expect(runStates(bench).map(edge => [edge.runId?.startsWith('execution:') === true, edge.state])).toEqual([
      [false, 'running'], [false, 'done'], [true, 'running'], [true, 'done'], [false, 'running'], [false, 'done'],
    ]))
    const toolEdge = runStates(bench).find(edge => edge.runId === `execution:${tool.executionId}` && edge.state === 'done')
    expect(toolEdge).toMatchObject({ childTurn: 2, executionId: tool.executionId })
    const speech = roomEvents(bench.room()).flatMap(event => event.type === 'room/speech' ? [event.data] : [])
    expect(speech.map(row => row.runId)).toContain(`execution:${tool.executionId}`)
    // The room wrote no delivery for the tool's round.
    expect(roomEvents(bench.room()).filter(event => event.type === 'room/delivery-state').map(event => event.data.state)).toEqual(['running', 'done', 'running', 'done'])
    await releasedLog(bench, ada, 3)
  })

  it('a tool round cut off by a restart closes 被重启打断 in the room as in the core; a room message to that member goes out at once', async () => {
    const bench = await mount()
    const ada = await invite(bench)
    await bench.service.postMessage({ sessionId: bench.sessionId, text: '@ada 第一轮' })
    await roundsReach(bench, 1)
    bench.rounds[0]!.release()
    await bench.service.engine.idle()
    // A tool round (the room's own agent continuing ada) is in flight when the host dies.
    const tool = await bench.core.registry.run({ parentSessionId: bench.sessionId, provider: PROVIDER, member: { childSessionId: ada }, input: [{ type: 'text', text: '被打断' }], caller: 'tool' })
    await roundsReach(bench, 2)
    await vi.waitFor(() => expect(runStates(bench).at(-1)).toMatchObject({ state: 'running', runId: `execution:${tool.executionId}` }))
    const { registry, rounds, service } = await crashAndRestart(bench, ada)
    expect(registry.readMemberInbox(ada).messages.map(row => [row.status, row.interrupted])).toEqual([['done', undefined], ['cancelled', 'restart']])
    expect(registry.readMemberInbox(ada).paused).toBe(false)

    const state = await service.getState({ sessionId: bench.sessionId })
    if (!state.ok) throw new Error('room unavailable')
    expect(state.value.executions?.find(row => row.id === `execution:${tool.executionId}`)).toMatchObject({ state: 'cancelled', endedBy: 'restart' })
    await vi.waitFor(() => expect(runStates(bench).at(-1)).toMatchObject({ runId: `execution:${tool.executionId}`, state: 'cancelled', endedBy: 'restart' }))
    // The tool's round is its caller's to redo: not the room's to continue.
    expect(interruptedRounds(state.value)).toEqual([])

    // A room message is admitted at once: the closed round blocks nothing.
    await service.postMessage({ sessionId: bench.sessionId, text: '@ada 继续' })
    await vi.waitFor(() => expect(rounds).toHaveLength(1))
    expect(rounds[0]).toMatchObject({ kind: 'resume' })
    expect(rounds[0]!.prompt).toContain('继续')
    rounds[0]!.release()
    await service.engine.idle()
    const dispatch = roomEvents(bench.room()).filter(event => event.type === 'room/dispatch').at(-1)!
    expect(deliveryStates(bench, `${dispatch.seq}:${ada}`)).toEqual(['running', 'done'])
    expect(runStates(bench).filter(edge => edge.runId === `execution:${tool.executionId}`).map(edge => edge.state)).toEqual(['running', 'cancelled'])
    // The child log closes the interrupted execution as unknown (Context Lens: 停了), never as reconciled.
    const log = await releasedLog(bench, ada, 3)
    const ends = records(log).filter(record => record.phase === 'end') as LocalAgentExecutionEndEvent[]
    const end = ends.find(entry => entry.executionId === tool.executionId)
    expect(end).toMatchObject({ outcome: 'uncertain' })
    expect(end).not.toHaveProperty('reconciled')
  })

  it('a room delivery cut off by a restart: closed from the core, never run twice, never reported; with auto-continue off what queued behind it waits for 全部继续, which sends the continuation first', async () => {
    const bench = await mount()
    const ada = await invite(bench)
    expect(await bench.service.setSettings({ sessionId: bench.sessionId, autoContinueAfterRestart: false })).toMatchObject({ ok: true })
    await bench.service.postMessage({ sessionId: bench.sessionId, text: '@ada 第一轮' })
    await roundsReach(bench, 1)
    bench.rounds[0]!.release()
    await bench.service.engine.idle()
    await bench.service.postMessage({ sessionId: bench.sessionId, text: '@ada 第二轮' })
    await roundsReach(bench, 2)
    await vi.waitFor(() => expect(runStates(bench).at(-1)).toMatchObject({ state: 'running' }))
    // A third message waits in the core's ledger behind the second.
    await bench.service.postMessage({ sessionId: bench.sessionId, text: '@ada 第三轮' })
    await vi.waitFor(() => expect(bench.core.registry.readMemberInbox(ada).messages.map(row => row.status)).toEqual(['done', 'running', 'queued']))
    const [second, third] = roomEvents(bench.room()).filter(event => event.type === 'room/dispatch').slice(-2).map(event => `${event.seq}:${ada}`) as [string, string]
    const interrupted = runStates(bench).find(edge => edge.runId === second && edge.state === 'running')!.executionId!

    const { registry, rounds, service } = await crashAndRestart(bench, ada)
    // The queued room row carried no input: dropped, for the room to resubmit under its key.
    expect(registry.readMemberInbox(ada).messages.map(row => [row.key, row.status])).toEqual([[expect.any(String), 'done'], [second, 'cancelled']])
    await service.engine.recover(bench.room())
    const state = await service.getState({ sessionId: bench.sessionId })
    if (!state.ok) throw new Error('room unavailable')
    expect(state.value.deliveries?.find(row => row.id === second)).toMatchObject({ status: 'cancelled', endedBy: 'restart' })
    expect(state.value.executions?.find(row => row.id === second)).toMatchObject({ state: 'cancelled', endedBy: 'restart', executionId: interrupted })
    await service.engine.recover(bench.room())
    await service.engine.idle()
    await service.engine.recover(bench.room())
    await service.engine.idle()
    expect(rounds).toHaveLength(0)
    expect(deliveryStates(bench, second)).toEqual(['running', 'cancelled'])
    expect(deliveryStates(bench, third)).toEqual([])
    expect(roomEvents(bench.room()).some(event => event.type === 'room/dispatch' && event.data.origin === 'report')).toBe(false)

    // The human's 全部继续: the continuation heads the queue, the third message follows it.
    expect(await service.continueInterrupted({ sessionId: bench.sessionId, runIds: [second] })).toEqual({ ok: true, value: { continued: 1 } })
    await vi.waitFor(() => expect(rounds).toHaveLength(1))
    expect(rounds[0]!.prompt).toContain('重启')
    rounds[0]!.release()
    await vi.waitFor(() => expect(rounds).toHaveLength(2))
    expect(rounds[1]!.prompt).toContain('第三轮')
    rounds[1]!.release()
    await service.engine.idle()
    await service.engine.recover(bench.room())
    await service.engine.idle()
    expect(rounds).toHaveLength(2)
    expect(deliveryStates(bench, second)).toEqual(['running', 'cancelled'])
    expect(deliveryStates(bench, third)).toEqual(['running', 'done'])
    expect(registry.readMemberInbox(ada).messages.filter(row => row.key === third)).toHaveLength(1)
    const log = await releasedLog(bench, ada, 4)
    const ends = records(log).filter(record => record.phase === 'end') as LocalAgentExecutionEndEvent[]
    expect(ends.find(end => end.executionId === interrupted)).toMatchObject({ outcome: 'uncertain', turns: [2] })
  })

  it('after a crash the room continues the cut-off delivery on its own, once, through the real core (M9/M10)', async () => {
    const bench = await mount()
    const ada = await invite(bench)
    await bench.service.postMessage({ sessionId: bench.sessionId, text: '@ada 第一轮' })
    await roundsReach(bench, 1)
    await vi.waitFor(() => expect(runStates(bench).at(-1)).toMatchObject({ state: 'running' }))
    const [first] = roomEvents(bench.room()).filter(event => event.type === 'room/dispatch').slice(-1).map(event => `${event.seq}:${ada}`) as [string]

    const { registry, rounds, service } = await crashAndRestart(bench, ada)
    // The startup load finds the room through the core's ledger and brings it live.
    expect(registry.interruptedMemberParents()).toEqual([String(bench.sessionId)])
    // No boot pause: the closed round holds nothing back.
    expect(registry.readMemberInbox(ada)).toMatchObject({ paused: false, messages: [{ status: 'cancelled', interrupted: 'restart' }] })
    expect(await service.loadInterruptedRooms()).toEqual([String(bench.sessionId)])
    await vi.waitFor(() => expect(rounds).toHaveLength(1))
    expect(rounds[0]!.prompt).toContain('重启')
    rounds[0]!.release()
    await service.engine.idle()
    // Further passes (getState, another load) continue nothing more.
    await service.getState({ sessionId: bench.sessionId })
    expect(await service.loadInterruptedRooms()).toEqual([])
    await service.engine.idle()
    expect(rounds).toHaveLength(1)
    expect(deliveryStates(bench, first)).toEqual(['running', 'cancelled'])
    // Still this restart's row in the core, but its room has continued it.
    const state = await service.getState({ sessionId: bench.sessionId })
    if (!state.ok) throw new Error('room unavailable')
    expect(interruptedRounds(state.value)).toEqual([])
  })

  it('two quick restarts each auto-continue their new round', async () => {
    const bench = await mount()
    const ada = await invite(bench)
    await bench.service.postMessage({ sessionId: bench.sessionId, text: '@ada 扩建码头' })
    await roundsReach(bench, 1)
    await vi.waitFor(() => expect(runStates(bench).at(-1)).toMatchObject({ state: 'running' }))
    const first = roomEvents(bench.room()).filter(event => event.type === 'room/dispatch').at(-1)!
    const firstId = `${first.seq}:${ada}`

    const one = await crashAndRestart(bench, ada)
    expect(await one.service.loadInterruptedRooms()).toEqual([String(bench.sessionId)])
    await vi.waitFor(() => expect(one.rounds).toHaveLength(1))
    expect(one.rounds[0]!.prompt).toContain('重启')
    const continuedOnce = roomEvents(bench.room()).filter(event => event.type === 'room/dispatch' && event.data.via === 'auto-continue').at(-1)!
    const continuedOnceId = `${continuedOnce.seq}:${ada}`

    const two = await crashAndRestart(bench, ada)
    expect(await two.service.loadInterruptedRooms()).toEqual([String(bench.sessionId)])
    await vi.waitFor(() => expect(two.rounds).toHaveLength(1))
    expect(two.rounds[0]!.prompt).toContain('重启')
    const continuedTwice = roomEvents(bench.room()).filter(event => event.type === 'room/dispatch' && event.data.via === 'auto-continue').at(-1)!
    const continuedTwiceId = `${continuedTwice.seq}:${ada}`
    expect(continuedTwice.data.continues).toEqual([continuedOnceId])

    two.rounds[0]!.release()
    await two.service.engine.idle()
    expect(deliveryStates(bench, firstId)).toEqual(['running', 'cancelled'])
    expect(deliveryStates(bench, continuedOnceId)).toEqual(['running', 'cancelled'])
    expect(deliveryStates(bench, continuedTwiceId)).toEqual(['running', 'done'])
    expect(roomEvents(bench.room()).filter(event => event.type === 'room/speech' && event.data.runId === continuedTwiceId)).toHaveLength(1)
  })

  it('a cold room recovers a core-settled delivery\'s reply from the member log without running it again', async () => {
    const bench = await mount()
    const ada = await invite(bench)
    const dispatch = appendRoomEvent(bench.room(), 'room/dispatch', { id: 'core-settled', origin: 'human', targets: ['ada'], targetIds: [ada], text: '扩建码头' })
    const id = `${dispatch.seq}:${ada}`
    const handle = await bench.core.registry.run({
      parentSessionId: bench.sessionId, provider: PROVIDER, member: { childSessionId: ada, create: { label: 'ada' } }, input: [{ type: 'text', text: '扩建码头' }], caller: 'room', key: id, callerRef: id,
      on: { admitted: async (execution) => {
        appendRoomEvent(bench.room(), 'room/delivery-state', { id, dispatchSeq: dispatch.seq, memberId: ada, state: 'running' })
        appendRoomEvent(bench.room(), 'room/run-state', { member: 'ada', runId: id, state: 'running', startedAt: execution.admittedAt, childSessionId: SessionId(ada), childFromSeq: execution.childFromSeq, executionId: execution.executionId })
      } },
    })
    await handle.started
    await roundsReach(bench, 1)
    bench.rounds[0]!.release()
    await vi.waitFor(() => expect(bench.core.registry.readMemberInbox(ada).messages.find(row => row.key === id)?.status).toBe('done'))
    expect(roomEvents(bench.room()).some(event => event.type === 'room/speech' && event.data.runId === id)).toBe(false)

    const restarted = await crashAndRestart(bench, ada)
    await restarted.service.getState({ sessionId: bench.sessionId })
    await restarted.service.engine.recover(bench.room())
    await restarted.service.engine.idle()
    const speeches = roomEvents(bench.room()).filter(event => event.type === 'room/speech' && event.data.runId === id)
    expect(speeches).toHaveLength(1)
    expect(speeches[0]!.data.text).toBe(`answer to ${bench.rounds[0]!.prompt.slice(-12)}`)
    expect(deliveryStates(bench, id)).toEqual(['running', 'done'])
    expect(restarted.rounds).toHaveLength(0)
    await restarted.service.engine.recover(bench.room())
    expect(roomEvents(bench.room()).filter(event => event.type === 'room/speech' && event.data.runId === id)).toHaveLength(1)
  })

  it('a room whose only interrupted round is an older restart\'s leftover is not loaded at start (M10)', async () => {
    const bench = await mount()
    const ada = await invite(bench)
    // Restart 1 cuts ada off while the setting is off: the round waits for the human.
    expect(await bench.service.setSettings({ sessionId: bench.sessionId, autoContinueAfterRestart: false })).toMatchObject({ ok: true })
    await bench.service.postMessage({ sessionId: bench.sessionId, text: '@ada 第一轮' })
    await roundsReach(bench, 1)
    await vi.waitFor(() => expect(runStates(bench).at(-1)).toMatchObject({ state: 'running' }))
    const first = await crashAndRestart(bench, ada)
    expect(first.registry.interruptedMemberParents()).toEqual([String(bench.sessionId)])
    expect(await first.service.loadInterruptedRooms()).toEqual([])
    expect(first.registry.readMemberInbox(ada).messages).toMatchObject([{ status: 'cancelled', interrupted: 'restart' }])
    // The setting is turned back on (journaled, no pass), then restart 2 happens with nothing running.
    appendRoomEvent(bench.room(), 'room/settings', { autoContinueAfterRestart: true })
    const second = await crashAndRestart(bench, ada)
    // Only an older restart's leftover: the core names no room, nothing is loaded or continued.
    expect(second.registry.interruptedMemberParents()).toEqual([])
    expect(await second.service.loadInterruptedRooms()).toEqual([])
    await second.service.engine.idle()
    expect(second.rounds).toHaveLength(0)
  })

  // The blind spot the M9 hotfix left (its Agent Note's "known residual"):
  // the room judged "this restart's" by WHEN its own journal got the
  // interruption edge, and the core by whether IT converted the row. A round
  // an earlier restart cut off, in a room no process loaded since, gets its
  // edge written by whichever later process first opens the room — fresh, so
  // it read as this restart's and was continued on the room's own.
  it('a round an earlier restart cut off, in a room nobody loaded since, is not continued by a later restart\'s process (core closed it in between)', async () => {
    const bench = await mount()
    const ada = await invite(bench)
    expect(await bench.service.setSettings({ sessionId: bench.sessionId, autoContinueAfterRestart: false })).toMatchObject({ ok: true })
    await bench.service.postMessage({ sessionId: bench.sessionId, text: '@ada 第一轮' })
    await roundsReach(bench, 1)
    await vi.waitFor(() => expect(runStates(bench).at(-1)).toMatchObject({ state: 'running' }))
    const [first] = roomEvents(bench.room()).filter(event => event.type === 'room/dispatch').slice(-1).map(event => `${event.seq}:${ada}`) as [string]
    // Restart 1: the setting is off, so the startup load leaves the room cold;
    // its cold read still loads ada's ledger (running → closed as interrupted in the core).
    const one = await crashAndRestart(bench, ada)
    expect(await one.service.loadInterruptedRooms()).toEqual([])
    expect(one.registry.readMemberInbox(ada).messages).toMatchObject([{ status: 'cancelled', interrupted: 'restart' }])
    // The room's journal never heard: no process recovered the room.
    expect(deliveryStates(bench, first)).toEqual(['running'])
    appendRoomEvent(bench.room(), 'room/settings', { autoContinueAfterRestart: true })
    // Restart 2, nothing running. Someone opens the room in the new process.
    const two = await crashAndRestart(bench, ada)
    expect(await two.service.loadInterruptedRooms()).toEqual([])
    const opened = await two.service.getState({ sessionId: bench.sessionId })
    if (!opened.ok) throw new Error('room unavailable')
    await two.service.getState({ sessionId: bench.sessionId })
    await two.service.engine.idle()
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(two.rounds).toHaveLength(0)
    expect(roomEvents(bench.room()).filter(event => event.type === 'room/dispatch' && event.data.via === 'auto-continue')).toHaveLength(0)
    // The human still sees it (「全部继续」 unchanged), as an earlier restart's round.
    expect(interruptedRounds(opened.value)).toMatchObject([{ member: 'ada', runId: first, stale: true }])
  })

  it('a round an earlier restart cut off, whose ledger AND room nobody loaded since, is neither a startup candidate nor continued by a later restart\'s process', async () => {
    const bench = await mount()
    const ada = await invite(bench)
    await bench.service.postMessage({ sessionId: bench.sessionId, text: '@ada 第一轮' })
    await roundsReach(bench, 1)
    await vi.waitFor(() => expect(runStates(bench).at(-1)).toMatchObject({ state: 'running' }))
    const [first] = roomEvents(bench.room()).filter(event => event.type === 'room/dispatch').slice(-1).map(event => `${event.seq}:${ada}`) as [string]
    // Restart 1: the process goes down again before anything reads ada's
    // ledger or the room (a short-lived process, a build without the startup load).
    await crashAndRestart(bench, ada)
    const two = await crashAndRestart(bench, ada)
    // The ledger file still says running — but the round started before the
    // previous process did, so that process's start had already cut it off.
    expect(two.registry.interruptedMemberParents()).toEqual([])
    expect(await two.service.loadInterruptedRooms()).toEqual([])
    const opened = await two.service.getState({ sessionId: bench.sessionId })
    if (!opened.ok) throw new Error('room unavailable')
    await two.service.engine.idle()
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(two.rounds).toHaveLength(0)
    expect(roomEvents(bench.room()).filter(event => event.type === 'room/dispatch' && event.data.via === 'auto-continue')).toHaveLength(0)
    expect(interruptedRounds(opened.value)).toMatchObject([{ member: 'ada', runId: first, stale: true }])
  })

  it('usage in one place (S6): the room stores no copy; getState attaches the core\'s reading (per-call sum and the CLI total)', async () => {
    const bench = await mount()
    const ada = await invite(bench)
    current.reportedTotal = { inputTokens: 1_300, outputTokens: 2 } as TokenUsage
    await bench.service.postMessage({ sessionId: bench.sessionId, text: '@ada 搭骨架' })
    await roundsReach(bench, 1)
    bench.rounds[0]!.release()
    await bench.service.engine.idle()
    await releasedLog(bench, ada, 1)
    // No usage copy in any room event: metadata carries the observed model only.
    const roomRows = roomEvents(bench.room())
    const metadata = roomRows.filter(event => event.type === 'room/execution-metadata').map(event => event.data)
    expect(metadata).toEqual([{ runId: expect.any(String), model: 'm' }])
    expect(roomRows.some(event => typeof event.data === 'object' && event.data !== null && ('tokens' in event.data || 'usage' in event.data))).toBe(false)
    const state = await bench.service.getState({ sessionId: bench.sessionId })
    if (!state.ok) throw new Error('room unavailable')
    const run = state.value.executions?.find(row => row.memberId === ada)
    expect(run).toMatchObject({ executionId: expect.any(String), reading: {
      outcome: 'done', turns: [1], calls: 1, callUsage: { inputTokens: 10, outputTokens: 2 }, providerReportedUsage: { inputTokens: 1_300, outputTokens: 2 },
    } })
    expect(run).not.toHaveProperty('tokens')
    expect(run?.runId).toEqual(expect.any(String))
    expect(executionRows(state.value).find(row => row.id === run!.runId)).toMatchObject({ tokens: 1_302, execution: { executionId: run!.executionId } })
  })
})
