/**
 * Shared agents-registry stub for the host benches: `create` mints the
 * session through the real SessionStore (as the agent factory would) and
 * registers a live agent; `get` reads the live map; `resume` is scripted by
 * the specs that exercise the cold-resume path (absent elsewhere, so a cold
 * mutation surfaces `resume-failed`).
 */
import { vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { createLiveSession } from '../../build/session-test.ts'


export interface AgentsStubOptions {
  /** false: get() never answers (no live agent), even for created sessions. */
  live?: boolean
  /** Scripted cold resume (e.g. reattach from persistence). */
  resume?: (options: { resumeSessionId: SessionId }) => Promise<unknown>
}

/** Provide the stubbed `agents` service; returns the stub for assertions. */
export function stubAgents(ctx: Context, options: AgentsStubOptions = {}) {
  const live = new Map<string, { id: SessionId; session: unknown }>()
  const stub = {
    get: vi.fn((id: SessionId) => options.live === false ? undefined : live.get(id)),
    create: vi.fn(async (request: { sessionId: SessionId; meta?: Record<string, unknown> }) => {
      const session = (await createLiveSession(ctx, request.sessionId, { meta: request.meta ?? {} }))
      // Mimic the 0.1.5 agent factory: the agent loop holds the session's
      // write handle, which is what routes live appends into durable storage.
      const persistence = ctx.get('sessionPersistence') as { create(header: unknown): Promise<unknown> } | undefined
      await persistence?.create(session.header)
      const agent = { id: session.id, session }
      live.set(session.id, agent)
      return { agent, dispose: async () => { live.delete(session.id) } }
    }),
    ...options.resume === undefined ? {} : { resume: vi.fn(options.resume) },
  }
  ctx.provide('agents', stub as never)
  return stub
}
