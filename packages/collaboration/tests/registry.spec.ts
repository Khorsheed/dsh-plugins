import { afterEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { MachineRegistry } from '../src/registry.ts'
import { registryHandler } from '../src/index.ts'

const roots: string[] = []
async function setup() {
  const parent = join(import.meta.dirname, '../lib/test-registry')
  await mkdir(parent, { recursive: true })
  const root = await mkdtemp(join(parent, 'case-')); roots.push(root)
  return { root, store: new MachineRegistry(root) }
}
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))) })

describe('entry-owned machine registry', () => {
  it('keeps stable entry and target identities across rename and restart', async () => {
    const { store, root } = await setup(), original = await store.read()
    const renamed = await store.update({ revision: 0, action: 'rename', id: original.entry.id, name: 'Team entry' })
    const added = await store.update({ revision: renamed.revision, action: 'add', name: 'Cloud', address: 'https://dev.example.test/' })
    const targetId = added.machines[0]!.id
    await store.update({ revision: added.revision, action: 'rename', id: targetId, name: 'Game host' })
    const restored = await new MachineRegistry(root).read()
    expect(restored.entry).toEqual({ id: original.entry.id, name: 'Team entry' })
    expect(restored.machines[0]).toEqual({ id: targetId, name: 'Game host', address: 'https://dev.example.test/' })
    expect((await stat(join(root, 'registry.json'))).mode & 0o777).toBe(0o600)
  })
  it('rejects stale competing edits rather than losing a saved change', async () => {
    const { store } = await setup(); await store.read()
    const results = await Promise.allSettled(['One', 'Two'].map(name => store.update({ revision: 0, action: 'add', name, address: `https://${name.toLowerCase()}.example.test/` })))
    expect(results.map(r => r.status)).toEqual(['fulfilled', 'rejected'])
    expect((await store.read()).machines.map(m => m.name)).toEqual(['One'])
    await store.update({ revision: 1, action: 'add', name: 'Two', address: 'https://two.example.test/' })
    expect((await store.read()).machines).toHaveLength(2)
  })
  it('keeps credential links out of persistence and error messages', async () => {
    const { store, root } = await setup(); await store.read()
    for (const address of ['https://dev.example.test/?token=DO_NOT_STORE', 'https://u:DO_NOT_STORE@dev.example.test/', 'javascript:DO_NOT_STORE']) {
      await expect(store.update({ revision: 0, action: 'add', name: 'Cloud', address })).rejects.toMatchObject({ code: 'invalid-address' })
    }
    expect(await readFile(join(root, 'registry.json'), 'utf8')).not.toContain('DO_NOT_STORE')
    expect((await store.read()).revision).toBe(0)
  })
  it('does not overwrite damaged storage with an empty registry', async () => {
    const { store, root } = await setup(); await writeFile(join(root, 'registry.json'), '{damaged')
    await expect(store.read()).rejects.toMatchObject({ code: 'storage-unavailable' })
    await expect(store.update({ revision: 0, action: 'add', name: 'Cloud', address: 'https://dev.example.test/' })).rejects.toThrow()
    expect(await readFile(join(root, 'registry.json'), 'utf8')).toBe('{damaged')
  })
  it('cannot remove the entry and deduplicates targets by origin', async () => {
    const { store } = await setup(), initial = await store.read()
    await expect(store.update({ revision: 0, action: 'remove', id: initial.entry.id })).rejects.toThrow()
    await store.update({ revision: 0, action: 'add', name: 'Cloud', address: 'https://dev.example.test/a' })
    await expect(store.update({ revision: 1, action: 'add', name: 'Duplicate', address: 'https://dev.example.test/b' })).rejects.toMatchObject({ code: 'duplicate' })
  })
  it('persists multiple invitations on one Relay without mixing owner-machine authorization', async () => {
    const { store, root } = await setup(); await store.read()
    const first = await store.update({ revision: 0, action: 'join', name: 'Project A', address: 'https://relay.example.test/?shareId=a' })
    const second = await store.update({ revision: 1, action: 'join', name: 'Project B', address: 'https://relay.example.test/?shareId=b' })
    expect(second.machines.map(m => m.kind)).toEqual(['share', 'share'])
    await expect(store.update({ revision: 2, action: 'join', name: 'Duplicate', address: 'https://relay.example.test/?shareId=a' })).rejects.toMatchObject({ code: 'duplicate' })
    const restored = await new MachineRegistry(root).read()
    expect(restored.machines).toEqual(second.machines)
    await store.update({ revision: 2, action: 'remove', id: first.machines[0]!.id })
    expect((await store.read()).machines.map(m => m.name)).toEqual(['Project B'])
  })
  it('rejects cancelled requests before reading or changing entry state', async () => {
    const { store, root } = await setup(), handler = registryHandler(store), signal = new AbortController().signal
    expect(await handler('state', {}, AbortSignal.abort())).toMatchObject({ ok: false, error: { code: 'cancelled' } })
    await expect(stat(join(root, 'registry.json'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await handler('state', {}, signal)).toMatchObject({ ok: true, value: { revision: 0 } })
    expect(await handler('update', { revision: 0, action: 'add', name: 'Cloud', address: 'https://dev.example.test/' }, AbortSignal.abort())).toMatchObject({ ok: false })
    expect((await store.read()).machines).toEqual([])
  })
})

it('opens and removes persisted bookmarks while rejecting new bookmarks', async () => {
  const { store, root } = await setup()
  const address = 'https://team.example.test/collaboration/join/host/invite'
  const existing = { ...await store.read(), machines: [{ id: 'saved', name: 'Playtest', address, kind: 'bookmark' }] }
  await writeFile(join(root, 'registry.json'), JSON.stringify(existing))
  const restarted = new MachineRegistry(root, () => { throw Error('bookmark has no credentials') })
  expect(await restarted.read()).toEqual(existing)
  await expect(restarted.update({ action: 'bookmark', revision: 0, address })).rejects.toThrow()
  expect((await restarted.update({ action: 'remove', id: 'saved', revision: 0 })).machines).toEqual([])
})

it('binds incoming tasks to a receiver-selected workspace until disabled or removed', async () => {
  const { store, root } = await setup()
  const handle = registryHandler(store, id => id === 'desk')
  const { machines } = await store.update({ action: 'add', revision: 0, name: 'Cloud', address: 'https://cloud.example.test/' })
  const id = machines[0]!.id
  const set = (revision: number, workspaceId: unknown) => handle('update', { action: 'task-workspace', id, revision, workspaceId }, new AbortController().signal)
  const old = await store.read()
  await writeFile(join(root, 'registry.json'), JSON.stringify({ ...old, machines: [{ ...machines[0], taskWorkspaceId: 'desk' }] }))
  expect((await store.read()).machines[0]).not.toHaveProperty('taskWorkspaceId')
  expect(await set(1, 'unknown')).toMatchObject({ ok: false })
  expect(await set(1, 'desk')).toMatchObject({ ok: true })
  expect(await set(1, null)).toMatchObject({ ok: false })
  expect((await new MachineRegistry(root).read()).machines[0]?.taskWorkspaceId).toBe('desk')
  expect(await set(2, null)).toMatchObject({ ok: true })
  expect((await store.read()).machines[0]).not.toHaveProperty('taskWorkspaceId')
})
