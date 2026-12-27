import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { describe, expect, it, vi } from 'vitest'
import { officialSideChatAvailable, openOfficialSideChat, type OfficialSideChatQuote } from '../src/client/sidechat.ts'

const MAIN = 'session-main' as SessionId
const CHILD = 'session-child' as SessionId
const REQUEST: OfficialSideChatQuote = {
  sessionId: MAIN, block: '> selected\n> — quoted', chipLabel: 'Quote “main”', titlePrefix: 'Side conversation',
}

function bench() {
  let rows: Record<string, { readonly origin?: string } | undefined> = { [MAIN]: { origin: 'main' } }
  const listeners = new Set<() => void>()
  const childScope = { name: 'child-scope' } as unknown as Context
  const reference = { binding: { ctx: childScope }, release: vi.fn() }
  const sessions = {
    list: {
      getSnapshot: () => ({ byId: rows }),
      subscribe: (listener: () => void) => {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
    },
    retain: vi.fn(() => reference),
  }
  const remote = { fork: vi.fn(async (): Promise<
    | { readonly ok: true; readonly value: { readonly sessionId: SessionId } }
    | { readonly ok: false; readonly error: unknown }
  > => ({ ok: true, value: { sessionId: CHILD } })) }
  const sidebarRight = { openResourceIn: vi.fn() }
  const sidebarRightTabs = { candidates: vi.fn(() => [{}]) }
  const services: Record<string, unknown> = {
    sessions, 'remote:sidechat': remote, sidebarRight, sidebarRightTabs,
  }
  const ctx = { get: (name: string) => services[name] } as unknown as Context
  return {
    ctx, sessions, remote, sidebarRight, sidebarRightTabs, reference, childScope,
    setOrigin(origin: string): void { rows = { ...rows, [MAIN]: { origin } } },
    remove(name: string): void { services[name] = undefined },
    addChild(): void {
      rows = { ...rows, [CHILD]: { origin: 'side' } }
      for (const listener of listeners) listener()
    },
  }
}

describe('officialSideChatAvailable', () => {
  it('requires both official halves and a main-conversation source', () => {
    const h = bench()
    expect(officialSideChatAvailable(h.ctx, MAIN)).toBe(true)
    h.setOrigin('side')
    expect(officialSideChatAvailable(h.ctx, MAIN)).toBe(false)
    h.setOrigin('subagent')
    expect(officialSideChatAvailable(h.ctx, MAIN)).toBe(false)
    h.setOrigin('main')
    h.sidebarRightTabs.candidates.mockReturnValue([])
    expect(officialSideChatAvailable(h.ctx, MAIN)).toBe(false)
    h.sidebarRightTabs.candidates.mockReturnValue([{}])
    h.remove('remote:sidechat')
    expect(officialSideChatAvailable(h.ctx, MAIN)).toBe(false)
    const withoutTabs = bench()
    withoutTabs.remove('sidebarRightTabs')
    expect(officialSideChatAvailable(withoutTabs.ctx, MAIN)).toBe(false)
    const withoutSidebar = bench()
    withoutSidebar.remove('sidebarRight')
    expect(officialSideChatAvailable(withoutSidebar.ctx, MAIN)).toBe(false)
  })
})

describe('openOfficialSideChat', () => {
  it('forks, inserts the community quote into the child, opens the official resource, and releases the temporary reference', async () => {
    const h = bench()
    h.addChild()
    const insertQuote = vi.fn(() => true)
    await expect(openOfficialSideChat(h.ctx, REQUEST, insertQuote)).resolves.toBe(true)
    expect(h.remote.fork).toHaveBeenCalledWith({ sessionId: MAIN, titlePrefix: 'Side conversation' })
    expect(h.sessions.retain).toHaveBeenCalledWith(CHILD, {
      source: 'sidechat', facets: { conversation: true }, connection: false,
    })
    expect(insertQuote).toHaveBeenCalledWith(h.childScope, REQUEST.block, REQUEST.chipLabel)
    expect(h.sidebarRight.openResourceIn).toHaveBeenCalledWith(
      MAIN, `dsh-resource://sidechat/session/${encodeURIComponent(CHILD)}`, { kind: 'sidechat' },
    )
    expect(h.reference.release).toHaveBeenCalledOnce()
    expect(h.sidebarRight.openResourceIn.mock.invocationCallOrder[0]).toBeLessThan(h.reference.release.mock.invocationCallOrder[0]!)
  })

  it('waits until the Host announcement lists the child before retaining it', async () => {
    const h = bench()
    const insertQuote = vi.fn(() => true)
    const pending = openOfficialSideChat(h.ctx, REQUEST, insertQuote)
    await Promise.resolve()
    expect(insertQuote).not.toHaveBeenCalled()
    h.addChild()
    await expect(pending).resolves.toBe(true)
    expect(insertQuote).toHaveBeenCalledOnce()
  })

  it('refuses a Host failure without retaining or opening anything', async () => {
    const h = bench()
    h.remote.fork.mockResolvedValue({ ok: false, error: new Error('no turn') })
    await expect(openOfficialSideChat(h.ctx, REQUEST, () => true)).resolves.toBe(false)
    expect(h.sessions.retain).not.toHaveBeenCalled()
    expect(h.sidebarRight.openResourceIn).not.toHaveBeenCalled()
  })

  it('releases the child reference without opening if the quote cannot be inserted', async () => {
    const h = bench()
    h.addChild()
    await expect(openOfficialSideChat(h.ctx, REQUEST, () => false)).resolves.toBe(false)
    expect(h.reference.release).toHaveBeenCalledOnce()
    expect(h.sidebarRight.openResourceIn).not.toHaveBeenCalled()
  })

  it('stops waiting on disposal without opening a late child', async () => {
    const h = bench()
    const controller = new AbortController()
    const pending = openOfficialSideChat(h.ctx, REQUEST, () => true, controller.signal)
    controller.abort()
    await expect(pending).resolves.toBe(false)
    expect(h.sessions.retain).not.toHaveBeenCalled()
    expect(h.sidebarRight.openResourceIn).not.toHaveBeenCalled()
  })

  it('logs an execution failure and refuses instead of throwing', async () => {
    const h = bench()
    h.remote.fork.mockRejectedValue(new Error('offline'))
    const warn = vi.fn()
    await expect(openOfficialSideChat(h.ctx, REQUEST, () => true, undefined, warn)).resolves.toBe(false)
    expect(warn).toHaveBeenCalledWith('quote: could not open the official side conversation: offline')
  })
})
