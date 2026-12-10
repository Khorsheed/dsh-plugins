// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ConnectPhone } from '../src/client/ConnectPhone.tsx'
import { en } from '../src/client/locales.ts'
import { TUNNEL_PATH } from '../src/protocol.ts'
const t = (key: keyof typeof en) => en[key]
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks() })
function fixture() {
  const connect = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ state: 'ready', origin: 'https://phone.example.test' }) })
    .mockResolvedValue({ ok: true, json: async () => ({ loginUrl: 'https://phone.example.test/?token=private', origin: 'https://phone.example.test' }) })
  const tunnel = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ state: 'off', origin: null }) })
  const fetcher = vi.fn((url: unknown, options?: unknown) => String(url).includes(TUNNEL_PATH) ? tunnel(url, options) : connect(url, options))
  vi.stubGlobal('fetch', fetcher)
  const view = render(<ConnectPhone t={t}/>); return { fetcher, connect, tunnel, view }
}
it('waits for a user action, renders locally, and clears the QR on hide and page background', async () => {
  const f = fixture()
  await screen.findByRole('button', { name: en.connectGenerate })
  expect(f.connect).toHaveBeenCalledTimes(1); expect(screen.queryByRole('img')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en.connectGenerate }))
  await screen.findByRole('img', { name: en.connectQR })
  expect(f.connect.mock.calls[1]?.[1]).toMatchObject({ method: 'POST', credentials: 'same-origin', cache: 'no-store' })
  expect(document.body.textContent).not.toContain('token=private')
  expect(localStorage.length).toBe(0)
  fireEvent.click(screen.getByRole('button', { name: en.connectHide }))
  expect(screen.queryByRole('img')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en.connectGenerate })); await screen.findByRole('img')
  act(() => { window.dispatchEvent(new Event('pagehide')) })
  expect(screen.queryByRole('img')).toBeNull()
})
it('shows the last update time for the current managed public address', async () => {
  const origin = 'https://live-one-two-three.trycloudflare.com'
  const originUpdatedAt = '2026-12-10T17:11:00.000Z'
  const connect = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ state: 'ready', origin }) })
  const tunnel = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ state: 'ready', origin, originUpdatedAt }) })
  vi.stubGlobal('fetch', vi.fn((url: unknown, options?: unknown) => String(url).includes(TUNNEL_PATH) ? tunnel(url, options) : connect(url, options)))
  render(<ConnectPhone t={t}/>)
  const formatted = new Date(originUpdatedAt).toLocaleString(undefined, { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
  const time = await screen.findByText(formatted)
  expect(time.getAttribute('datetime')).toBe(originUpdatedAt)
  expect(document.querySelector('[data-connect-updated]')?.textContent).toContain(en.connectOriginUpdated)
})
it('hides after two minutes without claiming the bearer credential has expired', async () => {
  fixture(); await screen.findByRole('button', { name: en.connectGenerate })
  vi.useFakeTimers()
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: en.connectGenerate }))
    await vi.dynamicImportSettled()
  })
  expect(screen.getByRole('img')).toBeTruthy()
  act(() => { vi.advanceTimersByTime(120_000) })
  expect(screen.queryByRole('img')).toBeNull()
  expect(screen.getByText(en.connectPrivacy)).toBeTruthy()
})
it('aborts pending generation when leaving, so a late response cannot redisplay a secret', async () => {
  const f = fixture(); await screen.findByRole('button', { name: en.connectGenerate })
  let resolve!: (value: unknown) => void
  f.connect.mockImplementationOnce(() => new Promise(done => { resolve = done }))
  fireEvent.click(screen.getByRole('button', { name: en.connectGenerate }))
  act(() => { window.dispatchEvent(new Event('pagehide')) })
  await act(async () => { resolve({ ok: true, json: async () => ({ loginUrl: 'https://phone.example.test/?token=late' }) }) })
  expect(screen.queryByRole('img')).toBeNull()
})

it('keeps the QR hidden if the encoder loads after the page is hidden', async () => {
  const encodeLoginQR = vi.fn(() => ({ size: 29, path: 'M4 4h1v1h-1z' }))
  let finishImport!: (encoder: { encodeLoginQR: typeof encodeLoginQR }) => void
  const loadEncoder = vi.fn(() => new Promise<{ encodeLoginQR: typeof encodeLoginQR }>(resolve => { finishImport = resolve }))
  vi.doMock('../src/client/login-qr.ts', loadEncoder)
  try {
    fixture()
    await screen.findByRole('button', { name: en.connectGenerate })
    expect(loadEncoder).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: en.connectGenerate }))
    await waitFor(() => expect(loadEncoder).toHaveBeenCalledTimes(1))
    act(() => { window.dispatchEvent(new Event('pagehide')) })
    await act(async () => { finishImport({ encodeLoginQR }) })
    expect(screen.queryByRole('img')).toBeNull()
    expect(encodeLoginQR).not.toHaveBeenCalled()
  } finally {
    vi.doUnmock('../src/client/login-qr.ts')
  }
})
it('shows setup and retry states without requesting a login link automatically', async () => {
  const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ state: 'untrusted-origin', origin: 'https://phone.example.test' }) })
  vi.stubGlobal('fetch', fetcher); render(<ConnectPhone t={t}/>)
  await screen.findByText(en.connectUntrusted)
  expect(screen.queryByRole('button', { name: en.connectGenerate })).toBeNull()
  fetcher.mockResolvedValue({ ok: false }); fireEvent.click(screen.getByRole('button', { name: en.directoryRetry }))
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(en.connectError))
})

