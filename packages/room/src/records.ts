import type { Session, SessionEvent, SessionEventMap, SessionEventType } from '@deepseek-ai/dsh-session'

export const ROOM_EVENT_TYPES = [
  'room/created', 'room/plan-state', 'room/coordinator', 'room/delivery-state',
  'room/member-added', 'room/member-updated', 'room/member-removed', 'room/dispatch',
  'room/speech', 'room/run-state', 'room/run-moved', 'room/member-compacted',
  'room/member-tools', 'room/background-task', 'room/execution-metadata', 'room/relay',
  'room/relay-resolved', 'room/approval', 'room/approval-resolved', 'room/question',
  'room/question-resolved', 'room/task-added', 'room/task-updated', 'room/task-edited',
  'room/goal', 'room/settings', 'room/report-gate', 'room/decision', 'room/task-link',
  'room/job-stopped', 'room/help', 'room/help-message', 'room/help-state', 'room/help-in',
  'room/help-link', 'room/help-unlink', 'room/help-nudge-dismissed', 'room/desk-opened',
  'room/desk-wrote', 'canvas/desk-opened',
] as const

type RoomEventType = Extract<SessionEventType, `${'room' | 'canvas'}/${string}`>
export type RoomRecordData = SessionEventMap[RoomEventType]

declare module '@deepseek-ai/dsh-session' {
  interface PluginRecordMap {
    [type: `plugin:room/${string}` | `plugin:canvas/${string}`]: RoomRecordData
  }
}

/** Convert an owned plugin record to the legacy in-memory journal shape. */
export function roomEventOf(event: SessionEvent): SessionEvent {
  if (event.type.startsWith('room/') || event.type.startsWith('canvas/')) return event
  if (event.ignorable !== true || typeof event.data !== 'object' || event.data === null) return event
  const type = event.type.startsWith('plugin:room/') || event.type.startsWith('plugin:canvas/')
    ? event.type.slice('plugin:'.length)
    : event.type.startsWith('plugin:local-agent/') ? event.type.slice('plugin:'.length) : undefined
  if (type === undefined || type.startsWith('room/') && !ROOM_EVENT_TYPES.includes(type as typeof ROOM_EVENT_TYPES[number])) return event
  const normalized = { ...event, type }
  delete normalized.ignorable
  return normalized as unknown as SessionEvent
}

export function roomEvents(session: Pick<Session, 'snapshotEvents'> | undefined): readonly SessionEvent[] {
  return session?.snapshotEvents().map(roomEventOf) ?? []
}
