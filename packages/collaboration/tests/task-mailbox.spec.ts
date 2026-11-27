import { describe, expect, it, vi } from 'vitest'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { TaskMailbox, type MachineTask } from '../src/task-mailbox.ts'
import { taskHistory } from '../src/task-history.ts'

const task: MachineTask = {
  id: 'request-a',
  memberId: 'member-a',
  workspaceId: 'desk',
  sessionId: 'session-12345',
  sessionTitle: '核对插件版本',
  sender: '管理员',
  recipient: '项目助手',
  provider: 'dsh-cli',
  operation: 'message',
  text: 'Which version?',
  sentAt: 100,
}
describe('cross-host task delivery', () => {
  it('records admission before execution, deduplicates retries, and acknowledges the final reply after reconnect', async () => {
    const base = join(import.meta.dirname, '../lib/test-mailbox')
    await mkdir(base, { recursive: true })
    const root = await mkdtemp(join(base, 'pair-'))
    const sender = new TaskMailbox(join(root, 'left')),
      receiver = new TaskMailbox(join(root, 'right'))
    const complete = Promise.withResolvers<{ sessionId: string; reply: string }>(),
      execute = vi.fn(() => complete.promise)
    try {
      await sender.enqueue('peer-b', task)
      const batch = await sender.send('peer-b', null)
      await Promise.all([receiver.accept('peer-a', batch, execute), receiver.accept('peer-a', batch, execute)])
      expect(execute).toHaveBeenCalledTimes(1)
      const admitted = await receiver.send('peer-a', null)
      expect(admitted.receipts[0]?.receipt).toMatchObject({ receivedAt: expect.any(Number) })
      expect(admitted.receipts[0]?.receipt.finishedAt).toBeUndefined()
      await sender.accept('peer-b', admitted, execute)
      expect((await sender.send('peer-b', null)).tasks).toHaveLength(0)
      await expect(
        receiver.accept('peer-a', { ...batch, tasks: [{ ...task, text: 'changed' }] }, execute),
      ).rejects.toThrow()
      complete.resolve({ sessionId: 'exec-a', reply: '2.0' })
      await vi.waitFor(async () => expect((await receiver.send('peer-a', null)).receipts[0]?.receipt.reply).toBe('2.0'))
      const restored = new TaskMailbox(join(root, 'left'))
      const confirmed = await restored.accept('peer-b', await receiver.send('peer-a', null), execute)
      const ack = { ...(await restored.send('peer-b', null)), confirmed }
      await receiver.accept('peer-a', ack, execute)
      expect((await receiver.send('peer-a', null)).receipts).toEqual([])
      expect((await restored.outgoing('peer-b', task.id))?.receipt?.reply).toBe('2.0')
      expect(await restored.list('different-peer', 'out')).toEqual([])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
  it('keeps old requests pending until the receiver reports an outcome', () => {
    const queued = { task }
    const received = { task: { ...task, id: 'received' }, receipt: { receivedAt: 200 } }
    const history = taskHistory([], [queued, received], { issues: true })
    expect(history.issues).toBe(0)
    expect(history.groups).toEqual([])
  })
  it('keeps identical session IDs on opposite hosts distinct, supports short ID and sender filters', () => {
    const remote = { task, receipt: { receivedAt: 200, finishedAt: 210, reply: 'local' } }
    const local = {
      task: { ...task, sentAt: 300, recipient: 'cloud' },
      receipt: { receivedAt: 305, finishedAt: 310, error: '拒绝' },
    }
    const all = taskHistory([remote], [local])
    expect(all.groups.map((g) => g.key)).toEqual(['out/session-12345', 'in/session-12345'])
    expect(all.latestReceived).toBe(200)
    expect(all.issues).toBe(1)
    const selected = taskHistory([remote], [local], {
      sender: 'peer/管理员',
      recipient: 'self',
      session: '123',
      group: 'in/session-12345',
    })
    expect(selected.total).toBe(1)
    expect(selected.details).toEqual([remote])
  })
})
