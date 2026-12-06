import { appendRoomEvent } from '../src/append.ts'
import { roomEvents } from '../src/records.ts'
import { describe, expect, it, vi } from 'vitest'
import { preloadPresetDerivationHost } from '../src/agent-setup.ts'
import { randomUUID } from 'node:crypto'
import { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { SubagentRun } from '@deepseek-ai/dsh-subagent'
import RoomService from '../src/index.ts'
import { coordinatorMember } from '../src/journal.ts'
import type { LocalAgentFacade } from '../src/adapter.ts'
import { stubAgents } from './agents-stub.ts'
import { createRoom } from './promote.ts'
import { withRunEntry } from './run-entry-shim.ts'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { createLiveSession } from '../../build/session-test.ts'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'


interface BenchOptions {
  /** false: no localAgent service at all (facade probe misses). */
  facade?: boolean
  /** Full override of the localAgent stub (roster slice etc.); wins over facade. */
  localAgent?: Record<string, unknown>
}

/**
 * The REAL composition: a cordis root, the real SessionStore plugin, and the
 * package's own service plugin. `agents` and `localAgent` are external
 * services to this package; their faces are stubbed. The facade stub's runs
 * never settle (service-surface tests assert the journal, not the run).
 */
async function boot(options: BenchOptions = {}) {
  const ctx = new Context()
  const agents = stubAgents(ctx)
  const facade: LocalAgentFacade = {
    start: vi.fn(async (): Promise<SubagentRun> => ({
      id: SessionId('child-1'),
      localAgent: undefined,
      result: new Promise(() => {}),
      dispose: async () => {},
    })),
    resume: vi.fn(async (): Promise<SubagentRun> => ({
      id: SessionId('child-1'),
      localAgent: undefined,
      result: new Promise(() => {}),
      dispose: async () => {},
    })),
    cancel: vi.fn(() => false),
  }
  const localAgent = options.localAgent ?? (options.facade === false ? undefined : facade)
  if (localAgent !== undefined) ctx.provide('localAgent', withRunEntry(localAgent, ctx) as never)
  await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(RoomService)
  return { ctx, service: ctx.get('room') as RoomService, facade, agents }
}

/** Boot with one room created; returns its id. */
async function bootRoom(options: BenchOptions = {}) {
  const { ctx, service, facade, agents } = await boot(options)
  const sessionId = await createRoom(ctx, service)
  return { ctx, service, facade, agents, sessionId }
}

/** The roster row every fresh room seats: its own main agent. */
const MAIN_MEMBER = { id: 'legacy:1', name: 'dsh', kind: 'main-agent', invitedBy: 'human' }

/**
 * Flush the task queue so the engine's queued run reaches the delivery point.
 * (The facade stub's runs never SETTLE, so engine.idle() would hang — the
 * relay's sent edge is journaled when the prompt is delivered, long before
 * the run's result resolves.)
 */
function tick(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, 0))
}

