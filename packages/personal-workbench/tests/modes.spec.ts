import { expect, it, vi } from 'vitest'
import { bindings, registerModes } from '../src/client/modes.ts'
import { Registry } from '../src/client/registry.ts'

const signal = new AbortController().signal
const ok = <T>(value: T) => Promise.resolve({ ok: true, value })

function fixture(services: Record<string, unknown>) {
  const registry = new Registry(vi.fn())
  const byId = Object.fromEntries(['writing', 'video', 'dev', 'assets', 'personal'].flatMap(name =>
    [1, 2].map(n => [name + n, { displayTitle: name, cwd: '/src/code', projectionValues: { agentPreset: 'dsh-' + name } }])))
  const openTab = vi.fn()
  const selectPanel = vi.fn()
  const releases: (() => void)[] = []
  const ctx = {
    sessions: { list: { getSnapshot: () => ({ byId }) } },
    workspaces: { list: { getSnapshot: () => ({ items: [] }) } },
    sidebarRight: { openTab }, layout: { selectPanel }, slots: { entries: () => [{ options: { key: 'eval-lab' } }] },
    get: (key: string) => services[key],
    inject(keys: string[], run: (scope: unknown) => void) { if (keys.every(key => services[key])) run(ctx) },
    effect: (factory: () => () => void) => releases.push(factory()),
  }
  registerModes(ctx as never, registry, key => key)
  const find = (name: string) => registry.snapshot().find(e => e.id === name)!
  return { registry, find, openTab, selectPanel, ids: Object.keys(byId), dispose: () => releases.forEach(stop => stop()) }
}

it('lists live writing bindings only and revalidates before opening a novel', async () => {
  const go = vi.fn()
  const boundCanvas = vi.fn((id: string) => ok(id === 'writing1' ? 'book' : 'old'))
  const { find, ids } = fixture({
    canvasNav: { go }, 'remote.canvas': { boundCanvas, listCanvases: () => ok({ items: [
      { id: 'book', title: 'Novel', genre: 'novel', archivedAt: null }, { id: 'old', archivedAt: 'date' },
    ] }) },
  })
  const rows = await find('writing').list(ids, signal)
  expect(boundCanvas).toHaveBeenCalledTimes(2)
  expect(rows).toHaveLength(1)
  const chapters = rows[0]!.actions[1]!
  expect(chapters.label).toBe('chapters')
  const open = await chapters.prepare(signal)
  expect(go).not.toHaveBeenCalled()
  open!()
  expect(go).toHaveBeenCalledWith({ canvasId: 'book', face: 'manuscripts' }, 'writing1')
  boundCanvas.mockImplementation(() => ok('old'))
  expect(await chapters.prepare(signal)).toBeNull()
})

it('reads the video catalog once, checks bindings and opens the selected transcript', async () => {
  const row = { id: 'cut', name: 'Cut' }
  const bindingOverview = vi.fn(() => ok({ projects: [row], bound: row }))
  const bound = vi.fn(() => ok('cut'))
  const { find, openTab, ids } = fixture({ 'remote.videoStudio': { bindingOverview, bound } })
  const projects = await find('video').list(ids, signal)
  expect(projects.map(row => row.sessionId)).toEqual(['video1', 'video2'])
  expect(bindingOverview).toHaveBeenCalledOnce()
  expect(bound).toHaveBeenCalledOnce()
  const open = await projects[1]!.actions[0]!.prepare(signal)
  open!()
  expect(openTab).toHaveBeenCalledWith('video-studio', { params: { projectId: 'cut', tab: 'transcript' } })
})

it('groups workspaces, leaves finances unread and checks only requested rooms', async () => {
  const isRoom = vi.fn(() => ok(true))
  const { find, ids, registry, dispose } = fixture({
    'remote.worktrees': {}, 'remote.assetManager': {}, 'remote.room': { isRoom },
  })
  const dev = await find('dev').list(ids, signal)
  expect(dev).toHaveLength(2)
  expect(dev[0]?.objectId).toBe(dev[1]?.objectId)
  expect((await find('assets').list(ids, signal)).map(p => p.objectId)).toEqual(['ledger', 'ledger'])
  expect(isRoom).not.toHaveBeenCalled()
  const rooms = await find('room').list(['personal1', 'dev2'], signal)
  expect(rooms.map(row => row.sessionId)).toEqual(['dev2'])
  expect(isRoom).toHaveBeenCalledOnce()
  dispose()
  expect(registry.snapshot()).toEqual([])
})

it('opens deployment panels without a fake session or a model request', () => {
  const openHostSettings = vi.fn()
  const { find, selectPanel } = fixture({ 'remote.dshEval': {}, collaborationUi: { openHostSettings } })
  expect(find('eval').launch!()).toBe(true)
  expect(selectPanel).toHaveBeenCalledWith('eval-lab')
  expect(find('devices').launch!()).toBe(true)
  expect(openHostSettings).toHaveBeenCalledOnce()
})

it('stops scheduling older bindings when the user changes mode', async () => {
  const controller = new AbortController()
  const read = vi.fn(async () => { controller.abort() })
  await expect(bindings(Array(40).fill('s'), controller.signal, read)).rejects.toThrow()
  expect(read).toHaveBeenCalledOnce()
})
