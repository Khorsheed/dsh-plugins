// @vitest-environment jsdom
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, act } from '@testing-library/react'
import type { SessionListState, SessionSummary } from '@deepseek-ai/dsh-api-session-controller/client'
import { RecentTitles } from '../src/client/recentTitles.ts'
import { MobileChrome } from '../src/client/MobileChrome.tsx'
import type { MobileChromeInjected } from '../src/client/MobileChrome.tsx'
import { MobileLibrary } from '../src/client/MobileLibrary.tsx'
import { GROUPING_KEY, SESSION_PAGE_SIZE, groupSessions, MobileNavigation, OptionalCapability, type WorkbenchLink, pageSessionGroups, recentSessions } from '../src/client/navigation.ts'
import type { NavigationCapabilities } from '../src/client/navigation.ts'
import { en } from '../src/client/locales.ts'

beforeEach(() => { vi.stubGlobal('innerWidth', 393) })
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks() })
afterEach(() => { cleanup(); localStorage.clear(); delete window.__DSH_MOBILE_SHELL__; delete window.webkit })
const t = (key: keyof typeof en) => en[key]
function row(id: string, more: Partial<SessionSummary> = {}): SessionSummary {
  return { id, displayTitle: id, blank: false, running: false, updatedAt: 1, ...more } as SessionSummary
}
function list(rows: SessionSummary[], current?: string): SessionListState {
  const byId = Object.fromEntries(rows.map(r => [r.id, r]))
  // alpha.2 marks the main-view session as a per-row retain count; 0.1.5 carried the list's own `current`.
  if (current !== undefined && byId[current]) byId[current] = { ...byId[current], retainedBy: { mainView: 1 } }
  return { ids: rows.map(r => r.id), byId, phase: 'ready', subagentsByParent: {}, jobsBySession: {} } as SessionListState
}
function fixture() {
  const state = list([row('one', { title: 'First draft', cwd: '/home/user/project' }), row('two', { title: 'Second draft', updatedAt: 2 })])
  const workspaces = { items: [], archivedSessionIds: [] }
  const openSession = vi.fn(), onOpen = vi.fn()
  const navigation = { sessions: { list: { getSnapshot: () => state, subscribe: () => () => {} } }, workspaces: { list: { getSnapshot: () => workspaces, subscribe: () => () => {} } }, workspace: { openSession } } as unknown as NavigationCapabilities
  return { navigation, openSession, onOpen }
}
describe('mobile session navigation', () => {
  it('groups by local calendar boundaries and keeps full workspace identities in recency order', () => {
    const labels = { today: 'today', yesterday: 'yesterday', earlier: 'earlier', workspace: 'unassigned' }
    const today = new Date(2026, 8, 11), yesterday = new Date(2026, 8, 10)
    const rows = [row('a', { cwd: '/home/user/a/project', updatedAt: +today }), row('b', { cwd: '/home/user/b/project', updatedAt: +yesterday }), row('c', { cwd: '/home/user/a/project', updatedAt: +yesterday - 1 })]
    expect(groupSessions(rows, 'time', labels, today).map(g => [g.key, g.rows.map(r => r.id)])).toEqual([['today', ['a']], ['yesterday', ['b']], ['earlier', ['c']]])
    const workspaceGroups = groupSessions(rows, 'workspace', labels, today)
    expect(workspaceGroups.map(g => [g.label, g.rows.map(r => r.id)])).toEqual([['/home/user/a/project', ['a', 'c']], ['/home/user/b/project', ['b']]])
    const page = pageSessionGroups(workspaceGroups, 1)
    expect(page).toHaveLength(1)
    expect(page[0]).toMatchObject({ total: 2, rows: [rows[0]] })
  })
  it('pages rendered rows while searching the complete catalog', () => {
    const f = fixture()
    const state = list(Array.from({ length: 120 }, (_, i) => row(String(i), { title: i === 99 ? 'Needle' : `Session ${i}`, updatedAt: 1_000 - i })))
    const navigation = { ...f.navigation, sessions: { list: { getSnapshot: () => state, subscribe: () => () => {} } } } as unknown as NavigationCapabilities
    render(<MobileLibrary navigation={navigation} onOpen={f.onOpen} t={t}/>)
    const renderedRows = () => document.querySelectorAll('[data-mobile-session]')
    expect(renderedRows()).toHaveLength(SESSION_PAGE_SIZE)
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Needle' } })
    expect(screen.getByText('Needle')).toBeTruthy()
    expect(renderedRows()).toHaveLength(1)
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } })
    expect(renderedRows()).toHaveLength(SESSION_PAGE_SIZE)
    fireEvent.click(screen.getByRole('button', { name: en.loadMore }))
    expect(renderedRows()).toHaveLength(SESSION_PAGE_SIZE * 2)
    fireEvent.click(screen.getByRole('button', { name: en.loadMore }))
    expect(renderedRows()).toHaveLength(120)
    expect(screen.queryByRole('button', { name: en.loadMore })).toBeNull()
  })
  it('remembers grouping and reveals search matches without losing collapsed workspace state', () => {
    const f = fixture()
    const page = render(<MobileLibrary {...f} t={t}/>)
    fireEvent.click(screen.getByRole('button', { name: en.byWorkspace, exact: true }))
    expect(localStorage.getItem(GROUPING_KEY)).toBe('workspace')
    fireEvent.click(screen.getByRole('button', { name: /project/, expanded: true }))
    expect(screen.queryByText('First draft')).toBeNull()
    fireEvent.focus(screen.getByRole('searchbox'))
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'first' } })
    expect(screen.getByText('First draft')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en.cancel }))
    expect(screen.queryByText('First draft')).toBeNull()
    page.unmount()
    render(<MobileLibrary {...f} t={t}/>)
    expect(screen.getByRole('button', { name: en.byWorkspace, exact: true }).getAttribute('aria-pressed')).toBe('true')
  })
  it('shows native scanning only on a capable shell and substitutes cancel while searching', () => {
    const f = fixture(), postMessage = vi.fn()
    const page = render(<MobileLibrary {...f} t={t}/>)
    expect(screen.queryByRole('button', { name: en.scan })).toBeNull()
    window.__DSH_MOBILE_SHELL__ = { bridgeVersion: 1, capabilities: ['scan'] }
    window.webkit = { messageHandlers: { dshMobile: { postMessage } } }
    page.rerender(<MobileLibrary {...f} t={t}/>)
    fireEvent.click(screen.getByRole('button', { name: en.scan }))
    expect(postMessage).toHaveBeenCalledExactlyOnceWith({ type: 'scan', bridgeVersion: 1 })
    fireEvent.focus(screen.getByRole('searchbox'))
    expect(screen.queryByRole('button', { name: en.scan })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: en.cancel }))
    expect(screen.getByRole('button', { name: en.scan })).toBeTruthy()
  })
  it('keeps archived, unselected blanks and addressed children out of ordinary recents without changing Host order', () => {
    const state = list([row('old'), row('archived'), row('blank', { blank: true }), row('child', { origin: 'subagent' }), row('current', { blank: true, updatedAt: 3 }), row('new', { updatedAt: 2 }), row('fork', { parentId: 'old' as SessionSummary['id'], updatedAt: 4 })], 'current')
    const original = [...state.ids]
    expect(recentSessions(state, ['archived'], '').map(r => r.id)).toEqual(['fork', 'current', 'new', 'old'])
    expect(state.ids).toEqual(original)
  })
  it('filters metadata and delegates selection to the official navigation owner exactly once', () => {
    const f = fixture()
    render(<MobileLibrary {...f} t={t} />)
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'PROJECT' } })
    expect(screen.queryByText('Second draft')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /First draft/ }))
    expect(f.openSession).toHaveBeenCalledExactlyOnceWith('one')
    expect(f.onOpen).toHaveBeenCalledOnce()
  })
  it('retains navigation on owner failure and presents a retryable error', () => {
    const f = fixture(); f.openSession.mockImplementation(() => { throw Error('fixture failure') })
    render(<MobileLibrary {...f} t={t} />)
    fireEvent.click(screen.getByRole('button', { name: /First draft/ }))
    expect(screen.getByRole('alert').textContent).toBe(en.navigationError)
    expect(f.onOpen).not.toHaveBeenCalled()
  })
  it('preserves official feed receivers, observes archive updates and releases subscriptions', () => {
    class Feed<T> {
      listeners = new Set<() => void>()
      constructor(public value: T) {}
      getSnapshot() { return this.value }
      subscribe(listener: () => void) {
        this.listeners.add(listener)
        return () => { this.listeners.delete(listener) }
      }
      set(value: T) { this.value = value; for (const listener of this.listeners) listener() }
    }
    const f = fixture()
    const sessions = new Feed(f.navigation.sessions.list.getSnapshot())
    const workspaces = new Feed(f.navigation.workspaces.list.getSnapshot())
    const navigation = { ...f.navigation, sessions: { list: sessions }, workspaces: { list: workspaces } } as unknown as NavigationCapabilities
    const page = render(<MobileLibrary {...f} navigation={navigation} t={t} />)
    expect(screen.getByRole('button', { name: /First draft/ })).toBeTruthy()
    act(() => workspaces.set({ ...workspaces.value, archivedSessionIds: ['one'] as typeof workspaces.value.archivedSessionIds }))
    expect(screen.queryByRole('button', { name: /First draft/ })).toBeNull()
    expect(sessions.listeners.size).toBe(1)
    expect(workspaces.listeners.size).toBe(1)
    page.unmount()
    expect(sessions.listeners.size).toBe(0)
    expect(workspaces.listeners.size).toBe(0)
  })
  it('notifies removal of optional official services and releases subscribers', () => {
    const source = new MobileNavigation(), changed = vi.fn(), f = fixture()
    const dispose = source.subscribe(changed)
    source.set(f.navigation); source.set(undefined)
    expect(source.getSnapshot()).toBeUndefined(); expect(changed).toHaveBeenCalledTimes(2)
    dispose(); source.set(f.navigation); expect(changed).toHaveBeenCalledTimes(2)
  })
  it('offers the workbench only while its owner is installed and restores the chat toolbar', () => {
    const navigation = new MobileNavigation(), workbench = new OptionalCapability<WorkbenchLink>()
    navigation.set(fixture().navigation)
    const snapshot = { active: true, drawer: false, supported: true, mode: 'mobile' }
    const props = {
      navigation, workbench, toggleSidebar: vi.fn(),
      presentation: { prepareNavigation: vi.fn(), getSnapshot: () => snapshot, subscribe: () => () => {} },
      connection: { state: { getSnapshot: () => 'connected', subscribe: () => () => {} } },
    } as unknown as MobileChromeInjected
    HTMLDialogElement.prototype.close = function () { this.open = false }
    const page = render(<MobileChrome {...props} t={t}/>)
    expect(screen.queryByText('Workbench')).toBeNull()
    const link = { title: () => 'Workbench', open: vi.fn(), active: false }
    act(() => workbench.set(link))
    fireEvent.click(screen.getByText('Workbench'))
    expect(link.open).toHaveBeenCalledOnce()
    act(() => workbench.set({ ...link, active: true }))
    expect(page.container.querySelector('[data-mobile-toolbar]')).toBeNull()
    act(() => workbench.set(undefined))
    expect(screen.queryByText('Workbench')).toBeNull()
    expect(page.container.querySelector('[data-mobile-toolbar]')).not.toBeNull()
    expect(document.documentElement.hasAttribute('data-mobile-workbench-open')).toBe(false)
  })
  it('keeps the official editor mounted while browsing and restores it when optional navigation disappears', () => {
    const f = fixture(), navigation = new MobileNavigation()
    navigation.set(f.navigation)
    const snapshot = { active: true, drawer: false, supported: true, mode: 'mobile' }
    const props = {
      navigation, toggleSidebar: vi.fn(),
      presentation: { prepareNavigation: vi.fn(), getSnapshot: () => snapshot, subscribe: () => () => {} },
      connection: { state: { getSnapshot: () => 'connected', subscribe: () => () => {} } },
    } as unknown as MobileChromeInjected
    HTMLDialogElement.prototype.close = function () { this.open = false }
    const page = render(<div data-mobile-frame><div data-testid="official-main"><div data-slot="main"><textarea defaultValue="unsent draft" /></div></div><MobileChrome {...props} t={t}/></div>)
    const editor = page.container.querySelector('textarea')!
    const main = screen.getByTestId('official-main')
    expect(main.inert).toBe(true)
    vi.mocked(props.presentation.prepareNavigation).mockClear()
    fireEvent.click(screen.getByRole('button', { name: en.returnToConversation }))
    expect(main.inert).toBeFalsy()
    expect(document.documentElement.hasAttribute('data-mobile-library-open')).toBe(false)
    expect(page.container.querySelector('textarea')).toBe(editor)
    expect(editor.value).toBe('unsent draft')
    expect(document.activeElement).not.toBe(editor)
    expect(f.openSession).not.toHaveBeenCalled()
    expect(props.presentation.prepareNavigation).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: 'Conversations', exact: true }))
    act(() => { vi.stubGlobal('innerWidth', 1024); window.dispatchEvent(new Event('resize')) })
    expect(screen.queryByRole('button', { name: en.returnToConversation })).toBeNull()
    expect(main.inert).toBeFalsy()
    act(() => { vi.stubGlobal('innerWidth', 393); window.dispatchEvent(new Event('resize')) })
    expect(main.inert).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: /First draft/ }))
    expect(page.container.querySelector('textarea')).toBe(editor)
    expect(editor.value).toBe('unsent draft')
    expect(main.inert).toBeFalsy()
    fireEvent.click(screen.getByRole('button', { name: 'Conversations', exact: true }))
    expect(main.inert).toBe(true)
    act(() => navigation.set(undefined))
    expect(main.inert).toBeFalsy()
    expect(screen.queryByRole('heading', { name: en.menu })).toBeNull()
    expect(editor.value).toBe('unsent draft')
  })

  it.each([820, 1024, 1366])('keeps the editor when toggling the library at %ipx', width => {
    vi.stubGlobal('innerWidth', width)
    const f = fixture(), navigation = new MobileNavigation()
    navigation.set(f.navigation)
    const snapshot = { active: true, drawer: false, supported: true, mode: 'mobile' }
    const props = {
      navigation, toggleSidebar: vi.fn(),
      presentation: { prepareNavigation: vi.fn(), getSnapshot: () => snapshot, subscribe: () => () => {} },
      connection: { state: { getSnapshot: () => 'connected', subscribe: () => () => {} } },
    } as unknown as MobileChromeInjected
    const page = render(<div data-mobile-frame><div><div data-slot="main"><textarea defaultValue="unsent draft" /></div></div><MobileChrome {...props} t={t}/></div>)
    const editor = page.container.querySelector('textarea')!
    const pane = document.querySelector<HTMLElement>('[data-mobile-library-pane]')!
    const toggle = screen.getByRole('button', { name: en.menu, exact: true })
    expect(pane.hidden).toBe(false)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(toggle)
    expect(pane.hidden).toBe(true)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(document.documentElement.hasAttribute('data-mobile-library-open')).toBe(false)
    expect(page.container.querySelector('textarea')).toBe(editor)
    expect(editor.value).toBe('unsent draft')
    fireEvent.click(toggle)
    expect(pane.hidden).toBe(false)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(document.documentElement.hasAttribute('data-mobile-library-open')).toBe(true)
    expect(page.container.querySelector('textarea')).toBe(editor)
  })

  it('prefers the official preset label and uses localized roster names as fallback', () => {
    const f = fixture(), navigation = new MobileNavigation()
    const state = list([row('one', { cwd: '/home/user/Writing', projectionValues: { agentPreset: 'dsh-learning' } })], 'one')
    navigation.set({ ...f.navigation, sessions: { list: { getSnapshot: () => state, subscribe: () => () => {} } } } as unknown as NavigationCapabilities)
    let label = '学习模式', names = { 'dsh-learning': '学习模式' }
    const snapshot = { active: true, drawer: false, supported: true, mode: 'mobile' }
    const props = {
      navigation, toggleSidebar: vi.fn(),
      presentation: {
        prepareNavigation: vi.fn(), getSnapshot: () => snapshot, subscribe: () => () => {},
        surface: { getSnapshot: () => label, subscribe: () => () => {} },
      },
      presetNames: { getSnapshot: () => names, subscribe: () => () => {} },
      connection: { state: { getSnapshot: () => 'connected', subscribe: () => () => {} } },
    } as unknown as MobileChromeInjected
    const page = render(<MobileChrome {...props} t={t}/>)
    expect(document.querySelector('[data-mobile-subtitle]')!.textContent).toBe('Writing·学习模式')
    expect(screen.queryByText('dsh-learning')).toBeNull()
    expect(screen.getByRole('button', { name: en.renameSession }).querySelector('[data-mobile-icon="edit"]')).not.toBeNull()
    label = ''
    page.rerender(<MobileChrome {...props} t={t}/>)
    expect(document.querySelector('[data-mobile-subtitle]')!.textContent).toBe('Writing·学习模式')
    names = { 'dsh-learning': 'Learning mode' }
    page.rerender(<MobileChrome {...props} t={t}/>)
    expect(document.querySelector('[data-mobile-subtitle]')!.textContent).toBe('Writing·Learning mode')
  })

  it('closes an official drawer it did not ask for, keeping the one settings opened', () => {
    const f = fixture(), navigation = new MobileNavigation()
    navigation.set(f.navigation)
    let snapshot = { active: true, drawer: false, supported: true, mode: 'mobile' }
    const listeners = new Set<() => void>()
    const setDrawer = (drawer: boolean) => act(() => { snapshot = { ...snapshot, drawer }; for (const l of listeners) l() })
    const toggleSidebar = vi.fn()
    const props = {
      navigation, toggleSidebar,
      presentation: { prepareNavigation: vi.fn(), getSnapshot: () => snapshot, subscribe: (l: () => void) => { listeners.add(l); return () => listeners.delete(l) } },
      connection: { state: { getSnapshot: () => 'connected', subscribe: () => () => {} } },
    } as unknown as MobileChromeInjected
    HTMLDialogElement.prototype.showModal = function () { this.open = true }
    HTMLDialogElement.prototype.close = function () { this.open = false }
    render(<MobileChrome {...props} t={t}/>)
    // The host expands its sidebar on its own (a reconnect restoring the desktop layout).
    setDrawer(true)
    expect(toggleSidebar).toHaveBeenCalledOnce()
    setDrawer(false)
    toggleSidebar.mockClear()
    // Settings → workspaces asks for the drawer; that one stays.
    fireEvent.click(screen.getAllByRole('button', { name: en.settings })[0]!)
    fireEvent.click(screen.getByRole('button', { name: en.workspaces, hidden: true }))
    expect(toggleSidebar).toHaveBeenCalledOnce()
    setDrawer(true)
    expect(toggleSidebar).toHaveBeenCalledOnce()
  })

  it('routes library settings to the native sheet and keeps chat back/new separate', () => {
    const f = fixture(), navigation = new MobileNavigation(), postMessage = vi.fn(), startSession = vi.fn()
    navigation.set({ ...f.navigation, workspace: { ...f.navigation.workspace, startSession } })
    window.__DSH_MOBILE_SHELL__ = { bridgeVersion: 1, capabilities: ['settings'] }
    window.webkit = { messageHandlers: { dshMobile: { postMessage } } }
    const snapshot = { active: true, drawer: false, supported: true, mode: 'mobile' }
    const props = {
      navigation, toggleSidebar: vi.fn(),
      presentation: { prepareNavigation: vi.fn(), getSnapshot: () => snapshot, subscribe: () => () => {} },
      connection: { state: { getSnapshot: () => 'connected', subscribe: () => () => {} } },
    } as unknown as MobileChromeInjected
    render(<MobileChrome {...props} t={t}/>)
    fireEvent.click(screen.getByRole('button', { name: en.settings }))
    expect(postMessage).toHaveBeenCalledWith({ type: 'settings', bridgeVersion: 1 })
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /First draft/ }))
    expect(screen.queryByRole('button', { name: en.options })).toBeNull()
    const create = screen.getByRole('button', { name: en.newSession })
    expect(create.querySelector('[data-mobile-icon="plus"]')).not.toBeNull()
    expect(create.querySelector('[data-mobile-icon="compose"]')).toBeNull()
    fireEvent.click(create)
    expect(startSession).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: en.menu, exact: true }))
    expect(screen.getByRole('button', { name: en.settings })).toBeTruthy()
  })

})

