/**
 * The session list's status for a room: running while any member runs (the
 * host raises it only for its own agents), settled when the last one ends,
 * and the waiting question/approval cards served for 等你处理.
 */
import { appendRoomEvent } from '../src/append.ts'
import { roomEvents } from '../src/records.ts'
import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import RoomService, { ROOM_STATUS_HEARTBEAT_MS } from '../src/index.ts'
import { createRoom } from './promote.ts'
import { withRunEntry } from './run-entry-shim.ts'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { createLiveSession } from '../../build/session-test.ts'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'


async function boot(facade: Record<string, unknown> = {}) {
  const ctx = new Context()
  const agent = { followup: vi.fn(), send: vi.fn(), whenIdle: vi.fn(async () => {}), cancel: vi.fn(), status: 'idle' }
  ctx.provide('agents', {
    get: () => agent,
    create: vi.fn(async (request: { sessionId: SessionId; meta?: Record<string, unknown> }) => {
      const session = (await createLiveSession(ctx, request.sessionId, { meta: request.meta ?? {} }))
      return { agent: { id: session.id, session }, dispose: async () => {} }
    }),
  } as never)
  ctx.provide('localAgent', withRunEntry({ start: vi.fn(), resume: vi.fn(), cancel: vi.fn(), ...facade }, ctx) as never)
  await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionDataService)
  const fiber = await ctx.plugin(RoomService)
  const service = ctx.get('room') as RoomService
  const sessionId = await createRoom(ctx, service)
  const flips: boolean[] = []
  ;(ctx as unknown as { on: (name: string, listener: (id: unknown, running: boolean) => void) => void })
    .on('api-session/status', (id, running) => { if (String(id) === String(sessionId)) flips.push(running) })
  return { ctx, service, sessionId, flips, fiber, room: ctx.sessions.get(sessionId)! }
}

