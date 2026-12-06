import type { PluginRecordMap, Session, SessionEvent, SessionEventMap, SessionEventType } from '@deepseek-ai/dsh-session'
import { localAgentEventOf } from './session-records.ts'
import { appendPluginRecord } from '@deepseek-ai/dsh-session-store'


type LocalAgentEventType = Extract<SessionEventType, `local-agent/${string}`>

export function appendLocalAgentEvent<T extends LocalAgentEventType>(
  session: Session,
  type: T,
  data: SessionEventMap[T],
): SessionEvent<T> {
  const seq = appendPluginRecord(session, `plugin:${type}`, data as PluginRecordMap[`plugin:${T}`])
  const event = session.snapshotEvents().at(-1)
  if (event?.seq !== seq) throw new Error(`Local-agent plugin record ${String(seq)} did not commit at the session tail`)
  return localAgentEventOf(event) as SessionEvent<T>
}
