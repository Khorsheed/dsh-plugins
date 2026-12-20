// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { installForegroundRecovery } from '../src/client/foreground.ts'
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })
it('coalesces native and visibility resumes, does not reconnect on initial visibility, and cancels disposal', () => {
  vi.useFakeTimers();let visible='visible'
  vi.spyOn(document,'visibilityState','get').mockImplementation(()=>visible as DocumentVisibilityState)
  const reconnect=vi.fn(),dispose=installForegroundRecovery(window,reconnect)
  document.dispatchEvent(new Event('visibilitychange'));vi.advanceTimersByTime(200);expect(reconnect).not.toHaveBeenCalled()
  visible='hidden';document.dispatchEvent(new Event('visibilitychange'))
  visible='visible';document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new Event('dsh-mobile-foreground'))
  vi.advanceTimersByTime(200);expect(reconnect).toHaveBeenCalledOnce()
  window.dispatchEvent(new Event('dsh-mobile-foreground'));dispose();vi.advanceTimersByTime(200);expect(reconnect).toHaveBeenCalledOnce()
})

it('preserves healthy startup and brief interruptions while recovering a long suspension once', () => {
  vi.useFakeTimers(); let visible: DocumentVisibilityState = 'visible', state = 'connected'
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visible)
  const reconnect = vi.fn(), dispose = installForegroundRecovery(window, reconnect, () => state)
  window.dispatchEvent(new Event('dsh-mobile-foreground')); vi.advanceTimersByTime(200)
  expect(reconnect).not.toHaveBeenCalled()
  visible = 'hidden'; document.dispatchEvent(new Event('visibilitychange')); vi.advanceTimersByTime(2000)
  visible = 'visible'; document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('dsh-mobile-foreground')); vi.advanceTimersByTime(200)
  expect(reconnect).not.toHaveBeenCalled()
  visible = 'hidden'; document.dispatchEvent(new Event('visibilitychange')); vi.advanceTimersByTime(20000)
  visible = 'visible'; document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('dsh-mobile-foreground')); vi.advanceTimersByTime(200)
  expect(reconnect).toHaveBeenCalledOnce()
  window.dispatchEvent(new Event('dsh-mobile-foreground')); vi.advanceTimersByTime(200); expect(reconnect).toHaveBeenCalledOnce()
  vi.advanceTimersByTime(1500); state = 'disconnected'; window.dispatchEvent(new Event('dsh-mobile-foreground')); vi.advanceTimersByTime(200)
  expect(reconnect).toHaveBeenCalledTimes(2)
  dispose()
})
it('cancels a queued resume when the page goes hidden again', () => {
  vi.useFakeTimers(); let visible: DocumentVisibilityState = 'visible'
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visible)
  const reconnect = vi.fn(), dispose = installForegroundRecovery(window, reconnect)
  window.dispatchEvent(new Event('dsh-mobile-foreground'))
  visible = 'hidden'; document.dispatchEvent(new Event('visibilitychange')); vi.advanceTimersByTime(1000)
  expect(reconnect).not.toHaveBeenCalled(); dispose()
})

it('reconciles a healthy foreground resume without forcing a physical reconnect', () => {
  vi.useFakeTimers()
  const reconnect = vi.fn(), resume = vi.fn()
  const dispose = installForegroundRecovery(window, reconnect, () => 'connected', resume)
  window.dispatchEvent(new Event('dsh-mobile-foreground'))
  window.dispatchEvent(new Event('dsh-mobile-foreground'))
  vi.advanceTimersByTime(200)
  expect(reconnect).not.toHaveBeenCalled()
  expect(resume).toHaveBeenCalledOnce()
  dispose()
})

it('does not restart a healthy foreground session after a long visible interval or interrupt a reconnect', () => {
  vi.useFakeTimers()
  let visible: DocumentVisibilityState = 'visible', state = 'connected'
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visible)
  const reconnect = vi.fn(), dispose = installForegroundRecovery(window, reconnect, () => state)
  vi.advanceTimersByTime(90_000)
  window.dispatchEvent(new Event('dsh-mobile-foreground'))
  vi.advanceTimersByTime(200)
  expect(reconnect).not.toHaveBeenCalled()
  visible = 'hidden'; document.dispatchEvent(new Event('visibilitychange'))
  vi.advanceTimersByTime(8000)
  visible = 'visible'; document.dispatchEvent(new Event('visibilitychange'))
  state = 'connecting'
  vi.advanceTimersByTime(200)
  expect(reconnect).not.toHaveBeenCalled()
  dispose()
})