describe('room session status', () => {
  it('runs while any member runs and settles when the last one ends', async () => {
    const bench = await boot()
    appendRoomEvent(bench.room, 'room/run-state', { member: 'a', state: 'running', startedAt: 1, runId: 'r1' })
    appendRoomEvent(bench.room, 'room/run-state', { member: 'b', state: 'running', startedAt: 2, runId: 'r2' })
    appendRoomEvent(bench.room, 'room/run-state', { member: 'a', state: 'done', startedAt: 1, runId: 'r1' })
    expect(bench.flips).toEqual([true])
    appendRoomEvent(bench.room, 'room/run-state', { member: 'b', state: 'failed', startedAt: 2, runId: 'r2' })
    expect(bench.flips).toEqual([true, false])
  })

  it('serves the cards still waiting for the human', async () => {
    const bench = await boot()
    appendRoomEvent(bench.room, 'room/question', { id: 'q1', member: 'a', memberId: 'm', questions: [{ id: 'x', question: '?' }] })
    appendRoomEvent(bench.room, 'room/approval', { id: 'p1', member: 'a', memberId: 'm', tool: 'bash' })
    expect(await bench.service.pendingCards({})).toEqual([
      { sessionId: String(bench.sessionId), id: 'q1', kind: 'question' },
      { sessionId: String(bench.sessionId), id: 'p1', kind: 'approval' },
    ])
    appendRoomEvent(bench.room, 'room/question-resolved', { id: 'q1', outcome: 'answered', answers: [] })
    appendRoomEvent(bench.room, 'room/approval-resolved', { id: 'p1', outcome: 'rejected' })
    expect(await bench.service.pendingCards({})).toEqual([])
  })

  it('a member\'s round ending expires its open question card, so a later answer goes out as a new message', async () => {
    const bench = await boot()
    await bench.service.invite({ sessionId: bench.sessionId, provider: 'kimi-cli', name: 'gm' })
    appendRoomEvent(bench.room, 'room/member-updated', { name: 'gm', childSessionId: SessionId('child-gm') })
    const asked = bench.service.receiveMemberCommand({ childSessionId: 'child-gm', parentSessionId: String(bench.sessionId), provider: 'kimi-cli' }, { name: 'ask_user_question', arguments: { questions: [{ id: 'q', question: '?', options: [{ label: 'A' }, { label: 'B' }] }] } })
    await vi.waitFor(async () => expect(await bench.service.pendingCards({})).toHaveLength(1))
    appendRoomEvent(bench.room, 'room/run-state', { member: 'gm', state: 'running', startedAt: 5, runId: 'r' })
    appendRoomEvent(bench.room, 'room/run-state', { member: 'gm', state: 'done', startedAt: 5, runId: 'r' })
    expect((await asked).ok).toBe(false)
    await vi.waitFor(async () => expect(await bench.service.pendingCards({})).toEqual([]))
    const resolved = roomEvents(bench.room).filter(event => event.type === 'room/question-resolved').at(-1)!.data as { outcome: string }
    expect(resolved.outcome).toBe('cancelled')
  })

  // STOPGAP(session-activity-contribution): the periodic re-announce that
  // survives a browser reload until the host grows an activity lease.
  describe('status heartbeat', () => {
    const fakeIntervals = () => vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })

    it('re-announces running at the interval while a member runs, and stops after the final false', async () => {
      fakeIntervals()
      try {
        const bench = await boot()
        appendRoomEvent(bench.room, 'room/run-state', { member: 'a', state: 'running', startedAt: 1, runId: 'r1' })
        expect(bench.flips).toEqual([true])
        vi.advanceTimersByTime(ROOM_STATUS_HEARTBEAT_MS)
        expect(bench.flips).toEqual([true, true])
        vi.advanceTimersByTime(ROOM_STATUS_HEARTBEAT_MS * 2)
        expect(bench.flips).toEqual([true, true, true, true])
        appendRoomEvent(bench.room, 'room/run-state', { member: 'a', state: 'done', startedAt: 1, runId: 'r1' })
        expect(bench.flips).toEqual([true, true, true, true, false])
        expect(vi.getTimerCount()).toBe(0)
        vi.advanceTimersByTime(ROOM_STATUS_HEARTBEAT_MS * 3)
        expect(bench.flips.at(-1)).toBe(false)
        expect(bench.flips).toHaveLength(5)
      } finally {
        vi.useRealTimers()
      }
    })

    it('drops a leaked run whose core execution settled, and settles the room once', async () => {
      fakeIntervals()
      try {
        const rows: { id: string; caller: string; status: string; createdAt: number; updatedAt: number }[] = [
          { id: 'exec-1', caller: 'room', status: 'running', createdAt: 1, updatedAt: 1 },
        ]
        const bench = await boot({ readMemberInbox: () => ({ memberId: 'child-a', paused: false, messages: rows }) })
        const warn = vi.spyOn(bench.ctx.logger, 'warn')
        appendRoomEvent(bench.room, 'room/run-state', { member: 'a', state: 'running', startedAt: 1, runId: 'r1', childSessionId: SessionId('child-a'), executionId: 'exec-1' })
        vi.advanceTimersByTime(ROOM_STATUS_HEARTBEAT_MS)
        expect(bench.flips).toEqual([true, true])
        // The core settled the execution, but the room's terminal edge never landed.
        rows[0]!.status = 'done'
        vi.advanceTimersByTime(ROOM_STATUS_HEARTBEAT_MS)
        expect(bench.flips).toEqual([true, true, false])
        expect(warn.mock.calls.some(([message]) => String(message).includes('dropped a stale active run'))).toBe(true)
        expect(vi.getTimerCount()).toBe(0)
        vi.advanceTimersByTime(ROOM_STATUS_HEARTBEAT_MS * 3)
        // A late terminal edge does not settle the room a second time.
        appendRoomEvent(bench.room, 'room/run-state', { member: 'a', state: 'done', startedAt: 1, runId: 'r1', childSessionId: SessionId('child-a'), executionId: 'exec-1' })
        expect(bench.flips).toEqual([true, true, false])
      } finally {
        vi.useRealTimers()
      }
    })

    it('keeps re-announcing a run the core still has in flight, and runs without an execution id', async () => {
      fakeIntervals()
      try {
        const bench = await boot({ readMemberInbox: () => ({ memberId: 'child-a', paused: false, messages: [
          { id: 'exec-1', caller: 'room', status: 'running', createdAt: 1, updatedAt: 1 },
        ] }) })
        appendRoomEvent(bench.room, 'room/run-state', { member: 'a', state: 'running', startedAt: 1, runId: 'r1', childSessionId: SessionId('child-a'), executionId: 'exec-1' })
        appendRoomEvent(bench.room, 'room/run-state', { member: 'b', state: 'running', startedAt: 2, runId: 'r2' })
        vi.advanceTimersByTime(ROOM_STATUS_HEARTBEAT_MS * 3)
        expect(bench.flips).toEqual([true, true, true, true])
        appendRoomEvent(bench.room, 'room/run-state', { member: 'b', state: 'done', startedAt: 2, runId: 'r2' })
        vi.advanceTimersByTime(ROOM_STATUS_HEARTBEAT_MS)
        expect(bench.flips).toEqual([true, true, true, true, true])
      } finally {
        vi.useRealTimers()
      }
    })

    it('emits nothing while no room has a run', async () => {
      fakeIntervals()
      try {
        const bench = await boot()
        vi.advanceTimersByTime(ROOM_STATUS_HEARTBEAT_MS * 3)
        expect(bench.flips).toEqual([])
        expect(vi.getTimerCount()).toBe(0)
      } finally {
        vi.useRealTimers()
      }
    })

    it('clears the timer when the plugin disposes', async () => {
      fakeIntervals()
      try {
        const bench = await boot()
        appendRoomEvent(bench.room, 'room/run-state', { member: 'a', state: 'running', startedAt: 1, runId: 'r1' })
        expect(vi.getTimerCount()).toBe(1)
        await bench.fiber.dispose()
        expect(vi.getTimerCount()).toBe(0)
        vi.advanceTimersByTime(ROOM_STATUS_HEARTBEAT_MS * 3)
        expect(bench.flips).toEqual([true])
      } finally {
        vi.useRealTimers()
      }
    })
  })
})
