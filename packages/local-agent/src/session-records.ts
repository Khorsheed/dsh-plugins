import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import type { LocalAgentCompactionEvent, LocalAgentContextEvent, LocalAgentExecutionEvent, LocalAgentStreamCheckpoint } from './types.ts'

declare module '@deepseek-ai/dsh-session' {
  interface PluginRecordMap {
    'plugin:local-agent/context': LocalAgentContextEvent
    'plugin:local-agent/stream': LocalAgentStreamCheckpoint
    'plugin:local-agent/compaction': LocalAgentCompactionEvent
    'plugin:local-agent/execution': LocalAgentExecutionEvent
  }
}

/** Restore the established event vocabulary without changing the persisted plugin record. */
export function localAgentEventOf(event: SessionEvent): SessionEvent {
  if (event.type.startsWith('local-agent/')) return event
  if (event.ignorable !== true || !event.type.startsWith('plugin:local-agent/') || typeof event.data !== 'object' || event.data === null) return event
  const normalized = { ...event, type: event.type.slice('plugin:'.length) }
  delete normalized.ignorable
  return normalized as unknown as SessionEvent
}

export function localAgentEvents(session: Pick<Session, 'snapshotEvents'> | undefined): readonly SessionEvent[] {
  return session?.snapshotEvents().map(localAgentEventOf) ?? []
}