describe('cold mobile catalog enrichment', () => {
  it('hydrates a visible cold title through the official projection store without opening it', async () => {
    const f = fixture()
    let state = list([row('cold', { cwd: '/home/user/project', displayTitle: 'project' })])
    const listeners = new Set<() => void>()
    const refreshProjections = vi.fn(async () => {
      state = list([row('cold', { cwd: '/home/user/project', displayTitle: 'Saved conversation', title: 'Saved conversation' })])
      for (const listener of listeners) listener()
    })
    const sessions = { list: { getSnapshot: () => state, subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } } }, refreshProjections }
    const navigation = { ...f.navigation, sessions } as unknown as NavigationCapabilities
    render(<MobileLibrary navigation={navigation} onOpen={f.onOpen} t={t}/>)
    expect(refreshProjections).not.toHaveBeenCalled()
    expect(await screen.findByText('Saved conversation')).toBeTruthy()
    expect(refreshProjections).toHaveBeenCalledExactlyOnceWith('cold')
    expect(f.openSession).not.toHaveBeenCalled()
  })
  it('defers catalog enrichment until first paint and does no enrichment while hidden', async () => {
    vi.useFakeTimers()
    const f = fixture()
    const callbacks: IntersectionObserverCallback[] = []
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback: IntersectionObserverCallback) { callbacks.push(callback) }
      observe() {} disconnect() {}
    })
    const refreshProjections = vi.fn(() => new Promise<void>(() => {}))
    const state = list(Array.from({ length: 8 }, (_, i) => row(String(i), { displayTitle: 'project' })))
    const navigation = { ...f.navigation, sessions: { list: { getSnapshot: () => state, subscribe: () => () => {} }, refreshProjections } } as unknown as NavigationCapabilities
    const page = render(<MobileLibrary navigation={navigation} onOpen={f.onOpen} t={t} visible={false}/>)
    expect(callbacks).toHaveLength(0)
    expect(refreshProjections).not.toHaveBeenCalled()
    page.rerender(<MobileLibrary navigation={navigation} onOpen={f.onOpen} t={t} visible/>)
    expect(callbacks).toHaveLength(0)
    expect(refreshProjections).not.toHaveBeenCalled()
    await act(async () => { await vi.advanceTimersByTimeAsync(20) })
    expect(callbacks).toHaveLength(8)
    await act(async () => {
      for (const callback of callbacks) callback([{ isIntersecting: true }] as IntersectionObserverEntry[], {} as IntersectionObserver)
    })
    expect(refreshProjections).toHaveBeenCalledTimes(2)
    page.unmount()
  })
})