it('checks an exposed QR again and removes it when the public path fails', async () => {
  const f = fixture(); await screen.findByRole('button', { name: en.connectGenerate })
  vi.useFakeTimers()
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: en.connectGenerate }))
    await vi.dynamicImportSettled()
  })
  expect(screen.getByRole('img')).toBeTruthy()
  f.connect.mockResolvedValue({ ok: true, json: async () => ({ state: 'unreachable', origin: 'https://phone.example.test' }) })
  await act(async () => { await vi.advanceTimersByTimeAsync(15_000) })
  expect(screen.queryByRole('img')).toBeNull()
  expect(screen.getByText(en.connectUnreachable)).toBeTruthy()
})
it('explains a failed reachability check at generation time without rendering a QR', async () => {
  const f = fixture(); await screen.findByRole('button', { name: en.connectGenerate })
  f.connect.mockResolvedValue({ ok: false, json: async () => ({ state: 'unreachable', origin: 'https://phone.example.test' }) })
  fireEvent.click(screen.getByRole('button', { name: en.connectGenerate }))
  await screen.findByText(en.connectUnreachable)
  expect(screen.queryByRole('img')).toBeNull()
})
it('offers the one-click public entry when nothing is configured and follows it to ready', async () => {
  const connect = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ state: 'not-configured', origin: null }) })
    .mockResolvedValue({ ok: true, json: async () => ({ state: 'ready', origin: 'https://live-one-two-three.trycloudflare.com' }) })
  const tunnel = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ state: 'off', origin: null }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ state: 'starting', origin: null }) })
    .mockResolvedValue({ ok: true, json: async () => ({ state: 'ready', origin: 'https://live-one-two-three.trycloudflare.com' }) })
  const fetcher = vi.fn((url: unknown, options?: unknown) => String(url).includes(TUNNEL_PATH) ? tunnel(url, options) : connect(url, options))
  vi.stubGlobal('fetch', fetcher)
  render(<ConnectPhone t={t}/>)
  fireEvent.click(await screen.findByRole('button', { name: en.tunnelEnable }))
  await waitFor(() => expect(tunnel).toHaveBeenCalledTimes(2))
  expect(tunnel.mock.calls[1]?.[1]).toMatchObject({ method: 'POST', body: JSON.stringify({ action: 'enable' }) })
  vi.useFakeTimers()
  await act(async () => { await vi.advanceTimersByTimeAsync(5_000) })
  expect(screen.getByRole('button', { name: en.connectGenerate })).toBeTruthy()
  expect(screen.getByRole('button', { name: en.tunnelDisable })).toBeTruthy()
})
it('shows recovery status and disables the public entry', async () => {
  const connect = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ state: 'ready', origin: 'https://live-one-two-three.trycloudflare.com' }) })
    .mockResolvedValue({ ok: true, json: async () => ({ state: 'not-configured', origin: null }) })
  const tunnel = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ state: 'recovering', origin: 'https://live-one-two-three.trycloudflare.com' }) })
    .mockResolvedValue({ ok: true, json: async () => ({ state: 'off', origin: null }) })
  const fetcher = vi.fn((url: unknown, options?: unknown) => String(url).includes(TUNNEL_PATH) ? tunnel(url, options) : connect(url, options))
  vi.stubGlobal('fetch', fetcher)
  render(<ConnectPhone t={t}/>)
  await screen.findByText(en.tunnelRecovering)
  fireEvent.click(screen.getByRole('button', { name: en.tunnelDisable }))
  await waitFor(() => expect(tunnel).toHaveBeenCalledTimes(2))
  expect(tunnel.mock.calls[1]?.[1]).toMatchObject({ method: 'POST', body: JSON.stringify({ action: 'disable' }) })
  await screen.findByRole('button', { name: en.tunnelEnable })
})
it('shows the failing stage under the auto-retrying error and keeps disable available', async () => {
  const connect = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ state: 'unreachable', origin: 'https://live-one-two-three.trycloudflare.com' }) })
  const tunnel = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ state: 'error', origin: 'https://live-one-two-three.trycloudflare.com', reason: 'start-failed', detail: 'bind: Error: Configuration entry is no longer available' }) })
  vi.stubGlobal('fetch', vi.fn((url: unknown, options?: unknown) => String(url).includes(TUNNEL_PATH) ? tunnel(url, options) : connect(url, options)))
  render(<ConnectPhone t={t}/>)
  await screen.findByText('bind: Error: Configuration entry is no longer available')
  expect(screen.getByText(en.tunnelError)).toBeTruthy()
  expect(screen.getByRole('button', { name: en.tunnelDisable })).toBeTruthy()
})
it('explains a missing cloudflared when the one-click entry is unsupported', async () => {
  const connect = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ state: 'not-configured', origin: null }) })
  const tunnel = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ state: 'unsupported', origin: null, reason: 'no-cloudflared' }) })
  const fetcher = vi.fn((url: unknown, options?: unknown) => String(url).includes(TUNNEL_PATH) ? tunnel(url, options) : connect(url, options))
  vi.stubGlobal('fetch', fetcher)
  render(<ConnectPhone t={t}/>)
  await screen.findByText(en.tunnelNoCloudflared)
  expect(screen.queryByText(en.connectSetup)).toBeNull()
  expect(screen.queryByRole('button', { name: en.tunnelEnable })).toBeNull()
})
it('offers the one-click entry as recovery when the configured address is unreachable', async () => {
  const connect = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ state: 'unreachable', origin: 'https://dead-one-two-three.trycloudflare.com' }) })
  const tunnel = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ state: 'off', origin: null }) })
  const fetcher = vi.fn((url: unknown, options?: unknown) => String(url).includes(TUNNEL_PATH) ? tunnel(url, options) : connect(url, options))
  vi.stubGlobal('fetch', fetcher)
  render(<ConnectPhone t={t}/>)
  await screen.findByText(en.connectUnreachable)
  expect(screen.getByRole('button', { name: en.tunnelEnable })).toBeTruthy()
})
it('offers the one-click entry as recovery when the configured address is untrusted', async () => {
  const connect = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ state: 'untrusted-origin', origin: 'https://dead-one-two-three.trycloudflare.com' }) })
  const tunnel = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ state: 'off', origin: null }) })
  const fetcher = vi.fn((url: unknown, options?: unknown) => String(url).includes(TUNNEL_PATH) ? tunnel(url, options) : connect(url, options))
  vi.stubGlobal('fetch', fetcher)
  render(<ConnectPhone t={t}/>)
  await screen.findByText(en.connectUntrusted)
  expect(screen.getByRole('button', { name: en.tunnelEnable })).toBeTruthy()
})

