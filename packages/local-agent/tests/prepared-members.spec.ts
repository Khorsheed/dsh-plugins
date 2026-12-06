import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Commands from '@deepseek-ai/dsh-commands'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { SessionEvent, SessionHeader } from '@deepseek-ai/dsh-session'
import type { SubagentStartRequest } from '@deepseek-ai/dsh-subagent'
import { delegationEnv, LocalAgentRegistry, type LocalAgentPreparation } from '../src/index.ts'
import { PreparedMembers } from '../src/prepared-members.ts'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { createLiveSession } from '../../build/session-test.ts'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'


type StoredSessions = Map<string, { header: SessionHeader; events: SessionEvent[] }>

async function mount(previous?: { root: string; stored: StoredSessions }) {
  const ctx = new Context()
  await ctx.plugin(Commands)
  await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionDataService)
  const root = previous?.root ?? mkdtempSync(join(tmpdir(), 'prepared-members-'))
  const parent = (await createLiveSession(ctx, SessionId('parent'), { meta: { cwd: root } }))
  ctx.provide('agents', { get: (id: string) => id === 'parent' ? { session: parent } : undefined } as never)
  let authenticated = true
  let flushFailure = false
  const stored: StoredSessions = previous?.stored ?? new Map()
  const handle = (id: string) => ({
    header: stored.get(id)!.header, inheritedEventCount: 0,
    read: async () => ({ events: [...stored.get(id)!.events], eventState: 'detached' }),
    append: async (events: SessionEvent[]) => { stored.get(id)!.events.push(...events) },
    flush: async () => { if (flushFailure) throw new Error('disk unavailable') }, close: async () => {},
  })
  ctx.provide('sessionPersistence', {
    stat: async (id: string) => stored.get(id)?.header,
    create: async (header: SessionHeader) => { stored.set(header.id, { header, events: [] }); return handle(header.id) },
    open: async (id: string) => handle(id),
  } as never)
  const registry = new LocalAgentRegistry(ctx, root, 10)
  ctx.provide('localAgent', registry)
  // The env layer each provider-side spawn would build (prepare, round start).
  const spawnEnvs: Array<{ at: 'prepare' | 'round'; env: NodeJS.ProcessEnv }> = []
  const nativePrepare = vi.fn(async (_request: LocalAgentPreparation) => {
    await Promise.resolve()
    spawnEnvs.push({ at: 'prepare', env: delegationEnv({}) })
  })
  const starts = vi.fn(async (spec: SubagentActivationSpec) => {
    const request: SubagentStartRequest = {
      ...spec.request,
      ...spec.label === '' ? {} : { label: spec.label },
      signal: spec.signal,
    }
    const intent = registry.takeDelegationIntent(request.parent.session.id, 'fake-cli')
    if (intent?.kind !== 'fresh' || intent.preparedMemberId === undefined) throw new Error('missing prepared identity')
    const binding = registry.memberBinding(intent.preparedMemberId)!
    return registry.withMemberConfigurationRound(binding, async () => {
      spawnEnvs.push({ at: 'round', env: delegationEnv({ FAKE_HOME: '/scoped' }) })
      const run = {
        id: SessionId(intent.preparedMemberId!),
        result: Promise.resolve({ output: [], stopReason: 'completed' as const }), dispose: async () => {},
      }
      // The 0.2.1 activation boundary: the facade reads result/dispose off the
      // activation; the childId here is the prepared session's, unused by it.
      return { childId: run.id, result: run.result, dispose: () => run.dispose() }
    })
  })
  ctx.provide('subagents', { getProvider: () => ({ name: 'fake-cli' }), startActivation: starts } as never)
  registry.register({ name: 'fake', displayName: 'Fake', homeEnvVar: 'FAKE_HOME', delegationProvider: 'fake-cli',
    records: { listSessions: async () => [] }, isAuthenticated: async () => authenticated, prepareMember: nativePrepare,
    modelBroker: {
      modelInfo: () => ({ choices: [], switchable: true }),
      configurationAdapter: binding => {
        const resolve = async (selection: { model: { mode: string; value?: string } }) => ({ model: selection.model.value ?? binding.model ?? 'default-model' })
        return { validate: async () => {}, prepare: resolve, apply: resolve,
          reconcile: async state => ({ active: false, matches: 'current', resolved: await resolve(state.current.selection) }) }
      },
    },
  })
  return { ctx, root, registry, nativePrepare, starts, stored, spawnEnvs, unauthenticate: () => { authenticated = false }, failFlush: () => { flushFailure = true }, restoreFlush: () => { flushFailure = false } }
}

