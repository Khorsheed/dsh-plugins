import { describe, expect, it, vi } from 'vitest'
import { ParticipantAccess } from '../src/participant-access.ts'
import { invitationAddress } from '../src/client/connections.ts'
import { composePage } from '../src/page-carrier.ts'

const address = 'https://relay.example.test/?shareId=share-a'
const registry = { read: async () => ({ machines: [{ id: 'a', kind: 'share', address }] }) } as any

describe('participant account carrier', () => {
  it('never treats an owner login, alternate path or extra query as an invitation', () => {
    for (const input of ['https://relay.example.test/?token=owner', address + '&token=owner', address + '&shareId=b', address + '#fragment', 'https://u:p@relay.example.test/?shareId=a', 'https://relay.example.test/other?shareId=a', 'http://public.example.test/?shareId=a']) expect(() => invitationAddress(input)).toThrow()
    expect(invitationAddress(address)).toBe(address)
  })
  it('requires an account connector instead of borrowing the target owner credential', async () => {
    const access = new ParticipantAccess(registry, () => undefined)
    await expect(access.carrier('a', new AbortController().signal)).rejects.toMatchObject({ code: 'participant-sign-in-required' })
  })
  it('pins HTTP routes and share identity and strips browser authentication headers', async () => {
    const request = vi.fn(async () => Response.json({}))
    const access = new ParticipantAccess(registry, () => ({ connect: async () => ({ request }) }))
    const carrier = await access.carrier('a', new AbortController().signal)
    for (const path of ['/api/credentials/set', '/__share/rpc?shareId=other', '/__share/rpc?shareId=share-a&shareId=share-a', '//evil.example.test/__share/rpc', '/?token=owner']) await expect(carrier.request(path, { method: 'POST' })).rejects.toMatchObject({ code: 'participant-path-denied' })
    expect(request).not.toHaveBeenCalled()
    await carrier.request('/__share/rpc', { method: 'POST', headers: { cookie: 'owner-cookie', authorization: 'owner-key', origin: 'https://entry.example.test', 'content-type': 'application/json' }, body: '{}' })
    expect(request.mock.calls[0]?.[0]).toBe('/__share/rpc?shareId=share-a')
    const init = request.mock.calls[0]?.[1] as RequestInit
    expect(Object.fromEntries(new Headers(init.headers))).toEqual({ 'content-type': 'application/json' })
    expect(init.redirect).toBe('manual')
  })
  it('refuses withdrawn invitations and missing actor assertions', async () => {
    let response = new Response('', { status: 410 })
    const access = new ParticipantAccess(registry, () => ({ connect: async () => ({ request: async () => response }) }))
    await expect(access.inspect(address, new AbortController().signal)).rejects.toMatchObject({ code: 'participant-unavailable' })
    response = Response.json({ capabilities: { online: true } })
    await expect(access.inspect(address, new AbortController().signal)).rejects.toMatchObject({ code: 'participant-unverified' })
    response = Response.json({ viewer: { subjectId: 'alice', displayName: 'Alice' } })
    await expect(access.inspect(address, new AbortController().signal)).resolves.toEqual({ displayName: 'Alice' })
  })
  it('preserves official Relay fetch/stream setup without replacing it with owner transport', () => {
    const html = '<html><head><script>globalThis.__DSH_LIVESHARE_VIEWER__={};globalThis.__DSH_TRANSPORT__={fetch:official,openStream:streams}</script></head><body><script>globalThis["__DSH_BOOT__"] = {"rev":"v1","entries":[],"batches":[]}</script><script>(globalThis.__DSH_BOOT_READY__=true)</script></body></html>'
    const result = composePage(html, { id: 'entry', rev: 'v1' }, {}, true)
    expect(result).toContain('fetch:official,openStream:streams')
    expect(result).not.toContain('__DSH_TRANSPORT__={fetch:(input,init)')
    expect(result).toContain('__DSH_COLLABORATION_VIEW__')
    expect(result).not.toContain('<iframe')
  })
})