describe('RoomService Remote surface (real composition)', () => {
  it('getState replays a fresh room (main agent seated), and rejects plain/unknown sessions', async () => {
    const { ctx, service, sessionId } = await bootRoom()
    const state = await service.getState({ sessionId })
    expect(state).toEqual({ ok: true, value: { members: [MAIN_MEMBER], relays: [], tasks: [], runs: [], restartFacts: { bootedAt: expect.any(Number) }, settings: { memberMessages: 'free', hopLimit: 10, paused: false, reportTiming: 'judge', autoTaskFiling: true, reportThreshold: 0.5, reportWaitMinutes: 3, helpReminderMinutes: 30, autoContinueAfterRestart: true } } })

    const plain = (await createLiveSession(ctx, SessionId('plain'), { meta: {} }))
    expect(await service.getState({ sessionId: plain.id }))
      .toEqual({ ok: false, error: { code: 'not-a-room' } })
    expect(await service.getState({ sessionId: SessionId('nope') }))
      .toEqual({ ok: false, error: { code: 'session-not-found' } })
  })

  it('ensureRoom promotes a plain session in place (marker + main seat, idempotent)', async () => {
    const { ctx, service, agents } = await boot()
    // Mint a plain session through the factory stub, as any session is born.
    const sessionId = SessionId(`session-${randomUUID()}`)
    await agents.create({ sessionId, meta: {} })
    const session = ctx.sessions.get(sessionId)!
    expect(roomEvents(session).some(event => event.type === 'room/created')).toBe(false)

    const promoted = await service.ensureRoom(sessionId)
    expect(promoted.ok).toBe(true)
    // The marker and the main-agent seat journal onto the SAME session.
    expect(roomEvents(session).filter(event => event.type.startsWith('room/')).map(event => event.type))
      .toEqual(['room/created', 'room/member-added'])
    const state = await service.getState({ sessionId })
    expect(state).toEqual({ ok: true, value: { members: [MAIN_MEMBER], relays: [], tasks: [], runs: [], restartFacts: { bootedAt: expect.any(Number) }, settings: { memberMessages: 'free', hopLimit: 10, paused: false, reportTiming: 'judge', autoTaskFiling: true, reportThreshold: 0.5, reportWaitMinutes: 3, helpReminderMinutes: 30, autoContinueAfterRestart: true } } })

    // Idempotent: a second promotion journals nothing more.
    const again = await service.ensureRoom(sessionId)
    expect(again.ok).toBe(true)
    expect(roomEvents(session).filter(event => event.type === 'room/created')).toHaveLength(1)
  })

  it('invite into a PLAIN session promotes it and lands the member', async () => {
    const { ctx, service, agents } = await boot()
    const sessionId = SessionId(`session-${randomUUID()}`)
    await agents.create({ sessionId, meta: {} })
    const invited = await service.invite({ sessionId, provider: 'kimi', name: 'ada' })
    expect(invited).toEqual({ ok: true, value: { name: 'ada', pendingFirstTask: false } })
    const events = roomEvents(ctx.sessions.get(sessionId)!)
    expect(events.filter(event => event.type.startsWith('room/')).map(event => event.type))
      .toEqual(['room/created', 'room/member-added', 'room/member-added'])
    const state = await service.getState({ sessionId })
    expect(state).toMatchObject({
      ok: true,
      value: { members: [MAIN_MEMBER, { name: 'ada', kind: 'cli', invitedBy: 'human' }] },
    })
  })

  it('invite lands a cli member on the roster and acknowledges a dispatched first task', async () => {
    const { service, sessionId } = await bootRoom()
    const invited = await service.invite({
      sessionId, provider: 'kimi', name: 'ada', instructions: '后端', firstTask: '搭骨架', cwd: '/home/user/api',
    })
    expect(invited).toEqual({ ok: true, value: { name: 'ada', pendingFirstTask: true } })
    const state = await service.getState({ sessionId })
    expect(state).toMatchObject({
      ok: true,
      value: {
        members: [
          MAIN_MEMBER,
          { name: 'ada', kind: 'cli', provider: 'kimi', invitedBy: 'human', instructions: '后端', cwd: '/home/user/api' },
        ],
        // The first task is journaled as a dispatch record: a task of its own.
        jobs: [{ number: 1, title: '搭骨架', status: 'running' }],
      },
    })

    const idle = await service.invite({ sessionId, provider: 'codex', name: 'bill' })
    expect(idle).toEqual({ ok: true, value: { name: 'bill', pendingFirstTask: false } })
  })

  it('invite records the optional model on the roster (trimmed; absent when omitted)', async () => {
    const { service, sessionId } = await bootRoom()
    await service.invite({ sessionId, provider: 'kimi', name: 'ada', model: ' kimi-k2 ', effort: ' high ' })
    await service.invite({ sessionId, provider: 'codex', name: 'bill' })
    const state = await service.getState({ sessionId })
    expect(state).toMatchObject({
      ok: true,
      value: {
        members: [
          MAIN_MEMBER,
          { name: 'ada', kind: 'cli', provider: 'kimi', model: 'kimi-k2', effort: 'high' },
          { name: 'bill', kind: 'cli', provider: 'codex' },
        ],
      },
    })
    // The omitted case records NO model key at all.
    const bill = state.ok
      ? state.value.members.find(member => member.name === 'bill')
      : undefined
    expect(bill !== undefined && 'model' in bill).toBe(false)
    expect(bill !== undefined && 'effort' in bill).toBe(false)
  })

  it('invite rejects bad names, duplicates, blank providers, and blank texts', async () => {
    const { service, sessionId } = await bootRoom()
    expect(await service.invite({ sessionId, provider: 'kimi', name: 'a b' }))
      .toEqual({ ok: false, error: { code: 'invalid-name' } })
    expect(await service.invite({ sessionId, provider: 'kimi', name: 'a@b' }))
      .toEqual({ ok: false, error: { code: 'invalid-name' } })
    expect(await service.invite({ sessionId, provider: 'kimi', name: '' }))
      .toEqual({ ok: false, error: { code: 'invalid-name' } })
    expect(await service.invite({ sessionId, provider: '  ', name: 'ada' }))
      .toEqual({ ok: false, error: { code: 'empty-provider' } })
    expect(await service.invite({ sessionId, provider: 'kimi', name: 'ada', instructions: ' ' }))
      .toEqual({ ok: false, error: { code: 'empty-text' } })
    expect(await service.invite({ sessionId, provider: 'kimi', name: 'ada', firstTask: '' }))
      .toEqual({ ok: false, error: { code: 'empty-text' } })
    expect(await service.invite({ sessionId, provider: 'kimi', name: 'ada', model: '  ' }))
      .toEqual({ ok: false, error: { code: 'empty-text' } })
    expect(await service.invite({ sessionId, provider: 'kimi', name: 'ada', effort: '  ' }))
      .toEqual({ ok: false, error: { code: 'empty-text' } })

    await service.invite({ sessionId, provider: 'kimi', name: 'ada' })
    expect(await service.invite({ sessionId, provider: 'codex', name: 'ada' }))
      .toEqual({ ok: false, error: { code: 'duplicate-name' } })
    // The room's own main agent is seated at creation; its name is taken too.
    expect(await service.invite({ sessionId, provider: 'kimi', name: 'dsh' }))
      .toEqual({ ok: false, error: { code: 'duplicate-name' } })
  })

  it('invite degrades to local-agent-unavailable without the facade', async () => {
    const { service, sessionId } = await bootRoom({ facade: false })
    expect(await service.invite({ sessionId, provider: 'kimi', name: 'ada' }))
      .toEqual({ ok: false, error: { code: 'local-agent-unavailable' } })
    // The room itself and its main-agent member are unaffected.
    expect(await service.getState({ sessionId })).toMatchObject({ ok: true, value: { members: [MAIN_MEMBER] } })
  })

  it('rechecks invitation names after asynchronous provider readiness', async () => {
    let release!: () => void
    const ready = new Promise<void>(resolve => { release = resolve })
    const localAgent = {
      start: vi.fn(), resume: vi.fn(), cancel: vi.fn(() => false),
      roster: () => [{ name: 'kimi', displayName: 'Kimi' }],
      statusOf: vi.fn(async () => { await ready; return { authenticated: true, delegationProvider: 'kimi-cli' } }),
    }
    const { service, sessionId } = await bootRoom({ localAgent })
    const request = { sessionId, provider: 'kimi-cli', name: 'same-name' }
    const first = service.invite(request)
    const second = service.invite(request)
    await vi.waitFor(() => expect(localAgent.statusOf).toHaveBeenCalledTimes(2))
    release()
    const results = await Promise.all([first, second])
    expect(results.filter(result => result.ok)).toHaveLength(1)
    expect(results.filter(result => !result.ok)).toEqual([{ ok: false, error: { code: 'duplicate-name' } }])
    expect(await service.getState({ sessionId })).toMatchObject({ ok: true, value: { members: [MAIN_MEMBER, { name: 'same-name' }] } })
  })

  it('invite resolves a harness or display name to its provider id and rejects anything else with the legal list', async () => {
    // The classic slip — the harness name `kimi` where the family registered
    // the delegation provider `kimi-cli` — now resolves; a name no harness
    // carries is still rejected.
    const localAgent = {
      start: vi.fn(), resume: vi.fn(), cancel: vi.fn(() => false),
      roster: () => [
        { name: 'kimi', displayName: 'Kimi Code' },
        { name: 'codex', displayName: 'Codex' },
        { name: 'rec', displayName: 'Record Only' },
      ],
      statusOf: vi.fn(async (name: string) => name === 'rec'
        ? { authenticated: true }
        : { authenticated: true, delegationProvider: `${name}-cli` }),
    }
    const { service, sessionId } = await bootRoom({ localAgent })
    const rejected = await service.invite({ sessionId, provider: 'gemini', name: 'ada' })
    expect(rejected).toEqual({
      ok: false,
      // The record-only harness (no delegationProvider) is not a legal value.
      error: { code: 'unknown-provider', provider: 'gemini', available: ['kimi-cli', 'codex-cli'] },
    })
    // A record-only harness's name does not resolve either.
    expect(await service.invite({ sessionId, provider: 'rec', name: 'ada' })).toMatchObject({ ok: false, error: { code: 'unknown-provider' } })
    // Nothing is journaled: the roster stays the seated main agent only.
    expect(await service.getState({ sessionId })).toMatchObject({ ok: true, value: { members: [MAIN_MEMBER] } })
    // The legal id goes through; so do the harness and display names.
    expect(await service.invite({ sessionId, provider: 'kimi-cli', name: 'ada' }))
      .toEqual({ ok: true, value: { name: 'ada', pendingFirstTask: false } })
    expect(await service.invite({ sessionId, provider: 'kimi', name: 'bob' })).toMatchObject({ ok: true })
    expect(await service.invite({ sessionId, provider: 'Kimi Code', name: 'cat' })).toMatchObject({ ok: true })
    const state = await service.getState({ sessionId })
    if (!state.ok) throw new Error('narrowing')
    expect(state.value.members.filter(member => member.kind === 'cli').map(member => member.provider)).toEqual(['kimi-cli', 'kimi-cli', 'kimi-cli'])
  })

  it('invite skips the provider check when the core predates the roster slice (degrade, never explode)', async () => {
    // The default facade stub carries no roster/statusOf: validation is
    // impossible, so invite keeps the old accept-anything behavior.
    const { service, sessionId } = await bootRoom()
    expect(await service.invite({ sessionId, provider: 'anything', name: 'ada' }))
      .toEqual({ ok: true, value: { name: 'ada', pendingFirstTask: false } })
  })

  it('updateMember rewrites instructions and validates its inputs', async () => {
    const { service, sessionId } = await bootRoom()
    await service.invite({ sessionId, provider: 'kimi', name: 'ada', instructions: '后端' })
    expect(await service.updateMember({ sessionId, name: 'ada', instructions: '后端 + 评审' }))
      .toEqual({ ok: true, value: { name: 'ada' } })
    const state = await service.getState({ sessionId })
    expect(state).toMatchObject({ ok: true, value: { members: [MAIN_MEMBER, { name: 'ada', instructions: '后端 + 评审' }] } })

    expect(await service.updateMember({ sessionId, name: 'ghost', instructions: 'x' }))
      .toEqual({ ok: false, error: { code: 'member-not-found' } })
    expect(await service.updateMember({ sessionId, name: 'ada' }))
      .toEqual({ ok: false, error: { code: 'nothing-to-update' } })

    // A blank (or null) instructions CLEARS the preset — later dispatches
    // inject none (the old empty-text rejection went away with clearing).
    expect(await service.updateMember({ sessionId, name: 'ada', instructions: ' ' }))
      .toEqual({ ok: true, value: { name: 'ada' } })
    const cleared = await service.getState({ sessionId })
    expect(cleared.ok && cleared.value.members[1]).toBeDefined()
    if (cleared.ok) expect(cleared.value.members[1]).not.toHaveProperty('instructions')
  })

  it('updateMember renames a member — migrating the board, relays and runs — and sets/clears the cwd override', async () => {
    const { ctx, service, sessionId } = await bootRoom()
    await service.invite({ sessionId, provider: 'kimi', name: 'ada', instructions: '后端' })
    await service.invite({ sessionId, provider: 'codex', name: 'bill' })
    // A legacy board row (old logs still carry them) migrates with the rename.
    ctx.sessions.get(sessionId)!.append('room/task-added', { id: 't1', member: 'ada', title: '出方案', status: 'pending', blockedBy: 'bill' })
    await service.receiveMemberMessage({
      from: 'ada', to: 'bill', content: '接口定稿', parentSessionId: sessionId,
    })
    ctx.sessions.get(sessionId)!.append('room/run-state', { member: 'ada', state: 'running', startedAt: 1 })

    expect(await service.updateMember({ sessionId, name: 'ada', rename: 'K酱', cwd: ' /tmp/work ' }))
      .toEqual({ ok: true, value: { name: 'ada' } })
    const renamed = await service.getState({ sessionId })
    expect(renamed).toMatchObject({
      ok: true,
      value: {
        members: [MAIN_MEMBER, { name: 'K酱', instructions: '后端', cwd: '/tmp/work' }, { name: 'bill' }],
        tasks: [{ member: 'K酱', blockedBy: 'bill', title: '出方案' }],
        relays: [{ from: 'K酱', to: 'bill' }],
        // This fixture has a journal edge but no active native handle.
        runs: [{ member: 'K酱', state: 'cancelled', endedBy: 'restart' }],
      },
    })

    // null clears the cwd override (back to inheriting the room cwd).
    expect(await service.updateMember({ sessionId, name: 'K酱', cwd: null }))
      .toEqual({ ok: true, value: { name: 'K酱' } })
    const cleared = await service.getState({ sessionId })
    if (cleared.ok) expect(cleared.value.members[1]).not.toHaveProperty('cwd')

    // Rename validation: uniqueness and the name grammar. The main agent
    // renames too — its identity is its join seq, so it stays the room's own
    // agent (and the coordinator) under the new name.
    expect(await service.updateMember({ sessionId, name: 'K酱', rename: 'bill' }))
      .toEqual({ ok: false, error: { code: 'duplicate-name' } })
    expect(await service.updateMember({ sessionId, name: 'K酱', rename: 'bad name' }))
      .toEqual({ ok: false, error: { code: 'invalid-name' } })
    expect(await service.updateMember({ sessionId, name: 'dsh', rename: 'boss' }))
      .toEqual({ ok: true, value: { name: 'dsh' } })
    const mainRenamed = await service.getState({ sessionId })
    if (!mainRenamed.ok) throw new Error('room unavailable')
    expect(mainRenamed.value.members[0]).toMatchObject({ name: 'boss', kind: 'main-agent' })
    expect(mainRenamed.value.members.filter(member => member.kind === 'main-agent')).toHaveLength(1)
    expect(coordinatorMember(mainRenamed.value)?.name).toBe('boss')
  })

  it('updateMember journals the intended model — set, trim, and null/blank clears', async () => {
    const { service, sessionId } = await bootRoom()
    await service.invite({ sessionId, provider: 'kimi', name: 'ada', model: 'kimi-k2' })
    // A model-only edit is a legal update (not nothing-to-update).
    expect(await service.updateMember({ sessionId, name: 'ada', model: ' kimi-k1 ' }))
      .toEqual({ ok: true, value: { name: 'ada' } })
    const updated = await service.getState({ sessionId })
    expect(updated).toMatchObject({ ok: true, value: { members: [MAIN_MEMBER, { name: 'ada', model: 'kimi-k1' }] } })

    // null (or a blank string) CLEARS the intent — the member follows the
    // harness default again.
    expect(await service.updateMember({ sessionId, name: 'ada', model: ' ' }))
      .toEqual({ ok: true, value: { name: 'ada' } })
    const cleared = await service.getState({ sessionId })
    if (cleared.ok) expect(cleared.value.members[1]).not.toHaveProperty('model')
    expect(await service.updateMember({ sessionId, name: 'ada', model: null }))
      .toEqual({ ok: true, value: { name: 'ada' } })
  })

  it('updateMember journals the intended effort — set, trim, and null/blank clears', async () => {
    const { service, sessionId } = await bootRoom()
    await service.invite({ sessionId, provider: 'kimi', name: 'ada', effort: 'low' })
    // An effort-only edit is a legal update (not nothing-to-update).
    expect(await service.updateMember({ sessionId, name: 'ada', effort: ' high ' }))
      .toEqual({ ok: true, value: { name: 'ada' } })
    const updated = await service.getState({ sessionId })
    expect(updated).toMatchObject({ ok: true, value: { members: [MAIN_MEMBER, { name: 'ada', effort: 'high' }] } })

    expect(await service.updateMember({ sessionId, name: 'ada', effort: ' ' }))
      .toEqual({ ok: true, value: { name: 'ada' } })
    const cleared = await service.getState({ sessionId })
    if (cleared.ok) expect(cleared.value.members[1]).not.toHaveProperty('effort')
    expect(await service.updateMember({ sessionId, name: 'ada', effort: null }))
      .toEqual({ ok: true, value: { name: 'ada' } })
  })

  it('removeMember drops the member from the roster and validates its inputs', async () => {
    const { service, sessionId } = await bootRoom()
    await service.invite({ sessionId, provider: 'kimi', name: 'ada' })
    expect(await service.removeMember({ sessionId, name: 'ada' })).toEqual({ ok: true, value: { name: 'ada', stopped: false, cancelledDeliveries: 0, notified: [] } })
    expect(await service.getState({ sessionId })).toMatchObject({ ok: true, value: { members: [MAIN_MEMBER] } })
    expect(await service.removeMember({ sessionId, name: 'ada' }))
      .toEqual({ ok: false, error: { code: 'member-not-found' } })
  })

  it('routes a bare message through the persisted native coordinator and rejects empty input', async () => {
    const { ctx, service, sessionId } = await bootRoom()
    expect(await service.postMessage({ sessionId, text: '今天先讨论方向' }))
      .toMatchObject({ ok: true, value: { parsed: { targets: ['dsh'], text: '今天先讨论方向' } } })
    const dispatch = roomEvents(ctx.sessions.get(sessionId)!).find(event => event.type === 'room/dispatch')
    expect(dispatch?.data).toMatchObject({ origin: 'human', targetIds: ['legacy:1'] })
    expect(await service.postMessage({ sessionId, text: '   ' })).toEqual({ ok: false, error: { code: 'empty-text' } })
  })

  it('postMessage with mentions logs a standard user/message (the official bubble) plus the dispatch bookkeeping, files tasks, and validates the roster', async () => {
    const { ctx, service, sessionId } = await bootRoom()
    await service.invite({ sessionId, provider: 'kimi', name: 'ada' })
    await service.invite({ sessionId, provider: 'codex', name: 'bill' })

    const single = await service.postMessage({ sessionId, text: '@ada 出方案' })
    expect(single).toMatchObject({ ok: true, value: { parsed: { targets: ['ada'], text: '出方案' } } })
    const fanout = await service.postMessage({ sessionId, text: '@ada @bill 对齐接口' })
    expect(fanout).toMatchObject({ ok: true, value: { parsed: { targets: ['ada', 'bill'], text: '对齐接口' } } })

    expect(await service.postMessage({ sessionId, text: '@ada @ghost 干活' }))
      .toEqual({ ok: false, error: { code: 'unknown-targets', names: ['ghost'] } })
    expect(await service.postMessage({ sessionId, text: '@ada' }))
      .toEqual({ ok: false, error: { code: 'empty-text' } })

    const events = roomEvents(ctx.sessions.get(sessionId)!)
    // The human's raw text (mentions included) lands as a human-sourced
    // append-surface user/message — the official user bubble claims it, and
    // the main agent's next turn reads it. The append wakes nothing.
    const messages = events.filter(event => event.type === 'user/message')
    expect(messages.map(event => ({
      text: (event.data as { content: Array<{ text: string }> }).content[0]!.text,
      source: (event.data as { source: unknown }).source,
      surfaceOp: (event as { surfaceOp?: unknown }).surfaceOp,
    }))).toEqual([
      { text: '@ada 出方案', source: { kind: 'user' }, surfaceOp: 'append' },
      { text: '@ada @bill 对齐接口', source: { kind: 'user' }, surfaceOp: 'append' },
    ])
    // The dispatch record stays as bookkeeping (tasks, cursors, replay).
    const dispatches = events.filter(event => event.type === 'room/dispatch')
    expect(dispatches.map(event => event.data)).toMatchObject([
      { targets: ['ada'], text: '出方案' },
      { targets: ['ada', 'bill'], text: '对齐接口' },
    ])
    // Queueing persists the dispatch first; admission then appends the bubble.
    expect(events.indexOf(dispatches[0]!)).toBeLessThan(events.indexOf(messages[0]!))

    const state = await service.getState({ sessionId })
    // Each human message that led to work is a task (newest first).
    expect(state).toMatchObject({ ok: true, value: { jobs: [{ number: 2, title: '对齐接口' }, { number: 1, title: '出方案' }] } })
    if (state.ok) expect(state.value.jobs![0]!.deliveries).toHaveLength(2)
  })

  it('postMessage unions menu-picked targets with the leading tokens, dispatches the text verbatim, and validates picks against the roster', async () => {
    const { ctx, service, sessionId } = await bootRoom()
    await service.invite({ sessionId, provider: 'kimi', name: 'ada' })
    await service.invite({ sessionId, provider: 'codex', name: 'bill' })

    // A picked mid-sentence mention addresses without any leading token; the
    // sentence stands whole as the dispatch text.
    const picked = await service.postMessage({ sessionId, text: '接口找 @bill 对齐一下', targets: ['bill'] })
    expect(picked).toMatchObject({ ok: true, value: { parsed: { targets: ['bill'], text: '接口找 @bill 对齐一下' } } })
    // A leading token and a pick union (deduped).
    const union = await service.postMessage({ sessionId, text: '@ada 顺带 @bill 看看', targets: ['bill', 'ada'] })
    expect(union).toMatchObject({ ok: true, value: { parsed: { targets: ['ada', 'bill'], text: '顺带 @bill 看看' } } })
    // A picked member that has left the roster rejects the same way a typed
    // unknown target does.
    expect(await service.postMessage({ sessionId, text: '找 @ghost', targets: ['ghost'] }))
      .toEqual({ ok: false, error: { code: 'unknown-targets', names: ['ghost'] } })
    // Picks alone never rescue an empty text.
    expect(await service.postMessage({ sessionId, text: '  ', targets: ['ada'] }))
      .toEqual({ ok: false, error: { code: 'empty-text' } })

    const events = roomEvents(ctx.sessions.get(sessionId)!)
    const dispatches = events.filter(event => event.type === 'room/dispatch')
    expect(dispatches.map(event => event.data)).toMatchObject([
      { targets: ['bill'], text: '接口找 @bill 对齐一下' },
      { targets: ['ada', 'bill'], text: '顺带 @bill 看看' },
    ])
    // One delivery per target per dispatch.
    const state = await service.getState({ sessionId })
    expect(state.ok && state.value.deliveries?.map(row => row.text)).toEqual(['接口找 @bill 对齐一下', '顺带 @bill 看看', '顺带 @bill 看看'])
  })

  it('receiveMemberMessage journals a pending relay and always receipts pending-confirm (phase-1 gate)', async () => {
    const { service, sessionId } = await bootRoom()
    await service.invite({ sessionId, provider: 'kimi', name: 'ada' })
    const receipt = await service.receiveMemberMessage({
      from: 'ada', to: 'dsh', content: '接口定稿', parentSessionId: sessionId,
      provenance: { kind: 'bridge', delegationId: 'd-1' },
    })
    expect(receipt).toBe('pending-confirm')
    const state = await service.getState({ sessionId })
    expect(state).toMatchObject({
      ok: true,
      value: {
        relays: [{ from: 'ada', to: 'dsh', content: '接口定稿', state: 'pending', provenance: { kind: 'bridge', delegationId: 'd-1' } }],
      },
    })
  })

  it('receiveMemberMessage throws on a non-room parent session (the bridge falls back to direct delivery)', async () => {
    const { ctx, service } = await bootRoom()
    const plain = (await createLiveSession(ctx, SessionId('plain'), { meta: {} }))
    await expect(service.receiveMemberMessage({
      from: 'ada', to: 'bill', content: 'x', parentSessionId: plain.id,
    })).rejects.toThrow('not a room')
    await expect(service.receiveMemberMessage({
      from: 'ada', to: 'bill', content: 'x', parentSessionId: SessionId('ghost'),
    })).rejects.toThrow()
  })

  it('receiveMemberMessage resolves child-session-id endpoints to roster names and rejects malformed messages', async () => {
    const { ctx, service, sessionId } = await bootRoom()
    await service.invite({ sessionId, provider: 'kimi', name: 'ada' })
    await service.invite({ sessionId, provider: 'codex', name: 'bill' })
    // The bridge addresses the sender by its child session id (only room owns
    // the roster); the dispatch engine records it through member-updated.
    ctx.sessions.get(sessionId)!.append('room/member-updated', { name: 'ada', childSessionId: SessionId('child-ada') })
    ctx.sessions.get(sessionId)!.append('room/member-updated', { name: 'bill', childSessionId: SessionId('child-bill') })

    const receipt = await service.receiveMemberMessage({
      from: SessionId('child-ada'), to: 'child-bill', content: '接口定稿', parentSessionId: sessionId,
    })
    expect(receipt).toBe('pending-confirm')
    expect(await service.getState({ sessionId })).toMatchObject({
      ok: true,
      value: { relays: [{ from: 'ada', to: 'bill', state: 'pending' }] },
    })

    // A malformed message (the untyped bridge boundary) throws instead of
    // poisoning the journal — the bridge falls back to direct delivery.
    await expect(service.receiveMemberMessage({
      from: { childSessionId: 'child-ada' }, to: 'bill', content: 'x', parentSessionId: sessionId,
    } as never)).rejects.toThrow('malformed member message')
    expect((await service.getState({ sessionId }))).toMatchObject({ ok: true, value: { relays: [{ content: '接口定稿' }] } })
  })

  it('confirmRelay dispatches the notification to the recipient; dismissRelay drops it', async () => {
    const { ctx, service, sessionId } = await bootRoom()
    await service.invite({ sessionId, provider: 'kimi', name: 'ada' })
    await service.invite({ sessionId, provider: 'codex', name: 'bill' })
    await service.receiveMemberMessage({ from: 'ada', to: 'bill', content: '接口定稿', parentSessionId: sessionId })
    await service.receiveMemberMessage({ from: 'ada', to: 'dsh', content: '抄送', parentSessionId: sessionId })
    const state = await service.getState({ sessionId })
    if (!state.ok) throw new Error('narrowing')
    const [first, second] = state.value.relays

    expect(await service.confirmRelay({ sessionId, relayId: first!.id }))
      .toEqual({ ok: true, value: { relayId: first!.id } })
    expect(await service.dismissRelay({ sessionId, relayId: second!.id }))
      .toEqual({ ok: true, value: { relayId: second!.id } })
    await tick()
    await tick()

    // The confirm dispatched bill: his run started (the facade stub never
    // settles, so he stays running) and the relay was marked sent once the
    // member's session received the prompt; the dismiss journaled nothing.
    const session = ctx.sessions.get(sessionId)!
    const edges = roomEvents(session).filter(event => event.type === 'room/run-state')
    expect(edges.map(event => (event.data as { member: string }).member)).toEqual(['bill'])
    const after = await service.getState({ sessionId })
    expect(after).toMatchObject({
      ok: true,
      value: { relays: [{ state: 'sent' }, { state: 'dismissed' }] },
    })

    // Resolved relays reject further resolution; unknown ids too.
    expect(await service.confirmRelay({ sessionId, relayId: first!.id }))
      .toEqual({ ok: false, error: { code: 'relay-not-pending' } })
    expect(await service.dismissRelay({ sessionId, relayId: 'ghost' }))
      .toEqual({ ok: false, error: { code: 'relay-not-found' } })
  })

  it('confirmRelay rejects a relay whose recipient left the roster', async () => {
    const { service, sessionId } = await bootRoom()
    await service.invite({ sessionId, provider: 'kimi', name: 'ada' })
    await service.receiveMemberMessage({ from: 'dsh', to: 'ada', content: 'x', parentSessionId: sessionId })
    await service.removeMember({ sessionId, name: 'ada' })
    const state = await service.getState({ sessionId })
    if (!state.ok) throw new Error('narrowing')
    expect(await service.confirmRelay({ sessionId, relayId: state.value.relays[0]!.id }))
      .toEqual({ ok: false, error: { code: 'member-not-found' } })
  })

  it('a CLI member may carry a mode; memberMode tells its bridge which preset\'s tools it reaches', async () => {
    const { ctx, service, sessionId } = await bootRoom()
    expect(await service.invite({ sessionId, provider: 'codex', name: 'bill', preset: 'dsh-video' })).toMatchObject({ ok: true })
    await service.invite({ sessionId, provider: 'kimi', name: 'ada' })
    const session = ctx.sessions.get(sessionId)!
    appendRoomEvent(session, 'room/member-updated', { name: 'bill', childSessionId: SessionId('child-bill') })
    appendRoomEvent(session, 'room/member-updated', { name: 'ada', childSessionId: SessionId('child-ada') })
    expect(await service.memberMode({ childSessionId: 'child-bill', parentSessionId: sessionId, provider: 'codex' }))
      .toEqual({ preset: 'dsh-video', ...session.header.cwd === undefined ? {} : { cwd: session.header.cwd }, desk: { sessionId, role: 'member', member: 'bill' } })
    expect(await service.memberMode({ childSessionId: 'child-ada', parentSessionId: sessionId, provider: 'kimi' })).toBeUndefined()
    // The run's provider must match the roster: another provider's run does not borrow the mode.
    expect(await service.memberMode({ childSessionId: 'child-bill', parentSessionId: sessionId, provider: 'kimi' })).toBeUndefined()
  })

  it('noteMemberTools writes one room line about the member\'s mode tools; a stranger writes nothing', async () => {
    const { ctx, service, sessionId } = await bootRoom()
    await service.invite({ sessionId, provider: 'kimi', name: 'gm', preset: 'dsh-gamedev' })
    const session = ctx.sessions.get(sessionId)!
    appendRoomEvent(session, 'room/member-updated', { name: 'gm', childSessionId: SessionId('child-gm') })
    const actor = { childSessionId: 'child-gm', parentSessionId: sessionId, provider: 'kimi' }
    await service.noteMemberTools(actor, { kind: 'reloaded', preset: 'dsh-gamedev', during: 'round' })
    await service.noteMemberTools({ ...actor, childSessionId: 'child-nobody' }, { kind: 'unavailable', preset: 'dsh-gamedev', during: 'idle' })
    const notices = roomEvents(session).filter(event => event.type === 'room/member-tools')
    expect(notices.map(event => event.data)).toEqual([
      { member: 'gm', memberId: expect.any(String), kind: 'reloaded', preset: 'dsh-gamedev', during: 'round' },
    ])
  })

  it('memberMode names the member\'s desk role: the coordinator acts on the room, anyone else beside it', async () => {
    const { ctx, service, sessionId } = await bootRoom()
    await service.invite({ sessionId, provider: 'codex', name: 'bill', preset: 'dsh-writing' })
    const session = ctx.sessions.get(sessionId)!
    appendRoomEvent(session, 'room/member-updated', { name: 'bill', childSessionId: SessionId('child-bill') })
    const actor = { childSessionId: 'child-bill', parentSessionId: sessionId, provider: 'codex' }
    expect((await service.memberMode(actor))?.desk).toEqual({ sessionId, role: 'member', member: 'bill' })
    const state = await service.getState({ sessionId })
    if (!state.ok) throw new Error('narrowing')
    const bill = state.value.members.find(member => member.name === 'bill')!
    appendRoomEvent(session, 'room/coordinator', { version: 1, memberId: bill.id!, revision: 1, previousMemberId: 'main', handoff: '' })
    expect((await service.memberMode(actor))?.desk).toEqual({ sessionId, role: 'coordinator', member: 'bill' })
  })

  it('an invite asking to inherit takes the room session\'s own mode', async () => {
    const { ctx, service, sessionId } = await bootRoom()
    await preloadPresetDerivationHost()
    const session = ctx.sessions.get(sessionId)!
    appendRoomEvent(session, 'agent-preset/selected', { agentPreset: 'dsh-gamedev' })
    expect(await service.inviteMember({ sessionId, provider: 'codex', name: 'gm', instructions: 'x', inheritPreset: true }, 'human'))
      .toMatchObject({ ok: true, value: { preset: 'dsh-gamedev' } })
    // An explicit choice wins; no inheritance asked = no mode.
    await service.inviteMember({ sessionId, provider: 'codex', name: 'cut', instructions: 'x', preset: 'dsh-video', inheritPreset: true }, 'human')
    await service.inviteMember({ sessionId, provider: 'codex', name: 'plain', instructions: 'x' }, 'human')
    const state = await service.getState({ sessionId })
    if (!state.ok) throw new Error('narrowing')
    expect(Object.fromEntries(state.value.members.filter(member => member.kind === 'cli').map(member => [member.name, member.preset])))
      .toEqual({ gm: 'dsh-gamedev', cut: 'dsh-video', plain: undefined })
  })

  it('a member\'s first round finds its mode before the journal knows its child session', async () => {
    const { service, sessionId } = await bootRoom()
    await service.invite({ sessionId, provider: 'claude', name: 'cut', preset: 'dsh-video' })
    await service.invite({ sessionId, provider: 'claude', name: 'cut2', preset: 'dsh-video' })
    const state = await service.getState({ sessionId })
    if (!state.ok) throw new Error('narrowing')
    const [cut, cut2] = state.value.members.filter(member => member.kind === 'cli').map(member => member.id ?? member.name)
    // A first round creates the child under the member's own id (batch 5
    // S5), so the asker is named exactly, even with two first starts at once.
    expect(await service.memberMode({ childSessionId: 'child-new', parentSessionId: sessionId, provider: 'claude' })).toBeUndefined()
    expect(await service.memberMode({ childSessionId: cut!, parentSessionId: sessionId, provider: 'claude' }))
      .toMatchObject({ preset: 'dsh-video', desk: { member: 'cut' } })
    expect(await service.memberMode({ childSessionId: cut2!, parentSessionId: sessionId, provider: 'claude' }))
      .toMatchObject({ preset: 'dsh-video', desk: { member: 'cut2' } })
  })

  it('the automatic-decision settings validate their ranges and fold into the settings', async () => {
    const { service, sessionId } = await bootRoom()
    expect(await service.setSettings({ sessionId, reportThreshold: 0.7, reportWaitMinutes: 5, autoTaskFiling: false }))
      .toMatchObject({ ok: true, value: { reportThreshold: 0.7, reportWaitMinutes: 5, autoTaskFiling: false } })
    for (const bad of [{ reportThreshold: 0 }, { reportThreshold: 1 }, { reportWaitMinutes: 0 }, { reportWaitMinutes: 31 }, { reportWaitMinutes: 2.5 }]) {
      expect(await service.setSettings({ sessionId, ...bad })).toEqual({ ok: false, error: { code: 'invalid-settings' } })
    }
  })

  it('setGoal journals the goal (latest wins; blank clears) and getState carries it', async () => {
    const { service, sessionId } = await bootRoom()
    const fresh = await service.getState({ sessionId })
    if (!fresh.ok) throw new Error('narrowing')
    expect(fresh.value.goal).toBeUndefined()
    expect(await service.setGoal({ sessionId, text: ' 插件 API v2 上线 ' }))
      .toEqual({ ok: true, value: { goal: '插件 API v2 上线' } })
    expect(await service.getState({ sessionId })).toMatchObject({
      ok: true, value: { goal: '插件 API v2 上线' },
    })
    expect(await service.setGoal({ sessionId, text: '' })).toEqual({ ok: true, value: {} })
    const cleared = await service.getState({ sessionId })
    if (!cleared.ok) throw new Error('narrowing')
    expect(cleared.value.goal).toBeUndefined()
    expect(await service.setGoal({ sessionId: SessionId('nope'), text: 'x' }))
      .toEqual({ ok: false, error: { code: 'session-not-found' } })
  })

  it('cancel reports a miss when the member never ran (and nothing is journaled)', async () => {
    const { service, sessionId } = await bootRoom()
    await service.invite({ sessionId, provider: 'kimi', name: 'ada' })
    expect(await service.cancel({ sessionId, name: 'ada' })).toEqual({ ok: true, value: { cancelled: false } })
    expect(await service.cancel({ sessionId, name: 'ghost' }))
      .toEqual({ ok: false, error: { code: 'member-not-found' } })
    expect(await service.getState({ sessionId })).toMatchObject({ ok: true, value: { runs: [] } })
  })

  it('only cancels descendants of the displayed room, including grandchildren', async () => {
    const { ctx, service, sessionId, facade } = await bootRoom()
    const child = (await createLiveSession(ctx, SessionId('native-child'), { meta: { parentSession: sessionId } }))
    const grandchild = (await createLiveSession(ctx, SessionId('native-grandchild'), { meta: { parentSession: child.id } }))
    const foreign = (await createLiveSession(ctx, SessionId('foreign-child'), { meta: { parentSession: SessionId('elsewhere') } }))
    vi.mocked(facade.cancel).mockReturnValue(true)
    expect(await service.cancelChild({ sessionId, childSessionId: foreign.id })).toEqual({ ok: true, value: { cancelled: false } })
    expect(await service.cancelChild({ sessionId, childSessionId: sessionId })).toEqual({ ok: true, value: { cancelled: false } })
    expect(facade.cancel).not.toHaveBeenCalled()
    expect(await service.cancelChild({ sessionId, childSessionId: grandchild.id })).toEqual({ ok: true, value: { cancelled: true } })
    expect(facade.cancel).toHaveBeenCalledWith(grandchild.id)
  })

  it('listProviders reflects the roster, auth state, and delegation capability', async () => {
    const localAgent = {
      start: vi.fn(), resume: vi.fn(), cancel: vi.fn(() => false),
      roster: () => [
        { name: 'kimi', displayName: 'Kimi Code' },
        { name: 'rec', displayName: 'Record Only' },
      ],
      statusOf: vi.fn(async (name: string) => name === 'kimi'
        ? { authenticated: true, delegationProvider: 'kimi' as const }
        : { authenticated: false }),
    }
    const { service } = await boot({ localAgent })
    expect(await service.listProviders({})).toEqual({
      localAgentAvailable: true,
      // The record-only harness (no delegationProvider) is not invitable;
      // the roster name rides as the harnessModel lookup key.
      providers: [{ provider: 'kimi', displayName: 'Kimi Code', harness: 'kimi', authenticated: true }],
    })
  })

  it('listProviders degrades: no facade → unavailable; facade without roster slice → empty list', async () => {
    const without = await boot({ facade: false })
    expect(await without.service.listProviders({})).toEqual({ localAgentAvailable: false, providers: [] })

    // The default facade stub carries no roster/statusOf.
    const partial = await boot()
    expect(await partial.service.listProviders({})).toEqual({ localAgentAvailable: true, providers: [] })
  })
})
