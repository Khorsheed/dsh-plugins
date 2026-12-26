import { runInNewContext } from 'node:vm'
import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import { installBootCache, type BootScope } from '../src/boot-cache.ts'

const ids = ['@deepseek-ai/a', '@deepseek-ai/b', '@other/one', '@other/two']
function graph(rev: string) {
  return { rev, entries: ids.map(id => ({ id, rev, url: `plugins/??${id}/client.js&rev=${rev}` })),
    batches: [{ phase: 'application' as 'application' | 'bootstrap', url: 'plugins/??batch&rev=' + rev, rev, entries: ids }] }
}
type Table = { kind: string; src?: string; placement?: string; text?: string; name?: string; value?: ReturnType<typeof graph> }[]

const modules = '@deepseek-ai/dsh-client-modules'
function fixture(bootstrap?: string) {
  let boot = graph('aaaaaaaaaaaa')
  let fetch: (req: Request) => Promise<Response>
  let enter: (req: object, res: object, next: () => Promise<void>) => Promise<void>
  let inject: (table: Table) => void
  const text = new Map(ids.map(id => [id, id + '();\n']))
  const url = 'plugins/??' + modules + '/client.js&rev=bbbbbbbbbbbb'
  if (bootstrap) {
    boot.batches.push({ phase: 'bootstrap', entries: [modules], rev: 'bbbbbbbbbbbb', url })
    text.set(modules, bootstrap)
  }
  let lastTable: Table = []
  const scope = {
    clientModules: {
      graph: () => boot,
      fetchBundle: async (req: Request) => {
        const lazy = 'client.math-renderer.js'
        if (req.url.endsWith('/plugins/' + ids[2] + '/' + lazy + '?rev=' + boot.rev)) {
          return new Response('render();\n//# sourceMappingURL=' + lazy + '.map?rev=' + boot.rev + '\n',
            { headers: { 'content-type': 'text/javascript', 'cache-control': 'public, immutable' } })
        }
        const entry = bootstrap && req.url.endsWith(url) ? { id: modules, rev: 'bbbbbbbbbbbb' } : boot.entries.find(e => req.url.endsWith(e.url))
        if (!entry || !text.has(entry.id)) return new Response(null, { status: 404 })
        return new Response(text.get(entry.id) + `//# sourceMappingURL=??${entry.id}/client.js.map&rev=${entry.rev}\n`,
          { headers: { 'content-type': 'text/javascript', 'cache-control': 'public, immutable' } })
      },
    },
    webServer: { register(route: { resource: typeof fetch }) { fetch = route.resource; return () => {} } },
    on(name: string, fn: unknown) {
      if (name === 'webserver/request') enter = fn as typeof enter
      else inject = fn as typeof inject
    },
    effect(fn: () => void) { fn() },
  }
  installBootCache(scope as unknown as BootScope)
  const load = async (agent = 'DSHMobileCache/1') => {
    const table: Table = [{ kind: 'script-preload', src: boot.batches[0]!.url },
      { kind: 'global', name: '__DSH_BOOT__', value: boot }]
    if (bootstrap) table.splice(1, 0, { kind: 'script-src', placement: 'head', src: url })
    lastTable = table
    await enter({ url: '/', method: 'GET', headers: { 'user-agent': agent } }, {}, async () => { await Promise.resolve(); inject(table) })
    const batches = table.at(-1)!.value!.batches
    const paths = batches.filter(b => b.phase === 'application').map(b => b.url)
    if (paths[0]?.startsWith('dsh-mobile-static/')) {
      expect(table.some(row => row.kind === 'script-preload')).toBe(false)
      for (const path of paths) expect(table[1]?.text).toContain(path)
    } else expect(table.filter(x => x.kind === 'script-preload').map(x => x.src)).toEqual(paths)
    expect(batches.filter(b => b.phase === 'application').flatMap(b => b.entries)).toEqual(ids)
    return batches.map(b => b.url)
  }
  return { load, text, table: () => lastTable, refresh(rev: string) { boot = graph(rev) }, read: (url: string) => fetch(new Request('https://host.example/' + url)) }
}

