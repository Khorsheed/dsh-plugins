import { describe, expect, it, vi } from 'vitest'
import type { HostConnectionHandle } from '@deepseek-ai/dsh-client-connection'
import { connectInfo, connectResponse } from '../src/connect.ts'

const origin = 'https://phone.example.test'
function fixture(rejection: number | undefined = 401) {
  const issue = vi.fn((base: string) => `${base}/?token=official-launch`)
  const check = vi.fn(() => ({ rejection }))
  const connection = { admit: check } as unknown as HostConnectionHandle
  return { issue, check, connection, response: connectResponse(connection, () => origin, issue, async () => true) }
}
const post = (originHeader = 'http://localhost:3080', contentType = 'application/json') => new Request('http://dsh.internal/api/mobile/connect', { method: 'POST', headers: { host: 'localhost:3080', origin: originHeader, 'content-type': contentType }, body: '{}' })

describe('official mobile login link', () => {
  it('discloses only deployment metadata on GET; only an explicit POST requests the official launch URL', async () => {
    const f = fixture()
    const info = await f.response(new Request('http://localhost:3080/api/mobile/connect'))
    expect(await info.json()).toEqual({ state: 'ready', origin })
    expect(f.issue).not.toHaveBeenCalled()
    const answer = await f.response(post())
    expect(await answer.json()).toEqual({ origin, loginUrl: `${origin}/?token=official-launch` })
    expect(f.issue).toHaveBeenCalledExactlyOnceWith(origin)
    expect(answer.headers.get('cache-control')).toBe('no-store')
    expect(answer.headers.get('referrer-policy')).toBe('no-referrer')
    expect(f.check).toHaveBeenCalledWith({ headers: { host: 'phone.example.test', origin } })
  })
  it.each(['http://phone.example.test', 'https://localhost', 'https://127.0.0.1', 'https://[::1]', 'https://user:password@example.test', 'https://example.test/path', 'https://example.test/?token=secret', 'https://example.test/#fragment', 'bad'])('refuses an unsafe configured destination: %s', configured => {
    const f = fixture()
    expect(connectInfo(f.connection, configured)).toEqual({ state: 'invalid-origin', origin: null })
    expect(f.issue).not.toHaveBeenCalled()
  })
  it('degrades for missing configuration, unsupported carriers and untrusted domains', async () => {
    expect(connectInfo(fixture().connection)).toEqual({ state: 'not-configured', origin: null })
    expect(connectInfo({} as HostConnectionHandle, origin).state).toBe('unsupported')
    const f = fixture(403)
    expect((await f.response(post())).status).toBe(409)
    expect(f.issue).not.toHaveBeenCalled()
  })
  it('rejects cross-origin requests, opaque origins and form posts without minting a URL', async () => {
    const f = fixture()
    for (const req of [post('https://other.example.test'), post('null'), post('', 'application/json'), post('http://localhost:3080', 'text/plain')]) {
      expect((await f.response(req)).status).toBe(403)
    }
    expect(f.issue).not.toHaveBeenCalled()
  })
  it('does not let request payload override the deployment origin, and never echoes provider errors', async () => {
    const f = fixture()
    const request = new Request('http://dsh.internal/api/mobile/connect', { method: 'POST', headers: { host: 'localhost:3080', origin: 'http://localhost:3080', 'content-type': 'application/json' }, body: JSON.stringify({ origin: 'https://attacker.example.test' }) })
    expect((await f.response(request)).status).toBe(200)
    expect(f.issue).toHaveBeenCalledWith(origin)
    f.issue.mockImplementation(() => { throw new Error('secret-login-token') })
    const error = await f.response(post())
    expect(error.status).toBe(503); expect(await error.text()).not.toContain('secret-login-token')
    f.issue.mockReturnValue('https://other.example.test/?token=leaked')
    expect((await f.response(post())).status).toBe(503)
  })
  it('accepts the preserved HTTPS authority behind the official internal Request URL', async () => {
    const f = fixture()
    const req = new Request('http://dsh.internal/api/mobile/connect', { method: 'POST', headers: { host: 'phone.example.test', origin, 'content-type': 'application/json' }, body: '{}' })
    expect((await f.response(req)).status).toBe(200)
    expect(f.issue).toHaveBeenCalledExactlyOnceWith(origin)
  })
})

it('refuses to issue a QR when the configured public origin is unreachable', async () => {
  const f = fixture(), reachable = vi.fn(async () => false)
  const response = connectResponse(f.connection, () => origin, f.issue, reachable)
  expect(await (await response(new Request('http://localhost/api/mobile/connect'))).json()).toEqual({ state: 'unreachable', origin })
  expect((await response(post())).status).toBe(503)
  expect(f.issue).not.toHaveBeenCalled()
  reachable.mockResolvedValue(true)
  expect((await response(post())).status).toBe(200)
})

it('re-reads the origin getter on every request so a managed rotation is picked up live', async () => {
  const f = fixture()
  let current: string | undefined
  const response = connectResponse(f.connection, () => current, f.issue, async () => true)
  expect(await (await response(new Request('http://localhost/api/mobile/connect'))).json()).toEqual({ state: 'not-configured', origin: null })
  current = origin
  expect(await (await response(new Request('http://localhost/api/mobile/connect'))).json()).toEqual({ state: 'ready', origin })
  current = 'https://rotated.example.test'
  expect(await (await response(new Request('http://localhost/api/mobile/connect'))).json()).toEqual({ state: 'ready', origin: 'https://rotated.example.test' })
  expect(f.check).toHaveBeenLastCalledWith({ headers: { host: 'rotated.example.test', origin: 'https://rotated.example.test' } })
  current = undefined
  expect(await (await response(new Request('http://localhost/api/mobile/connect'))).json()).toEqual({ state: 'not-configured', origin: null })
  expect(f.issue).not.toHaveBeenCalled()
})


describe('official device lifecycle discovery', () => {
  it('keeps the legacy fallback when the official capabilities are absent', async () => {
    const { mobileHandshake } = await import('../src/protocol.ts')
    expect(mobileHandshake().devicePairing).toBe(false)
    expect(mobileHandshake().capabilities).not.toContain('official-device-hub')
  })

  it('reports official pairing only when remote connection and Device Hub are both available', async () => {
    const { mobileHandshake } = await import('../src/protocol.ts')
    expect(mobileHandshake(true).devicePairing).toBe(true)
    expect(mobileHandshake(true).capabilities).toContain('official-device-hub')
  })

  it.each([
    [{}, false],
    [{ remoteConnection: {} }, false],
    [{ deviceHub: {} }, false],
    [{ remoteConnection: {}, deviceHub: {} }, true],
  ])('checks direct Host services, not browser-only remote proxies: %o', async (services, expected) => {
    const { hasOfficialDeviceLifecycle } = await import('../src/protocol.ts')
    const get = vi.fn((name: string) => services[name as keyof typeof services])
    expect(hasOfficialDeviceLifecycle({ get } as never)).toBe(expected)
    expect(get.mock.calls.every(call => !call[0].startsWith('remote.'))).toBe(true)
  })
})