it('marks a retained running row as stale while the connection is not ready', () => {
  const f = fixture()
  const state = list([row('one', { running: true })], 'one')
  const navigation = { ...f.navigation, sessions: { list: { getSnapshot: () => state, subscribe: () => () => {} } } } as unknown as NavigationCapabilities
  const page = render(<MobileLibrary navigation={navigation} onOpen={f.onOpen} syncing t={t}/>)
  expect(screen.getByText(en.syncing)).toBeTruthy()
  expect(screen.queryByText(en.running)).toBeNull()
  page.rerender(<MobileLibrary navigation={navigation} onOpen={f.onOpen} syncing={false} t={t}/>)
  expect(screen.getByText(en.running)).toBeTruthy()
})

it('opens a recent title through the workspace before the official list replaces the preview', async () => {
  const f = fixture()
  window.__DSH_MOBILE_SHELL__ = { bridgeVersion: 1 }
  vi.stubGlobal('fetch', vi.fn(async () => Response.json([{ id: 'one', title: 'Recent title' }])))
  let state = { ...list([]), phase: 'pending' } as SessionListState
  let notify = () => {}
  const feed = { getSnapshot: () => state, subscribe(fn: () => void) { notify = fn; return () => {} } }
  const recentTitles = new RecentTitles()
  recentTitles.start()
  expect(fetch).toHaveBeenCalledOnce()
  const navigation = { ...f.navigation, recentTitles, sessions: { list: feed } } as unknown as NavigationCapabilities
  render(<MobileLibrary navigation={navigation} onOpen={f.onOpen} t={t}/>)
  fireEvent.click(await screen.findByText('Recent title'))
  expect(fetch).toHaveBeenCalledOnce()
  expect(f.openSession).toHaveBeenCalledWith('one')
  act(() => { state = list([]); notify() })
  expect(screen.queryByText('Recent title')).toBeNull()
  expect(screen.getByText(en.noSessions)).toBeTruthy()
})

