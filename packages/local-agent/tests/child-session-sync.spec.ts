import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { pathToFileURL } from 'node:url'

const harness = process.env.DSH_HARNESS ?? join(process.env.HOME ?? '', 'code', 'deepseek-harness')
const [{ HistoryController }, { WebController }] = await Promise.all([
  import(pathToFileURL(join(harness, 'packages/api/session-controller/src/history/controller.ts')).href),
  import(pathToFileURL(join(harness, 'packages/api/session-controller/src/web/controller.ts')).href),
])
import { Context } from '@deepseek-ai/cordis'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import { SESSION_FORMAT_VERSION, SessionId } from '@deepseek-ai/dsh-session'
import * as localAgent from '@khorsheed/dsh-local-agent'
import { LOCAL_AGENT_SERVICE } from '@khorsheed/dsh-local-agent'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { createSession } from '../../../build/session-test.ts'
import { createLiveSession } from '../../build/session-test.ts'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'


/**
 * A handle-based sessionPersistence fake (the host 0.1.5 API) with REAL
 * write-ownership enforcement: a second `open(id, 'write')` while another
 * write handle for the same id is open rejects SessionAlreadyOwnedError, the
 * collision the registry's handle cache exists to prevent.
 */
function fakePersistence(options: { beforeFlush?: () => Promise<void>; beforeClose?: () => Promise<void>; onClose?: () => void } = {}): {
  /** Stored events per session id. */
  stored: Map<string, unknown[]>
  /** Every accepted append batch, in order. */
  appended: unknown[][]
  /** Ids whose handle was flushed. */
  flushed: string[]
  /** Ids passed to create. */
  created: string[]
  /** Ids passed to open. */
  opened: string[]
  /** Make every subsequent append reject with this error (null clears). */
  failAppendWith: { current: Error | null }
  stat(id: string): Promise<{ eventCount: number } | undefined>
  create(header: { id: string }): Promise<unknown>
  open(id: string, access: string): Promise<unknown>
} {
  const stored = new Map<string, unknown[]>()
  const appended: unknown[][] = []
  const flushed: string[] = []
  const created: string[] = []
  const opened: string[] = []
  const failAppendWith = { current: null as Error | null }
  /** Open WRITE handle count per id (the ownership ledger). */
  const writeHandles = new Map<string, number>()
  const makeHandle = (id: string, header: unknown, own: boolean) => ({
    id,
    header,
    inheritedEventCount: 0,
    access: 'write',
    read: async (offset = 0) => ({ events: (stored.get(id) ?? []).slice(offset), eventState: 'detached' }),
    append: async (events: readonly unknown[]) => {
      if (failAppendWith.current !== null) throw failAppendWith.current
      stored.set(id, [...(stored.get(id) ?? []), ...events])
      appended.push([...events])
    },
    flush: async () => { await options.beforeFlush?.(); flushed.push(id) },
    close: async () => {
      await options.beforeClose?.()
      options.onClose?.()
      if (!own) return
      const count = (writeHandles.get(id) ?? 1) - 1
      if (count <= 0) writeHandles.delete(id)
      else writeHandles.set(id, count)
    },
  })
  return {
    stored,
    appended,
    flushed,
    created,
    opened,
    failAppendWith,
    stat: async (id) => stored.has(id) ? { eventCount: stored.get(id)!.length } : undefined,
    create: async (header: { id: string }) => {
      created.push(header.id)
      stored.set(header.id, [])
      writeHandles.set(header.id, 1)
      return makeHandle(header.id, header, true)
    },
    open: async (id: string, access: string) => {
      opened.push(id)
      if (access === 'write') {
        if ((writeHandles.get(id) ?? 0) > 0) {
          const error = new Error(`session ${id} already has a write handle`)
          error.name = 'SessionAlreadyOwnedError'
          throw error
        }
        writeHandles.set(id, 1)
      }
      return makeHandle(id, { id, version: SESSION_FORMAT_VERSION, createdAt: 1, isSeeded: false, cwd: '/home/user/project' }, access === 'write')
    },
  }
}

interface Mounted {
  ctx: Context
  registry: localAgent.LocalAgentRegistry
  warns: string[]
  dispose(): Promise<void>
}

