import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import { installBootCache, type BootScope } from '../src/boot-cache.ts'

const ids = ['@deepseek-ai/a', '@deepseek-ai/b', '@other/one', '@other/two']
function graph(rev: string) {
  return { rev, entries: ids.map(id => ({ id, rev, url: `plugins/??${id}/client.js&rev=${rev}` })),
    batches: [{ phase: 'application' as const, url: 'plugins/??batch&rev=' + rev, rev, entries: ids }] }
}
type Table = { kind: string; src?: string; name?: string; value?: ReturnType<typeof graph> }[]

function fixture() {
  let boot = graph('aaaaaaaaaaaa')
  let fetch: (req: Request) => Promise<Response>
  let enter: (req: object, res: object, next: () => Promise<void>) => Promise<void>
  let inject: (table: Table) => void
  const text = new Map(ids.map(id => [id, id + '();\n']))
  const scope = {
    clientModules: {
      graph: () => boot,
      fetchBundle: async (req: Request) => {
        const entry = boot.entries.find(e => req.url.endsWith(e.url))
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
    await enter({ url: '/', method: 'GET', headers: { 'user-agent': agent } }, {}, async () => { await Promise.resolve(); inject(table) })
    const batches = table.at(-1)!.value!.batches
    expect(table.slice(0, -1).map(x => x.src)).toEqual(batches.map(b => b.url))
    expect(batches.flatMap(b => b.entries)).toEqual(ids)
    return batches.map(b => b.url)
  }
  return { load, text, refresh(rev: string) { boot = graph(rev) }, read: (url: string) => fetch(new Request('https://host.example/' + url)) }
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