describe('native member preparation', () => {
  it('creates a durable configurable identity without a paid prompt and consumes it once on real input', async () => {
    const m = await mount()
    const id = await m.registry.prepareMember('parent', 'fake-cli', 'reserved-member', { model: 'initial' })
    expect(m.starts).not.toHaveBeenCalled()
    expect(m.nativePrepare).toHaveBeenCalledOnce()
    expect(m.registry.isPreparedMember(id)).toBe(true)
    expect(m.registry.readMemberInbox(id)).toMatchObject({ memberId: id, messages: [], paused: false })
    expect(() => m.registry.readMemberInbox('unknown-child')).toThrow('no delegation')
    expect(m.stored.get(id)?.events.some(event => event.type === 'turn/start')).toBe(false)
    expect(m.registry.memberConfiguration(id).round).toBeUndefined()
    await m.registry.selectMemberConfiguration(id, 'choose-next', 0, { model: { mode: 'value', value: 'chosen' }, effort: { mode: 'inherit' } })
    const run = await (await m.registry.run({ parentSessionId: 'parent', provider: 'fake-cli', member: { childSessionId: id }, input: [{ type: 'text', text: 'real work' }] })).started
    expect(run.id).toBe(id)
    expect(m.registry.runConfiguration(run)?.resolved.model).toBe('chosen')
    expect(m.registry.isPreparedMember(id)).toBe(false)
    await expect((await m.registry.run({ parentSessionId: 'parent', provider: 'fake-cli', member: { childSessionId: id }, input: [] })).started).rejects.toThrow('unavailable')
    await m.ctx.fiber.dispose()
  })

  it('names the member (and its room) to every CLI process spawned for it', async () => {
    const m = await mount()
    const isRoom = vi.fn(async ({ sessionId }: { sessionId: string }) => sessionId === 'parent')
    m.ctx.provide('room', { isRoom } as never)
    const id = await m.registry.prepareMember('parent', 'fake-cli', 'room-member')
    await (await m.registry.run({ parentSessionId: 'parent', provider: 'fake-cli', member: { childSessionId: id }, input: [{ type: 'text', text: 'work' }] })).started
    expect(m.spawnEnvs.map(entry => entry.at)).toEqual(['prepare', 'round'])
    for (const { env } of m.spawnEnvs) {
      expect(env.DSH_LOCAL_AGENT_MEMBER).toBe(id)
      expect(env.DSH_LOCAL_AGENT_ROOM).toBe('parent')
    }
    expect(m.spawnEnvs[1]!.env.FAKE_HOME).toBe('/scoped')
    // The room marker never changes: probed once per parent.
    expect(isRoom).toHaveBeenCalledOnce()
    // Outside a member's work nothing is named.
    expect(delegationEnv({})).not.toHaveProperty('DSH_LOCAL_AGENT_MEMBER')
    await m.ctx.fiber.dispose()
  })

  it('names only the member when the parent is not a room or the room service is absent', async () => {
    const m = await mount()
    const id = await m.registry.prepareMember('parent', 'fake-cli', 'plain-member')
    expect(m.spawnEnvs[0]!.env.DSH_LOCAL_AGENT_MEMBER).toBe(id)
    expect(m.spawnEnvs[0]!.env).not.toHaveProperty('DSH_LOCAL_AGENT_ROOM')
    await m.ctx.fiber.dispose()
  })

  it('fails authentication and persistence before claiming readiness', async () => {
    const unauth = await mount()
    unauth.unauthenticate()
    await expect(unauth.registry.prepareMember('parent', 'fake-cli', 'unauth')).rejects.toThrow('not authenticated')
    expect(unauth.nativePrepare).not.toHaveBeenCalled()
    const m = await mount()
    m.failFlush()
    await expect(m.registry.prepareMember('parent', 'fake-cli', 'unflushed')).rejects.toThrow('disk unavailable')
    expect(m.registry.isPreparedMember('unflushed')).toBe(false)
    expect(m.registry.memberConfiguration('unflushed').status).toBe('failed')
    await unauth.ctx.fiber.dispose()
    await m.ctx.fiber.dispose()
  })

  it('coalesces matching preparation but rejects another owner and overlapping first starts', async () => {
    const m = await mount()
    let finish!: () => void
    m.nativePrepare.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve }))
    const first = m.registry.prepareMember('parent', 'fake-cli', 'shared')
    const same = m.registry.prepareMember('parent', 'fake-cli', 'shared')
    expect(same).toBe(first)
    await expect(m.registry.prepareMember('other-parent', 'fake-cli', 'shared')).rejects.toThrow('identity cannot change')
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
    finish()
    await first
    const run = (await m.registry.run({ parentSessionId: 'parent', provider: 'fake-cli', member: { childSessionId: 'shared' }, input: [] })).started
    await expect((await m.registry.run({ parentSessionId: 'parent', provider: 'fake-cli', member: { childSessionId: 'shared' }, input: [] })).started).rejects.toThrow('unavailable')
    await run
    expect(m.starts).toHaveBeenCalledOnce()
    await m.ctx.fiber.dispose()
  })

  it('retries failed preparation explicitly without admitting a paid turn', async () => {
    const m = await mount()
    m.failFlush()
    await expect(m.registry.prepareMember('parent', 'fake-cli', 'retry')).rejects.toThrow('disk unavailable')
    m.restoreFlush()
    await m.registry.prepareMember('parent', 'fake-cli', 'retry')
    expect(m.registry.isPreparedMember('retry')).toBe(true)
    expect(m.registry.memberConfiguration('retry').status).toBe('idle')
    expect(m.starts).not.toHaveBeenCalled()
    expect(m.nativePrepare).toHaveBeenCalledTimes(2)
    await m.ctx.fiber.dispose()
  })

  it('reattaches a ready identity after restart and preserves the consumed barrier', async () => {
    const before = await mount()
    await before.registry.prepareMember('parent', 'fake-cli', 'restart', { model: 'initial' })
    await before.registry.selectMemberConfiguration('restart', 'choose', 0, { model: { mode: 'value', value: 'chosen' }, effort: { mode: 'inherit' } })
    await before.ctx.fiber.dispose()
    const after = await mount(before)
    expect(after.registry.isPreparedMember('restart')).toBe(true)
    const run = await (await after.registry.run({ parentSessionId: 'parent', provider: 'fake-cli', member: { childSessionId: 'restart' }, input: [] })).started
    expect(run.id).toBe('restart')
    expect(after.registry.runConfiguration(run)?.resolved.model).toBe('chosen')
    await after.ctx.fiber.dispose()
    const again = await mount(after)
    await expect(again.registry.prepareMember('parent', 'fake-cli', 'restart', { model: 'initial' })).rejects.toThrow('already entered execution')
    await expect((await again.registry.run({ parentSessionId: 'parent', provider: 'fake-cli', member: { childSessionId: 'restart' }, input: [] })).started).rejects.toThrow('unavailable')
    expect(again.starts).not.toHaveBeenCalled()
    await again.ctx.fiber.dispose()
  })

  it('does not prepare an already cancelled request', async () => {
    const m = await mount()
    await expect(m.registry.prepareMember('parent', 'fake-cli', 'cancelled', { signal: AbortSignal.abort() })).rejects.toThrow()
    expect(m.nativePrepare).not.toHaveBeenCalled()
    expect(m.registry.memberBinding('cancelled')).toBeUndefined()
    await m.ctx.fiber.dispose()
  })

  it('persists binding identity, rejects corrupted storage and prohibits changing a prepared scope', async () => {
    const m = await mount()
    await m.registry.prepareMember('parent', 'fake-cli', 'member', { scope: 'isolated' })
    const directory = join(m.root, '.prepared-members')
    const store = new PreparedMembers(directory)
    expect(store.read('member')?.binding.scope).toBe('isolated')
    await expect(m.registry.prepareMember('parent', 'fake-cli', 'member')).rejects.toThrow('identity cannot change')
    writeFileSync(join(directory, createHash('sha256').update('member').digest('hex') + '.json'), JSON.stringify({ version: 1, phase: 'ready', binding: { childSessionId: 'different' } }))
    expect(() => store.read('member')).toThrow('Invalid prepared member')
    await m.ctx.fiber.dispose()
  })
})
