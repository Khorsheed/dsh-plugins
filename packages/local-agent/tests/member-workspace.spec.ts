import { describe, it, expect, vi } from 'vitest'
import { attachMemberWorkspace } from '../src/member-workspace.ts'
const child = { id: 'child', header: { parentSession: 'parent', cwd: '/home/user/game' } } as any

describe('member workspace membership', () => {
  it('attaches only to the workspace resolved from the member cwd and leaves validation to the host', async () => {
    const attachSession = vi.fn(), resolveByPath = vi.fn(async () => ({ sessionIds: [], attachSession }))
    await attachMemberWorkspace(child, { resolveByPath })
    expect(resolveByPath).toHaveBeenCalledWith('/home/user/game')
    expect(attachSession).toHaveBeenCalledWith('child')
  })
  it('does not create workspaces, reparent a different cwd, or require the optional service', async () => {
    await attachMemberWorkspace(child, undefined)
    await attachMemberWorkspace(child, {})
    const resolveByPath = vi.fn(async () => undefined)
    await attachMemberWorkspace(child, { resolveByPath })
    expect(resolveByPath).toHaveBeenCalledTimes(1)
    await attachMemberWorkspace({ ...child, header: { cwd: '/home/user/game' } }, { resolveByPath })
    expect(resolveByPath).toHaveBeenCalledTimes(1)
  })
  it('skips existing membership and propagates a host validation failure to the caller', async () => {
    const attachSession = vi.fn().mockRejectedValue(new Error('cwd mismatch'))
    await attachMemberWorkspace(child, { resolveByPath: async () => ({ sessionIds: ['child'], attachSession }) })
    expect(attachSession).not.toHaveBeenCalled()
    await expect(attachMemberWorkspace(child, { resolveByPath: async () => ({ sessionIds: [], attachSession }) })).rejects.toThrow('cwd mismatch')
  })
})
