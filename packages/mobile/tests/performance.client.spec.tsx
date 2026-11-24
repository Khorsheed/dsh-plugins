// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import { MobilePresentation } from '../src/client/presentation.ts'
import { MobileLibrary } from '../src/client/MobileLibrary.tsx'
import { MOBILE_STARTUP_MARK } from '../src/client/performance.ts'
import type { NavigationCapabilities } from '../src/client/navigation.ts'
import { en } from '../src/client/locales.ts'

let presentation: MobilePresentation | undefined
let mark: ReturnType<typeof vi.fn>
beforeEach(() => {
  vi.useFakeTimers()
  mark = vi.fn()
  vi.stubGlobal('performance', { now: () => 0, mark })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => window.setTimeout(() => fn(0), 0))
  vi.stubGlobal('cancelAnimationFrame', (id: number) => window.clearTimeout(id))
  document.body.innerHTML = '<div data-slot="root"><div data-sidebar-collapsed><div><div data-slot="sidebar"></div></div><div><div data-slot="main"></div></div><div data-shell-overlay></div></div></div>'
})
afterEach(() => {
  cleanup()
  presentation?.dispose()
  presentation = undefined
  document.body.innerHTML = ''
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('marks only the first layout activation', () => {
  presentation = new MobilePresentation(window, true)
  presentation.setMode('desktop')
  presentation.setMode('mobile')
  expect(mark.mock.calls.filter(([name]) => name === MOBILE_STARTUP_MARK.layoutActive)).toHaveLength(1)
})

it('marks a ready library once after paint and cancels a hidden pending paint', async () => {
  const state = { ids: ['one'], byId: { one: { id: 'one', title: 'Title', displayTitle: 'Title', updatedAt: 1 } }, phase: 'ready' } as SessionListState
  const workspaces = { items: [], archivedSessionIds: [] }
  const navigation = {
    sessions: { list: { getSnapshot: () => state, subscribe: () => () => {} } },
    workspaces: { list: { getSnapshot: () => workspaces, subscribe: () => () => {} } },
    workspace: { openSession: vi.fn() },
  } as unknown as NavigationCapabilities
  const props = { navigation, onOpen: vi.fn(), t: (key: keyof typeof en) => en[key] }
  const page = render(<MobileLibrary {...props}/>)
  await act(async () => { await vi.advanceTimersByTimeAsync(20) })
  page.rerender(<MobileLibrary {...props}/>)
  await act(async () => { await vi.advanceTimersByTimeAsync(20) })
  expect(mark.mock.calls.filter(([name]) => name === MOBILE_STARTUP_MARK.sessionsReady)).toHaveLength(1)
  expect(mark.mock.calls.filter(([name]) => name === MOBILE_STARTUP_MARK.libraryPaint)).toHaveLength(1)

  page.unmount()
  const hidden = render(<MobileLibrary {...props} visible={false}/>)
  expect(mark.mock.calls.filter(([name]) => name === MOBILE_STARTUP_MARK.sessionsReady)).toHaveLength(1)
  hidden.rerender(<MobileLibrary {...props}/>)
  hidden.rerender(<MobileLibrary {...props} visible={false}/>)
  await act(async () => { await vi.advanceTimersByTimeAsync(20) })
  expect(mark.mock.calls.filter(([name]) => name === MOBILE_STARTUP_MARK.sessionsReady)).toHaveLength(2)
  expect(mark.mock.calls.filter(([name]) => name === MOBILE_STARTUP_MARK.libraryPaint)).toHaveLength(1)
})
