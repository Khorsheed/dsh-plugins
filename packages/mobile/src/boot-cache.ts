import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import { scriptCacheHead } from './script-cache.ts'
import { BRIDGE_VERSION } from './protocol.ts'

// Optional public Host faces. Only the official anonymous plugin resource
// response is eligible. A request never supplies a file name or a bundle URL.
interface Entry { id: string; url: string; rev: string }
interface Batch { phase: 'bootstrap' | 'application'; entries: string[]; url: string; rev: string }
interface Graph { entries: Entry[]; batches: Batch[]; rev: string }
interface Registry {
  graph(): Graph
  fetchBundle(request: Request): Promise<Response>
}
interface Injection { kind: string; placement?: string; text?: string; name?: string; value?: unknown; src?: string }
export interface BootScope {
  clientModules: Registry
  webServer: { register(route: {
    kind: 'prefix'; path: string; auth: 'required'; resource: (request: Request) => Promise<Response>
  }): () => void }
  on(name: 'webserver/request', handler: (request: IncomingMessage, response: unknown, next: () => Promise<void>) => Promise<void>): void
  on(name: 'webserver/index-inject', handler: (table: Injection[]) => void): void
  effect(install: () => () => void, label: string): void
}

const PREFIX = '/dsh-mobile-static'
const MAX_BYTES = 48 * 1024 * 1024
const GROUP_BYTES = 768 * 1024
interface Plan { rev: string; batches: Batch[]; files: Map<string, Buffer>; chunks: Map<string, string>; bootstrap?: { url: string; text: string } }

const MODULES = '@deepseek-ai/dsh-client-modules'

// Start the same owner-only request before the browser sees the application
// preloads. A single consumer takes the request, never a persisted title list.
const RECENT_HEAD = `(()=>{
  if(window.__DSH_MOBILE_SHELL__?.bridgeVersion!==${BRIDGE_VERSION} || !window.fetch || window.__dshMobileTakeRecent)return
  const controller=new AbortController()
  const release=()=>{
    delete window.__dshMobileTakeRecent
    clearTimeout(timer)
    window.removeEventListener('pagehide',expire)
  }
  const expire=()=>{release();controller.abort()}
  const timer=setTimeout(expire,30000)
  window.addEventListener('pagehide',expire)
  performance.mark('dsh-mobile:recent:start')
  const result=fetch('/dsh-mobile/recent',{cache:'no-store',signal:controller.signal})
    .then(r=>r.ok?r.json():null).catch(()=>null)
  window.__dshMobileTakeRecent=()=>{release();return {controller,result}}
})()`

async function readEntry(registry: Registry, entry: Entry): Promise<Buffer> {
  const { id, rev, url } = entry
  if (!/^[a-f0-9]{12}$/.test(rev) || url !== `plugins/??${id}/client.js&rev=${rev}`) throw Error('unsupported reference')
  return readScript(registry, url, '??' + id + '/client.js.map&rev=' + rev)
}

async function readScript(registry: Registry, url: string, map: string): Promise<Buffer> {
  const response = await registry.fetchBundle(new Request('http://localhost/' + url))
  if (response.status !== 200 || !response.headers.get('content-type')?.startsWith('text/javascript')
      || !response.headers.get('cache-control')?.includes('immutable')) throw Error('not an immutable script')
  const body = Buffer.from(await response.arrayBuffer())
  // This exact debug trailer carries the file timestamp revision. Leave
  // the entire executable, including registration boundaries, byte intact.
  const trailer = Buffer.from(`//# sourceMappingURL=${map}\n`)
  if (!body.subarray(-trailer.length).equals(trailer)) throw Error('unsupported script format')
  return body.subarray(0, -trailer.length)
}

