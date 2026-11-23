// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PencilKitProvider } from '../src/provider.ts'
import { createHandwritingDocument } from '../src/model.ts'

function nativeShell(postMessage: (value: unknown) => void): void {
  window.__DSH_MOBILE_SHELL__ = { bridgeVersion: 1, capabilities: ['handwriting'] }
  window.webkit = { messageHandlers: { dshMobile: { postMessage } } }
}

afterEach(() => {
  delete window.__DSH_MOBILE_SHELL__
  delete window.webkit
  vi.useRealTimers()
})

describe('PencilKit provider protocol', () => {
  it('rejects when the native capability is absent', async () => {
    await expect(new PencilKitProvider().open(createHandwritingDocument())).rejects.toThrow('native handwriting is unavailable')
  })

  it('correlates responses by request id and normalizes the returned document', async () => {
    let request: { requestId: string } | undefined
    nativeShell(value => { request = value as typeof request })
    const provider = new PencilKitProvider()
    const opening = provider.open(createHandwritingDocument())
    expect(request).toBeDefined()
    const stale = new CustomEvent('dsh-handwriting-result', { detail: { requestId: 'stale', status: 'error', message: 'stale' } })
    window.dispatchEvent(stale)
    window.dispatchEvent(new CustomEvent('dsh-handwriting-result', { detail: { requestId: request!.requestId, status: 'done', document: { width: 1200, height: 900, strokes: [] }, pngBase64: 'AA==' } }))
    const result = await opening
    expect(result.document.width).toBe(1200)
    expect(result.png?.size).toBe(1)
  })

  it('turns cancellation into a non-success result', async () => {
    let request: { requestId: string } | undefined
    nativeShell(value => { request = value as typeof request })
    const opening = new PencilKitProvider().open(createHandwritingDocument())
    window.dispatchEvent(new CustomEvent('dsh-handwriting-result', { detail: { requestId: request!.requestId, status: 'cancelled' } }))
    await expect(opening).rejects.toThrow('cancelled')
  })

  it('times out without a response', async () => {
    vi.useFakeTimers()
    nativeShell(() => undefined)
    const opening = new PencilKitProvider(100).open(createHandwritingDocument())
    const expectation = expect(opening).rejects.toThrow('native handwriting timed out')
    await vi.advanceTimersByTimeAsync(101)
    await expectation
  })
})
