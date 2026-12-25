import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { RegistryError } from './registry.ts'

export const PREFIX = '/collaboration/view'

export function localEntry(origin: string): URL {
  const entry = new URL(origin)
  if (origin !== entry.origin || entry.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(entry.hostname)) {
    throw new RegistryError('routing-unavailable', '公网入口需要配置隔离域名后才能打开目标工作区。')
  }
  return entry
}

// Native DSH only accepts its own authorities and site. Keep target traffic on
// a separate loopback listener with no host routes or owner authentication.
export function viewListeners(
  view: (req: IncomingMessage, res: ServerResponse) => Promise<void>,
  upgrade: (req: IncomingMessage, socket: Duplex, head: Buffer) => Promise<void>,
) {
  const listeners = new Map<string, Promise<URL>>()
  const controllers = new Set<AbortController>()
  let disposed = false

  function start(entry: URL): Promise<URL> {
    const controller = new AbortController()
    controllers.add(controller)
    const bridge = new URL(entry.origin)
    const machine = (req: IncomingMessage) => {
      const host = req.headers.host
      return !!host && /^machine-[a-z0-9-]+\.localhost:\d+$/.test(host) && host.endsWith(':' + bridge.port)
    }
    const server = createServer((req, res) => {
      // The entry-site document only navigates to the fixed authenticated
      // entry. A direct cross-site navigation would lose its Strict cookie.
      if (req.headers.host === bridge.host && req.method === 'GET') {
        const match = /^\/collaboration\/return\/([a-zA-Z0-9-]*)$/.exec(req.url ?? '')
        if (match) {
          const destination = new URL(match[1] ? '/api/collaboration.open?id=' + match[1] : '/', entry)
          res.writeHead(200, {
            'cache-control': 'no-store', 'referrer-policy': 'no-referrer',
            'content-type': 'text/html; charset=utf-8', 'x-frame-options': 'DENY',
          }).end(`<!doctype html><html lang="zh"><body>正在切换开发机…<script>location.replace(${JSON.stringify(destination.href)})</script></body></html>`)
          return
        }
      }
      if (!machine(req) || !req.url?.startsWith(PREFIX + '/')) {
        res.writeHead(403).end()
        return
      }
      void view(req, res).catch(() => res.destroy())
    })
    server.on('upgrade', (req, socket, head) => {
      if (!machine(req) || req.url?.split('?')[0] !== PREFIX + '/api/remote.mux') return socket.destroy()
      void upgrade(req, socket, head).catch(() => socket.destroy())
    })
    const clients = new Set<Duplex>()
    server.on('connection', socket => {
      clients.add(socket)
      socket.once('close', () => clients.delete(socket))
    })
    return new Promise<URL>((resolve, reject) => {
      controller.signal.addEventListener('abort', () => {
        for (const client of clients) client.destroy()
        controllers.delete(controller)
        reject(Error('View listener closed'))
      }, { once: true })
      server.on('error', error => {
        listeners.delete(entry.origin)
        reject(error)
        controller.abort()
      })
      server.listen({ port: 0, host: entry.hostname === '[::1]' ? '::1' : '127.0.0.1', signal: controller.signal }, () => {
        const address = server.address()
        if (!address || typeof address === 'string' || disposed) return controller.abort()
        bridge.port = String(address.port)
        resolve(bridge)
      }).unref()
    })
  }

  return {
    forEntry(origin: string) {
      if (disposed) throw Error('View listener closed')
      const entry = localEntry(origin)
      const ready = listeners.get(origin) ?? start(entry)
      listeners.set(origin, ready)
      return ready
    },
    close() {
      disposed = true
      for (const controller of controllers) controller.abort()
      listeners.clear()
    },
  }
}