it('reuses identical executable bytes after reinstall, groups official entries and evicts old content', async () => {
  const f = fixture()
  const [first, desktop] = await Promise.all([f.load(), f.load('Safari')])
  expect(desktop).toHaveLength(1)
  expect(first).toHaveLength(3)
  for (const url of first) {
    const bytes = await (await f.read(url)).text()
    expect(url).toContain(createHash('sha256').update(bytes).digest('hex'))
  }
  f.refresh('bbbbbbbbbbbb')
  expect(await f.load()).toEqual(first)
  f.text.set(ids[2]!, 'changed();\n')
  f.refresh('cccccccccccc')
  const next = await f.load()
  expect(next.filter(url => !first.includes(url))).toHaveLength(1)
  expect((await f.read(first[1]!)).status).toBe(404)
  expect(await (await f.read(next[1]!)).text()).toBe('changed();\n')
  expect((await f.read(next[1]! + '?extra')).status).toBe(404)
})

it('retains the canonical graph and preloads if any source is missing', async () => {
  const f = fixture()
  f.text.delete(ids[1]!)
  expect(await f.load()).toEqual(['plugins/??batch&rev=aaaaaaaaaaaa'])
})

it('registers the original bootstrap without a second download and starts one expiring title read', async () => {
  const source = 'window.__ModuleLoader__.load({id:"' + modules + '"});\n'
  const f = fixture(source)
  await f.load()
  const table = f.table()
  expect(table.some(row => row.kind === 'script-src')).toBe(false)
  expect(table.at(-2)?.text).toBe(source)
  expect(table[0]?.kind).toBe('script')
  const registrations: string[] = []
  const window = {
    __ModuleLoader__: { load: ({ id }: { id: string }) => registrations.push(id) },
    __DSH_MOBILE_SHELL__: { bridgeVersion: 1 },
    fetch: () => {}, addEventListener() {}, removeEventListener() {},
    __dshMobileTakeRecent: undefined as (() => { result: Promise<unknown> }) | undefined,
  }
  let expire!: () => void
  let signal!: AbortSignal
  const env = { window, AbortController, performance, setTimeout(fn: () => void) { expire = fn }, clearTimeout() {},
    fetch: async (url: string, options: RequestInit) => {
      signal = options.signal!
      return Response.json([url, options.cache])
    } }
  for (const row of table) if (row.text) runInNewContext(row.text, env)
  expect(registrations).toEqual([modules])
  expect(await window.__dshMobileTakeRecent!().result).toEqual(['/dsh-mobile/recent', 'no-store'])
  expect(window.__dshMobileTakeRecent).toBeUndefined()
  runInNewContext(table[0]!.text!, env)
  expire()
  expect(signal.aborted).toBe(true)
  expect(window.__dshMobileTakeRecent).toBeUndefined()
  await f.load('Safari')
  expect(f.table().some(row => row.kind === 'script-src')).toBe(true)
})

it('leaves HTML-sensitive bootstrap bytes external', async () => {
  const f = fixture('window.__ModuleLoader__.load({note:"</ScRiPt>"});')
  await f.load()
  expect(f.table().at(-2)?.kind).toBe('script-src')
})

it('pins only known package chunks to immutable bytes across reinstall without adding a startup batch', async () => {
  const f = fixture()
  f.text.set(ids[2]!, 'require.async("./client.math-renderer.js");require.async("./client.missing.js")')
  const digest = createHash('sha256').update('render();\n').digest('hex')
  const path = 'dsh-mobile-static/' + digest + '.js'
  for (const rev of ['aaaaaaaaaaaa', 'bbbbbbbbbbbb']) {
    if (rev[0] === 'b') f.refresh(rev)
    const urls = await f.load()
    expect(urls).not.toContain(path)
    const script = f.table()[1]!.text!
    expect(script).toContain('plugins/@other/one/client.math-renderer.js?rev=' + rev)
    expect(script).not.toContain('client.missing.js')
    expect(script).toContain(path)
    expect(await (await f.read(path)).text()).toBe('render();\n')
  }
})
