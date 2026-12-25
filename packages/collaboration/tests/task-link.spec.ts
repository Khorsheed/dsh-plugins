import { describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { MachineRegistry } from '../src/registry.ts'
import { installTaskLink } from '../src/task-link.ts'
import { TaskMailbox } from '../src/task-mailbox.ts'

async function fixture() {
  const base = join(import.meta.dirname, '../lib/test-link')
  await mkdir(base, { recursive: true })
  const root = await mkdtemp(join(base, 'case-'))
  const registry = new MachineRegistry(root)
  await registry.read()
  const { machines } = await registry.update({ action: 'add', name: 'Desk', address: 'https://desk.example.test/', revision: 0 })
  const id = machines[0]!.id
  await registry.changePair(id, m => { m.paired = true; return true })
  const dispose: (() => void)[] = []
  let handler: (request: Request) => Promise<Response>
  let service: { choices(): Promise<unknown[]>; discover(id: string): Promise<void> }
  const scope = {
    effect: (fn: () => () => void) => dispose.push(fn()),
    webServer: { register: () => () => {} },
    connection: { fetch: { register: (route: any) => { if (route.path.endsWith('task-peers')) handler = route.fetch } } },
    provide: (_name: string, value: typeof service) => { service = value },
    get: () => undefined,
  }
  const api = (method: string, enabled?: boolean) => handler(new Request('https://local.example.test/', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, method, enabled }),
  }))
  const start = () => installTaskLink(scope, root, registry, () => undefined)!
  const post = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ offer: null, tasks: [], receipts: [], confirmed: [] }))
  vi.stubGlobal('fetch', post)
  const close = async () => {
    dispose.forEach(fn => fn())
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    await rm(root, { recursive: true, force: true })
  }
  return { start, post, api, close, id, registry, root, service: () => service }
}

describe('machine exchange demand', () => {
  it('keeps paired machines dormant, coalesces discovery, and stops after opting out', async () => {
    const f = await fixture()
    try {
      const link = f.start()
      const now = vi.spyOn(Date, 'now').mockReturnValue(100000)
      await f.api('peers')
      expect(await f.service().choices()).toEqual([{ id: f.id, name: 'Desk' }])
      await link.tick()
      expect(f.post).not.toHaveBeenCalled()
      await Promise.all([f.service().discover(f.id), f.service().discover(f.id)])
      expect(f.post).toHaveBeenCalledTimes(1)
      now.mockReturnValue(200000)
      await link.tick()
      expect(f.post).toHaveBeenCalledTimes(1)
      expect((await f.api('background', true)).ok).toBe(true)
      await link.refresh(f.id)
      expect((await f.registry.read()).machines[0]?.backgroundTasks).toBe(true)
      await link.tick()
      expect(f.post).toHaveBeenCalledTimes(2)
      now.mockReturnValue(225000)
      await link.tick()
      expect(f.post).toHaveBeenCalledTimes(3)
      await f.api('background', false)
      now.mockReturnValue(300000)
      await link.tick()
      expect(f.post).toHaveBeenCalledTimes(3)
    } finally { await f.close() }
  })

  it('backs off failed background exchanges and clears the subscription on removal', async () => {
    const f = await fixture()
    try {
      const link = f.start()
      const now = vi.spyOn(Date, 'now').mockReturnValue(100000)
      f.post.mockRejectedValueOnce(new Error('offline'))
      await f.api('background', true)
      await link.refresh(f.id)
      now.mockReturnValue(103500)
      await link.tick()
      expect(f.post).toHaveBeenCalledTimes(1)
      now.mockReturnValue(107000)
      await link.tick()
      expect(f.post).toHaveBeenCalledTimes(2)
      await f.registry.update({ action: 'remove', id: f.id, revision: (await f.registry.read()).revision })
      now.mockReturnValue(200000)
      await link.tick()
      expect(f.post).toHaveBeenCalledTimes(2)
      expect((await f.registry.read(true)).machines[0]?.backgroundTasks).toBeUndefined()
    } finally { await f.close() }
  })

  it('drains an outbox from disk, waits for completion and confirms once before going idle', async () => {
    const f = await fixture()
    try {
      const box = new TaskMailbox(join(f.root, 'task-history'))
      const task = { id: 'test', operation: 'invite' as const, workspaceId: 'desk', sessionId: 'room', provider: 'cli', recipient: 'A', sentAt: 10,
        sessionTitle: 'Test', sender: 'owner', text: '', roomOnly: true as const, memberId: 'worker' }
      await box.enqueue(f.id, task)
      const link = f.start()
      const receipt = (final: boolean) => Response.json({ offer: null, tasks: [], confirmed: [],
        receipts: [{ id: task.id, receipt: { receivedAt: 15, ...(final ? { finishedAt: 20, reply: 'ok' } : {}) } }] })
      f.post.mockResolvedValueOnce(receipt(false)).mockResolvedValueOnce(receipt(true))
      for (let i = 0; i < 5; i++) await link.tick()
      expect(f.post).toHaveBeenCalledTimes(3)
      const batches = f.post.mock.calls.map(([, init]) => JSON.parse(String(init.body)))
      expect(batches.map(batch => batch.tasks.length)).toEqual([1, 0, 0])
      expect(batches[2].confirmed).toEqual(['test'])
    } finally { await f.close() }
  })
})
