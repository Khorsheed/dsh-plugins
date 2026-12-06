import type { Session, SessionEvent, SessionEventInput, SessionEventMap, SessionEventType, SessionSeq, SurfaceEventType, SurfaceIntent } from '@deepseek-ai/dsh-session'
import { ROOM_EVENT_TYPES, roomEventOf, type RoomRecordData } from './records.ts'
import { appendPluginRecord } from '@deepseek-ai/dsh-session-store'


/** Append through the host's plugin-record boundary, leaving core events on Session.append. */
export function appendRoomEvent<T extends SessionEventType>(
  session: Session,
  type: T,
  data: SessionEventMap[T],
  ...opts: T extends SurfaceEventType ? [opts: SurfaceIntent<T>] : []
): SessionEvent<T> {
  if (!ROOM_EVENT_TYPES.includes(type as typeof ROOM_EVENT_TYPES[number])) {
    const input = [type, data, ...opts] as unknown as SessionEventInput
    return session.append([input])[0] as SessionEvent<T>
  }
  const recordType = `plugin:${type}` as `plugin:${Extract<SessionEventType, `${'room' | 'canvas'}/${string}`>}`
  const seq: SessionSeq = appendPluginRecord(session, recordType, data as RoomRecordData)
  const event = session.snapshotEvents().at(-1)
  if (event?.seq !== seq) throw new Error(`Room plugin record ${String(seq)} did not commit at the session tail`)
  return roomEventOf(event) as SessionEvent<T>
}
