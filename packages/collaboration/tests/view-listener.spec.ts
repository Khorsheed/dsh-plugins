import { request } from 'node:http'
import { expect, it, vi } from 'vitest'
import { installPageCarrier } from '../src/page-carrier.ts'

function get(url: URL, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; body: string; cookie: string }>((resolve, reject) => {
    const req = request({
      host: '127.0.0.1', port: url.port, path: url.pathname + url.search,
      headers: { host: url.host, ...headers },
    }, res => {
      let body = ''
      res.setEncoding('utf8').on('data', chunk => { body += chunk })
      res.on('end', () => resolve({ status: res.statusCode!, body, cookie: res.headers['set-cookie']?.[0] ?? '' }))
    })
    req.on('error', reject)
    req.end()
  })
}

it('isolates the view from the authenticated entry and binds each request to its own admission', async () => {
  const entry = 'http://127.0.0.1:4296'
  const state = { entry: { id: 'local' }, machines: [{ id: 'remote', kind: 'share' }] }
  const registry = { read: async () => state }
  const access = { carrier: vi.fn(async () => ({ origin: 'https://example.test', participant: true, request: async () => new Response('private', { status: 503 }), expiresAt: Date.now() + 60000 })) }
  let dispose!: () => void
  const ctx = { effect: (setup: () => () => void) => { dispose = setup() } }
  const pages = installPageCarrier(ctx, registry as any, () => undefined, access as any)
  try {
    expect(await pages.open('local', entry)).toBe(entry + '/')
    expect(access.carrier).not.toHaveBeenCalled()
    const [first, second] = await Promise.all([pages.open('remote', entry), pages.open('remote', entry)])
    const url = new URL(first)
    expect(url.hostname).toBe('machine-remote.localhost')
    expect(url.port).not.toBe('4296')
    expect(url.origin).toBe(new URL(second).origin)
    const data = new URL('__entry/state', url)
    expect((await get(url, { host: 'other.test:' + url.port })).status).toBe(403)
    expect((await get(data)).status).toBe(401)
    const admission = await get(url, { 'sec-fetch-site': 'cross-site' })
    expect(admission.status).toBe(503)
    expect(admission.body).not.toContain('private')
    expect(admission.cookie).toContain('HttpOnly; SameSite=Strict; Path=/collaboration/view/')
    expect((await get(url)).status).toBe(401)
    const cookie = admission.cookie.split(';')[0]!
    const response = await get(data, { cookie })
    expect(response.status).toBe(200)
    expect(response.body).not.toContain('private')
    const bridge = new URL(JSON.parse(response.body).entryOrigin)
    expect(bridge.hostname).toBe('127.0.0.1')
    expect(bridge.port).toBe(url.port)
    expect((await get(new URL('/collaboration/return/local', bridge))).body).toContain(entry + '/api/collaboration.open?id=local')
    expect((await get(new URL('/api/collaboration.registry', url), { cookie })).status).toBe(403)
    expect((await get(data, { cookie, origin: entry })).status).toBe(403)
    expect((await get(data, { cookie, 'sec-fetch-site': 'cross-site' })).status).toBe(403)
    expect((await get(data, { cookie, host: 'machine-other.localhost:' + url.port })).status).toBe(401)
    pages.revoke('remote')
    expect((await get(data, { cookie })).status).toBe(401)
    expect((await get(new URL(second))).status).toBe(401)
  } finally { dispose() }
  await expect(pages.open('remote', entry)).rejects.toThrow('closed')
})
