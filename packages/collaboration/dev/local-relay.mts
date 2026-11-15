/** Loopback-only protocol fixture. Test identities are NOT production authentication. */
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'

export async function startLocalRelay(harness: string, port = 4698, owner?: { credential: string; expiresAt: string }) {
  const require = createRequire(join(harness, 'packages/experimental/liveshare/package.json'))
  const { WebSocketServer, WebSocket } = require('ws')
  const { viewerCarrierScript } = await import(pathToFileURL(join(harness, 'packages/experimental/liveshare-protocol/lib/index.js')).href)
  const origin = `http://127.0.0.1:${port}`
  const credential = owner?.credential ?? randomBytes(32).toString('base64url')
  const expiresAt = owner?.expiresAt ?? new Date(Date.now() + 7 * 86400000).toISOString()
  const hosts = new Set(['127.0.0.1', 'alice.localhost', 'bob.localhost', 'outsider.localhost'].map(name => `${name}:${port}`))
  const shares = new Map<string, any>()
  let sequence = 0
  const json = (res: any, status: number, body: unknown) => res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body))
  const admitted = (share: any, actor: string) => share && share.socket?.readyState === WebSocket.OPEN
    && Date.parse(share.state.expiresAt) > Date.now() && share.state.allowedSubjectIds.includes(`fixture:local:${actor}`)
  const forward = (share: any, actor: string, body: unknown, res: any): Promise<any> => new Promise(resolve => {
    const id = ++sequence
    const finish = (answer: any) => { clearTimeout(timer); share.pending.delete(id); resolve(answer) }
    const timer = setTimeout(() => { share.socket.send(JSON.stringify({ type: 'share-rpc-cancel', id })); finish({ status: 504, body: { error: 'fixture-timeout' } }) }, 60000)
    share.pending.set(id, finish)
    res.on('close', () => { if (share.pending.has(id)) { share.socket.send(JSON.stringify({ type: 'share-rpc-cancel', id })); finish({ status: 499, body: {} }) } })
    share.socket.send(JSON.stringify({ type: 'share-rpc', id, body, actor: { providerId: 'fixture', tenantId: 'local', subjectId: actor, displayName: actor[0].toUpperCase() + actor.slice(1) } }))
  })
  const server = createServer(async (req, res) => {
    try {
      const host = req.headers.host ?? ''
      if (!hosts.has(host) || req.headers.origin && req.headers.origin !== `http://${host}`) return json(res, 403, { error: 'loopback-fixture-only' })
      const url = new URL(req.url ?? '/', origin)
      if (url.pathname === '/__liveshare/owner-credential') return json(res, 200, { supported: true, ...(req.headers['x-liveshare-owner-credential'] === credential ? { ownerCredentialExpiresAt: expiresAt } : {}) })
      const shareId = url.searchParams.get('shareId') ?? /(?:^|; )fixture_share=([^;]+)/.exec(req.headers.cookie ?? '')?.[1]
      const share = shareId && shares.get(shareId)
      if (url.pathname === '/health') return json(res, 200, { release_id: 'loopback-protocol-fixture' })
      if (url.pathname.startsWith('/__liveshare/') && url.pathname !== '/__liveshare/context') {
        if (!share || req.headers.authorization !== share.authorization) return json(res, 403, { error: 'owner-required' })
        if (url.pathname === '/__liveshare/requests') return json(res, 200, { ...share.state, requests: [] })
        if (url.pathname === '/__liveshare/share' && req.method === 'DELETE') { shares.delete(shareId!); share.socket.close(); return json(res, 200, { ok: true }) }
        if (url.pathname === '/__liveshare/share/claim' && req.headers['x-liveshare-owner-credential'] === credential) return json(res, 200, { ok: true, ownerCredentialExpiresAt: expiresAt })
        return json(res, 404, { error: 'fixture-endpoint-not-implemented' })
      }
      if (!shareId) {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end('<h1>本地多人协作验收</h1><p>这是本机协议测试服务，不是公网 Relay。请从宿主的“协作”界面复制邀请链接。</p>'); return
      }
      if (!share) return json(res, 410, { error: 'share-stopped' })
      const actor = /^(alice|bob|outsider)\.localhost:/.exec(host)?.[1]
      if (url.pathname === '/__fixture/login' && req.method === 'POST') {
        let input = ''; for await (const chunk of req) { input += chunk; if (input.length > 1024) throw Error('body-too-large') }
        const name = new URLSearchParams(input).get('actor')
        if (!['alice', 'bob', 'outsider'].includes(name ?? '')) return json(res, 400, { error: 'invalid-fixture-actor' })
        res.writeHead(303, { location: `http://${name}.localhost:${port}/?shareId=${encodeURIComponent(shareId)}`, 'cache-control': 'no-store' }).end(); return
      }
      if (!actor && url.pathname === '/') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(`<h1>选择本地测试身份</h1><p>仅用于本机验收，正式服务使用真实账号登录。各身份使用独立本地域名，可以在不同标签页中同时体验。</p><form method="post" action="/__fixture/login?shareId=${encodeURIComponent(shareId)}"><button name="actor" value="alice">Alice</button><button name="actor" value="bob">Bob</button><button name="actor" value="outsider">未获邀请者</button></form>`); return
      }
      if (!actor || !admitted(share, actor)) return json(res, 403, { error: 'not-invited' })
      if (url.pathname === '/__liveshare/context') return json(res, 200, {
        ownerDisplayName: '本机验收宿主', ownerSubjectId: 'owner', viewer: { subjectId: actor, displayName: actor[0].toUpperCase() + actor.slice(1) },
        capabilities: { online: true, sessionMode: share.state.sessionMode, fork: { allowed: false } },
      })
      let body: any
      if (url.pathname === '/__share/rpc' && req.method === 'POST') {
        let input = ''; for await (const chunk of req) { input += chunk; if (input.length > 2_000_000) throw Error('body-too-large') }; body = JSON.parse(input)
      } else if (req.method === 'GET') body = { op: 'asset', path: url.pathname === '/' ? '' : url.pathname.slice(1) + url.search }
      else return json(res, 405, { error: 'method' })
      const answer = await forward(share, actor, body, res)
      if (res.destroyed) return
      if (body.op !== 'asset' || answer.status !== 200 || !answer.body?.base64) return json(res, answer.status, answer.body)
      let bytes = Buffer.from(answer.body.base64, 'base64')
      if (url.pathname === '/') {
        const script = viewerCarrierScript({ basePath: '', shareId, sessionId: share.sessionId, readTimeoutMs: 65000 })
        bytes = Buffer.from(bytes.toString().replace('<head>', `<head><script>${script}</script>`))
        res.setHeader('set-cookie', `fixture_share=${shareId}; HttpOnly; SameSite=Strict; Path=/`)
      }
      res.writeHead(200, { 'content-type': answer.body.contentType, 'cache-control': 'no-store' }).end(bytes)
    } catch { if (!res.headersSent) json(res, 500, { error: 'fixture-error' }); else res.end() }
  })
  const ws = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 * 1024 })
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', origin)
    if (req.headers.host !== `127.0.0.1:${port}` || url.pathname !== '/__tunnel_gateway__' || req.headers['x-liveshare-owner-credential'] !== credential) { socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return }
    ws.handleUpgrade(req, socket, head, client => {
      const shareId = url.searchParams.get('shareId')!
      const share = { socket: client, sessionId: url.searchParams.get('sessionId'), authorization: req.headers.authorization, pending: new Map(), state: {
        type: 'share-access-state', version: 1, accessMode: url.searchParams.get('accessMode'), allowedSubjectIds: url.searchParams.getAll('allowedSubjectId'), sessionMode: url.searchParams.get('sessionMode'), allowsFork: false, expiresAt: url.searchParams.get('expiresAt'),
      } }
      shares.set(shareId, share)
      client.on('message', data => { try { const frame = JSON.parse(data.toString()); if (frame.type === 'share-rpc-res') share.pending.get(frame.id)?.(frame) } catch {} })
      client.on('close', () => { for (const finish of share.pending.values()) finish({ status: 410, body: { error: 'share-offline' } }) })
      client.send(JSON.stringify(share.state))
    })
  })
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve) })
  return { origin, credential, expiresAt, close: () => { for (const share of shares.values()) share.socket.close(); ws.close(); server.close() } }
}
