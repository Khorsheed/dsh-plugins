import { roomEvents } from '../src/records.ts'
import { randomUUID } from 'node:crypto'
import { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { SubagentRun } from '@deepseek-ai/dsh-subagent'
import { describe, expect, it, vi } from 'vitest'
import RoomService, { type RoomDiscussionProvenance } from '../src/index.ts'
import type { LocalAgentFacade } from '../src/adapter.ts'
import { stubAgents } from './agents-stub.ts'
import { withRunEntry } from './run-entry-shim.ts'
import SessionStore from '@deepseek-ai/dsh-session-store'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'


async function boot() {
  const ctx = new Context()
  const agents = stubAgents(ctx)
  const facade: LocalAgentFacade = {
    start: vi.fn(async (): Promise<SubagentRun> => ({
      id: SessionId('child-discussion'), localAgent: undefined, result: new Promise(() => {}), dispose: async () => {},
    })),
    resume: vi.fn(async (): Promise<SubagentRun> => ({
      id: SessionId('child-discussion'), localAgent: undefined, result: new Promise(() => {}), dispose: async () => {},
    })),
    cancel: vi.fn(() => false),
  }
  ctx.provide('localAgent', withRunEntry(facade, ctx) as never)
  await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(RoomService)
  const sessionId = SessionId(`discussion-${randomUUID()}`)
  await agents.create({ sessionId, meta: { cwd: '/home/user/project' } })
  const room = ctx.room
  const promoted = await room.ensureRoom(sessionId, { routing: { mode: 'discussion' } })
  if (!promoted.ok) throw new Error(promoted.error.code)
  const native = ctx.agents.get(sessionId) as unknown as {
    followup: ReturnType<typeof vi.fn>
    whenIdle: ReturnType<typeof vi.fn>
    cancel: ReturnType<typeof vi.fn>
  }
  native.followup = vi.fn()
  native.whenIdle = vi.fn(async () => {})
  native.cancel = vi.fn()
  return { ctx, room, facade, sessionId, native }
}

function provenance(ctx: Context, sessionId: SessionId, requestId: string): RoomDiscussionProvenance {
  const event = roomEvents(ctx.sessions.get(sessionId)!).find(row => row.type === 'user/message'
    && (row.data.source.roomDiscussion as RoomDiscussionProvenance | undefined)?.requestId === requestId)
  if (event?.type !== 'user/message') throw new Error('missing discussion message')
  return event.data.source.roomDiscussion as RoomDiscussionProvenance
}

describe('member-routed discussion', () => {
  it('persists distinct human authors without implicitly running the native Agent', async () => {
    const { ctx, room, sessionId, native } = await boot()
    for (const [requestId, id, displayName, text] of [
      ['alice-1', 'account-alice', '小林', '先讨论，不派活'],
      ['bob-1', 'account-bob', '小林', '同名真人也只讨论'],
    ] as const) {
      const result = await room.postDiscussionMessage({
        sessionId, requestId, text, agentIds: [], author: { source: 'room-collaboration', id, displayName },
      })
      expect(result).toMatchObject({ ok: true, value: { parsed: { targets: [] } } })
      expect(provenance(ctx, sessionId, requestId).author).toEqual({ source: 'room-collaboration', id, displayName })
    }
    await room.engine.idle()
    expect(native.followup).not.toHaveBeenCalled()
    expect((await room.getState({ sessionId })).ok).toBe(true)
  })

  it('dispatches an explicitly selected native member once, including safe retries', async () => {
    const { room, sessionId, native } = await boot()
    const state = await room.getState({ sessionId })
    if (!state.ok) throw new Error(state.error.code)
    const member = state.value.members.find(row => row.kind === 'main-agent')!
    const input = {
      sessionId, requestId: 'native-request', text: '请检查这个方案', agentIds: [member.id!],
      author: { source: 'room-collaboration', id: 'account-alice', displayName: '小林' },
    }
    const first = await room.postDiscussionMessage(input)
    expect(first).toMatchObject({ ok: true, value: { parsed: { targets: [member.name] }, userMessage: { id: expect.any(String) } } })
    await room.engine.idle()
    expect(native.followup).toHaveBeenCalledTimes(1)
    expect(native.followup.mock.calls[0]?.[0].source.roomDiscussion.author.id).toBe('account-alice')
    expect(native.followup.mock.calls[0]?.[0].content[0].text).toBe(input.text)

    const retry = await room.postDiscussionMessage(input)
    expect(retry).toEqual(first)
    await room.engine.idle()
    expect(native.followup).toHaveBeenCalledTimes(1)
    expect(await room.postDiscussionMessage({ ...input, text: '另一份请求' })).toEqual({ ok: false, error: { code: 'request-conflict' } })
    expect(native.followup).toHaveBeenCalledTimes(1)
  })

  it('uses stable Agent IDs when a human and CLI member have the same display name', async () => {
    const { ctx, room, facade, sessionId, native } = await boot()
    expect(await room.invite({ sessionId, provider: 'kimi', name: '小林' })).toMatchObject({ ok: true })
    const state = await room.getState({ sessionId })
    if (!state.ok) throw new Error(state.error.code)
    const member = state.value.members.find(row => row.kind === 'cli')!
    const input = {
      sessionId, requestId: 'cli-request', text: '@小林 请回复', agentIds: [member.id!],
      author: { source: 'room-collaboration', id: 'account-bob', displayName: '小林' },
    }
    expect(await room.postDiscussionMessage(input)).toMatchObject({ ok: true, value: { parsed: { targets: ['小林'] } } })
    await vi.waitFor(() => expect(facade.start).toHaveBeenCalledTimes(1))
    expect(await room.postDiscussionMessage(input)).toMatchObject({ ok: true })
    await vi.waitFor(() => expect(facade.start).toHaveBeenCalledTimes(1))
    expect(native.followup).not.toHaveBeenCalled()
    expect(provenance(ctx, sessionId, input.requestId).author?.id).toBe('account-bob')
  })

  it('rejects ordinary Rooms and unknown member IDs instead of falling back to a coordinator', async () => {
    const { ctx, room, sessionId, native } = await boot()
    const plain = SessionId(`ordinary-${randomUUID()}`)
    await ctx.agents.create({ sessionId: plain, meta: {} })
    expect(await room.ensureRoom(plain)).toMatchObject({ ok: true })
    expect(await room.postDiscussionMessage({ sessionId: plain, requestId: 'ordinary', text: 'test', agentIds: [] })).toEqual({ ok: false, error: { code: 'not-a-room' } })
    expect(await room.postDiscussionMessage({ sessionId, requestId: 'unknown', text: 'test', agentIds: ['not-a-member'] })).toEqual({ ok: false, error: { code: 'member-not-found' } })
    expect(native.followup).not.toHaveBeenCalled()
  })
})
