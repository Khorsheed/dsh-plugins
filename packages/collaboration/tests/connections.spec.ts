import { describe, expect, it, vi } from 'vitest'
import { Connections, destinationAddress, STORAGE_KEY, type ConnectionAdapter } from '../src/client/connections.ts'

function memory(initial = '[]') {
  let value = initial
  return { getItem: () => value, setItem: (_key: string, next: string) => { value = next } }
}
const address = 'https://dev.example.test/'
const adapter = (over: Partial<ConnectionAdapter> = {}): ConnectionAdapter => ({ id: 'test', accepts: () => true, check: async () => ({ state: 'ready' }), open: () => {}, ...over })

describe('connection preferences and authorization boundaries', () => {
  it('keeps credentials out of saved destinations and rejects executable/insecure addresses', () => {
    for (const url of ['javascript:alert(1)', 'file:///etc/passwd', 'http://example.test', 'https://u:p@example.test', 'https://example.test/?token=secret', 'https://example.test/#access=secret', 'http://localhost.example.test']) expect(() => destinationAddress(url)).toThrow()
    expect(destinationAddress('http://cloud-alice.localhost:3196/native-switch/cloud/')).toContain('cloud-alice.localhost')
    expect(destinationAddress(address + '#session=abc-123')).toContain('#session=abc-123')
  })
  it('persists add/rename/remove but never persists verified access', async () => {
    const storage = memory(), store = new Connections(storage)
    store.add('Cloud', address); store.registerAdapter(adapter()); await store.check(address)
    expect(store.getSnapshot().statuses[address]?.state).toBe('ready')
    await store.rename(address, 'Team'); const restored = new Connections(storage)
    expect(restored.getSnapshot().destinations[0]?.name).toBe('Team')
    expect(restored.getSnapshot().statuses).toEqual({})
    restored.remove(address); expect(new Connections(storage).getSnapshot().destinations).toEqual([])
  })
  it('does not treat a saved URL as authentication or invent a network result', async () => {
    const store = new Connections(memory()); store.add('Cloud', address)
    expect(store.getSnapshot().statuses[address]).toBeUndefined()
    await store.check(address); expect(store.getSnapshot().statuses[address]?.state).toBe('unsupported')
    const navigate = vi.fn(); store.open(address, navigate); expect(navigate).toHaveBeenCalledWith(address)
  })
  it('does not present two paths on one origin as isolated development machines', () => {
    const store = new Connections(memory()); store.add('Cloud', address)
    expect(() => store.add('Other host?', address + 'another-share/')).toThrow()
    store.add('Separate machine', 'https://other.example.test/')
    expect(store.getSnapshot().destinations).toHaveLength(2)
  })
  it('can save an owned machine after receiving a session from the same origin', async () => {
    const store = new Connections(memory()), add = vi.fn(async () => {})
    store.setManaged({ entryId: 'entry', destinations: [{ id: 'guest', name: 'Session', address: address + '?shareId=guest', kind: 'share' }],
      add, rename: async () => {}, remove: async () => {} })
    await store.add('Cloud', address)
    expect(add).toHaveBeenCalledWith('Cloud', address)
  })
  it('does not turn failed persistence into a successful UI change', () => {
    const store = new Connections({ getItem: () => null, setItem: () => { throw Error('quota') } })
    expect(() => store.add('Cloud', address)).toThrow('quota')
    expect(store.getSnapshot().destinations).toEqual([])
  })
  it('ignores a late check after connection removal', async () => {
    let finish!: (value: { state: 'ready' }) => void
    const store = new Connections(memory()); store.add('Cloud', address)
    store.registerAdapter(adapter({ check: () => new Promise(resolve => { finish = resolve }) }))
    const check = store.check(address); store.remove(address); finish({ state: 'ready' }); await check
    expect(store.getSnapshot().statuses).toEqual({}); expect(store.getSnapshot().destinations).toEqual([])
  })
  it('keeps the newest authorization check when an older response arrives last', async () => {
    let finish!: (value: { state: 'ready' }) => void
    const store = new Connections(memory()); store.add('Cloud', address)
    const check = vi.fn().mockImplementationOnce(() => new Promise(resolve => { finish = resolve })).mockResolvedValue({ state: 'sign-in-required' })
    store.registerAdapter(adapter({ check })); const old = store.check(address); await store.check(address)
    finish({ state: 'ready' }); await old
    expect(store.getSnapshot().statuses[address]?.state).toBe('sign-in-required')
  })
  it('keeps adapter identities ephemeral and invalidates their checks on unload', async () => {
    const storage = memory(), store = new Connections(storage)
    const remove = store.registerAdapter(adapter({ destinations: [{ id: 'cloud', name: 'Cloud', address }] }))
    await store.check('cloud'); expect(storage.getItem(STORAGE_KEY)).toBe('[]')
    remove(); expect(store.getSnapshot().destinations).toEqual([]); expect(store.getSnapshot().statuses).toEqual({})
  })
  it('degrades corrupt or unsafe stored data without breaking native UI', () => {
    expect(new Connections(memory('bad json')).getSnapshot().destinations).toEqual([])
    const store = new Connections(memory(JSON.stringify([{ name: 'unsafe', address: 'https://dev.example.test/?token=secret' }, { name: 'good', address }])))
    expect(store.getSnapshot().destinations.map(d => d.name)).toEqual(['good'])
  })
  it('renames entry-owned hosts through their adapter without copying names to browser storage', async () => {
    const storage = memory(), store = new Connections(storage), rename = vi.fn().mockResolvedValue(undefined)
    const supplied = adapter({ destinations: [{ id: 'self', name: 'This host', address }], rename })
    store.registerAdapter(supplied)
    expect(store.canRename('self')).toBe(true)
    await store.rename('self', 'My entry')
    await store.rename('self', 'Team entry')
    expect(rename).toHaveBeenCalledTimes(2)
    expect(store.getSnapshot().destinations[0]?.name).toBe('Team entry')
    expect(supplied.destinations?.[0]?.name).toBe('This host')
    expect(storage.getItem(STORAGE_KEY)).toBe('[]')
  })
  it('keeps the old name when the entry refuses a rename', async () => {
    const store = new Connections(memory())
    store.registerAdapter(adapter({ destinations: [{ id: 'self', name: 'Entry', address }], rename: async () => { throw Error('offline') } }))
    await expect(store.rename('self', 'New')).rejects.toThrow('offline')
    expect(store.getSnapshot().destinations[0]?.name).toBe('Entry')
  })
  it('does not restore a removed adapter when its rename finishes late', async () => {
    let finish!: () => void
    const store = new Connections(memory())
    const remove = store.registerAdapter(adapter({ destinations: [{ id: 'self', name: 'Entry', address }], rename: () => new Promise(resolve => { finish = resolve }) }))
    const pending = store.rename('self', 'Late'); remove()
    store.registerAdapter(adapter({ destinations: [{ id: 'self', name: 'Replacement', address }] }))
    finish(); await pending
    expect(store.getSnapshot().destinations[0]?.name).toBe('Replacement')
    expect(store.canRename('self')).toBe(false)
  })
  it('delegates managed writes and prevents adding the entry again without using browser storage', async () => {
    const storage = memory(), store = new Connections(storage), add = vi.fn().mockResolvedValue(undefined), rename = vi.fn().mockRejectedValue(Error('save failed'))
    store.setManaged({ entryId: 'entry', destinations: [{ id: 'entry', name: 'Entry', address }], add, rename, remove: async () => {} })
    expect(() => store.add('Again', address)).toThrow()
    await store.add('Other', 'https://other.example.test/')
    expect(add).toHaveBeenCalledWith('Other', 'https://other.example.test/')
    await expect(store.rename('entry', 'New')).rejects.toThrow('save failed')
    expect(store.getSnapshot().destinations[0]?.name).toBe('Entry')
    expect(store.canRemove('entry')).toBe(false)
    expect(storage.getItem(STORAGE_KEY)).toBe('[]')
  })
  it('uses entry-managed routing for isolated targets and rejects stale destinations', () => {
    const store = new Connections(memory()), open = vi.fn(), fallback = vi.fn(), legacy = vi.fn()
    store.registerAdapter(adapter({ open: legacy }))
    store.setManaged({ entryId: 'entry', currentId: 'cloud', open,
      destinations: [{ id: 'cloud', name: 'Cloud', address }, { id: 'entry', name: 'Entry', address: 'http://localhost:4296/' }],
      add: async () => {}, rename: async () => {}, remove: async () => {},
    })
    expect(store.getSnapshot()).toMatchObject({ entryId: 'entry', currentId: 'cloud' })
    store.open('entry', fallback)
    expect(open).toHaveBeenCalledWith('entry')
    expect(legacy).not.toHaveBeenCalled(); expect(fallback).not.toHaveBeenCalled()
    expect(() => store.open('removed', fallback)).toThrow('连接已移除')
    expect(open).toHaveBeenCalledTimes(1)
  })

})
