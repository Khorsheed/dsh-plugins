import { describe, expect, it, vi } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { SubagentResult, SubagentRun } from '@deepseek-ai/dsh-subagent'
import { LiveRoundScheduler } from '../src/live-rounds.ts'

function heldRun(): { run: SubagentRun; finish(result?: SubagentResult): void } {
  let finish!: (result?: SubagentResult) => void
  const result = new Promise<SubagentResult>((resolve) => {
    finish = (value = { stopReason: 'completed', output: [] }) => { resolve(value) }
  })
  return { run: { id: SessionId('execution'), result, dispose: async () => {} }, finish }
}

describe('LiveRoundScheduler', () => {
  it('serializes a member through result settlement and runs the next round after a failure', async () => {
    const scheduler = new LiveRoundScheduler()
    const first = heldRun()
    const second = heldRun()
    const body = vi.fn()
      .mockImplementationOnce(async () => first.run)
      .mockImplementationOnce(async () => second.run)
    const a = scheduler.start('member', body)
    const b = scheduler.start('member', body)
    await a
    expect(body).toHaveBeenCalledOnce()
    expect(scheduler.running('member')).toBe(2)
    first.finish()
    await first.run.result
    await vi.waitFor(() => expect(body).toHaveBeenCalledTimes(2))
    second.finish()
    await b
    await scheduler.tail('member')
    expect(scheduler.running('member')).toBe(0)

    await expect(scheduler.start('member', async () => { throw new Error('start failed') })).rejects.toThrow('start failed')
    await scheduler.tail('member')
    const next = heldRun()
    const after = await scheduler.start('member', async () => next.run)
    expect(after).toBe(next.run)
    next.finish()
    await scheduler.tail('member')
    expect(scheduler.running('member')).toBe(0)
  })

  it('separates member chains and tracks linked work and self-opened rounds', async () => {
    const scheduler = new LiveRoundScheduler()
    let finishOther!: () => void
    const other = scheduler.start('other', async () => ({
      id: SessionId('other'), result: new Promise<SubagentResult>((resolve) => { finishOther = () => resolve({ stopReason: 'completed', output: [] }) }), dispose: async () => {},
    }))
    const first = heldRun()
    const member = await scheduler.start('member', async () => first.run)
    expect(member).toBe(first.run)
    first.finish()
    await scheduler.tail('member')
    expect(scheduler.running('member')).toBe(0)
    expect(scheduler.running('other')).toBe(1)

    let linked = false
    scheduler.link('member', Promise.resolve().then(() => { linked = true }))
    await scheduler.tail('member')
    expect(linked).toBe(true)
    expect(scheduler.running('member')).toBe(0)

    let release!: () => void
    const self = new Promise<void>((resolve) => { release = resolve })
    scheduler.hold('member', self)
    expect(scheduler.running('member')).toBe(1)
    scheduler.settle('member')
    release()
    await scheduler.tail('member')
    expect(scheduler.running('member')).toBe(0)
    expect([...scheduler.keys()]).toEqual(['other', 'member'])
    finishOther()
    await other
  })
})
