// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MobilePanels, type MobilePanelService, type MobilePanelTab } from '../src/client/panels.ts'
import { MobilePanelEntry, MobilePanelNavigation } from '../src/client/MobilePanelNavigation.tsx'
import { MOBILE_CSS } from '../src/client/styles.ts'
import { en } from '../src/client/locales.ts'

const t = ((key: keyof typeof en) => en[key]) as never
const owned: MobilePanels[] = []
afterEach(() => { cleanup(); for (const panels of owned.splice(0)) panels.dispose(); document.body.innerHTML = '' })
function fixture() {
  document.body.innerHTML = '<div data-sidebar-right-panel="fullscreen" data-sidebar-right-session="s1"><div data-dockkit-host="dock"><textarea>retained draft</textarea></div></div>'
  let expanded = false, active = 'files', session: string | undefined = 's1'
  let tabs: MobilePanelTab[] = [{ id: 'files', title: 'Files', kind: 'files' }, { id: 'canvas', title: 'Canvas', kind: 'canvas' }]
  const listeners = new Set<() => void>()
  const service: MobilePanelService = {
    mounted: { getSnapshot: () => session, subscribe: cb => { listeners.add(cb); return () => { listeners.delete(cb) } } },
    toggleExpanded: vi.fn(() => { expanded = !expanded }), isExpanded: () => expanded,
    active: () => tabs.find(tab => tab.id === active), tabsIn: () => tabs,
    focus: vi.fn(id => { active = id }), close: vi.fn(id => { tabs = tabs.filter(tab => tab.id !== id); active = tabs[0]?.id ?? '' }),
    openTab: vi.fn(() => { tabs = [...tabs, { id: 'guide', title: 'Start', kind: 'guide' }]; active = 'guide' }),
  }
  const panels = new MobilePanels(document); owned.push(panels); panels.setActive(true); panels.set(service)
  return { panels, service, listeners, setSession: (id: string | undefined) => { session = id; for (const listener of listeners) listener() } }
}
it('uses owner operations for open, switch, add, close and return, retaining the existing body', () => {
  const f = fixture(), original = document.querySelector('textarea')
  render(<><MobilePanelEntry panels={f.panels} beforeOpen={() => {}} t={t}/><MobilePanelNavigation panels={f.panels} active prepareNavigation={() => {}} t={t}/></>)
  fireEvent.click(screen.getByRole('button', { name: en.panels }))
  expect(document.documentElement.hasAttribute('data-mobile-panel-open')).toBe(true)
  fireEvent.click(screen.getByRole('tab', { name: 'Canvas' }))
  expect(f.service.focus).toHaveBeenCalledWith('canvas')
  fireEvent.click(screen.getByRole('button', { name: en.addPanel }))
  expect(f.service.openTab).toHaveBeenCalledWith('guide')
  fireEvent.click(screen.getByRole('button', { name: en.closePanel }))
  expect(f.service.close).toHaveBeenCalledWith('guide')
  fireEvent.click(screen.getByRole('button', { name: en.backToChat }))
  expect(document.documentElement.hasAttribute('data-mobile-panel-open')).toBe(false)
  expect(document.querySelector('textarea')).toBe(original)
  expect(original?.value).toBe('retained draft')
})
it('withdraws the replacement when capability or checked anchors disappear', async () => {
  const f = fixture()
  render(<MobilePanelNavigation panels={f.panels} active prepareNavigation={() => {}} t={t}/>)
  expect(document.documentElement.hasAttribute('data-mobile-panel-managed')).toBe(true)
  await act(async () => { document.querySelector('[data-dockkit-host]')!.remove() })
  expect(document.documentElement.hasAttribute('data-mobile-panel-managed')).toBe(false)
  act(() => f.panels.set(undefined))
  expect(f.panels.getSnapshot().available).toBe(false)
  expect(f.listeners.size).toBe(0)
})
it('does not change selection on failed close, and hides when there is no mounted session', () => {
  const f = fixture()
  f.service.close = vi.fn(() => { throw new Error('Owner refused close') })
  f.panels.toggle(); f.panels.close()
  expect(f.panels.getSnapshot()).toMatchObject({ failed: true, activeId: 'files', expanded: true })
  expect(f.panels.getSnapshot().tabs).toHaveLength(2)
  f.setSession(undefined)
  expect(f.panels.getSnapshot().available).toBe(false)
})
it('falls back to native chrome for an older partial service and ignores unknown tab ids', () => {
  const f = fixture()
  f.panels.select('unknown')
  expect(f.service.focus).not.toHaveBeenCalled()
  f.panels.set({ ...f.service, tabsIn: undefined })
  expect(f.panels.getSnapshot()).toMatchObject({ available: true, managed: false })
})

