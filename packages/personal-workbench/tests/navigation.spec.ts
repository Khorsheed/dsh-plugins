import { expect, it, vi } from 'vitest'
import { Registry, type Workbench, type Project } from '../src/client/registry.ts'
import { Navigation, type Host } from '../src/client/navigation.ts'

const provider: Workbench = {
  id: 'drawing', owner: 'artist', kind: 'canvas', title: () => 'Drawing', list: async () => [],
}
const project: Project = { id: 'sketch', sessionId: 's1', title: 'Sketch', actions: [] }

function fixture() {
  const warn = vi.fn()
  const registry = new Registry(warn)
  const unload = registry.register(provider)
  const leaving = new AbortController()
  const go = vi.fn()
  const host: Host = {
    visible: () => true,
    inPicker: () => true,
    beginNavigation: () => leaving.signal,
    openSession: vi.fn(),
    mounted: () => project.sessionId,
    registered: () => true,
    active: () => provider.kind,
    fullscreen: vi.fn(),
    revealChat: vi.fn(),
    returnToPicker: vi.fn(),
    nextFrame: vi.fn(async () => {}),
  }
  const navigator = new Navigation(registry, host)
  const open = (prepare: () => Promise<(() => void) | null> = async () => go) =>
    navigator.open(provider, project, { label: 'Open', prepare }, true)
  return { host, warn, registry, go, unload, open, leaving, navigator }
}

it('opens an existing main chat without touching a project tab and cancels a pending switch', async () => {
  const { host, open, navigator, go } = fixture()
  const slow = Promise.withResolvers<() => void>()
  const first = open(() => slow.promise)
  expect(await navigator.chat('s1')).toBe('ok')
  slow.resolve(go)
  expect(await first).toBe('cancelled')
  expect(go).not.toHaveBeenCalled()
  expect(host.openSession).toHaveBeenCalledExactlyOnceWith('s1')
  expect(host.revealChat).toHaveBeenCalledOnce()
  host.visible = () => false
  expect(await navigator.chat('s1')).toBe('unavailable')
  expect(host.openSession).toHaveBeenCalledOnce()
})

it('refreshes the exact project binding before a chat jump and respects a later navigation', async () => {
  const { host, navigator, registry, leaving } = fixture()
  const item = { ...project, objectId: 'p', actions: [{ label: 'Open', prepare: vi.fn() }] }
  const list = vi.fn<Workbench['list']>().mockResolvedValue([item])
  const entry = { ...provider, id: 'photos', list }
  const remove = registry.register(entry)
  const jump = () => navigator.chat(item.sessionId, { provider: entry, project: item })
  list.mockResolvedValueOnce([{ ...item, objectId: 'other' }])
  expect(await jump()).toBe('unavailable')
  list.mockResolvedValueOnce([{ ...item, sessionId: 'different' }])
  expect(await jump()).toBe('unavailable')
  expect(host.openSession).not.toHaveBeenCalled()
  expect(await jump()).toBe('ok')
  expect(item.actions[0].prepare).not.toHaveBeenCalled()
  expect(host.revealChat).toHaveBeenCalledOnce()
  const superseded = jump()
  leaving.abort()
  expect(await superseded).toBe('cancelled')
  remove()
  expect(await jump()).toBe('unavailable')
  expect(host.openSession).toHaveBeenCalledOnce()
})

it('does not collapse a different conversation after the user moved on', async () => {
  const { host, navigator } = fixture()
  host.mounted = () => 's2'
  expect(await navigator.chat('s1')).toBe('cancelled')
  expect(host.revealChat).not.toHaveBeenCalled()
})

it('rejects duplicate ids without giving the second owner a disposer for the first', () => {
  const { warn, registry, unload } = fixture()
  const listener = vi.fn()
  const off = registry.subscribe(listener)
  registry.register({ ...provider, owner: 'other' })()
  expect(warn).toHaveBeenCalledOnce()
  expect(registry.snapshot()).toEqual([provider])
  unload()
  unload()
  expect(registry.snapshot()).toEqual([])
  off()
  registry.register(provider)
  expect(listener).toHaveBeenCalledOnce()
})

it('waits for the registered type and dispatches exactly once', async () => {
  const { host, open, go } = fixture()
  host.registered = vi.fn().mockReturnValueOnce(false).mockReturnValue(true)
  expect(await open()).toBe('ok')
  expect(host.openSession).toHaveBeenCalledWith('s1')
  expect(host.nextFrame).toHaveBeenCalledTimes(2)
  expect(go).toHaveBeenCalledOnce()
  expect(host.fullscreen).toHaveBeenCalledOnce()
})

it('discards an old binding read after another click', async () => {
  const { host, open } = fixture()
  const slow = Promise.withResolvers<() => void>()
  const obsolete = vi.fn()
  const first = open(() => slow.promise)
  expect(await open()).toBe('ok')
  slow.resolve(obsolete)
  expect(await first).toBe('cancelled')
  expect(obsolete).not.toHaveBeenCalled()
  expect(host.openSession).toHaveBeenCalledOnce()
})

it('never switches after leaving the picker, even on an immediate return', async () => {
  const { leaving, host, open } = fixture()
  const result = open()
  leaving.abort()
  expect(await result).toBe('cancelled')
  expect(host.openSession).not.toHaveBeenCalled()
})

it('does not navigate a refused, removed or archived project', async () => {
  const { host, open, unload } = fixture()
  expect(await open(async () => null)).toBe('unavailable')
  host.visible = () => false
  expect(await open()).toBe('unavailable')
  host.visible = () => true
  const pending = open()
  unload()
  expect(await pending).toBe('unavailable')
  expect(host.openSession).not.toHaveBeenCalled()
})

it('never fullscreen the previous tab or steal focus from a later session', async () => {
  const { host, open, go } = fixture()
  host.active = () => 'different'
  expect(await open()).toBe('unavailable')
  expect(host.returnToPicker).toHaveBeenCalledOnce()
  host.mounted = () => 'another'
  expect(await open()).toBe('cancelled')
  expect(host.returnToPicker).toHaveBeenCalledOnce()
  expect(go).toHaveBeenCalledOnce()
  expect(host.fullscreen).not.toHaveBeenCalled()
})
