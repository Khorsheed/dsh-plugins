import { describe, it, expect, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MemberInbox } from '../src/member-inbox.ts'
import { assertExecutionAuthority, participantMessageSource } from '../src/participant-authority.ts'
import type { LocalAgentExecutionAuthority } from '../src/types.ts'

const authority = (who: string): LocalAgentExecutionAuthority => ({ principal: JSON.stringify({ kind: 'test', subject: who }),
  action: 'localAgentGateway/promptMember', sessionId: 'child', args: JSON.stringify({ childSessionId: 'child' }) })

describe('durable participant execution authority', () => {
  it('keeps the next caller when the previous execution settles after admission', () => {
    const events: any[] = [
      { type: 'local-agent/execution', data: { phase: 'start', executionId: 'a', authority: authority('alice') } },
      { type: 'local-agent/execution', data: { phase: 'start', executionId: 'b', authority: authority('bob') } },
      { type: 'local-agent/execution', data: { phase: 'end', executionId: 'a' } },
    ]
    const session = { snapshotEvents: () => events } as never
    expect(participantMessageSource(session).principal).toEqual({ kind: 'test', subject: 'bob' })
    events.push({ type: 'local-agent/execution', data: { phase: 'end', executionId: 'b' } })
    expect(participantMessageSource(session)).toEqual({ kind: 'user' })
    events.push({ type: 'local-agent/execution', data: { phase: 'start', executionId: 'owner' } })
    expect(participantMessageSource(session)).toEqual({ kind: 'user' })
  })

  it('attributes only the current execution and never carries a prior participant into an owner round', () => {
    const events: any[] = []
    const session = { snapshotEvents: () => events } as never
    const start = (who?: string) => events.push({ type: 'local-agent/execution', data: { phase: 'start', ...(who ? { authority: authority(who) } : {}) } })
    start('alice')
    events.push({ type: 'tool/call', data: {} })
    expect(participantMessageSource(session)).toEqual({ kind: 'user', principal: { kind: 'test', subject: 'alice' } })
    events.push({ type: 'local-agent/execution', data: { phase: 'end' } })
    expect(participantMessageSource(session)).toEqual({ kind: 'user' })
    start('bob')
    expect(participantMessageSource(session).principal).toEqual({ kind: 'test', subject: 'bob' })
    start()
    expect(participantMessageSource(session)).toEqual({ kind: 'user' })
  })

  it('binds retries to the authenticated caller and retains identity across a paused queue reload', () => {
    const directory = mkdtempSync(join(tmpdir(), 'participant-ledger-'))
    const inbox = new MemberInbox(directory, async () => { throw Error('paused') }, () => {})
    inbox.pause('child')
    const alice = authority('alice')
    const submit = vi.fn(row => { inbox.submit('child', { id: 'execution', caller: 'composer', text: row.text, key: row.key, authority: alice }) })
    inbox.enqueue('child', 'hello', 'request', submit, alice)
    inbox.enqueue('child', 'hello', 'request', submit, alice)
    expect(() => inbox.enqueue('child', 'hello', 'request', submit, authority('bob'))).toThrow('another authority')
    expect(submit).toHaveBeenCalledOnce()
    inbox.dispose()
    const reloaded = new MemberInbox(directory, async () => { throw Error('paused') }, () => {})
    expect(reloaded.read('child').messages[0]?.authority).toEqual(alice)
    reloaded.dispose()
  })

  it('rechecks authority when queued work is released and refuses absent policy', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'participant-admission-'))
    const ctx = new Context()
    let allowed = true
    ctx.provide('remoteAccess', { decide: () => ({ kind: allowed ? 'allow' : 'deny' }) } as never)
    const run = vi.fn()
    const inbox = new MemberInbox(directory, async (_member, row) => {
      assertExecutionAuthority(ctx, row.authority)
      run()
      return { result: Promise.resolve({ output: [], stopReason: 'completed' }) } as never
    }, () => {})
    inbox.pause('child')
    inbox.submit('child', { id: 'queued', caller: 'composer', text: 'do work', authority: authority('alice') })
    allowed = false
    inbox.resume('child')
    await vi.waitFor(() => expect(inbox.read('child').messages[0]?.status).toBe('failed'))
    expect(run).not.toHaveBeenCalled()
    expect(() => assertExecutionAuthority(new Context(), authority('alice'))).toThrow('unavailable')
    expect(() => assertExecutionAuthority(ctx, undefined)).not.toThrow()
    inbox.dispose(); await ctx.fiber.dispose()
  })
})
