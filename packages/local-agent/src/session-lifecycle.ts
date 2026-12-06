import { ArraySessionData } from '@deepseek-ai/dsh-session-data'
import { buildSessionHeader, checkSessionLog } from '@deepseek-ai/dsh-session'
import type {
  Session,
  SessionEvent,
  SessionHeader,
  SessionHeaderMeta,
  SessionId,
  SessionLogOffset,
  SessionSeedMode,
  SessionStore,
} from '@deepseek-ai/dsh-session'

/** Build detached array data through the current Session validator. */
export function sessionDataFromLog(
  id: SessionId,
  header: SessionHeader | undefined,
  events: readonly SessionEvent[] | undefined,
  inheritedEventCount: SessionLogOffset | undefined,
  eventState: SessionSeedMode,
): ArraySessionData {
  return new ArraySessionData(checkSessionLog(id, header, events, inheritedEventCount, eventState))
}

/** Create and publish a member Session without acquiring a second persistence writer. */
export async function createMemberSession(
  sessions: SessionStore,
  id: SessionId,
  meta?: SessionHeaderMeta,
): Promise<Session> {
  const data = sessionDataFromLog(id, buildSessionHeader(id, meta), undefined, undefined, 'snapshot')
  const session = sessions.prepare(data, { mode: 'create' })
  await data.flush()
  const detach = sessions.enter(session)
  try {
    sessions.announce(session)
  } catch (error) {
    detach()
    await data.close()
    throw error
  }
  return session
}
