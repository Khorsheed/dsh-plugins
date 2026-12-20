// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHandwritingDocument } from '@khorsheed/dsh-client-ui-handwriting/src/model.ts'
import { followHandwritingSave, pendingHandwriting } from '../src/client/handwriting-recovery.ts'

afterEach(() => { vi.useRealTimers() })

describe('handwriting confirmation', () => {
  it('holds reads while writing, backs off, and waits for reconnect after the retry window', async () => {
    vi.useFakeTimers()
    let drawing = true
    const pending = pendingHandwriting(createHandwritingDocument(), '{}')
    const check = vi.fn(async () => 'unknown' as const)
    followHandwritingSave(pending, check, () => drawing ? 400 : 0)
    await vi.advanceTimersByTimeAsync(4_000)
    expect(check).not.toHaveBeenCalled()
    drawing = false
    await vi.advanceTimersByTimeAsync(180_000)
    expect(check).toHaveBeenCalledTimes(5)
    window.dispatchEvent(new Event('online'))
    window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(5)
    expect(check).toHaveBeenCalledTimes(6)
    pending.controller.abort()
    window.dispatchEvent(new Event('online'))
    await vi.advanceTimersByTimeAsync(90_000)
    expect(check).toHaveBeenCalledTimes(6)
  })
})