it('retries a pending catalog once, leaves a refresh action and stops when ready', async () => {
  vi.useFakeTimers()
  const f = fixture()
  let state = { ...list([]), phase: 'pending' } as SessionListState
  let notify = () => {}
  const refresh = vi.fn(async () => {})
  const feed = { getSnapshot: () => state, subscribe(fn: () => void) { notify = fn; return () => {} } }
  const navigation = { ...f.navigation, sessions: { list: feed, refresh } } as unknown as NavigationCapabilities
  render(<MobileLibrary navigation={navigation} onOpen={f.onOpen} t={t}/>)
  await act(async () => { vi.advanceTimersByTime(30_000) })
  expect(refresh).toHaveBeenCalledOnce()
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.retryList })) })
  expect(refresh).toHaveBeenCalledTimes(2)
  act(() => { state = list([]); notify() })
  expect(screen.queryByText(en.retryList)).toBeNull()
  act(() => vi.advanceTimersByTime(30_000))
  expect(refresh).toHaveBeenCalledTimes(2)
})

it('releases unused native titles and never starts a desktop preview', async () => {
  vi.useFakeTimers()
  const request = vi.fn(async (_url: string, _options: RequestInit) => Response.json([]))
  vi.stubGlobal('fetch', request)
  const titles = new RecentTitles()
  titles.start()
  expect(request).not.toHaveBeenCalled()
  window.__DSH_MOBILE_SHELL__ = { bridgeVersion: 1 }
  titles.start()
  const signal = request.mock.calls[0]![1].signal!
  vi.advanceTimersByTime(30_000)
  expect(signal.aborted).toBe(true)
  titles.start()
  await titles.take(new AbortController().signal)
  expect(request).toHaveBeenCalledTimes(2)
})

it('adopts the parser request once and falls back to a fresh read on transport failure', async () => {
  window.__DSH_MOBILE_SHELL__ = { bridgeVersion: 1 }
  vi.stubGlobal('fetch', vi.fn(async () => Response.json([{ id: 'late', title: 'Retry' }])))
  const titles = new RecentTitles()
  const first = [{ id: 'first', title: 'Early' }]
  try {
    window.__dshMobileTakeRecent = () => ({ controller: new AbortController(), result: Promise.resolve(first) })
    titles.start()
    expect(await titles.take(new AbortController().signal)).toEqual(first)
    expect(fetch).not.toHaveBeenCalled()
    window.__dshMobileTakeRecent = () => ({ controller: new AbortController(), result: Promise.resolve(null) })
    titles.start()
    expect(await titles.take(new AbortController().signal)).toEqual([{ id: 'late', title: 'Retry' }])
    expect(fetch).toHaveBeenCalledOnce()
  } finally { delete window.__dshMobileTakeRecent }
})