async function buildPlan(registry: Registry, graph: Graph): Promise<Plan> {
  const files = new Map<string, Buffer>()
  const lazy = new Map<string, string>()
  const chunks = new Map<string, string>()
  const entries = new Map(graph.entries.map(entry => [entry.id, entry]))
  const batches: Batch[] = []
  let total = 0
  for (const batch of graph.batches) {
    if (batch.phase !== 'application') { batches.push(batch); continue }
    let ids: string[] = [], parts: Buffer[] = [], size = 0
    const flush = () => {
      if (!ids.length) return
      const body = Buffer.concat(parts)
      const rev = createHash('sha256').update(body).digest('hex')
      const path = PREFIX + '/' + rev + '.js'
      if (!size || files.has(path)) throw Error('invalid batch')
      files.set(path, body)
      batches.push({ phase: 'application', entries: ids, url: path.slice(1), rev })
      ids = []; parts = []; size = 0
    }
    for (const id of batch.entries) {
      const entry = entries.get(id)
      if (!entry) throw Error('unknown entry')
      const bytes = await readEntry(registry, entry)
      // Only literal package-local imports emitted by the shared bundler.
      // The Host registry validates the owner, exact filename and revision.
      if (/^@[a-z0-9-]+\/[a-z0-9-]+$/.test(id) && bytes.includes('require.async(')) {
        for (const match of bytes.toString().matchAll(/require\.async\(["']\.\/(client\.[\w-]+\.js)["']/g)) {
          const name = match[1]!
          if (lazy.size < 64) lazy.set(`plugins/${id}/${name}?rev=${entry.rev}`, `${name}.map?rev=${entry.rev}`)
        }
      }
      total += bytes.length
      if (total > MAX_BYTES) throw Error('mobile plan too large')
      // Keep frequently deployed packages independent. Preserve the Host's
      // order, isolation boundaries and original single-entry fallback URLs.
      const stable = id.startsWith('@deepseek-ai/')
      if (!stable || size + bytes.length > GROUP_BYTES) flush()
      ids.push(id); parts.push(bytes); size += bytes.length
      if (!stable) flush()
    }
    flush()
  }
  const plan: Plan = { rev: graph.rev, files, batches, chunks }
  const boot = batches.filter(b => b.phase === 'bootstrap')
  const batch = boot[0]
  if (boot.length === 1 && batch?.entries.length === 1 && batch.entries[0] === MODULES) {
    // Read the exact parser batch, whose revision differs from the individual
    // entry. Never put arbitrary plugin source or HTML delimiters into the head.
    try {
      const bytes = await readEntry(registry, { id: MODULES, url: batch.url, rev: batch.rev })
      const text = bytes.toString('utf8')
      if (bytes.length <= 128 * 1024 && total + bytes.length <= MAX_BYTES
          && Buffer.from(text).equals(bytes) && !/<\/script|<!--|\0/i.test(text)
          && text.trimStart().startsWith('window.__ModuleLoader__.load(')) {
        total += bytes.length
        plan.bootstrap = { url: batch.url, text }
      }
    } catch { /* Keep the original external script for unknown hosts. */ }
  }
  for (const [url, map] of lazy) {
    try {
      const bytes = await readScript(registry, url, map)
      if (!bytes.length || total + bytes.length > MAX_BYTES) continue
      const path = PREFIX + '/' + createHash('sha256').update(bytes).digest('hex') + '.js'
      if (!files.has(path)) total += bytes.length
      files.set(path, bytes)
      chunks.set(url, path.slice(1))
    } catch { /* Unknown chunk formats keep their original Host transport. */ }
  }
  return plan
}

export function installBootCache(scope: BootScope): void {
  const registry = scope.clientModules
  if (!registry?.graph || !registry.fetchBundle || !scope.webServer?.register) return
  const currentRequest = new AsyncLocalStorage<Plan>()
  let current: Plan | undefined
  let building: Promise<Plan> | undefined
  const resource = async (request: Request): Promise<Response> => {
    const url = new URL(request.url)
    const body = !url.search && current?.files.get(url.pathname)
    if (!body) return new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } })
    return new Response(request.method === 'HEAD' ? null : new Uint8Array(body), { headers: {
      'cache-control': 'private, max-age=31536000, immutable',
      'content-type': 'text/javascript; charset=utf-8', 'x-content-type-options': 'nosniff',
    } })
  }
  let release: () => void
  try { release = scope.webServer.register({ kind: 'prefix', path: PREFIX, auth: 'required', resource }) }
  catch { return }
  scope.effect(() => release, 'mobile: versioned startup scripts')
  scope.on('webserver/request', async (req, _res, next) => {
    if (req.method !== 'GET' || req.url !== '/' || !req.headers['user-agent']?.includes('DSHMobileCache/1')) return next()
    let plan: Plan
    try {
      const graph = registry.graph()
      if (current?.rev !== graph.rev) {
        building ??= buildPlan(registry, graph).finally(() => { building = undefined })
        const candidate = await building
        if (candidate.rev !== registry.graph().rev) return next()
        current = candidate
      }
      plan = current
    } catch { return next() }
    return currentRequest.run(plan, next)
  })
  scope.on('webserver/index-inject', table => {
    const plan = currentRequest.getStore()
    if (!plan || plan !== current) return
    const row = table.find(item => item.kind === 'global' && item.name === '__DSH_BOOT__')
    const graph = row?.value as Graph | undefined
    if (!row || !graph || graph.rev !== plan.rev || !Array.isArray(graph.batches)) return
    const urls = new Set(graph.batches.filter(batch => batch.phase === 'application').map(batch => batch.url))
    const old = table.filter(item => item.kind === 'script-preload' && item.src && urls.has(item.src))
    if (old.length !== urls.size || !old[0]) return
    const head = table.indexOf(old[0])
    // Link preloads bypass Cache Storage, even on a warm WebKit reload.
    // Keep the Host in charge of which batches it requests and when.
    const paths = plan.batches.filter(b => b.phase === 'application').map(b => b.url)
    // Work on this request's injection rows only. Never store peer config.
    const updated = table.filter(item => !old.includes(item))
    updated[updated.indexOf(row)] = { ...row, value: { ...graph, batches: plan.batches } }
    const boot = plan.bootstrap
    if (boot) {
      const source = updated.findIndex(item => item.kind === 'script-src' && item.placement === 'head' && item.src === boot.url)
      // Preserve the queue, the original parser position and the session-specific graph.
      if (source >= 0) updated[source] = { kind: 'script', placement: 'head', text: boot.text }
    }
    updated.splice(head, 0, { kind: 'script', placement: 'head', text: RECENT_HEAD },
      { kind: 'script', placement: 'head', text: scriptCacheHead(paths, plan.chunks) })
    table.splice(0, table.length, ...updated)
  })
}
