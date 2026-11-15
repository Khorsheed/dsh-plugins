import { afterEach, expect, it } from 'vitest'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { MemberStreams } from '../src/access/stream.ts'
import { MemberAccess } from '../src/member-access.ts'
import { memberLink } from '../src/member-link.ts'
const cleanups: (() => Promise<unknown> | void)[] = []
afterEach(async () => { for (const close of cleanups.splice(0).reverse()) await close() })
it('rejects credential-bearing links, alternate paths, extra parameters and unencrypted non-loopback targets', () => {
  expect(memberLink('http://127.0.0.1:1234/?collaborationHost=host-id&member=member-id').hostname).toBe('127.0.0.1')
  for (const link of ['http://example.org/?collaborationHost=h&member=m', 'https://example.org/sub/?collaborationHost=h&member=m', 'https://x:y@example.org/?collaborationHost=h&member=m', 'https://example.org/?collaborationHost=h&member=m&token=secret', 'https://example.org/?collaborationHost=h&member=m#secret']) expect(() => memberLink(link)).toThrow()
})
it('verifies both host and account-bound membership, never following a redirected authenticated request', async () => {
  let mode = 'ok'; const paths: string[] = []
  const server = createServer((req, res) => {
    paths.push(req.url!); expect(req.headers.authorization).toBe('Bearer fixture')
    if (mode === 'redirect') { res.writeHead(302, { location: '/leak' }).end(); return }
    res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ host: { id: 'host-id' }, principal: { kind: 'collaboration-member', memberId: mode === 'wrong' ? 'another-id' : 'member-id', actor: { displayName: 'Alice' } } }))
  })
  server.listen(0, '127.0.0.1'); await once(server, 'listening'); cleanups.push(() => new Promise<void>(resolve => server.close(() => resolve())))
  const origin = 'http://127.0.0.1:' + (server.address() as any).port, link = origin + '/?collaborationHost=host-id&member=member-id'
  const access = new MemberAccess({} as never, () => ({ connect: async address => { expect(address).toBe(origin); return { headers: async () => ({ authorization: 'Bearer fixture' }) } } }))
  expect((await access.connect(link, AbortSignal.timeout(5000))).name).toBe('Alice')
  mode = 'wrong'; await expect(access.connect(link, AbortSignal.timeout(5000))).rejects.toThrow('不匹配')
  mode = 'redirect'; await expect(access.connect(link, AbortSignal.timeout(5000))).rejects.toThrow('未获授权')
  expect(paths).toEqual(Array(3).fill('/collaboration/host/context'))
})
it('multiplexes native stream frames, cancels work and ends all channels when the verified Peer is revoked', async () => {
  const controller = new AbortController(), cancelled: string[] = []
  const peer = { principal: { kind: 'collaboration-member' }, signal: controller.signal, dispose: async () => controller.abort() }
  const mux = new MemberStreams({
    open: async function* (endpoint: string, _payload: unknown, _inbox: unknown, received: unknown, signal: AbortSignal) {
      expect(received).toBe(peer); yield { endpoint }
      await new Promise<void>(resolve => signal.addEventListener('abort', () => { cancelled.push(endpoint); resolve() }, { once: true }))
    }, failure: () => ({ code: 'failed', message: 'failed', details: {} }),
  })
  const server = createServer(); server.on('upgrade', (req, socket, head) => mux.upgrade(req, socket, head, peer))
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  cleanups.push(() => { mux.close(); server.close() })
  const ws = new WebSocket('ws://127.0.0.1:' + (server.address() as any).port); await once(ws, 'open')
  const frame = once(ws, 'message'); ws.send(JSON.stringify({ type: 'open', streamId: '1', endpoint: 'session/follow', payload: { args: {} } }))
  expect(JSON.parse((await frame)[0].toString())).toMatchObject({ type: 'item', value: { endpoint: 'session/follow' } })
  ws.send(JSON.stringify({ type: 'cancel', streamId: '1' })); await new Promise(r => setTimeout(r, 10)); expect(cancelled).toContain('session/follow')
  const next = once(ws, 'message'); ws.send(JSON.stringify({ type: 'open', streamId: '2', endpoint: '$events', payload: { args: {} } })); await next
  const closed = once(ws, 'close'); controller.abort(); await closed
  expect(cancelled).toContain('$events')
})
