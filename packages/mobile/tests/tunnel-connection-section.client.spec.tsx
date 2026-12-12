// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TunnelConnectionSection } from '../src/client/TunnelConnectionSection.tsx'
import { en } from '../src/client/locales.ts'
import { TUNNEL_PATH, type MobileTunnelStatus } from '../src/protocol.ts'

const t = (key: keyof typeof en) => en[key]
const origin = 'https://live-one-two-three.trycloudflare.com'

function response(state: MobileTunnelStatus, ok = true) {
  return { ok, json: async () => state }
}

function fixture(initial: MobileTunnelStatus) {
  const fetcher = vi.fn().mockResolvedValue(response(initial))
  vi.stubGlobal('fetch', fetcher)
  const view = render(<TunnelConnectionSection t={t} />)
  return { fetcher, view }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('shows the managed address and disables or re-enables the existing tunnel', async () => {
  const fetcher = fixture({ state: 'ready', origin, originUpdatedAt: '2026-12-10T17:11:00.000Z' }).fetcher
  fireEvent.click(await screen.findByRole('button', { name: en.tunnelDisable }))
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(3))
  expect(fetcher.mock.calls[1]?.[1]).toMatchObject({ method: 'POST', body: JSON.stringify({ action: 'disable' }) })
  expect(screen.getByText(origin.replace('https://', ''))).toBeTruthy()
  expect(document.querySelector('time')?.getAttribute('datetime')).toBe('2026-12-10T17:11:00.000Z')
})

it('follows starting to ready and stops polling after settling', async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(response({ state: 'off', origin: null }))
    .mockResolvedValueOnce(response({ state: 'starting', origin: null }))
    .mockResolvedValue(response({ state: 'ready', origin }))
  vi.stubGlobal('fetch', fetcher)
  render(<TunnelConnectionSection t={t} />)
  fireEvent.click(await screen.findByRole('button', { name: en.tunnelEnable }))
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2))
  vi.useFakeTimers()
  await act(async () => { await vi.advanceTimersByTimeAsync(5_000) })
  expect(screen.getByRole('button', { name: en.tunnelDisable })).toBeTruthy()
  expect(fetcher).toHaveBeenCalledTimes(3)
  await act(async () => { await vi.advanceTimersByTimeAsync(15_000) })
  expect(fetcher).toHaveBeenCalledTimes(3)
})

it('reports a failed read and retries without creating any login', async () => {
  const fetcher = vi.fn().mockResolvedValue({ ok: false, json: async () => ({}) })
  vi.stubGlobal('fetch', fetcher)
  render(<TunnelConnectionSection t={t} />)
  expect((await screen.findByRole('alert')).textContent).toBe(en.connectError)
  fireEvent.click(screen.getByRole('button', { name: en.directoryRetry }))
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2))
  expect(fetcher.mock.calls.every(call => String(call[0]) === TUNNEL_PATH)).toBe(true)
})

it('shows the failing detail and does not offer an unsupported tunnel', async () => {
  fixture({ state: 'error', origin, detail: 'bind: unavailable' })
  expect(await screen.findByText('bind: unavailable')).toBeTruthy()
  cleanup()
  fixture({ state: 'unsupported', origin: null, reason: 'no-cloudflared' })
  expect(await screen.findByText(en.tunnelNoCloudflared)).toBeTruthy()
  expect(screen.queryByRole('button', { name: en.tunnelEnable })).toBeNull()
})

it('rejects an invalid response instead of inventing a tunnel state', async () => {
  const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ state: 'unexpected' }) })
  vi.stubGlobal('fetch', fetcher)
  render(<TunnelConnectionSection t={t} />)
  expect(await screen.findByRole('button', { name: en.directoryRetry })).toBeTruthy()
  expect(screen.queryByRole('button', { name: en.tunnelEnable })).toBeNull()
})

it('aborts the initial read and interval on unmount', async () => {
  const fetcher = vi.fn().mockResolvedValue(response({ state: 'starting', origin: null }))
  vi.stubGlobal('fetch', fetcher)
  const view = render(<TunnelConnectionSection t={t} />)
  await screen.findByText(en.tunnelStarting)
  const controller = vi.spyOn(AbortController.prototype, 'abort')
  view.unmount()
  expect(controller).toHaveBeenCalled()
})
