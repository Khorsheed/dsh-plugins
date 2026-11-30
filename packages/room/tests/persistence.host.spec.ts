/**
 * Persistence round-trip: official ignorable plugin records survive the real
 * JSONL read path, including when the owning Room service is not mounted.
 */
import { appendRoomEvent } from '../src/append.ts'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import SessionStore, { SESSION_FORMAT_VERSION, SessionId } from '@deepseek-ai/dsh-session'
import type { SessionEvent } from '@deepseek-ai/dsh-session/types'
// Host 0.2.1: the package dropped its default export; the namespace object
// (name + Config + apply) is the plugin shape cordis mounts.
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import RoomService, { ROOM_EVENT_TYPES } from '../src/index.ts'
import { ROOM_KIND, ROOM_PLUGIN, roomSource } from '../src/dispatch.ts'
import { replay } from '../src/journal.ts'
import { stubAgents } from './agents-stub.ts'
import { createRoom } from './promote.ts'

/** A hand-written log covering every room event type (the control's payload). */
function roomLogFixture(): SessionEvent[] {
  const rows: Array<[string, unknown]> = [
    ['room/created', { version: 1 }],
    ['room/execution-metadata', { runId: 'a', tokens: 42 }],
    ['room/member-added', { name: 'ada', kind: 'cli', provider: 'kimi', invitedBy: 'human' }],
    ['room/member-updated', { name: 'ada', instructions: '后端' }],
    ['room/dispatch', { targets: ['ada'], text: '出方案' }],
    ['room/task-added', { id: 't1', member: 'ada', title: '出方案', status: 'in_progress' }],
    ['room/task-updated', { id: 't1', status: 'done' }],
    ['room/speech', { member: 'ada', text: '方案 A' }],
    ['room/relay', { id: 'r1', from: 'ada', to: 'bill', content: '接口定稿' }],
    ['room/relay-resolved', { id: 'r1', state: 'sent' }],
    ['room/run-state', { member: 'ada', state: 'done', startedAt: 1, elapsedMs: 2 }],
    ['room/run-moved', { member: 'ada', startedAt: 1 }],
    ['room/member-removed', { name: 'ada' }],
  ]
  return rows.map(([type, data], seq) => ({ type, seq, time: 1000 + seq, data }) as SessionEvent)
}

interface Fixture {
  ctx: Context
  dir: string
  cleanup: () => Promise<void>
}

/** A real composition with the jsonl backend over a scratch directory. */
async function makeFixture(mountRoom: boolean): Promise<Fixture> {
  const dir = await mkdtemp(join(tmpdir(), 'room-persistence-'))
  const ctx = new Context()
  stubAgents(ctx)
  await ctx.plugin(SessionStore)
  const fiber = await ctx.plugin(JsonlSessionPersistence, { root: dir, compression: 'none' })
  if (mountRoom) await ctx.plugin(RoomService)
  return {
    ctx,
    dir,
    cleanup: async () => {
      await fiber.dispose()
      await rm(dir, { recursive: true, force: true })
    },
  }
}

