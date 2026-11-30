/** Host-authenticated execution provenance. Never accepted from a Remote argument. */
import type { Context } from '@deepseek-ai/cordis'
import { principalOf, type Principal, type RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { Session } from '@deepseek-ai/dsh-session'
import type { LocalAgentExecutionAuthority } from './types.ts'
import { localAgentEvents } from './session-records.ts'

/** Preserve open-ended host principal vocabulary without putting provider-specific types on plugin wires. */
export function executionAuthority(invocation: RemoteInvocation | undefined, sessionId: string, action: string, args: object): LocalAgentExecutionAuthority | undefined {
  const principal = principalOf(invocation)
  return principal === undefined ? undefined : { principal: JSON.stringify(principal), sessionId, action, args: JSON.stringify(args) }
}

/** Re-evaluate the original grant at admission; absent authority is the existing trusted host path. */
export function assertExecutionAuthority(ctx: Context, authority: LocalAgentExecutionAuthority | undefined): void {
  if (authority === undefined) return
  const principal = JSON.parse(authority.principal) as Principal
  if (!principal || typeof principal !== 'object' || typeof principal.kind !== 'string' || principal.kind === 'owner') throw new Error('Invalid participant authority')
  const access = ctx.get('remoteAccess') as { decide(request: object): { kind: string } } | undefined
  if (access?.decide({ principal, action: authority.action, resources: [{ kind: 'session', id: SessionId(authority.sessionId) }], args: JSON.parse(authority.args) }).kind !== 'allow') {
    throw new Error('Participant access was revoked or is unavailable')
  }
}

/** Attribute a provider's prompt mirror to the currently admitted execution, when there is one. */
export function participantMessageSource(session: Session): { kind: 'user'; principal?: Principal } {
  const events = localAgentEvents(session)
  const ended = new Set<string>()
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]!
    if (event.type !== 'local-agent/execution') continue
    if (event.data.phase === 'end') {
      // A previous execution can settle after the next one has been admitted.
      // Its end must not erase the next caller's authenticated provenance.
      if (typeof event.data.executionId !== 'string') break
      ended.add(event.data.executionId)
      continue
    }
    if (event.data.phase !== 'start' || ended.has(event.data.executionId) || event.data.authority === undefined) break
    return { kind: 'user', principal: JSON.parse(event.data.authority.principal) as Principal }
  }
  return { kind: 'user' }
}
