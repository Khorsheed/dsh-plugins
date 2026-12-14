// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { apply } from '../src/client/index.ts'
import type { CanvasRemote } from '../src/client/contract.ts'
import type { CanvasPluginInventorySnapshot } from '../src/client/preset-visibility.ts'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

interface Registration {
  readonly name: string
  readonly key?: string
  readonly inject?: (sessionId: string) => { readonly sharedApi?: CanvasRemote }
}

interface RegisteredQuoteAction {
  readonly id: string
  readonly available?: (target: { sessionId: SessionId | undefined }) => boolean
}

function fixture(remote: CanvasRemote, options: {
  rows?: Record<string, unknown>
  composition?: CanvasPluginInventorySnapshot
} = {}) {
  const registrations: Registration[] = []
  const quoteActions: RegisteredQuoteAction[] = []
  const sessions = {
    list: {
      getSnapshot: () => ({ byId: options.rows ?? {} }),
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
      if (key === 'quoteActions') return {
        registerAction: (action: RegisteredQuoteAction) => {
          quoteActions.push(action)
          return () => {}
        },
      }
      if (key === 'remote.pluginInventory') return options.composition === undefined ? undefined : {
        list: async () => ({ ok: true, value: options.composition }),
      }
      return undefined
    },
  } as unknown as Context
  return { ctx, registrations, quoteActions }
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

  it('offers the quote action only to sessions with canvas tools', async () => {
    const { ctx, quoteActions } = fixture(refusingRemote(), {
      rows: {
        standard: { projectionValues: { agentPreset: 'standard' } },
        writing: { projectionValues: { agentPreset: 'dsh-writing' } },
      },
      composition: {
        entries: [{ moduleName: '@khorsheed/dsh-canvas', enabled: true }],
        agentPresets: [
          { id: 'standard', rows: [{ moduleName: '@deepseek-ai/dsh-tool-bash', enabled: true }] },
          { id: 'dsh-writing', rows: [{ moduleName: '@khorsheed/dsh-canvas/agent', enabled: true }] },
        ],
      },
    })
    const dispose = await apply(ctx)
    await new Promise(resolve => setTimeout(resolve, 0))
    const available = quoteActions.find(action => action.id === 'canvas.card')?.available
    expect(available?.({ sessionId: 'standard' as SessionId })).toBe(false)
    expect(available?.({ sessionId: 'writing' as SessionId })).toBe(true)
    expect(available?.({ sessionId: undefined })).toBe(false)
    await dispose()
  })
})
