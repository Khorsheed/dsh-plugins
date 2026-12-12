/**
 * The session a panel call names, by id. The wire's `agent`/`session` lookups
 * refuse identities owned by subagent routing (a room's CLI member, a native
 * subagent), so a panel opened on such a session could not even read. Panel
 * calls take the session id instead: an attached session — subagent ones
 * included — answers directly. Cold reads use the host's sessionQuery
 * observation and create a detached read-only Session without resuming an
 * Agent or claiming subagent routing. Hosts without that optional capability
 * keep the older ordinary-session lookup.
 */
import type { Context } from '@deepseek-ai/cordis'
import { checkSessionLog, type Session as SessionInterface } from '@deepseek-ai/dsh-session'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-session-query'
import { ArraySessionData } from '@deepseek-ai/dsh-session-data'
import { Session as SessionClass } from '@deepseek-ai/dsh-session-store'


/**
 * Resolve the session a panel call names.
 * @param ctx - host context carrying the session store and the typert lookups.
 * @param sessionId - the session the panel shows.
 * @returns the session.
 * @throws the host lookup's refusal, or when no session has that id.
 */
export async function panelSession(ctx: Context, sessionId: SessionId): Promise<SessionInterface> {
  const attached = ctx.get('sessions')?.get(sessionId)
  if (attached !== undefined) return attached
  const query = ctx.get('sessionQuery')
  if (query !== undefined) {
    using observation = await query.observeSession(sessionId, { projectionMode: 'none' })
    const service = ctx.get('sessionData')
    if (service === undefined) throw new Error('file-preview: cold session reads require the sessionData service')
    const data = new ArraySessionData(checkSessionLog(sessionId, observation.header, observation.events, observation.inheritedEventCount, 'snapshot'), service)
    return SessionClass.fromData(data, { mode: 'create' })
  }
  const resolved = await ctx.get('typert')?.lookups.get('session')?.resolve(sessionId) as SessionInterface | undefined
  if (resolved === undefined) throw new Error(`session "${sessionId}" not found`)
  return resolved
}
