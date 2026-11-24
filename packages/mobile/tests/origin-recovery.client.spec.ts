// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { installOriginRecovery, MobileOriginRecovery } from '../src/client/originRecovery.ts'

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

it('reports a host 530 once and clears it after a healthy response', async () => {
  const recovery = new MobileOriginRecovery(), changed = vi.fn()
  recovery.subscribe(changed)
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(new Response('', { status: 530 }))
    .mockResolvedValueOnce(new Response('', { status: 530 }))
    .mockResolvedValueOnce(new Response('', { status: 401 })))
  const dispose = installOriginRecovery(window, recovery)
  expect((await window.fetch('/api/reader/entryFetchStates')).status).toBe(530)
  expect((await window.fetch('/api/reader/entryFetchStates')).status).toBe(530)
  expect(recovery.getSnapshot()).toBe(true)
  expect(changed).toHaveBeenCalledOnce()
  await window.fetch('/api/session/list')
  expect(recovery.getSnapshot()).toBe(false)
  expect(changed).toHaveBeenCalledTimes(2)
  dispose()
})

it('ignores third-party 530 responses and restores fetch on dispose', async () => {
  const recovery = new MobileOriginRecovery(), original = vi.fn(async () => new Response('', { status: 530 }))
  vi.stubGlobal('fetch', original)
  const dispose = installOriginRecovery(window, recovery)
  await window.fetch('https://other.example.test/api')
  expect(recovery.getSnapshot()).toBe(false)
  expect(window.fetch).not.toBe(original)
  dispose()
  expect(window.fetch).toBe(original)
  expect(recovery.getSnapshot()).toBe(false)
})

it('propagates transport errors without turning them into origin guidance', async () => {
  const recovery = new MobileOriginRecovery()
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
  installOriginRecovery(window, recovery)
  await expect(window.fetch('/api/session/list')).rejects.toThrow('Failed to fetch')
  expect(recovery.getSnapshot()).toBe(false)
})
