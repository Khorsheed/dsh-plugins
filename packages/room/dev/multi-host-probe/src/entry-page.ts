import { readFile, writeFile, rename } from 'node:fs/promises'
import { join } from 'node:path'

const PACKAGE = '@khorsheed/dsh-collaboration'
const jsonScript = (value: unknown) => JSON.stringify(value).replaceAll('<', '\\u003c')

/** Loopback-only composition experiment. The entry owns names, not execution. */
export function installEntryPage(ctx: any, config: any) {
  const entry = config.hosts.find((h: any) => h.id === config.entryHost)
  const port = new URL(entry.origin).port
  const ticket = entry.actors.find((a: any) => a.name === 'Alice').token
  const cookieName = 'unified-entry-' + port
  const registryFile = join(config.projectRoot, '..', 'entry-names.json')
  let names = Object.fromEntries(config.hosts.map((h: any, i: number) => [h.id, h.id === entry.id ? '此宿主' : `开发机 ${i + 1}`]))
  let writes = Promise.resolve()
  const ready = readFile(registryFile, 'utf8').then(text => { names = { ...names, ...JSON.parse(text) } }).catch((e: any) => { if (e.code !== 'ENOENT') throw e })
  const origin = (id: string) => `http://entry-${id}.localhost:${port}`
  const targets = () => config.hosts.map((h: any) => ({ id: h.id, name: names[h.id], address: `${origin(h.id)}/entry/${h.id}/`, href: `${origin(h.id)}/entry/${h.id}/?access=${ticket}` }))
  return ctx.webServer.register({ kind: 'prefix', path: '/entry', handler: async (req: any, res: any) => {
    const url = new URL(req.url ?? '/', entry.origin)
    const match = /^\/entry\/([a-z0-9-]+)(\/.*)$/.exec(url.pathname)
    const target = match && config.hosts.find((h: any) => h.id === match[1])
    if (!target || req.headers.host !== new URL(origin(target.id)).host || req.headers.origin && req.headers.origin !== origin(target.id)) { res.writeHead(403).end(); return }
    const cookie = (req.headers.cookie ?? '').split(';').map((s: string) => s.trim()).find((s: string) => s.startsWith(cookieName + '='))?.slice(cookieName.length + 1)
    if ((url.searchParams.get('access') ?? cookie) !== ticket) { res.writeHead(401).end(); return }
    if (url.searchParams.has('access')) res.setHeader('set-cookie', `${cookieName}=${ticket}; Path=/entry/; HttpOnly; SameSite=Strict`)
    res.setHeader('cache-control', 'no-store'); res.setHeader('referrer-policy', 'no-referrer')
    const path = match![2]!, prefix = '/entry/' + target.id
    const abort = new AbortController(); res.once('close', () => abort.abort())
    const send = (value: unknown) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(value))
    try {
      await ready
      let body = ''
      if (req.method === 'POST') for await (const chunk of req) { body += chunk; if (body.length > 256_000) throw Error('body too large') }
      if (path === '/control/registry') {
        if (req.method === 'GET') { send({ entryId: entry.id, currentId: target.id, destinations: targets() }); return }
        if (req.method !== 'POST') { res.writeHead(405).end(); return }
        const patch = JSON.parse(body)
        if (!config.hosts.some((h: any) => h.id === patch.id) || typeof patch.name !== 'string' || !patch.name.trim() || patch.name.trim().length > 80) { res.writeHead(400).end(); return }
        const operation = writes.then(async () => {
          const next = { ...names, [patch.id]: patch.name.trim() }
          await writeFile(registryFile + '.next', JSON.stringify(next), { mode: 0o600 })
          await rename(registryFile + '.next', registryFile); names = next
        })
        writes = operation.catch(() => {}); await operation; send({ destinations: targets() }); return
      }
      // Serve ONLY the entry extension from the entry's public bundle service.
      // Every other bundle, permission snapshot and resource belongs to target.
      const modules = ctx.get('clientModules')
      const row = modules?.graph().entries.find((e: any) => e.id === PACKAGE)
      if (!row) throw Error('Entry extension is absent')
      const resource = path.startsWith('/asset/') ? path.slice('/asset'.length) + url.search : ''
      const rowUrl = new URL(row.url, entry.origin)
      if (resource === rowUrl.pathname + rowUrl.search) {
        const response = await modules.fetchBundle(new Request(rowUrl))
        res.writeHead(response.status, { 'content-type': response.headers.get('content-type') ?? 'text/javascript' }).end(Buffer.from(await response.arrayBuffer())); return
      }
      const destination = new URL('native-page-probe' + path, target.origin)
      if (!url.searchParams.has('access')) destination.search = url.search
      const response = await fetch(destination, { method: req.method, headers: { 'content-type': req.headers['content-type'] ?? 'application/json', cookie: `native-page-probe-${target.id}=${target.actors[0].token}` }, ...(req.method === 'POST' ? { body } : {}), signal: abort.signal })
      const type = response.headers.get('content-type') ?? 'application/octet-stream'
      if (type.includes('text/html') && path === '/') {
        let html = (await response.text()).replaceAll('/native-page-probe', prefix)
        html = html.replace(/window\.__nativePageProbeMeta=([^;]+);/, (_all: string, value: string) => `window.__nativePageProbeMeta=${jsonScript({ ...JSON.parse(value), entryMode: true, entryId: entry.id, currentId: target.id, entryDestinations: targets() })};`)
        // Compose a local extension before the official bootstrap resolves.
        // The same remote-native graph is preserved; no copied UI component.
        const marker = '<script>(globalThis.__DSH_BOOT_READY__'
        if (!html.includes(marker)) throw Error('Unsupported native bootstrap boundary')
        const injection = `<script>{const g=globalThis.__DSH_BOOT__;const r=${jsonScript(row)};if(!g.entries.some(e=>e.id===r.id)){g.entries.push(r);g.batches.push({phase:'application',url:r.url,rev:r.rev,entries:[r.id]});g.rev+=':entry:'+r.rev;}}</script>`
        res.writeHead(response.status, { 'content-type': type }).end(html.replace(marker, injection + marker)); return
      }
      res.writeHead(response.status, { 'content-type': type })
      if (response.body) for await (const chunk of response.body as any) res.write(Buffer.from(chunk))
      res.end()
    } catch { if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' }); res.end('Entry experiment could not complete the request') }
  } })
}
