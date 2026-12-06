import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { createUserMessage, ReasoningEffortId, type UserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { AssistantMessage } from '@deepseek-ai/dsh-llm/message'
import MessageToolsService from '../src/index.ts'
import { MESSAGE_TOOLS_PLUGIN, RESTORED_ASSISTANT_NOTICE, WITHDRAWN_NOTICE } from '../src/marker.ts'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { createLiveSession } from '../../build/session-test.ts'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'


/** The REAL composition: a cordis root, the real SessionStore plugin, and the package's own service plugin. */
async function boot(agent?: { followup: (message: UserMessage) => void }) {
  const ctx = new Context()
  // The agents registry is an external service to this package; stub its face.
  ctx.provide('agents', { get: () => agent } as never)
  await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(MessageToolsService)
  return { ctx, service: ctx.get('messageTools') as MessageToolsService }
}

const SESSION = SessionId('s1')

function appendUser(ctx: Context, text: string): number {
  const session = ctx.sessions.get(SESSION)!
  return session.append('user/message', createUserMessage({
    content: [{ type: 'text', text }],
    source: { kind: 'user' },
  }), { surfaceOp: 'append' }).seq
}

function appendAssistant(ctx: Context, turn: number, step: number, text: string, route = { provider: 'deepseek', model: 'deepseek-chat' }): number {
  const session = ctx.sessions.get(SESSION)!
  const message = {
    id: `a${turn}-${step}`, role: 'assistant',
    content: [{ type: 'text', text }],
    source: { kind: 'model', ...route },
  } as unknown as AssistantMessage
  return session.append('assistant/message', { turn, step, message, stream: [] }, { surfaceOp: 'append' }).seq
}

function appendHeader(ctx: Context, route: { provider: string; model: string; effort?: string }): void {
  const session = ctx.sessions.get(SESSION)!
  session.append('request/header', {
    reason: 'change',
    header: { config: {
      provider: route.provider,
      model: route.model,
      ...route.effort === undefined ? {} : { reasoningEffort: ReasoningEffortId(route.effort) },
    } },
  })
}

function appendStep(ctx: Context, turn: number, route: { provider: string; model: string; effort?: string }, options: { header?: boolean; assistant?: boolean } = {}): void {
  const session = ctx.sessions.get(SESSION)!
  session.append('step/start', { turn, step: 1 })
  if (options.header !== false) appendHeader(ctx, route)
  if (options.assistant !== false) appendAssistant(ctx, turn, 1, `reply ${turn}`, route)
  session.append('step/end', { turn, step: 1 })
}

describe('MessageToolsService (real composition)', () => {
  it('withdraw replaces the span with the placeholder and reports the receipt', async () => {
    const { ctx, service } = await boot()
    await createLiveSession(ctx, SESSION, { meta: {} })
    const first = appendUser(ctx, 'first')
    appendAssistant(ctx, 1, 1, 'reply one')
    const second = appendUser(ctx, 'second')

    const result = await service.withdraw({ sessionId: SESSION, targetSeq: first })
    expect(result).toEqual({
      ok: true,
      value: { replacementSeq: second + 1, shadowedCount: 3 },
    })
    const session = ctx.sessions.get(SESSION)!
    expect(session.surface.nodes).toEqual([second + 1])
    const replacement = session.snapshotEvents()[second + 1]!
    expect(replacement.type).toBe('user/message')
    if (replacement.type !== 'user/message') throw new Error('narrowing')
    expect(replacement.data.content).toEqual([{ type: 'text', text: WITHDRAWN_NOTICE }])
    expect(replacement.data.source).toEqual({ kind: MESSAGE_TOOLS_PLUGIN })
    expect(replacement.sourceEventSeqs).toEqual([first, first + 1, second])
  })

  it('rejects an unknown session and an already-withdrawn target', async () => {
    const { ctx, service } = await boot()
    await createLiveSession(ctx, SESSION, { meta: {} })
    const only = appendUser(ctx, 'only')
    expect(await service.withdraw({ sessionId: SessionId('nope'), targetSeq: 0 }))
      .toEqual({ ok: false, error: { code: 'session-not-found' } })
    expect(await service.withdraw({ sessionId: SESSION, targetSeq: only })).toMatchObject({ ok: true })
    expect(await service.withdraw({ sessionId: SESSION, targetSeq: only }))
      .toEqual({ ok: false, error: { code: 'already-withdrawn' } })
  })

  it('restore tail-replays the withdrawn span in original order, framing assistant text', async () => {
    const { ctx, service } = await boot()
    await createLiveSession(ctx, SESSION, { meta: {} })
    const first = appendUser(ctx, '问')
    appendAssistant(ctx, 1, 1, '答')
    await service.withdraw({ sessionId: SESSION, targetSeq: first })

    const result = await service.restore({ sessionId: SESSION, targetSeq: first })
    expect(result).toMatchObject({ ok: true })
    const session = ctx.sessions.get(SESSION)!
    const replay = session.surface.nodes.slice(-2).map(seq => session.snapshotEvents()[seq]!)
    expect(replay.map(event => event.type)).toEqual(['user/message', 'user/message'])
    const [user, assistant] = replay
    if (user?.type !== 'user/message' || assistant?.type !== 'user/message') throw new Error('narrowing')
    expect(user.data.content).toEqual([{ type: 'text', text: '问' }])
    expect(user.sourceEventSeqs).toEqual([first])
    expect(assistant.data.content).toEqual([{ type: 'text', text: `${RESTORED_ASSISTANT_NOTICE}\n答` }])
    expect(assistant.data.source).toEqual({ kind: MESSAGE_TOOLS_PLUGIN, op: 'restore-assistant' })
    expect(assistant.sourceEventSeqs).toEqual([first + 1])
  })

  it('restore folds earlier withdrawal and restore chains without duplicating the live surface', async () => {
    const { ctx, service } = await boot()
    await createLiveSession(ctx, SESSION, { meta: {} })
    const first = appendUser(ctx, '前一条')
    const target = appendUser(ctx, '问')
    appendAssistant(ctx, 1, 1, '答')
    await service.withdraw({ sessionId: SESSION, targetSeq: target })
    await service.restore({ sessionId: SESSION, targetSeq: target })
    await service.withdraw({ sessionId: SESSION, targetSeq: first })

    expect(await service.restore({ sessionId: SESSION, targetSeq: first })).toMatchObject({ ok: true })
    const session = ctx.sessions.get(SESSION)!
    const restored = session.surface.nodes.slice(-3).map(seq => session.snapshotEvents()[seq]!)
    expect(restored.map(event => event.type)).toEqual(['user/message', 'user/message', 'user/message'])
    expect(restored.map(event => event.type === 'user/message' ? event.data.content : [])).toEqual([
      [{ type: 'text', text: '前一条' }],
      [{ type: 'text', text: '问' }],
      [{ type: 'text', text: `${RESTORED_ASSISTANT_NOTICE}\n答` }],
    ])
  })

  it('restore keeps a provider-refused draft out of the model surface', async () => {
    const { ctx, service } = await boot()
    await createLiveSession(ctx, SESSION, { meta: {} })
    const first = appendUser(ctx, 'Show the handling of a refused response.')
    ctx.sessions.get(SESSION)!.append('assistant/attempt', {
      turn: 1,
      step: 1,
      stream: [
        { type: 'text-chunks', time0: 0, index: 0, dt: [], texts: ['Draft returned before the provider refusal.'] },
        {
          type: 'chunk',
          time: 0,
          chunk: {
            type: 'finish',
            reason: {
              kind: 'error',
              failure: { message: 'DeepSeek refused to answer under its content safety review', code: 'CONTENT_REFUSED' },
            },
          },
        },
      ],
    })
    await service.withdraw({ sessionId: SESSION, targetSeq: first })

    expect(await service.restore({ sessionId: SESSION, targetSeq: first })).toMatchObject({ ok: true })
    const session = ctx.sessions.get(SESSION)!
    const replay = session.surface.nodes.at(-1)
    expect(replay).toBeDefined()
    const restored = session.snapshotEvents()[replay!]!
    expect(restored.type).toBe('user/message')
    expect(restored.sourceEventSeqs).toEqual([first])
    expect(JSON.stringify(session.deriveMessages())).not.toContain('Draft returned before the provider refusal.')
  })

  it('restore rejects a message still on the surface', async () => {
    const { ctx, service } = await boot()
    await createLiveSession(ctx, SESSION, { meta: {} })
    const only = appendUser(ctx, 'only')
    expect(await service.restore({ sessionId: SessionId('nope'), targetSeq: only }))
      .toEqual({ ok: false, error: { code: 'session-not-found' } })
    expect(await service.restore({ sessionId: SESSION, targetSeq: only }))
      .toEqual({ ok: false, error: { code: 'not-withdrawn' } })
  })

  it('edit replaces in place and triggers regeneration through agent.followup', async () => {
    const followup = vi.fn()
    const { ctx, service } = await boot({ followup })
    await createLiveSession(ctx, SESSION, { meta: {} })
    const target = appendUser(ctx, '原文')
    appendAssistant(ctx, 1, 1, '答')

    const result = await service.edit({ sessionId: SESSION, targetSeq: target, text: '编辑后' })
    expect(result).toMatchObject({ ok: true, value: { triggered: true } })
    expect(followup).toHaveBeenCalledTimes(1)
    const session = ctx.sessions.get(SESSION)!
    const replacement = session.snapshotEvents()[session.surface.nodes[0]!]!
    if (replacement.type !== 'user/message') throw new Error('narrowing')
    expect(replacement.data.content).toEqual([{ type: 'text', text: '编辑后' }])
    expect(replacement.data.source).toEqual({ kind: MESSAGE_TOOLS_PLUGIN, op: 'edit' })
  })

  it('edit reports triggered:false without a live agent and rejects blank text', async () => {
    const { ctx, service } = await boot()
    await createLiveSession(ctx, SESSION, { meta: {} })
    const target = appendUser(ctx, '原文')
    expect(await service.edit({ sessionId: SESSION, targetSeq: target, text: '  ' }))
      .toEqual({ ok: false, error: { code: 'empty-text' } })
    const result = await service.edit({ sessionId: SESSION, targetSeq: target, text: '编辑后' })
    expect(result).toMatchObject({ ok: true, value: { triggered: false } })
    expect(await service.edit({ sessionId: SessionId('nope'), targetSeq: target, text: 'x' }))
      .toEqual({ ok: false, error: { code: 'session-not-found' } })
  })

  it('editModel restores each historical message\'s own provider, model and effort without writing events', async () => {
    const { ctx, service } = await boot()
    await createLiveSession(ctx, SESSION, { meta: {} })
    const first = appendUser(ctx, 'first')
    appendStep(ctx, 1, { provider: 'moonshot', model: 'k3', effort: 'high' })
    const second = appendUser(ctx, 'second')
    appendStep(ctx, 2, { provider: 'deepseek', model: 'v4', effort: 'low' })
    const before = ctx.sessions.get(SESSION)!.snapshotEvents().length

    expect(await service.editModel({ sessionId: SESSION, targetSeq: first }))
      .toEqual({ provider: 'moonshot', model: 'k3', reasoningEffort: 'high' })
    expect(await service.editModel({ sessionId: SESSION, targetSeq: second }))
      .toEqual({ provider: 'deepseek', model: 'v4', reasoningEffort: 'low' })
    expect(ctx.sessions.get(SESSION)!.snapshotEvents()).toHaveLength(before)
  })

  it('editModel reads the containing step in the host\'s real event order, not a later step', async () => {
    const { ctx, service } = await boot()
    await createLiveSession(ctx, SESSION, { meta: {} })
    const session = ctx.sessions.get(SESSION)!
    session.append('turn/start', { turn: 1 })
    session.append('step/start', { turn: 1, step: 1 })
    const target = appendUser(ctx, 'native order')
    appendHeader(ctx, { provider: 'moonshot', model: 'k3', effort: 'high' })
    appendAssistant(ctx, 1, 1, 'first step', { provider: 'moonshot', model: 'k3' })
    session.append('step/end', { turn: 1, step: 1 })
    session.append('step/start', { turn: 1, step: 2 })
    appendHeader(ctx, { provider: 'deepseek', model: 'v4', effort: 'low' })
    appendAssistant(ctx, 1, 2, 'later step')
    session.append('step/end', { turn: 1, step: 2 })
    session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })

    expect(await service.editModel({ sessionId: SESSION, targetSeq: target }))
      .toEqual({ provider: 'moonshot', model: 'k3', reasoningEffort: 'high' })
  })

  it('editModel restores a failed single step whose request header follows the user message', async () => {
    const { ctx, service } = await boot()
    await createLiveSession(ctx, SESSION, { meta: {} })
    const session = ctx.sessions.get(SESSION)!
    session.append('turn/start', { turn: 1 })
    session.append('step/start', { turn: 1, step: 1 })
    const target = appendUser(ctx, 'failed native order')
    appendHeader(ctx, { provider: 'kimi-coding', model: 'k3.1-pro' })
    session.append('step/end', { turn: 1, step: 1 })
    session.append('turn/end', { turn: 1, reason: { kind: 'error', error: { code: 'INVALID_REQUEST', message: 'provider rejected the request' } } })

    expect(await service.editModel({ sessionId: SESSION, targetSeq: target }))
      .toEqual({ provider: 'kimi-coding', model: 'k3.1-pro' })
  })

  it('editModel reuses a matching unchanged header on a later turn', async () => {
    const { ctx, service } = await boot()
    await createLiveSession(ctx, SESSION, { meta: {} })
    appendUser(ctx, 'first')
    appendStep(ctx, 1, { provider: 'moonshot', model: 'k3', effort: 'high' })
    const second = appendUser(ctx, 'second')
    appendStep(ctx, 2, { provider: 'moonshot', model: 'k3' }, { header: false })

    expect(await service.editModel({ sessionId: SESSION, targetSeq: second }))
      .toEqual({ provider: 'moonshot', model: 'k3', reasoningEffort: 'high' })
  })

  it('editModel accepts a recorded request header even when its step produced no assistant message', async () => {
    const { ctx, service } = await boot()
    await createLiveSession(ctx, SESSION, { meta: {} })
    const target = appendUser(ctx, 'failed attempt')
    appendStep(ctx, 1, { provider: 'deepseek', model: 'v4', effort: 'low' }, { assistant: false })

    expect(await service.editModel({ sessionId: SESSION, targetSeq: target }))
      .toEqual({ provider: 'deepseek', model: 'v4', reasoningEffort: 'low' })
  })

  it('editModel returns null without native step evidence or for a target outside the live surface', async () => {
    const { ctx, service } = await boot()
    await createLiveSession(ctx, SESSION, { meta: {} })
    const external = appendUser(ctx, 'external CLI coordinator')
    const session = ctx.sessions.get(SESSION)!
    session.append('turn/start', { turn: 1 })
    session.append('turn/end', { turn: 1, reason: 'completed' })
    expect(await service.editModel({ sessionId: SESSION, targetSeq: external })).toBeNull()
    expect(await service.editModel({ sessionId: SESSION, targetSeq: 99 })).toBeNull()
    expect(await service.editModel({ sessionId: SessionId('missing'), targetSeq: external })).toBeNull()

    await service.withdraw({ sessionId: SESSION, targetSeq: external })
    expect(await service.editModel({ sessionId: SESSION, targetSeq: external })).toBeNull()
  })
})