it('moves keyboard focus into the panel and restores chat access on Escape', () => {
  const f = fixture()
  document.body.insertAdjacentHTML('beforeend', '<div data-mobile-frame><div><div data-slot="main"><textarea>chat draft</textarea></div></div></div>')
  render(<><MobilePanelEntry panels={f.panels} beforeOpen={() => {}} t={t}/><MobilePanelNavigation panels={f.panels} active prepareNavigation={() => {}} t={t}/></>)
  const entry = screen.getByRole('button', { name: en.panels })
  fireEvent.click(entry)
  expect(document.activeElement).toBe(screen.getByRole('button', { name: en.backToChat }))
  expect(document.querySelector<HTMLElement>('[data-mobile-frame] > div')!.inert).toBe(true)
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(document.querySelector<HTMLElement>('[data-mobile-frame] > div')!.inert).toBe(false)
  expect(document.activeElement).toBe(entry)
})

it('disables selection on the replacement tab label while keeping the strip scrollable', () => {
  const style = document.createElement('style')
  style.textContent = MOBILE_CSS
  document.head.append(style)
  try {
    const { panels } = fixture()
    panels.toggle()
    render(<MobilePanelNavigation panels={panels} active prepareNavigation={() => {}} t={t}/>)
    const label = screen.getByText('Canvas')
    expect(getComputedStyle(label).userSelect).toBe('none')
    const labelRule = Array.from(style.sheet!.cssRules).find((rule): rule is CSSStyleRule =>
      rule.type === CSSRule.STYLE_RULE && (rule as CSSStyleRule).selectorText.endsWith('[data-mobile-panel-tabs] [role=tab] span'))
    expect(labelRule?.style.getPropertyValue('-webkit-user-select')).toBe('none')
    expect(getComputedStyle(screen.getByRole('tablist')).overflowX).toBe('auto')
    expect(getComputedStyle(document.querySelector('textarea')!).userSelect).not.toBe('none')
  } finally {
    style.remove()
  }
})

it('blocks selection gestures and clears native selection only inside the mounted tab strip', () => {
  const { panels, service } = fixture()
  const answer = document.createElement('p')
  answer.textContent = 'An answer that can be copied'
  document.body.append(answer)
  panels.toggle()
  const view = render(<MobilePanelNavigation panels={panels} active prepareNavigation={() => {}} t={t}/>)
  const label = screen.getByText('Canvas')
  const selection = document.getSelection()!
  const selectStart = () => new Event('selectstart', { bubbles: true, cancelable: true })
  const selectText = (element: HTMLElement) => {
    const range = document.createRange()
    range.selectNodeContents(element)
    selection.removeAllRanges()
    selection.addRange(range)
    fireEvent(document, new Event('selectionchange'))
  }
  try {
    expect(fireEvent(label, selectStart())).toBe(false)
    expect(fireEvent(answer, selectStart())).toBe(true)
    selectText(label)
    expect(selection.toString()).toBe('')
    selectText(answer)
    expect(selection.toString()).toBe(answer.textContent)
    fireEvent.click(label)
    expect(service.focus).toHaveBeenCalledWith('canvas')
    view.unmount()
    document.body.append(label)
    selectText(label)
    expect(selection.toString()).toBe('Canvas')
  } finally {
    selection.removeAllRanges()
  }
})