/** Mount the registry stack over a fake persistence and a capturing logger. */
async function mount(persistence: ReturnType<typeof fakePersistence>): Promise<Mounted> {
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(CommandRuntime)
  const warns: string[] = []
  ctx.logger.exporter({
    // cordis thresholds default to INFO (1); WARN is level 2 in its enum.
    levels: { default: 3 },
    export(message) {
      if (message.type === 'warn') warns.push(message.args.map(String).join(' '))
    },
  })
  ctx.provide('sessionPersistence', persistence as never)
  const fiber = ctx.plugin(localAgent, { homesRoot: mkdtempSync(join(tmpdir(), 'sync-homes-')) })
  await fiber.await()
  return { ctx, registry: ctx.get(LOCAL_AGENT_SERVICE) as localAgent.LocalAgentRegistry, warns, dispose: () => fiber.dispose() }
}

describe('LocalAgentRegistry.syncChildSession', () => {
  it('persists a live child session’s events through the cached write handle, creating the stored session', async () => {
    const persistence = fakePersistence()
    const { ctx, registry } = await mount(persistence)
    const child = (await createLiveSession(ctx, SessionId('child-1')))
    child.append('subagent/descriptor', { version: 2, mode: 'one-shot', provider: 'fake', label: 'fake' })
    child.append('turn/start', { turn: 1 })

    await registry.syncChildSession(child)

    // The stored session was created from the live session's header, the full
    // snapshot landed as one suffix append, and the durability barrier ran.
    expect(persistence.created).toEqual(['child-1'])
    expect(persistence.opened).toEqual([])
    expect(persistence.appended).toEqual([child.snapshotEvents()])
    expect(persistence.flushed).toEqual(['child-1'])
    expect(persistence.stored.get('child-1')).toHaveLength(child.snapshotEvents().length)
  })

  it('is idempotent: a repeat sync with no new events appends nothing', async () => {
    const persistence = fakePersistence()
    const { ctx, registry } = await mount(persistence)
    const child = (await createLiveSession(ctx, SessionId('child-1')))
    child.append('turn/start', { turn: 1 })

    await registry.syncChildSession(child)
    await registry.syncChildSession(child)

    expect(persistence.appended).toHaveLength(1)
    // The flush barrier still ran on the repeat (an empty sync is a valid one).
    expect(persistence.flushed).toEqual(['child-1', 'child-1'])

    // A new event lands as exactly the delta on the next sync, through the
    // SAME cached handle (no second open/create).
    child.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    await registry.syncChildSession(child)
    expect(persistence.appended).toHaveLength(2)
    expect(persistence.appended[1]).toHaveLength(1)
    expect(persistence.stored.get('child-1')).toHaveLength(child.snapshotEvents().length)
  })

  it('waits for an in-flight sync before detaching and closing its write handle on dispose', async () => {
    const events: string[] = []
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const persistence = fakePersistence({
      beforeFlush: async () => { events.push('flush:start'); await gate; events.push('flush:end') },
      onClose: () => { events.push('close') },
    })
    const cold = createSession(SessionId('child-1'))
    cold.append('turn/start', { turn: 1 })
    cold.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    persistence.stored.set('child-1', [...cold.snapshotEvents()])
    const { ctx, registry, dispose } = await mount(persistence)
    await registry.ensureChildLive('child-1')
    const child = ctx.sessions.get(SessionId('child-1'))!
    child.append('turn/start', { turn: 2 })
    const syncing = registry.syncChildSession(child)
    await vi.waitFor(() => expect(events).toContain('flush:start'))

    const disposal = dispose()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(events).not.toContain('close')
    expect(ctx.sessions.get(SessionId('child-1'))).toBe(child)
    release()
    await Promise.all([syncing, disposal])

    expect(events).toEqual(['flush:start', 'flush:end', 'close'])
    expect(ctx.sessions.get(SessionId('child-1'))).toBeUndefined()
    expect(persistence.stored.get('child-1')).toHaveLength(child.snapshotEvents().length)
  })

  it('serializes reacquisition after the previous write handle finishes closing', async () => {
    let finishClose!: () => void
    const closing = new Promise<void>((resolve) => { finishClose = resolve })
    const persistence = fakePersistence({ beforeClose: () => closing })
    const { registry } = await mount(persistence)
    const internal = registry as unknown as {
      childWriteHandles: Map<string, Promise<unknown>>
      childWriteHandleReleases: Map<string, Promise<void>>
      releaseChildWriteHandle(childSessionId: string): Promise<void>
      acquireChildWriteHandle(childSessionId: string): Promise<unknown>
    }
    const initial = await persistence.open('member-r', 'write')
    internal.childWriteHandles.set('member-r', Promise.resolve(initial))

    const releasing = internal.releaseChildWriteHandle('member-r')
    const acquiring = internal.acquireChildWriteHandle('member-r')
    expect(internal.acquireChildWriteHandle('member-r')).toBe(acquiring)
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(persistence.opened).toEqual(['member-r'])

    finishClose()
    await Promise.all([releasing, acquiring])
    expect(persistence.opened).toEqual(['member-r', 'member-r'])
    expect(internal.childWriteHandleReleases.size).toBe(0)
  })

  it('shares the write-handle cache with the reattach recipe — reattach then sync never double-opens', async () => {
    const persistence = fakePersistence()
    const { ctx, registry, warns } = await mount(persistence)
    // A host restart evicted the child from the live store; the public
    // reattach entry (the facade resume's recipe) restores it.
    await registry.ensureChildLive('child-1')
    const live = ctx.sessions.get(SessionId('child-1'))
    expect(live).toBeDefined()
    expect(persistence.opened).toEqual(['child-1'])

    // The sync reuses the reattach's cached handle: with real ownership
    // enforcement a second open would reject SessionAlreadyOwnedError (and
    // downgrade to a warn with nothing appended).
    live!.append('turn/start', { turn: 1 })
    await registry.syncChildSession(live!)

    expect(persistence.opened).toEqual(['child-1'])
    expect(warns).toEqual([])
    expect(persistence.appended.length).toBeGreaterThan(0)
    expect(persistence.stored.get('child-1')).toHaveLength(live!.snapshotEvents().length)
  })

  it('closes a turn a restart interrupted before the member runs again', async () => {
    // The in-the-wild shape: the host restarted mid-round, so the stored log
    // ends inside turn 1; the next round's turn/start must not follow it.
    const persistence = fakePersistence()
    const cold = createSession(SessionId('child-1'))
    cold.append('turn/start', { turn: 1 })
    cold.append('step/start', { turn: 1, step: 1 })
    persistence.stored.set('child-1', [...cold.snapshotEvents()])
    const { ctx, registry } = await mount(persistence)
    await registry.ensureChildLive('child-1')
    const live = ctx.sessions.get(SessionId('child-1'))!
    const tail = live.snapshotEvents().map(event => event.type)
    expect(tail.slice(0, 4)).toEqual(['turn/start', 'step/start', 'step/end', 'turn/end'])
    expect(live.snapshotEvents()[3]!.data).toMatchObject({ turn: 1, reason: { kind: 'interrupted' } })
    // The closers are durable: the stored log is balanced before the next round.
    expect(persistence.stored.get('child-1')!.map(event => event.type).slice(0, 4)).toEqual(['turn/start', 'step/start', 'step/end', 'turn/end'])
    expect(persistence.stored.get('child-1')).toHaveLength(live.snapshotEvents().length)
  })

  it('keeps an already-open official history follower contiguous across cold member restoration', async () => {
    const persistence = fakePersistence()
    const cold = createSession(SessionId('child-1'))
    cold.append('turn/start', { turn: 1 })
    cold.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    const events = cold.snapshotEvents()
    persistence.stored.set('child-1', [...events])
    const { ctx, registry } = await mount(persistence)
    ctx.provide('sessionQuery', { observeSession: async () => ({
      events, cursor: events.at(-1)!.seq, source: 'stored',
      header: { ...cold.header, cwd: '/home/user/project' },
      inheritedEventCount: 0,
      projections: { asOfSeq: events.at(-1)!.seq, values: {} },
      [Symbol.dispose]() {},
    }) } as never)
    const history = new WebController(ctx, new HistoryController(ctx), () => { throw new Error('must not activate a host agent') })
    const abort = new AbortController()
    const stream = history.follow({ address: { kind: 'session', sessionId: cold.id } }, abort.signal)[Symbol.asyncIterator]()
    try {
      expect((await stream.next()).value?.type).toBe('snapshot')
      await registry.ensureChildLive('child-1')
      const live = ctx.sessions.get(cold.id)!
      live.append('turn/start', { turn: 2 })
      live.append('turn/end', { turn: 2, reason: { kind: 'completed' } })
      const suffix = live.snapshotEvents().slice(events.length)
      expect(suffix[0]?.type).toBe('session/end-seed')
      // The real controller throws "skipped seq" without the creation edge.
      for (const event of suffix) {
        const frame = (await stream.next()).value
        expect(frame).toMatchObject({ type: 'event', event: { seq: event.seq, type: event.type } })
      }
      await registry.ensureChildLive('child-1')
      live.append('turn/start', { turn: 3 })
      expect((await stream.next()).value).toMatchObject({ type: 'event', event: { seq: live.snapshotEvents().at(-1)!.seq } })
    } finally {
      abort.abort()
      await stream.return?.()
    }
  })

  it('rolls back a rejected restore announcement and allows a clean retry', async () => {
    const persistence = fakePersistence()
    const { ctx, registry } = await mount(persistence)
    const dispose = ctx.on('session/created', () => { throw new Error('announcement rejected') })
    await expect(registry.ensureChildLive('child-1')).rejects.toThrow('announcement rejected')
    expect(ctx.sessions.get(SessionId('child-1'))).toBeUndefined()
    dispose()
    await expect(registry.ensureChildLive('child-1')).resolves.toBeUndefined()
    expect(ctx.sessions.get(SessionId('child-1'))).toBeDefined()
  })

  it('downgrades a sync failure to a warn, never throws, and keeps the handle for the next sync', async () => {
    const persistence = fakePersistence()
    const { ctx, registry, warns } = await mount(persistence)
    const child = (await createLiveSession(ctx, SessionId('child-1')))
    child.append('turn/start', { turn: 1 })

    persistence.failAppendWith.current = new Error('disk full')
    await expect(registry.syncChildSession(child)).resolves.toBeUndefined()
    expect(warns).toHaveLength(1)
    expect(warns[0]).toContain('disk full')
    expect(persistence.stored.get('child-1')).toHaveLength(0)

    // The cached handle survived the failure: once the backend recovers the
    // next sync lands the whole missing suffix without re-acquiring.
    persistence.failAppendWith.current = null
    await registry.syncChildSession(child)
    expect(persistence.created).toEqual(['child-1'])
    expect(persistence.stored.get('child-1')).toHaveLength(child.snapshotEvents().length)
  })
})

