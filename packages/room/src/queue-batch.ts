import type { Context } from '@deepseek-ai/cordis'
import type { SessionEvent } from '@deepseek-ai/dsh-session/types'
import { replayDeliveries } from './deliveries.ts'
import { envelopeLine } from './messaging.ts'
import { isCompactDispatch, withAttachmentPaths } from './member-prompt.ts'
import { askDecisionModel, DECISION_SCENARIOS, decisionRecord, hasDecisionModel } from './decisions.ts'
import type { RoomDecisionEvent, RoomDelivery } from './types.ts'

export interface QueueBatchSelection {
  readonly head: RoomDelivery
  readonly candidates: readonly RoomDelivery[]
  readonly decision?: RoomDecisionEvent
  readonly restored: boolean
}

function batchKind(events: readonly SessionEvent[], row: RoomDelivery): 'notify' | 'human' | undefined {
  if (row.plan !== undefined || row.releases !== undefined || row.continues !== undefined) return undefined
  if (row.origin === 'human' && !isCompactDispatch(events, row.dispatchSeq)) return 'human'
  if ((row.origin === 'member' && row.kind === 'notify') || row.origin === 'report') return 'notify'
  return undefined
}

function sameTask(head: RoomDelivery, row: RoomDelivery): boolean {
  return head.task !== undefined && head.task === row.task
}

export function queueBatchSelection(events: readonly SessionEvent[], headId: string, memberName: string): QueueBatchSelection | undefined {
  const deliveries = replayDeliveries(events)
  const head = deliveries.find(row => row.id === headId)
  if (head === undefined) return undefined
  if (head.batchDecision !== undefined) {
    const bySeq = new Map(deliveries.map(row => [row.dispatchSeq, row] as const))
    return {
      head,
      candidates: (head.batch ?? []).flatMap(seq => {
        const row = bySeq.get(seq)
        return row === undefined ? [] : [row]
      }),
      decision: head.batchDecision,
      restored: true,
    }
  }
  const kind = batchKind(events, head)
  if (kind === undefined) return undefined
  const candidates: RoomDelivery[] = []
  for (const row of deliveries.filter(entry => entry.dispatchSeq > head.dispatchSeq)) {
    if (row.status !== 'queued' || batchKind(events, row) !== kind || !sameTask(head, row)) break
    candidates.push(row)
  }
  if (candidates.length === 0) return undefined
  const batch = [head.dispatchSeq, ...candidates.map(row => row.dispatchSeq)]
  const previous = deliveries.findLast(row => row.dispatchSeq < head.dispatchSeq && row.batchDecision?.outcome === 'separate')?.batchDecision
  if (previous !== undefined && batch.every(seq => previous.batch?.includes(seq) === true)) {
    return { head, candidates: [], decision: previous, restored: true }
  }
  const decision = kind === 'notify'
    ? decisionRecord('queue-batching', {
      outcome: 'merge', rule: 'notify', batch,
      about: { to: memberName, ...head.messageId === undefined ? {} : { message: head.messageId } },
      ...head.task === undefined ? {} : { task: head.task },
    })
    : undefined
  return { head, candidates, ...decision === undefined ? {} : { decision }, restored: false }
}

export async function judgeQueueBatch(ctx: Context, selection: QueueBatchSelection, memberName: string, now = Date.now()): Promise<RoomDecisionEvent> {
  const rows = [selection.head, ...selection.candidates]
  const batch = rows.map(row => row.dispatchSeq)
  const about = { to: memberName, ...selection.head.messageId === undefined ? {} : { message: selection.head.messageId } }
  const task = selection.head.task
  if (!hasDecisionModel(ctx)) return decisionRecord('queue-batching', { outcome: 'separate', rule: 'unavailable', batch, about, ...task === undefined ? {} : { task } })
  const asked = await askDecisionModel(ctx, DECISION_SCENARIOS['queue-batching'].question, {
    recipient: memberName,
    sameTask: true,
    messages: rows.map(row => ({
      dispatchSeq: row.dispatchSeq,
      text: row.text.slice(0, 2000),
      waitingSeconds: Math.max(0, Math.round((now - row.queuedAt) / 1000)),
    })),
  })
  if (!asked.ok || typeof asked.answer !== 'number') {
    return decisionRecord('queue-batching', {
      outcome: 'separate', rule: 'unavailable', batch, about,
      ...task === undefined ? {} : { task }, ...asked.call === undefined ? {} : { call: asked.call },
    })
  }
  return decisionRecord('queue-batching', {
    outcome: asked.answer >= 0.5 ? 'merge' : 'separate', batch, about,
    probability: asked.answer,
    ...task === undefined ? {} : { task }, ...asked.call === undefined ? {} : { call: asked.call },
  })
}

export function queueBatchPrompt(events: readonly SessionEvent[], row: RoomDelivery): string {
  const source = events.find(event => event.type === 'room/dispatch' && event.seq === row.dispatchSeq)
  const attachments = source?.type === 'room/dispatch' ? source.data.attachments : undefined
  const text = row.edited === true
    ? withAttachmentPaths(row.text, attachments)
    : source?.type === 'room/dispatch' && source.data.deliveryPrompt !== undefined
      ? source.data.deliveryPrompt
      : withAttachmentPaths(row.text, attachments)
  const envelope = envelopeLine(events, row.dispatchSeq)
  return `${envelope ?? ''}\n${text}`.trim()
}