it('covers a collapsed host track while open and restores native geometry on return', () => {
  const style = document.createElement('style')
  style.textContent = '[data-rightbar-col] { position:relative; }' + MOBILE_CSS
  document.head.append(style)
  document.documentElement.setAttribute('data-dsh-mobile', '')
  document.documentElement.setAttribute('data-mobile-panel-open', '')
  document.body.innerHTML = '<div data-mobile-frame data-rightbar-collapsed><div data-rightbar-col></div></div>'
  const column = document.querySelector<HTMLElement>('[data-rightbar-col]')!
  try {
    const opened = getComputedStyle(column)
    expect(opened.position).toBe('absolute')
    expect(opened.gridArea).toBe('auto')
    expect(opened.width).toBe('100%')
    expect(document.querySelector('[data-rightbar-collapsed]')).not.toBeNull()
    document.documentElement.removeAttribute('data-mobile-panel-open')
    expect(getComputedStyle(column).position).toBe('relative')
  } finally {
    style.remove()
    document.documentElement.removeAttribute('data-dsh-mobile')
    document.documentElement.removeAttribute('data-mobile-panel-open')
  }
})

it('keeps the conversation library from covering a managed panel', () => {
  const style = document.createElement('style')
  style.textContent = '[data-mobile-frame] { padding-left:320px; }' + MOBILE_CSS
  document.head.append(style)
  document.documentElement.setAttribute('data-dsh-mobile', '')
  document.documentElement.setAttribute('data-mobile-library-open', '')
  document.documentElement.setAttribute('data-mobile-panel-open', '')
  document.body.innerHTML = '<div data-mobile-frame><aside data-mobile-library-pane></aside></div>'
  const frame = document.querySelector<HTMLElement>('[data-mobile-frame]')!
  const pane = document.querySelector<HTMLElement>('[data-mobile-library-pane]')!
  try {
    expect(getComputedStyle(pane).display).toBe('none')
    expect(getComputedStyle(frame).paddingLeft).toBe('0')
    document.documentElement.removeAttribute('data-mobile-panel-open')
    expect(getComputedStyle(pane).display).not.toBe('none')
    expect(getComputedStyle(frame).paddingLeft).toBe('320px')
  } finally {
    style.remove()
    document.documentElement.removeAttribute('data-dsh-mobile')
    document.documentElement.removeAttribute('data-mobile-library-open')
    document.documentElement.removeAttribute('data-mobile-panel-open')
  }
})

it('strengthens the library divider only in the dark theme', () => {
  const rules = MOBILE_CSS.split('\n')
  const light = rules.find(line => line.includes('--mobile-divider:') && !line.includes('data-ds-dark-theme'))
  const dark = rules.find(line => line.includes('--mobile-divider:') && line.includes('data-ds-dark-theme'))
  expect(light).toContain('--mobile-divider:var(--dsw-alias-border-l3,var(--mobile-edge))')
  expect(light).not.toContain('--mobile-divider:var(--mobile-divider)')
  expect(dark).toContain('--mobile-divider:var(--dsw-alias-border-l4,')
  expect(MOBILE_CSS).toContain('border-left:1px solid var(--mobile-divider)')
})

it('uses the same soft separator shadow for narrow and wide open libraries', () => {
  const rule = MOBILE_CSS.split('\n').find(line => line.includes('[data-mobile-library-pane] { box-shadow:'))
  expect(rule).toBe('html[data-mobile-library-open] [data-mobile-library-pane] { box-shadow:12px 0 28px color-mix(in srgb,var(--dsw-alias-label-primary) 12%,transparent); }')
})

