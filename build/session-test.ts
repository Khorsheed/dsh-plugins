import { randomUUID } from 'node:crypto'
import { Context } from '@deepseek-ai/cordis'
import { MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import { buildSessionHeader, checkSessionLog, SessionId } from '@deepseek-ai/dsh-session'
import type {
  Session,
  SessionConstructionOptions,
  SessionEvent,
  SessionHeader,
  SessionHeaderMeta,
  SessionLogOffset,
  SessionMessageProjection,
  SessionSeedEventState,
  SessionStore,
} from '@deepseek-ai/dsh-session'
import { ArraySessionData } from '@deepseek-ai/dsh-session-data'
import type { SessionData } from '@deepseek-ai/dsh-session-data'
import { Session as SessionClass } from '@deepseek-ai/dsh-session-store'

function arrayData(log: ReturnType<typeof checkSessionLog>, ctx?: Context): ArraySessionData {
  const service = ctx?.get('sessionData') ?? new MemorySessionDataService(ctx ?? new Context())
  return new ArraySessionData(log, service)
}

/** Create an independent Session fixture through the current data-backed constructor. */
export function createSession(
  id: SessionId,
  seed?: readonly SessionEvent[],
  header?: SessionHeader,
  inheritedEventCount?: SessionLogOffset,
  projections?: readonly SessionMessageProjection[],
): Session {
  const data = arrayData(checkSessionLog(id, header, seed, inheritedEventCount, 'snapshot'))
  return SessionClass.fromData(data, { mode: 'create', ...projections === undefined ? {} : { projections } })
}

/** Restore an independent Session fixture through the current data-backed constructor. */
export function restoreSession(
  id: SessionId,
  seed: readonly SessionEvent[],
  header: SessionHeader,
  inheritedEventCount: SessionLogOffset,
  eventState: SessionSeedEventState,
  projections?: readonly SessionMessageProjection[],
): Session {
  const data = arrayData(checkSessionLog(id, header, seed, inheritedEventCount, eventState))
  return SessionClass.fromData(data, { mode: 'restore', ...projections === undefined ? {} : { projections } })
}

export interface SessionStoreFixtureOptions {
  readonly get?: (id: SessionId) => Session | undefined
  readonly onCreate?: (session: Session) => void
}

/** A provider-focused in-memory Store over current SessionData, without persistence or event dispatch. */
export function createSessionStoreFixture(options: SessionStoreFixtureOptions | ((id: SessionId) => Session | undefined) = {}): SessionStore {
  const sessions = new Map<SessionId, Session>()
  const get = typeof options === 'function' ? options : options.get
  const onCreate = typeof options === 'function' ? undefined : options.onCreate
  return {
    messageProjections: [],
    registerMessageProjection: () => async () => {},
    prepare(data: SessionData, construction: SessionConstructionOptions): Session {
      const session = SessionClass.fromData(data, construction)
      onCreate?.(session)
      return session
    },
    enter(session: Session): () => void {
      if (sessions.has(session.id)) throw new Error(`session "${session.id}" already exists`)
      sessions.set(session.id, session)
      return () => {
        if (sessions.get(session.id) === session) sessions.delete(session.id)
      }
    },
    announce: () => {},
    flush: async () => false,
    get: id => sessions.get(id) ?? get?.(id),
    list: () => [...sessions.values()],
  }
}

/** Mount the data service required by member Session creation, then return the in-memory Store. */
export function provideSessionStoreFixture(
  ctx: Context,
  options: SessionStoreFixtureOptions | ((id: SessionId) => Session | undefined) = {},
): SessionStore {
  if (ctx.get('sessionData') === undefined) new MemorySessionDataService(ctx)
  return createSessionStoreFixture(options)
}

export interface LiveSessionFixtureOptions {
  readonly meta?: SessionHeaderMeta
  readonly seed?: readonly SessionEvent[]
  readonly inheritedEventCount?: SessionLogOffset
}

/** Mount the concrete Store matching the selected host's Session generation. */
export async function mountSessionStore(ctx: Context): Promise<void> {
  const Store = typeof buildSessionHeader === 'function'
    ? (await import('@deepseek-ai/dsh-session-store')).default
    : (await import('@deepseek-ai/dsh-session')).SessionStore
  await ctx.plugin(Store)
}

async function createArrayLiveSession(ctx: Context, id: SessionId, options: LiveSessionFixtureOptions) {
  const data = arrayData(checkSessionLog(id, buildSessionHeader(id, options.meta), options.seed, options.inheritedEventCount, 'snapshot'), ctx)
  const session = ctx.sessions.prepare(data, { mode: 'create' })
  await data.flush()
  const detach = ctx.sessions.enter(session)
  try {
    ctx.sessions.announce(session)
  } catch (error) {
    detach()
    await data.close()
    throw error
  }
  ctx.effect(() => () => {
    void data.close()
    detach()
  })
  return session
}

/** Create and publish a live Session through the selected host's lifecycle. */
export async function createLiveSession(
  ctx: Context,
  id: SessionId = SessionId(randomUUID()),
  options: LiveSessionFixtureOptions = {},
): Promise<Session> {
  if (typeof buildSessionHeader !== 'function') {
    const store = ctx.sessions as unknown as {
      create(id: SessionId, options: LiveSessionFixtureOptions): Session
    }
    return store.create(id, options)
  }
  return createArrayLiveSession(ctx, id, options)
}