describe('room journal persistence', () => {
  it('retains opaque room records without the Room service mounted', async () => {
    const fix = await makeFixture(false)
    try {
      const id = SessionId('foreign-room')
      const rows = roomLogFixture().map(event => ({ ...event, type: `plugin:${event.type}`, ignorable: true as const }))
      const handle = await fix.ctx.sessionPersistence.create({ version: SESSION_FORMAT_VERSION, id, createdAt: 1, isSeeded: false })
      await handle.append(rows)
      await handle.flush()
      const reader = await fix.ctx.sessionPersistence.open(id, 'read')
      let loaded: readonly SessionEvent[]
      try {
        loaded = (await reader.read(0)).events
      } finally {
        await reader.close()
      }
      expect(loaded).toEqual(rows)
      expect(replay(loaded).relays).toHaveLength(1)
    } finally {
      await fix.cleanup()
    }
  })

  it('round-trips a room written through the service: reload finds every event', async () => {
    const fix = await makeFixture(true)
    try {
      const service = fix.ctx.get('room') as RoomService
      const sessionId = await createRoom(fix.ctx, service)
      const session = fix.ctx.sessions.get(sessionId)!
      appendRoomEvent(session, 'room/member-added', { name: 'ada', kind: 'cli', provider: 'kimi', invitedBy: 'human' })
      appendRoomEvent(session, 'room/member-updated', { name: 'ada', instructions: '后端' })
      appendRoomEvent(session, 'room/dispatch', { targets: ['ada'], text: '出方案' })
      appendRoomEvent(session, 'room/task-added', { id: 't1', member: 'ada', title: '出方案', status: 'in_progress' })
      appendRoomEvent(session, 'room/task-updated', { id: 't1', status: 'done' })
      appendRoomEvent(session, 'room/task-edited', { id: 't1', title: '出方案 v2' })
      appendRoomEvent(session, 'room/speech', { member: 'ada', text: '方案 A' })
      appendRoomEvent(session, 'room/settings', { hopLimit: 6 })
      appendRoomEvent(session, 'room/report-gate', { dispatchSeq: 3, memberId: 'm', member: 'ada', verdict: 'hold', reason: 'model', probability: 0.1 })
      appendRoomEvent(session, 'room/task-link', { message: 'msg-2', task: 'msg-1', by: 'model', probability: 0.8 })
      appendRoomEvent(session, 'room/job-stopped', { task: 'msg-1' })
      appendRoomEvent(session, 'room/relay', { id: 'r1', from: 'ada', to: 'bill', content: '接口定稿' })
      appendRoomEvent(session, 'room/relay-resolved', { id: 'r1', state: 'sent' })
      appendRoomEvent(session, 'room/approval', { id: 'p1', member: 'ada', memberId: 'm', tool: 'video_render' })
      appendRoomEvent(session, 'room/approval-resolved', { id: 'p1', outcome: 'allowed-once' })
      appendRoomEvent(session, 'room/question', { id: 'q1', member: 'ada', memberId: 'm', questions: [{ id: 'fun', question: '核心乐趣？', options: [{ label: '解谜' }] }] })
      appendRoomEvent(session, 'room/decision', { id: 'd1', scenario: 'report-timing', outcome: 'later', probability: 0.31, about: { from: 'ada', to: 'dsh' },
        call: { model: 'jev-latest', latencyMs: 900, cached: false, inputTokens: 538, outputTokens: 6, request: { state: { arrived: [] }, questions: [{ id: 'deliver_now', type: 'noul' }] }, response: [{ id: 'deliver_now', answer: 0.31 }] } })
      appendRoomEvent(session, 'room/question-resolved', { id: 'q1', outcome: 'answered', answers: [{ id: 'fun', selected: ['解谜'] }] })
      appendRoomEvent(session, 'room/run-state', { member: 'ada', runId: 'a', state: 'done', startedAt: 1, elapsedMs: 2 })
      appendRoomEvent(session, 'room/run-moved', { member: 'ada', startedAt: 1 })
      appendRoomEvent(session, 'room/execution-metadata', { runId: 'a', model: 'observed', tokens: 42 })
      appendRoomEvent(session, 'room/member-removed', { name: 'ada' })
      appendRoomEvent(session, 'room/goal', { text: '插件 API v2 上线' })
      appendRoomEvent(session, 'room/help', { id: 'h1', from: 'm', fromName: 'dsh', target: { sessionId: 'other', title: '开发剪辑插件' }, text: '导出报错' })
      appendRoomEvent(session, 'room/help-message', { help: 'h1', kind: 'reply', text: '已修', handoff: '分支 fix/x' })
      appendRoomEvent(session, 'room/help-state', { help: 'h1', state: 'replied' })
      appendRoomEvent(session, 'room/help-link', { sessionId: 'other', title: '开发剪辑插件' })
      appendRoomEvent(session, 'room/help-nudge-dismissed', { sessionId: 'other' })
      appendRoomEvent(session, 'room/help-unlink', { sessionId: 'other' })
      appendRoomEvent(session, 'room/member-compacted', { member: 'ada', memberId: 'm', runId: 'c', outcome: 'completed', summary: '摘要', beforeTokens: 9, afterTokens: 1 })
      appendRoomEvent(session, 'room/member-tools', { member: 'ada', memberId: 'm', kind: 'reloaded', preset: 'gamedev', during: 'round' })
      appendRoomEvent(session, 'room/background-task', { member: 'ada', memberId: 'm', taskId: 'bash-icfn1mfm', label: '部署 canvas-novel 到 3080', state: 'lost', because: 'host-restart', startedByRunId: 'a' })
      appendRoomEvent(session, 'room/help-in', { id: 'h2', room: 'other', roomTitle: '剪辑', from: 'dsh', member: 'gm', text: '帮忙', op: 'request' })
      expect(await service.planCommand({ sessionId, command: JSON.stringify({ action: 'create', requestId: 'persist-goal', expectedRevision: 0, id: 'goal', objective: 'Verify persistence', mode: 'draft', budget: { maxParallel: 1, maxAttempts: 3, maxAttemptsPerTask: 2, maxActiveMs: 60000 } }) })).toEqual({ ok: true })
      appendRoomEvent(session, 'room/coordinator', { version: 1, memberId: 'legacy:1', previousMemberId: 'legacy:1', revision: 1, handoff: 'Continue' })
      appendRoomEvent(session, 'room/delivery-state', { id: 'delivery', dispatchSeq: 3, memberId: 'ada', state: 'done' })
      appendRoomEvent(session, 'room/desk-opened', { version: 1, owner: '@khorsheed/dsh-canvas', member: 'ada', role: 'coordinator', runId: 'a', data: { canvasId: 'canvas_x', title: '潜梦者', created: true } })
      appendRoomEvent(session, 'room/desk-wrote', { version: 1, owner: '@khorsheed/dsh-canvas', member: 'ada', role: 'coordinator', runId: 'a', data: { canvasId: 'canvas_x', items: [{ action: 'added', cardId: 'c1', title: '数据标注员' }] } })
      appendRoomEvent(session, 'canvas/desk-opened', { version: 1, canvasId: 'canvas_x', title: '潜梦者', created: true, member: 'ada', role: 'coordinator' })
      await fix.ctx.sessions.flush(session)

      const reader = await fix.ctx.sessionPersistence.open(sessionId, 'read')
      let loadedEvents: readonly SessionEvent[]
      try {
        loadedEvents = (await reader.read(0)).events
      } finally {
        await reader.close()
      }
      const types = new Set(loadedEvents.map(event => event.type as string))
      for (const type of ROOM_EVENT_TYPES) expect(types.has(`plugin:${type}`)).toBe(true)
      expect(replay(loadedEvents).executions).toMatchObject([{ id: 'a', model: 'observed', tokens: 42 }])
    } finally {
      await fix.cleanup()
    }
  })

  it('a cold room answers reads from its durable log and a mutation cold-resumes its agent', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'room-persistence-'))
    try {
      // Phase 1 (the "previous boot"): write a room and flush it durable.
      const ctxA = new Context()
      stubAgents(ctxA)
      await ctxA.plugin(SessionStore)
      const fiberA = await ctxA.plugin(JsonlSessionPersistence, { root: dir, compression: 'none' })
      await ctxA.plugin(RoomService)
      const serviceA = ctxA.get('room') as RoomService
      const sessionId = await createRoom(ctxA, serviceA)
      const roomA = ctxA.sessions.get(sessionId)!
      appendRoomEvent(roomA, 'room/task-added', { id: 't1', member: 'dsh', title: '积压', status: 'pending' })
      await ctxA.sessions.flush(roomA)
      await fiberA.dispose()

      // Phase 2 (the "restarted host"): a fresh store — the room is cold.
      const ctxB = new Context()
      const agents = stubAgents(ctxB, {
        resume: async ({ resumeSessionId }) => {
          // The 0.1.5 handle-based reattach (mirrors agentLoop.resume).
          const handle = await ctxB.sessionPersistence.open(resumeSessionId, 'write')
          const cold = await handle.read(0)
          const session = ctxB.sessions.prepare(resumeSessionId, {
            seed: [...cold.events],
            meta: structuredClone(handle.header),
            inheritedEventCount: handle.inheritedEventCount,
            eventState: cold.eventState,
          })
          // The seeded constructor's session/end-seed marker lands before
          // enter() installs publication hooks — push it through the handle.
          const unstored = session.snapshotEvents().slice(cold.events.length)
          if (unstored.length > 0) await handle.append(unstored)
          ctxB.sessions.enter(session)
          ctxB.sessions.announce(session)
          return { agent: { id: resumeSessionId, session }, dispose: async () => { await handle.close() } }
        },
      })
      await ctxB.plugin(SessionStore)
      const fiberB = await ctxB.plugin(JsonlSessionPersistence, { root: dir, compression: 'none' })
      await ctxB.plugin(RoomService)
      try {
        const serviceB = ctxB.get('room') as RoomService

        // Read-only probes answer from the log and attach/resume NOTHING.
        expect(await serviceB.isRoom({ sessionId })).toBe(true)
        expect(ctxB.sessions.get(sessionId)).toBeUndefined()
        expect(await serviceB.getState({ sessionId })).toMatchObject({
          ok: true,
          value: {
            members: [{ name: 'dsh', kind: 'main-agent' }],
            tasks: [{ id: 't1', member: 'dsh', title: '积压', status: 'pending' }],
          },
        })
        expect(ctxB.sessions.get(sessionId)).toBeUndefined()

        // A cold non-room never pays a resume.
        expect(await serviceB.isRoom({ sessionId: SessionId('ghost') })).toBe(false)
        expect(await serviceB.postMessage({ sessionId: SessionId('ghost'), text: '@main hi' }))
          .toEqual({ ok: false, error: { code: 'session-not-found' } })
        expect(agents.resume).not.toHaveBeenCalled()

        // The first mutation cold-resumes the agent, republishing the session.
        const added = await serviceB.setGoal({ sessionId, text: '重启后的目标' })
        expect(added.ok).toBe(true)
        expect(agents.resume).toHaveBeenCalledTimes(1)
        expect(agents.resume).toHaveBeenCalledWith(
          expect.objectContaining({ resumeSessionId: sessionId }),
        )
        expect(ctxB.sessions.get(sessionId)).toBeDefined()
        expect(await serviceB.getState({ sessionId })).toMatchObject({
          ok: true,
          value: { tasks: [{ id: 't1', title: '积压' }], goal: '重启后的目标' },
        })
        // A second mutation reuses the live session (no second resume).
        await serviceB.setGoal({ sessionId, text: '又一个目标' })
        expect(agents.resume).toHaveBeenCalledTimes(1)
      } finally {
        await fiberB.dispose()
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})


describe('linked Room event vocabulary', () => {
  it('does not depend on a private source event catalog', async () => {
    const ctx = new Context()
    stubAgents(ctx)
    await ctx.plugin(SessionStore)
    ctx.provide('loader', { import: async () => { throw new Error('private source catalogs are not a public capability') } } as never)
    const fiber = await ctx.plugin(RoomService)
    try { expect(ctx.get('room')).toBeDefined() }
    finally { await fiber.dispose() }
  })
})

describe('V4 durable producer source (real JSONL persistence)', () => {
  // The rc.1 native admission rejects the retired `{ kind: 'plugin', … }`
  // wrapper at the durable write (encodeEvent → assertV4SourceRowAdmission),
  // which the in-memory Session validation never does — only a real backend
  // pins it. The 0.1.5 host's user/message admission accepts any non-empty
  // kind string, so the producer kind writes durably on both host lines.
  it('flushes the producer-owned followup source and reads it back verbatim; refuses the retired wrapper', async () => {
    const fix = await makeFixture(true)
    try {
      const service = fix.ctx.get('room') as RoomService
      const sessionId = await createRoom(fix.ctx, service)
      const session = fix.ctx.sessions.get(sessionId)!
      // The shape runMainAgent's followup carries; the agent runtime appends
      // it to the session log in production — here the append is direct.
      appendRoomEvent(session, 'user/message', createUserMessage({
        content: [{ type: 'text', text: '【房间简报】…' }],
        source: roomSource(),
      }), { surfaceOp: 'append' })
      await fix.ctx.sessions.flush(session)

      const reader = await fix.ctx.sessionPersistence.open(sessionId, 'read')
      try {
        const sources = (await reader.read(0)).events
          .filter(event => event.type === 'user/message')
          .map(event => event.data.source)
        expect(sources).toContainEqual({ kind: ROOM_KIND })
      } finally {
        await reader.close()
      }

      // The retired wrapper: the append lands in memory (any non-empty kind
      // passes), the V4 durable write refuses it.
      appendRoomEvent(session, 'user/message', createUserMessage({
        content: [{ type: 'text', text: 'legacy' }],
        source: { kind: 'plugin', plugin: ROOM_PLUGIN } as never,
      }), { surfaceOp: 'append' })
      await expect(fix.ctx.sessions.flush(session)).rejects.toThrow('producer-owned source kind')
    } finally {
      // The undrainable refusal repeats on the teardown close; swallow it.
      await fix.ctx.fiber.dispose().catch(() => undefined)
      await rm(fix.dir, { recursive: true, force: true })
    }
  })
})