it('replaces only the native panel entry and removes the unused hero action space', () => {
  const style = document.createElement('style')
  style.textContent = MOBILE_CSS
  document.head.append(style)
  document.documentElement.setAttribute('data-dsh-mobile', '')
  document.body.innerHTML = '<div data-phase="hero"></div><nav data-mobile-toolbar data-library="false"><button data-mobile-panel-entry>Panel</button><button data-mobile-new="true">New</button></nav><button data-sidebar-right-expand>Native panel</button>'
  const native = document.querySelector<HTMLElement>('[data-sidebar-right-expand]')!
  const newButton = document.querySelector<HTMLElement>('[data-mobile-new]')!
  try {
    expect(getComputedStyle(native).display).toBe('none')
    expect(getComputedStyle(newButton).display).toBe('none')
    document.querySelector('[data-mobile-panel-entry]')!.remove()
    expect(getComputedStyle(native).display).not.toBe('none')
    document.querySelector('[data-phase]')!.remove()
    expect(getComputedStyle(newButton).display).not.toBe('none')
    document.documentElement.removeAttribute('data-dsh-mobile')
    expect(getComputedStyle(native).display).not.toBe('none')
  } finally {
    style.remove()
    document.documentElement.removeAttribute('data-dsh-mobile')
  }
})

it('exposes all opened tabs and supports arrow-key selection without a dropdown', () => {
  const f = fixture()
  f.panels.toggle()
  render(<MobilePanelNavigation panels={f.panels} active prepareNavigation={() => {}} t={t}/>)
  expect(screen.queryByRole('combobox')).toBeNull()
  expect(screen.getAllByRole('tab')).toHaveLength(2)
  const files = screen.getByRole('tab', { name: 'Files' })
  expect(files.getAttribute('aria-selected')).toBe('true')
  fireEvent.keyDown(files, { key: 'ArrowRight' })
  const canvas = screen.getByRole('tab', { name: 'Canvas' })
  expect(canvas.getAttribute('aria-selected')).toBe('true')
  expect(document.activeElement).toBe(canvas)
})

it('does not re-read panel state for streaming text or history node insertion', async () => {
  const f = fixture()
  document.body.insertAdjacentHTML('beforeend', '<div data-conversation-scroll><div data-slot="conversation.session"><p>First</p></div></div>')
  await act(async () => {})
  const read = vi.spyOn(f.service, 'tabsIn')
  await act(async () => {
    const history = document.querySelector('[data-slot="conversation.session"]')!
    history.querySelector('p')!.firstChild!.textContent = 'Next token'
    history.insertAdjacentHTML('beforeend', '<p>Next paragraph</p>')
  })
  expect(read).not.toHaveBeenCalled()
  await act(async () => { document.querySelector('[data-dockkit-host]')!.remove() })
  expect(f.panels.getSnapshot().managed).toBe(false)
})

it('ignores unrelated boot mutations and finds a sidebar mounted after its session', async () => {
  const f = fixture()
  await act(async () => { document.querySelector('[data-sidebar-right-panel]')!.remove() })
  const read = vi.spyOn(f.service, 'tabsIn')
  await act(async () => {
    const bootSurface = document.body.appendChild(document.createElement('div'))
    for (let index = 0; index < 100; index++) {
      const row = bootSurface.appendChild(document.createElement('button'))
      row.setAttribute('aria-selected', 'true')
    }
  })
  expect(read).not.toHaveBeenCalled()
  await act(async () => {
    document.body.insertAdjacentHTML('beforeend', '<section><div data-sidebar-right-panel data-sidebar-right-session="s1"><div data-dockkit-host></div></div></section>')
  })
  expect(read).toHaveBeenCalledTimes(1)
  expect(f.panels.getSnapshot().managed).toBe(true)
})

