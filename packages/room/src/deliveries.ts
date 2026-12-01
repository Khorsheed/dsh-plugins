import type { SessionEvent } from '@deepseek-ai/dsh-session/types'
import type { RoomDelivery } from './types.ts'
import { interruptedByRestart } from './restart-interrupted.ts'

/** Whether an event is a message the human typed (not a producer's followup); an in-place edit of one (message-tools) is the human's text too. */
export function isHumanMessage(event: SessionEvent): event is SessionEvent<'user/message'> {
  if (event.type !== 'user/message') return false
  const source = event.data.source as { readonly kind: string; readonly op?: unknown }
  return source.kind === 'user' || (source.kind === 'message-tools' && source.op === 'edit')
}

/** Every human message's latest task link (message id → task root id). */
export function taskLinks(events: readonly SessionEvent[]): Map<string, string> {
  const links = new Map<string, string>()
  for (const event of events) if (event.type === 'room/task-link') links.set(event.data.message, event.data.task)
  return links
}

/** The task a human message belongs to: its latest link, else its own id (a task of its own). */
export function linkedTask(links: ReadonlyMap<string, string>, messageId: string): string {
  return links.get(messageId) ?? messageId
}

/**
 * Accepted delivery intents and their latest durable outcomes, with the
 * timing edges the task views draw (dispatched, admitted, settled, held,
 * released). A delivery's task is its dispatch's `task`; dispatches written
 * before tasks were recorded fall back by cause: a report or release takes
 * its source's task, anything else the task of the latest human message
 * before it (the turn that sent it), and a human dispatch with no message
 * (an invite's first task) is a task of its own.
 * @param events - the room log.
 * @returns the deliveries in dispatch order.
 */
