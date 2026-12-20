import { expect, it, vi } from 'vitest'
import { bindings, registerUtilities } from '../src/client/utilities.ts'
import { Registry, type Workbench, type Project } from '../src/client/registry.ts'
import { resolveProject } from '../src/client/project.ts'
import { destination, offerWorkbench, projectRows } from '@khorsheed/dsh-client-ui-panel-kit/src/client/workbench.ts'

const signal = new AbortController().signal

it('keeps collaboration out of mode catalogs, probes only requested rooms and excludes the personal chat', async () => {
  const registry = new Registry(vi.fn())
  const isRoom = vi.fn(async () => ({ ok: true, value: true }))
  const openHostSettings = vi.fn()
  const services: Record<string, unknown> = { 'remote.room': { isRoom }, collaborationUi: { openHostSettings } }
  const releases: (() => void)[] = []
  const ctx = {
    sessions: { list: { getSnapshot: () => ({ byId: { owner: { projectionValues: { agentPreset: 'dsh-personal' } } } }) } },
    get: (key: string) => services[key],
    inject(keys: string[], run: (scope: unknown) => void) { if (keys.every(key => services[key])) run(ctx) },
    effect: (factory: () => () => void) => releases.push(factory()),
  }
  registerUtilities(ctx as never, registry, key => key)
  const [room, devices] = registry.snapshot()
  expect(registry.snapshot().every(e => e.utility)).toBe(true)
  expect(isRoom).not.toHaveBeenCalled()
  const rows = await room!.list(['owner', 'team'], signal)
  expect(rows.map(row => row.sessionId)).toEqual(['team'])
  expect(isRoom).toHaveBeenCalledOnce()
  expect(await rows[0]!.actions[0]!.prepare(signal)).toEqual({ view: 'team' })
  expect(devices!.launch!()).toBe(true)
  expect(openHostSettings).toHaveBeenCalledOnce()
  releases.forEach(stop => stop())
  expect(registry.snapshot()).toEqual([])
})

it('stops scheduling older bindings when the user changes mode', async () => {
  const controller = new AbortController()
  const read = vi.fn(async () => { controller.abort() })
  await expect(bindings(Array(40).fill('s'), controller.signal, read)).rejects.toThrow()
  expect(read).toHaveBeenCalledOnce()
})

function fixture() {
  let sessions: string[] = []
  const bind = vi.fn(async (id: string) => { sessions.push(id) })
  const item = () => projectRows('item', sessions, {
    title: 'Title', actions: [destination('Open', { doc: 2 })], bind,
  })[0]!
  const provider: Workbench = {
    id: 'custom', owner: 'provider', kind: 'my-docs', preset: 'author', factory: 'custom.panel',
    title: () => 'Community', list: vi.fn(async () => [item()]),
  }
  const host = {
    valid: () => true, ids: () => sessions, refresh: async () => {},
    create: vi.fn(async (_mode: string, unbound: Project) => { await unbound.bind!('new'); return 'new' }),
  }
  return { host, provider, item, bind, detach: () => { sessions = [] } }
}

it('lets a community mode supply items before any session exists and allocates on first open only', async () => {
  const { provider, host, item, bind } = fixture()
  const card = item()
  expect(card.sessionId).toBe('')
  const open = () => resolveProject(host, provider, card, card.actions[0]!, signal)
  expect(await open()).toMatchObject({ project: { sessionId: 'new' }, params: { doc: 2 }, factory: 'custom.panel' })
  expect((await open()).project.sessionId).toBe('new')
  expect(host.create).toHaveBeenCalledOnce()
  expect(bind).toHaveBeenCalledOnce()
})

it('rejects stale bindings and does not silently replace a user-selected session', async () => {
  const { provider, host, item, detach, bind } = fixture()
  await bind('chosen')
  const card = item()
  detach()
  await expect(resolveProject(host, provider, card, card.actions[0]!, signal)).rejects.toThrow()
  expect(host.create).not.toHaveBeenCalled()
})

it('does not allocate or bind if the catalog disappears mid-request', async () => {
  const { provider, host, item } = fixture()
  const card = item()
  host.refresh = async () => { host.valid = () => false }
  await expect(resolveProject(host, provider, card, card.actions[0]!, signal)).rejects.toThrow()
  expect(host.create).not.toHaveBeenCalled()
})

it('ties an optional factory and its mode to the same registration lifetime', () => {
  const { provider } = fixture()
  const dispose = vi.fn()
  const registry = new Registry(vi.fn())
  const releases: (() => void)[] = []
  const ctx = {
    slots: { registerFactory: vi.fn(() => dispose) },
    get: () => registry,
    inject: (_keys: string[], run: (scope: unknown) => void) => run(ctx),
    effect: (factory: () => () => void) => releases.push(factory()),
  }
  offerWorkbench(ctx, provider, { options: { locale: 'docs' }, component: 'Body' })
  expect(ctx.slots.registerFactory).toHaveBeenCalledWith({ name: 'custom.panel', scope: 'session', locale: 'docs' }, 'Body')
  expect(registry.snapshot()).toHaveLength(1)
  releases.reverse().forEach(stop => stop())
  expect(dispose).toHaveBeenCalledOnce()
  expect(registry.snapshot()).toEqual([])
})
