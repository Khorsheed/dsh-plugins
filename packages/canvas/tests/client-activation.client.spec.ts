// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { apply } from '../src/client/index.ts'
import type { CanvasRemote } from '../src/client/contract.ts'

interface Registration {
  readonly name: string
  readonly key?: string
  readonly inject?: (sessionId: string) => { readonly sharedApi?: CanvasRemote }
}

function fixture(remote: CanvasRemote) {
  const registrations: Registration[] = []
  const sessions = {
    list: {
      getSnapshot: () => ({ byId: {} }),
      subscribe: () => () => {},
    },
  }
  const slots = {
    inject: (_name: string, callback: () => () => void) => callback(),
    register: (options: Registration, _component: unknown) => {
      registrations.push(options)
      return () => {}
    },
    spec: () => undefined,
  }
  const ctx = {
    remote: { $mount: async () => async () => {} },
    logger: { error: vi.fn(), warn: vi.fn() },
    effect: (body: () => () => void) => body(),
    inject: () => {},
    locale: { register: () => () => {}, bind: () => (key: string) => key },
    sessions,
    slots,
    sidebarRight: {},
    sidebarRightTabs: { register: () => () => {} },
    provide: () => {},
    get: (key: string) => {
      if (key === 'remote.canvas') return remote
      if (key === 'sessions') return sessions
      return undefined
    },
  } as unknown as Context
  return { ctx, registrations }
}

function refusingRemote(): CanvasRemote {
  return new Proxy({
    sharedBoard: vi.fn(),
    editSharedCard: vi.fn(),
    followSharedBoard: vi.fn(),
  }, { set: () => false }) as unknown as CanvasRemote
}

afterEach(() => {
  delete (globalThis as { __DSH_COLLABORATION_MEMBER__?: unknown }).__DSH_COLLABORATION_MEMBER__
  vi.clearAllMocks()
})

describe('Canvas client activation', () => {
  it('activates an ordinary session when the Remote proxy rejects property sets', async () => {
    const { ctx, registrations } = fixture(refusingRemote())
    const dispose = await apply(ctx)
    expect(registrations.some(entry => entry.name === 'sidebar.right.pane.tab' && entry.key === '@khorsheed/dsh-canvas')).toBe(true)
    await dispose()
  })

  it('exposes the shared-board follow wrapper without assigning through the Remote proxy', async () => {
    ;(globalThis as { __DSH_COLLABORATION_MEMBER__?: unknown }).__DSH_COLLABORATION_MEMBER__ = true
    const { ctx, registrations } = fixture(refusingRemote())
    const dispose = await apply(ctx)
    const registration = registrations.find(entry => entry.name === 'sidebar.right.pane.tab' && entry.key === '@khorsheed/dsh-canvas')
    const face = registration?.inject?.('s1')
    expect(face?.sharedApi).toBeDefined()
    expect(face?.sharedApi?.followSharedBoard).not.toBe((ctx.get('remote.canvas') as CanvasRemote).followSharedBoard)
    await dispose()
  })
})
