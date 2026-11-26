// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MobileSessionActions } from '../src/client/MobileSessionActions.tsx'
import type { MobileSessionAction } from '../src/client/surface.ts'
import { en } from '../src/client/locales.ts'

const t = (key: keyof typeof en) => en[key]
afterEach(() => { cleanup(); document.body.innerHTML = '' })
function action(label: string, menu = false, disabled = false): MobileSessionAction {
  const button = document.createElement('button')
  button.setAttribute('aria-label', label)
  if (menu) button.setAttribute('aria-haspopup', 'menu')
  button.disabled = disabled
  button.innerHTML = '<svg viewBox="0 0 16 16"><path d="M1 1h14v14H1z"/></svg>'
  document.body.append(button)
  return { button, label, disabled, menu }
}
function source(initial: readonly MobileSessionAction[]) {
  let actions = initial
  const listeners = new Set<() => void>()
  return {
    getActions: () => actions,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    invoke: vi.fn((action: MobileSessionAction) => { action.button.click() }),
    set(next: readonly MobileSessionAction[]) { actions = next; for (const listener of listeners) listener() },
  }
}
it('presents dynamic actions as labelled rows and invokes their original owners', () => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
  const first = action('Request inspector'), second = action('More conversation views', true)
  const feed = source([first]), opened = vi.fn()
  first.button.addEventListener('click', opened)
  render(<MobileSessionActions surface={feed} t={t}/>)
  fireEvent.click(screen.getByRole('button', { name: en.sessionActions }))
  expect(screen.getByRole('dialog', { name: en.sessionActions }).open).toBe(true)
  expect(screen.getAllByRole('button', { name: 'Request inspector' })).toHaveLength(2)
  act(() => { feed.set([first, second]) })
  const dialog = screen.getByRole('dialog', { name: en.sessionActions })
  expect(dialog.querySelectorAll('[data-mobile-session-action]')).toHaveLength(2)
  expect(dialog.querySelector('[data-mobile-session-action-icon] svg')).not.toBeNull()
  expect(dialog.querySelector('[aria-haspopup="menu"]')).not.toBeNull()
  fireEvent.click(dialog.querySelector('[data-mobile-session-action]')!)
  expect(feed.invoke).toHaveBeenCalledExactlyOnceWith(first)
  expect(opened).toHaveBeenCalledOnce()
  expect(dialog.open).toBe(false)
})
it('hides the launcher without actions and keeps disabled actions disabled', () => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
  const empty = source([])
  const page = render(<MobileSessionActions surface={empty} t={t}/>)
  expect(document.querySelector('[data-mobile-session-actions-open]')).toBeNull()
  const disabled = action('Unavailable', false, true), feed = source([disabled])
  page.rerender(<MobileSessionActions surface={feed} t={t}/>)
  fireEvent.click(screen.getByRole('button', { name: en.sessionActions }))
  expect((screen.getByRole('dialog', { name: en.sessionActions }).querySelector('[data-mobile-session-action]') as HTMLButtonElement).disabled).toBe(true)
})
