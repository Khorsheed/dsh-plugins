import { expect, it, vi } from 'vitest'
import { readVisibilityInventory } from '../src/visibility-inventory.ts'

function client(root: object, generation = 1) {
  return { [Symbol.for('cordis.root')]: root, get: () => ({ generation: { getSnapshot: () => generation } }) }
}

it('shares just the pending inventory across independently loaded consumers', async () => {
  const root = {}
  const inventory = { list: vi.fn(async () => ({ ok: true })) }
  vi.resetModules()
  const other = await import('../src/visibility-inventory.ts')
  const read = readVisibilityInventory(client(root), inventory)
  for (let i = 0; i < 10; i++) expect(other.readVisibilityInventory(client(root), inventory)).toBe(read)
  expect(inventory.list).toHaveBeenCalledTimes(1)
  await read
  await readVisibilityInventory(client(root), inventory)
  expect(inventory.list).toHaveBeenCalledTimes(2)
})

it('isolates applications and generations and releases failures without clearing a newer read', async () => {
  const root = {}
  let finish!: () => void
  const old = readVisibilityInventory(client(root), { list: async () => { throw Error('offline') } })
  const inventory = { list: vi.fn(() => new Promise<void>(resolve => { finish = resolve })) }
  const next = readVisibilityInventory(client(root, 2), inventory)
  await expect(old).rejects.toThrow('offline')
  expect(readVisibilityInventory(client(root, 2), inventory)).toBe(next)
  expect(readVisibilityInventory(client({}, 2), { list: async () => {} })).not.toBe(next)
  finish()
  await next
  await expect(readVisibilityInventory(client(root, 2), { list: async () => { throw Error('retry') } })).rejects.toThrow('retry')
  await expect(readVisibilityInventory(client(root, 2), { list: async () => 1 })).resolves.toBe(1)
})
