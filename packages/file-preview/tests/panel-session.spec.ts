import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import { Session } from '@deepseek-ai/dsh-session-store'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { panelSession } from '../src/panel-session.ts'
import { createSession } from '../../../build/session-test.ts'


function host(lookup: (id: string) => Promise<unknown>) {
  const ctx = new Context()
  const member = { id: 'child-cli', header: { origin: 'subagent' } }
  ctx.provide('sessions' as never, { get: (id: string) => id === member.id ? member : undefined } as never)
  ctx.provide('typert' as never, { lookups: { get: (key: string) => key === 'session' ? { resolve: lookup } : undefined } } as never)
  return { ctx, member }
}

describe('panelSession', () => {
  it('answers an attached subagent session without a cold read', async () => {
    const { ctx, member } = host(async () => { throw new Error('session "child-cli" is owned by subagent routing') })
    expect(await panelSession(ctx, SessionId('child-cli'))).toBe(member)
  })

  it('restores a detached subagent read through sessionQuery without the routing lookup', async () => {
    const cold = createSession(SessionId('child-cold'))
    const resolve = vi.fn(async () => { throw new Error('session "child-cold" is owned by subagent routing') })
    const { ctx } = host(resolve)
    new MemorySessionDataService(ctx)
    let disposed = false
    ctx.provide('sessionQuery' as never, {
      observeSession: vi.fn(async (id: string, options: unknown) => ({
        source: 'prepared',
        header: cold.header,
        inheritedEventCount: cold.inheritedEventCount,
        events: cold.snapshotEvents(),
        cursor: -1,
        options,
        retain: () => { throw new Error('not needed') },
        [Symbol.dispose]: () => { disposed = true },
      })),
    } as never)
    const restored = await panelSession(ctx, SessionId('child-cold'))
    expect(restored).toBeInstanceOf(Session)
    expect(restored.id).toBe('child-cold')
    expect(restored.header).toEqual(cold.header)
    expect(restored.snapshotEvents().filter(event => event.type !== 'session/end-seed')).toEqual([])
    expect(disposed).toBe(true)
    expect(resolve).not.toHaveBeenCalled()
  })

  it('uses the legacy lookup only when sessionQuery is unavailable', async () => {
    const cold = { id: 'cold' }
    const { ctx } = host(async id => id === 'cold' ? cold : undefined)
    expect(await panelSession(ctx, SessionId('cold'))).toBe(cold)
    await expect(panelSession(ctx, SessionId('gone'))).rejects.toThrow('session "gone" not found')
    const refusing = host(async () => { throw new Error('session/agent-busy') })
    await expect(panelSession(refusing.ctx, SessionId('other'))).rejects.toThrow('session/agent-busy')
  })
})