it('observes the sidebar only during mobile display with a mounted session', async () => {
  const observe = vi.spyOn(MutationObserver.prototype, 'observe')
  const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect')
  try {
    const f = fixture()
    expect(observe).toHaveBeenCalledTimes(1)
    f.panels.setActive(false)
    expect(disconnect).toHaveBeenCalledTimes(1)
    f.setSession(undefined)
    f.panels.setActive(true)
    expect(observe).toHaveBeenCalledTimes(1)
    await act(async () => { document.querySelector('[data-dockkit-host]')!.remove() })
    f.setSession('s1')
    expect(observe).toHaveBeenCalledTimes(2)
    expect(f.panels.getSnapshot()).toMatchObject({ available: true, managed: false })
    f.panels.set(undefined)
    expect(disconnect).toHaveBeenCalledTimes(2)
  } finally {
    observe.mockRestore()
    disconnect.mockRestore()
  }
})

it('keeps one touch strip across dock, fullscreen and compact without blocking docked chat', () => {
  const f = fixture()
  let fullscreen = false
  f.service.isFullscreen = () => fullscreen
  f.service.enterFullscreen = () => { fullscreen = true }
  f.service.exitFullscreen = () => { fullscreen = false }
  document.body.insertAdjacentHTML('beforeend', '<div data-mobile-frame><div><div data-slot="main"></div></div></div>')
  const main = document.querySelector<HTMLElement>('[data-mobile-frame] > div')!
  const original = window.innerWidth
  const resize = (width: number) => act(() => {
    Object.defineProperty(window, 'innerWidth', { value: width, configurable: true })
    window.dispatchEvent(new Event('resize'))
  })
  try {
    resize(1194)
    render(<MobilePanelNavigation panels={f.panels} active prepareNavigation={vi.fn()} t={t}/>)
    act(() => f.panels.toggle())
    expect(document.documentElement.hasAttribute('data-mobile-panel-docked')).toBe(true)
    const tabs = screen.getByRole('tablist')
    expect(main.inert).toBeFalsy()
    expect(screen.queryByRole('button', { name: en.backToChat })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: en.expandPanel }))
    expect(main.inert).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: en.dockPanel }))
    expect(main.inert).toBe(false)
    expect(screen.getByRole('tablist')).toBe(tabs)
    resize(820)
    expect(main.inert).toBe(true)
    expect(screen.queryByRole('button', { name: en.expandPanel })).toBeNull()
    expect(document.documentElement.hasAttribute('data-mobile-panel-docked')).toBe(false)
    expect(screen.getByRole('tablist')).toBeTruthy()
    expect(f.service.toggleExpanded).toHaveBeenCalledOnce()
    expect(document.querySelector('textarea')?.value).toBe('retained draft')
  } finally { resize(original) }
})

it('skips local pen updates but still processes a concurrent dock change', async () => {
  const f = fixture()
  const dock = document.querySelector('[data-dockkit-host]')!
  dock.innerHTML = '<div data-handwriting-editor></div>'
  await Promise.resolve()
  const read = vi.spyOn(f.service.mounted, 'getSnapshot')
  const editor = dock.firstElementChild!
  editor.append(document.createElement('canvas'))
  await Promise.resolve()
  expect(read).not.toHaveBeenCalled()
  editor.replaceChildren()
  dock.remove()
  await Promise.resolve()
  expect(read).toHaveBeenCalledOnce()
  expect(f.panels.getSnapshot().managed).toBe(false)
})

it('keeps session recovery in the full-screen tab strip without replacing the editing surface', () => {
  const { panels } = fixture()
  panels.toggle()
  const original = document.querySelector('textarea')
  const run = vi.fn()
  const props = { panels, active: true, prepareNavigation: () => {}, t }
  const ui = render(<MobilePanelNavigation {...props} retry={{ label: 'Recovering', run }} />)
  const retry = screen.getByRole('button', { name: /Recovering/ })
  expect(retry.closest('[data-mobile-panel-navigation]')).toBeTruthy()
  fireEvent.click(retry)
  expect(run).toHaveBeenCalledOnce()
  ui.rerender(<MobilePanelNavigation {...props}/>)
  expect(screen.queryByRole('button', { name: /Recovering/ })).toBeNull()
  expect(document.querySelector('textarea')).toBe(original)
})
