import { WebSocketServer, WebSocket } from 'ws'
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { parseRemoteStreamClientMessage } from '@deepseek-ai/dsh-api-gateway/stream-protocol'

/** Bounded transport adapter; parsing and invocation semantics remain owned by the native Gateway. */
export class MemberStreams {
  private server = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024, perMessageDeflate: false })
  constructor(private wire: any) {}
  close(): void { for (const socket of this.server.clients) socket.terminate(); this.server.close() }
  upgrade(req: IncomingMessage, socket: Duplex, head: Buffer, peer: any, disposePeer = true): void {
    this.server.handleUpgrade(req, socket, head, ws => {
      const streams = new Map<string, { control: AbortController; inbox: Inbox }>()
      let alive = true
      const send = async (message: unknown) => {
        if (ws.readyState !== WebSocket.OPEN || ws.bufferedAmount > 4 * 1024 * 1024) throw Error('stream-closed-or-backpressured')
        await new Promise<void>((resolve, reject) => ws.send(JSON.stringify(message), error => error ? reject(error) : resolve()))
      }
      const close = () => ws.terminate()
      const heartbeat = setInterval(() => { if (!alive) return close(); alive = false; ws.ping() }, 30_000); heartbeat.unref()
      ws.on('pong', () => { alive = true })
      peer.signal.addEventListener('abort', close, { once: true })
      ws.once('close', () => {
        clearInterval(heartbeat); peer.signal.removeEventListener('abort', close)
        for (const { control, inbox } of streams.values()) { control.abort(); inbox.end() }
        streams.clear(); if (disposePeer) void peer.dispose()
      })
      ws.on('error', close)
      ws.on('message', (data, binary) => {
        try {
          if (binary) throw Error('binary-frame')
          const message = parseRemoteStreamClientMessage(data.toString())
          if (message.type !== 'open') {
            const stream = streams.get(message.streamId)
            if (!stream) return
            if (message.type === 'item') stream.inbox.push(message.value)
            else { stream.inbox.end(); if (message.type === 'cancel') stream.control.abort() }
            return
          }
          if (streams.has(message.streamId) || streams.size >= 128) throw Error('stream-limit')
          const control = new AbortController(), inbox = new Inbox()
          streams.set(message.streamId, { control, inbox })
          void (async () => {
            try {
              const values = await this.wire.open(message.endpoint, message.payload, inbox, peer, control.signal)
              for await (const value of values) {
                if (control.signal.aborted) break
                await send({ type: 'item', streamId: message.streamId, ...(value === undefined ? {} : { value }) })
              }
              if (!control.signal.aborted) await send({ type: 'end', streamId: message.streamId })
            } catch (error) {
              if (!control.signal.aborted) await send({ type: 'error', streamId: message.streamId, error: this.wire.failure(error) }).catch(close)
            } finally { control.abort(); inbox.end(); streams.delete(message.streamId) }
          })()
        } catch { close() }
      })
      if (peer.signal.aborted) close()
    })
  }
}
class Inbox implements AsyncIterable<unknown> {
  private queue: { value: unknown; size: number }[] = []
  private bytes = 0
  private ended = false
  private wake: (() => void) | undefined
  push(value: unknown): void {
    if (this.ended) throw Error('uplink-ended')
    const size = Buffer.byteLength(JSON.stringify(value) ?? 'null')
    if (this.bytes + size > 512 * 1024 || this.queue.length >= 128) throw Error('uplink-limit')
    this.queue.push({ value, size }); this.bytes += size; this.wake?.()
  }
  end(): void { this.ended = true; this.wake?.() }
  async *[Symbol.asyncIterator](): AsyncIterator<unknown> {
    while (true) {
      const next = this.queue.shift()
      if (next) { this.bytes -= next.size; yield next.value; continue }
      if (this.ended) return
      await new Promise<void>(resolve => { this.wake = resolve })
      this.wake = undefined
    }
  }
}
