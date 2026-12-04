import type { Session, SessionSeq } from '@deepseek-ai/dsh-session'
import type { SessionEvent } from '@deepseek-ai/dsh-session/types'
import { appendRoomEvent } from './append.ts'
import { isHumanMessage } from './deliveries.ts'
import { coordinatorMember, isRoomLog, replay } from './journal.ts'
import { roomEvents } from './records.ts'
import type { RoomSpeechEvent } from './types.ts'

function isMessageToolsRestore(event: SessionEvent): event is SessionEvent<'user/message'> {
  if (event.type !== 'user/message' || event.surfaceOp !== 'append') return false
  const source = event.data.source as { readonly kind: string; readonly op?: unknown }
  return source.kind === 'message-tools' && source.op === undefined
}

function isWithdrawalOf(event: SessionEvent, originalSeq: SessionSeq, restoreSeq: number): boolean {
  if (event.type !== 'user/message' || event.seq >= restoreSeq || event.surfaceOp === 'append' || event.surfaceOp.op !== 'replace') return false
  const source = event.data.source as { readonly kind: string; readonly op?: unknown }
  return source.kind === 'message-tools' && source.op === undefined && event.sourceEventSeqs?.includes(originalSeq) === true
}

/** Plan the member speeches that belonged to one restored human message, without reopening its questions or rounds. */
export function roomSpeechRestoreEntries(events: readonly SessionEvent[], restore: SessionEvent): RoomSpeechEvent[] {
  if (!isMessageToolsRestore(restore) || !isRoomLog(events) || coordinatorMember(replay(events), events)?.kind !== 'cli') return []
  const originalSeq = restore.sourceEventSeqs?.[0]
  if (originalSeq === undefined) return []
  const original = events.find(event => event.seq === originalSeq)
  if (original === undefined || !(isHumanMessage(original) || isMessageToolsRestore(original))) return []
  const withdrawal = events.findLast(event => isWithdrawalOf(event, originalSeq, restore.seq))
  if (withdrawal?.type !== 'user/message' || withdrawal.surfaceOp === 'append') return []
  const nextHuman = events.find(event => event.seq > originalSeq && event.seq < withdrawal.seq && (isHumanMessage(event) || isMessageToolsRestore(event)))
  const end = nextHuman?.seq ?? withdrawal.seq
  return events.flatMap(event => {
    if (event.type !== 'room/speech' || event.seq <= originalSeq || event.seq >= end) return []
    return [{
      member: event.data.member,
      text: event.data.text,
      restoredFrom: event.seq,
      ...event.data.interrupted === undefined ? {} : { interrupted: event.data.interrupted },
      ...event.data.reportedTo === undefined ? {} : { reportedTo: event.data.reportedTo },
      ...event.data.childSessionId === undefined ? {} : { childSessionId: event.data.childSessionId },
      ...event.data.durationMs === undefined ? {} : { durationMs: event.data.durationMs },
      ...event.data.runId === undefined ? {} : { runId: event.data.runId },
      ...event.data.messageId === undefined ? {} : { messageId: event.data.messageId },
    }]
  })
}

/** Append presentation-only copies after the restore publication finishes; no delivery or member execution is started. */
export async function replayRestoredRoomSpeech(session: Session, restore: SessionEvent): Promise<number> {
  const entries = roomSpeechRestoreEntries(roomEvents(session), restore)
  if (entries.length === 0) return 0
  await Promise.resolve()
  for (const entry of entries) appendRoomEvent(session, 'room/speech', entry)
  return entries.length
}
