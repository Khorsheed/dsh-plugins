import { Context } from '@deepseek-ai/cordis'
import type { SessionEvent } from '@deepseek-ai/dsh-session/types'
import { describe, expect, it, vi } from 'vitest'
import { BATCH_CARRIED_TEXT } from '../src/delivery-notes.ts'
import { judgeQueueBatch, queueBatchPrompt, queueBatchSelection } from '../src/queue-batch.ts'
import type { RoomDispatchEvent, RoomDeliveryStateEvent } from '../src/types.ts'

function event(seq: number, type: string, data: object): SessionEvent {
  return { seq, time: seq * 1000, type, data } as SessionEvent
}

function dispatch(seq: number, origin: NonNullable<RoomDispatchEvent['origin']>, text: string, extra: Partial<RoomDispatchEvent> = {}): SessionEvent {
  return event(seq, 'room/dispatch', {
    id: `d${seq}`, origin, targets: ['ada'], targetIds: ['m'], task: 'task-1', text, ...extra,
  })
}

function state(seq: number, data: Partial<RoomDeliveryStateEvent>): SessionEvent {
  return event(seq, 'room/delivery-state', { id: `${seq}:m`, dispatchSeq: seq, memberId: 'm', ...data })
}

describe('queue batch selection', () => {
  it('groups consecutive same-task notifications and reports without a model call', () => {
    const events = [
      dispatch(1, 'member', '进度一', { kind: 'notify' }),
      dispatch(2, 'member', '进度二', { kind: 'notify' }),
      dispatch(3, 'report', '最终回报'),
      dispatch(4, 'member', '另一个任务', { kind: 'notify', task: 'task-2' }),
    ]
    const selection = queueBatchSelection(events, '1:m', 'ada')
    expect(selection?.candidates.map(row => row.dispatchSeq)).toEqual([2, 3])
    expect(selection?.decision).toMatchObject({ scenario: 'queue-batching', outcome: 'merge', rule: 'notify', batch: [1, 2, 3] })
    expect(selection?.decision?.call).toBeUndefined()
  })

  it('stops at a different task or a member task that expects its own reply', () => {
    const events = [
      dispatch(1, 'human', '先改人物'),
      dispatch(2, 'human', '再改镜头'),
      dispatch(3, 'human', '另一个任务', { task: 'task-2' }),
      dispatch(4, 'member', '需要独立回报的工作', { kind: 'task' }),
    ]
    expect(queueBatchSelection(events, '1:m', 'ada')?.candidates.map(row => row.dispatchSeq)).toEqual([2])
    expect(queueBatchSelection(events, '4:m', 'ada')).toBeUndefined()
  })

  it('reuses an earlier separate decision instead of judging every following head', async () => {
    const initial = queueBatchSelection([dispatch(1, 'human', '先改人物'), dispatch(2, 'human', '再改镜头'), dispatch(3, 'human', '最后复验')], '1:m', 'ada')!
    const separate = await judgeQueueBatch(new Context(), initial, 'ada')
    const events = [
      dispatch(1, 'human', '先改人物'), dispatch(2, 'human', '再改镜头'), dispatch(3, 'human', '最后复验'),
      state(1, { state: 'queued', batch: [], batchDecision: separate }),
    ]
    const following = queueBatchSelection(events, '2:m', 'ada')
    expect(following).toMatchObject({ restored: true, candidates: [], decision: separate })
  })

  it('restores the persisted decision and carried rows instead of judging again', () => {
    const initial = queueBatchSelection([
      dispatch(1, 'member', '进度一', { kind: 'notify' }),
      dispatch(2, 'member', '进度二', { kind: 'notify' }),
      dispatch(3, 'report', '最终回报'),
    ], '1:m', 'ada')!
    const events = [
      dispatch(1, 'member', '进度一', { kind: 'notify' }),
      dispatch(2, 'member', '进度二', { kind: 'notify' }),
      dispatch(3, 'report', '最终回报'),
      state(1, { state: 'queued', batch: [2, 3], batchDecision: initial.decision }),
      state(2, { state: 'done', text: BATCH_CARRIED_TEXT }),
      state(3, { state: 'done', text: BATCH_CARRIED_TEXT }),
    ]
    const restored = queueBatchSelection(events, '1:m', 'ada')
    expect(restored).toMatchObject({ restored: true, decision: initial.decision })
    expect(restored?.candidates.map(row => row.dispatchSeq)).toEqual([2, 3])
    expect(queueBatchPrompt(events, restored!.candidates[0]!)).toContain('进度二')
    expect(queueBatchPrompt(events, restored!.candidates[1]!)).toContain('最终回报')
  })
})

describe('human queue batch judgement', () => {
  const selection = queueBatchSelection([dispatch(1, 'human', '先改人物'), dispatch(2, 'human', '再改镜头')], '1:m', 'ada')!

  it('merges only when the model says the messages can share a response', async () => {
    const ctx = new Context()
    const judge = vi.fn(async () => ({ ok: true, judgement: { model: 'jev-test', decisions: [{ id: 'merge', answer: 0.86, probabilities: { yes: 0.86 } }], latencyMs: 12 } }))
    ctx.provide('typesafe', { judge } as never)
    const decision = await judgeQueueBatch(ctx, selection, 'ada', 10_000)
    expect(decision).toMatchObject({ outcome: 'merge', probability: 0.86, batch: [1, 2], call: { model: 'jev-test' } })
    expect(judge).toHaveBeenCalledOnce()
  })

  it('keeps separate rounds on timeout or when no decision model is mounted', async () => {
    const unavailable = await judgeQueueBatch(new Context(), selection, 'ada')
    expect(unavailable).toMatchObject({ outcome: 'separate', rule: 'unavailable' })
    const ctx = new Context()
    ctx.provide('typesafe', { judge: vi.fn(async () => ({ ok: false, reason: 'timeout', detail: 'no answer within 8000ms' })) } as never)
    const timeout = await judgeQueueBatch(ctx, selection, 'ada')
    expect(timeout).toMatchObject({ outcome: 'separate', rule: 'unavailable', call: { failure: { reason: 'timeout' } } })
  })
})