describe('persistChildSession', () => {
  it('delegates a live session to the core’s syncChildSession', async () => {
    const persistence = fakePersistence()
    const { ctx, registry } = await mount(persistence)
    const child = (await createLiveSession(ctx, SessionId('child-1')))
    child.append('turn/start', { turn: 1 })
    let synced: string | undefined
    const original = registry.syncChildSession.bind(registry)
    registry.syncChildSession = async (session) => {
      synced = String(session.id)
      await original(session)
    }

    await localAgent.persistChildSession(ctx, child)

    expect(synced).toBe('child-1')
    expect(persistence.stored.get('child-1')).toHaveLength(child.snapshotEvents().length)
  })

  it('persists a standalone session through the one-shot handle flow', async () => {
    const persistence = fakePersistence()
    const { ctx } = await mount(persistence)
    // NOT entered into the live store: the standalone (test/ad-hoc) path.
    const child = createSession(SessionId('child-detached'))
    child.append('turn/start', { turn: 1 })

    await localAgent.persistChildSession(ctx, child)

    expect(persistence.created).toEqual(['child-detached'])
    expect(persistence.stored.get('child-detached')).toHaveLength(child.snapshotEvents().length)
    // The one-shot flow closes its own handle: write ownership is free again,
    // and the repeat is a stored-prefix no-op.
    await localAgent.persistChildSession(ctx, child)
    expect(persistence.appended).toHaveLength(1)
  })
})


describe('linked-plugin stream vocabulary', () => {
  it('does not depend on a private source event catalog', async () => {
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    await ctx.plugin(PersistedSessionDataService)
    await ctx.plugin(CommandRuntime)
    ctx.provide('loader', { import: async () => { throw new Error('private source catalogs are not a public capability') } } as never)
    const fiber = await ctx.plugin(localAgent, { homesRoot: mkdtempSync(join(tmpdir(), 'stream-catalog-')) })
    try { expect(ctx.get(LOCAL_AGENT_SERVICE)).toBeDefined() }
    finally { await fiber.dispose() }
  })
})
