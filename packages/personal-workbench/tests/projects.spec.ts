import { afterEach, expect, it, vi } from 'vitest'
import { groupProjects, preferred, projectKey, readShortcut, rememberProject, rememberSession } from '../src/client/projects.ts'
import type { Workbench } from '../src/client/registry.ts'

const provider: Workbench = { owner: 'sample', id: 'track', kind: 'sheet', title: () => 'Track', list: async () => [] }
const a = { title: 'Same', id: 'a', objectId: 'object', sessionId: 'one', actions: [] }
const b = { ...a, id: 'b', sessionId: 'two' }
const c = { ...a, id: 'c', objectId: 'other' }
afterEach(() => vi.unstubAllGlobals())

it('keeps the last project independent of its title and linked conversation', () => {
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: storage.get.bind(storage), setItem: storage.set.bind(storage), removeItem: storage.delete.bind(storage),
  })
  rememberProject(provider, a)
  rememberSession(provider, b)
  expect(readShortcut()).toBe(projectKey(provider, { ...a, title: 'Renamed' }))
  expect(readShortcut()).not.toBe(projectKey(provider, b))
  expect(readShortcut()).not.toContain(a.title)
  expect(preferred(provider, [a, b])).toEqual(b)
})

it('tolerates unavailable shortcut storage', () => {
  vi.stubGlobal('localStorage', null)
  rememberProject(provider, b)
  expect(readShortcut()).toBe('')
})

it('groups by object, keeps same-title projects apart and deduplicates bindings', () => {
  expect(groupProjects([a, b, b, c]).map(group => group.rows)).toEqual([[a, b], [c]])
})

it('does not use a previous session after it disappears, across providers or across projects', () => {
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: storage.get.bind(storage), setItem: storage.set.bind(storage) })
  rememberSession(provider, b)
  expect(preferred(provider, [a, b])).toBe(b)
  expect(preferred({ ...provider, owner: 'other' }, [a, b])).toBe(a)
  expect(preferred(provider, [c, { ...b, objectId: 'other' }])).toBe(c)
  expect(preferred(provider, [a])).toBe(a)
})

it('still offers live conversations without browser storage', () => {
  vi.stubGlobal('localStorage', null)
  rememberSession(provider, b)
  expect(preferred(provider, [a, b])).toBe(a)
})