it('rides out a failed read while the tunnel starts and shows the settled address once it is ready', async () => {
  const origin = 'https://live-four-five-six.trycloudflare.com'
  // Initial read, the read after enabling, then the poll read that lands on the host's
  // connection reload (the trust write), then the settled read.
  const connect = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ state: 'not-configured', origin: null }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ state: 'not-configured', origin: null }) })
    .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    .mockResolvedValue({ ok: true, json: async () => ({ state: 'ready', origin }) })
  const tunnel = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ state: 'off', origin: null }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ state: 'starting', origin: null }) })
    .mockResolvedValue({ ok: true, json: async () => ({ state: 'ready', origin }) })
  const fetcher = vi.fn((url: unknown, options?: unknown) => String(url).includes(TUNNEL_PATH) ? tunnel(url, options) : connect(url, options))
  vi.stubGlobal('fetch', fetcher)
  vi.useFakeTimers({ shouldAdvanceTime: true })
  render(<ConnectPhone t={t}/>)
  fireEvent.click(await screen.findByRole('button', { name: en.tunnelEnable }))
  await waitFor(() => expect(connect).toHaveBeenCalledTimes(2))
  // The poll tick: the tunnel reads ready while the connect read fails on the reload.
  await act(async () => { await vi.advanceTimersByTimeAsync(5_000) })
  expect(screen.queryByText(en.connectError)).toBeNull()
  // Settled: one more connect read, and no further polling.
  expect(connect).toHaveBeenCalledTimes(4)
  await act(async () => { await vi.advanceTimersByTimeAsync(15_000) })
  expect(connect).toHaveBeenCalledTimes(4)
  expect(screen.queryByText(en.connectError)).toBeNull()
  expect(screen.getByText('live-four-five-six.trycloudflare.com')).toBeTruthy()
  expect(screen.getByRole('button', { name: en.connectGenerate })).toBeTruthy()
})

it('leaves the setup line to hosts without a readable one-click entry', async () => {
  const connect = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ state: 'not-configured', origin: null }) })
  const tunnel = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ state: 'off', origin: null }) })
  vi.stubGlobal('fetch', vi.fn((url: unknown, options?: unknown) => String(url).includes(TUNNEL_PATH) ? tunnel(url, options) : connect(url, options)))
  const view = render(<ConnectPhone t={t}/>)
  await screen.findByRole('button', { name: en.tunnelEnable })
  expect(screen.queryByText(en.connectSetup)).toBeNull()
  view.unmount()
  tunnel.mockResolvedValue({ ok: false, json: async () => ({ error: 'not-found' }) })
  render(<ConnectPhone t={t}/>)
  await screen.findByText(en.connectSetup)
  expect(screen.queryByRole('button', { name: en.tunnelEnable })).toBeNull()
})