export function replayDeliveries(events: readonly SessionEvent[]): RoomDelivery[] {
  const rows = new Map<string, RoomDelivery>()
  const taskBySeq = new Map<number, string>()
  const links = new Map<string, string>()
  let lastHuman: { readonly id: string; readonly seq: number } | undefined
  // Human message ids already in the log; and the deliveries waiting for theirs (the room's own agent writes it when it takes the message in).
  const humanIds = new Set<string>()
  const humanPreviews = new Map<string, string>()
  const awaiting = new Map<string, string[]>()
  const set = (id: string, patch: Partial<RoomDelivery>): void => {
    const row = rows.get(id)
    if (row !== undefined) rows.set(id, { ...row, ...patch })
  }
  for (const event of events) {
    if (isHumanMessage(event)) {
      lastHuman = { id: event.data.id, seq: event.seq }
      const id = String(event.data.id)
      humanIds.add(id)
      humanPreviews.set(id, event.data.content.filter(block => block.type === 'text').map(block => block.text).join(''))
      const preview = humanPreviews.get(id)
      for (const rowId of awaiting.get(id) ?? []) set(rowId, { bubble: 'after', ...preview === undefined ? {} : { preview } })
      awaiting.delete(id)
    } else if (event.type === 'room/task-link') {
      links.set(event.data.message, event.data.task)
    } else if (event.type === 'room/dispatch' && event.data.targetIds !== undefined) {
      const data = event.data
      const targetIds = data.targetIds ?? []
      // A report's source: the delivery it reports on (a follow-up's original delivery), or a release's first hold.
      const sourceRun = data.followUpOf ?? data.reportFor
      const sourceSeq = sourceRun !== undefined && /^\d+:/.test(sourceRun) ? Number(sourceRun.split(':', 1)[0]) : data.releases?.[0]
      const task = data.task
        ?? (sourceSeq === undefined ? undefined : taskBySeq.get(sourceSeq))
        ?? (data.origin === 'human' && lastHuman === undefined ? data.id : undefined)
        ?? (lastHuman === undefined ? data.id : linkedTask(links, lastHuman.id))
      if (task !== undefined) taskBySeq.set(event.seq, task)
      for (const memberId of targetIds) {
        const id = `${event.seq}:${memberId}`
        if (rows.has(id)) continue
        const bubble = data.messageId === undefined ? undefined : humanIds.has(data.messageId) ? 'before' as const : undefined
        if (data.messageId !== undefined && bubble === undefined) awaiting.set(data.messageId, [...awaiting.get(data.messageId) ?? [], id])
        const pendingPreview = data.humanMessage?.content.filter(block => block.type === 'text').map(block => block.text).join('')
        const preview = humanPreviews.get(data.messageId ?? '') ?? pendingPreview
        rows.set(id, {
          id, dispatchSeq: event.seq, memberId, status: data.held === true ? 'held' : 'queued', text: data.text,
          origin: data.origin ?? 'human', queuedAt: event.time,
          ...data.replyTo === undefined ? {} : { replyTo: data.replyTo },
          ...data.from === undefined ? {} : { from: data.from },
          ...data.kind === undefined ? {} : { kind: data.kind },
          ...data.plan === undefined ? {} : { plan: data.plan },
          ...task === undefined ? {} : { task },
          ...data.parent === undefined ? {} : { parent: data.parent },
          ...data.reportFor === undefined ? {} : { reportFor: data.reportFor },
          ...data.followUpOf === undefined ? {} : { followUpOf: data.followUpOf },
          ...data.releases === undefined ? {} : { releases: data.releases },
          ...data.via === undefined ? {} : { via: data.via },
          ...data.continues === undefined ? {} : { continues: data.continues },
          ...data.messageId === undefined ? {} : { messageId: data.messageId },
          ...preview === undefined ? {} : { preview },
          ...bubble === undefined ? {} : { bubble },
          ...data.held === true ? { heldAt: event.time } : {},
        })
      }
    } else if (event.type === 'room/delivery-state') {
      const row = rows.get(event.data.id)
      if (row === undefined || row.memberId !== event.data.memberId || row.dispatchSeq !== event.data.dispatchSeq) continue
      const terminal = event.data.state !== 'running' && event.data.state !== 'queued'
      const { endedBy: _endedBy, ...current } = row
      // When a restart's cut-off was first journaled (a later rewrite of the
      // same closing keeps the first time: the stale rule reads it).
      const cutOff = row.interruptedAt === undefined && interruptedByRestart({ state: event.data.state, ...event.data.endedBy === undefined ? {} : { endedBy: event.data.endedBy }, ...event.data.text === undefined ? {} : { text: event.data.text }, ...event.data.error === undefined ? {} : { error: event.data.error } })
      const next: RoomDelivery = {
        ...current, status: event.data.state,
        ...event.data.edit === undefined ? {} : { text: event.data.edit, preview: event.data.edit, edited: true as const },
        ...event.data.batch === undefined ? {} : { batch: event.data.batch },
        ...event.data.batchDecision === undefined ? {} : { batchDecision: event.data.batchDecision },
        ...event.data.endedBy === undefined ? {} : { endedBy: event.data.endedBy },
        ...event.data.steerOf === undefined ? {} : { steerOf: event.data.steerOf },
        ...cutOff ? { interruptedAt: event.time } : {},
        ...event.data.error === undefined ? {} : { error: event.data.error },
        ...event.data.text === undefined ? {} : { note: event.data.text },
        ...event.data.state === 'running' && row.startedAt === undefined ? { startedAt: event.time } : {},
        ...terminal ? { endedAt: event.time } : {},
      }
      if (event.data.edit !== undefined) {
        const { batch: _batch, batchDecision: _batchDecision, ...unedecided } = next
        rows.set(row.id, unedecided)
      } else {
        rows.set(row.id, next)
      }
    } else if (event.type === 'room/report-gate') {
      const id = `${event.data.dispatchSeq}:${event.data.memberId}`
      if (event.data.verdict === 'hold') set(id, { heldAt: event.time })
      else if (event.data.verdict === 'release' && rows.get(id)?.releasedAt === undefined) set(id, { releasedAt: event.time })
    }
  }
  return [...rows.values()]
}
