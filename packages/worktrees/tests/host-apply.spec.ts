/**
 * Core-apply spec for the tool-row split: applying `@khorsheed/dsh-worktrees`
 * provides the service core and mounts the Remote data face, but registers NO
 * model-facing tool — the tool moved to the companion
 * `@khorsheed/dsh-worktrees-tool` (session-granted through preset
 * compositions). Only the optional project catalog may be injected here.
 */
import { describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { apply } from '../src/index.ts'

describe('worktrees core apply (post tool split)', () => {
  it('provides the service and mounts the Remote, but registers no tool', async () => {
    const register = vi.fn()
    const spaces = [
      { id: 'dev', title: 'Desk', sessionIds: ['other', 'code'] },
      { id: 'book', title: 'Library', sessionIds: ['other'] },
      { id: 'empty', title: 'Empty', sessionIds: [] },
    ]
    const ctx = {
      get: (key: string) => key === 'workspaceRegistry' ? { list: () => spaces } : undefined,
      provide: vi.fn(),
      plugin: vi.fn(),
      inject: vi.fn((_keys, callback) => callback({
        get: (key: string) => key === 'personalProjects' ? { register } : undefined,
        effect: (run: () => void) => run(),
      })),
    } as unknown as Context
    apply(ctx, {})
    expect(ctx.provide).toHaveBeenCalledWith('worktreesCore', expect.anything())
    expect(ctx.plugin).toHaveBeenCalledOnce()
    expect(ctx.inject).toHaveBeenCalledExactlyOnceWith(['personalProjects'], expect.any(Function))
    expect(register).toHaveBeenCalledExactlyOnceWith({ mode: 'dev', list: expect.any(Function) })
    const source = register.mock.calls[0]![0]
    expect(await source.list([{ id: 'other', preset: 'dsh-learning' }, { id: 'code', preset: 'dsh-dev' }])).toEqual([
      { id: 'dev', title: 'Desk', sessionIds: ['code'] },
      { id: 'empty', title: 'Empty', sessionIds: [] },
    ])
  })
})
