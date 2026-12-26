import { createHash, webcrypto } from 'node:crypto'
import { runInNewContext } from 'node:vm'
import { expect, it } from 'vitest'
import { scriptCacheHead } from '../src/script-cache.ts'

const path = (text: string) => 'dsh-mobile-static/' + createHash('sha256').update(text).digest('hex') + '.js'
const origin = 'https://host.example'
const key = (p: string) => origin + '/' + p
const chunk = 'plugins/@scope/test/client.math.js?rev=aaaaaaaaaaaa'

function device() {
  const files = new Map<string, string>()
  const stored = new Map<string, Response>()
  const downloads: string[] = []
  const executed: string[] = []
  let busy = 0, peak = 0
  const cache = {
    match: async (url: string) => stored.get(url)?.clone(),
    keys: async () => [...stored.keys()].map(url => new Request(url)),
    delete: async (request: Request | string) => stored.delete(typeof request === 'string' ? request : request.url),
    put: async (url: string, value: Response) => stored.set(url, value),
  }
  const fetchScript = async (url: string) => {
    downloads.push(url)
    peak = Math.max(peak, ++busy)
    await new Promise(resolve => setTimeout(resolve, 10))
    busy--
    const text = files.get(url)
    return new Response(text, { status: text ? 200 : 404, headers: { 'content-type': 'text/javascript' } })
  }
  function start(texts: string[], allowStorage = true) {
    for (const text of [...texts, 'math']) files.set(key(path(text)), text)
    const window = { crypto: webcrypto, URL, fetch: fetchScript, __DSH_MOBILE_SHELL__: { bridgeVersion: 1 },
      __DSH_TRANSPORT__: {} as { loadBundle: (url: string) => Promise<void> } }
    const document = {
      createElement: () => ({ remove() {} }),
      head: { async append(script: HTMLScriptElement) {
        executed.push(script.src.startsWith('blob:') ? await (await fetch(script.src)).text() : script.src)
        script.onload?.(new Event('load'))
      } },
    }
    const caches = { open: async () => { if (!allowStorage) throw Error('storage disabled'); return cache } }
    runInNewContext(scriptCacheHead(texts.map(path), new Map([[chunk, path('math')]])), {
      window, caches, document, URL, Response, Blob, crypto: webcrypto, location: { origin }, fetch: fetchScript,
      setTimeout, clearTimeout, AbortController,
    })
    return window.__DSH_TRANSPORT__.loadBundle
  }
  return { start, stored, downloads, executed, files, peak: () => peak }
}

it('loads on demand, limits cold downloads, coalesces and keeps only the current digests across documents', async () => {
  const d = device()
  const texts = ['one', 'two', 'three', 'four', 'five']
  const load = d.start(texts)
  await Promise.all([...texts, 'one'].map(text => load(path(text))))
  expect(d.downloads).toHaveLength(5)
  expect(d.peak()).toBe(3)
  expect(d.executed.slice().sort()).toEqual(texts.slice().sort())
  await load(chunk)
  const warm = d.start(['one', 'changed'])
  await warm(path('one'))
  await warm(chunk)
  expect(d.downloads).toHaveLength(6)
  await warm(path('changed'))
  expect(d.downloads.at(-1)).toBe(key(path('changed')))
  expect(d.stored.size).toBe(3)
  expect(d.executed.slice(-3)).toEqual(['one', 'math', 'changed'])
})

it('discards corrupt entries, rejects invalid downloads and lets the next request retry', async () => {
  const d = device()
  const load = d.start(['entry'])
  const url = key(path('entry'))
  d.stored.set(url, new Response('old'))
  d.files.set(url, 'wrong')
  await expect(load(path('entry'))).rejects.toThrow('digest mismatch')
  expect(d.executed).toEqual([])
  expect(d.stored.size).toBe(0)
  d.files.set(url, 'entry')
  await load(path('entry'))
  expect(d.executed).toEqual(['entry'])
})

it('keeps working without persistent storage and leaves other scripts on the original route', async () => {
  const d = device()
  const load = d.start(['entry'], false)
  await load(path('entry'))
  await load('plugins/??@scope/test/client.js&rev=new')
  expect(d.executed).toEqual(['entry', 'plugins/??@scope/test/client.js&rev=new'])
  expect(d.stored.size).toBe(0)
})
