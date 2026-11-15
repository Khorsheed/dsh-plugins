/** Actual carrier HTTP routes and browser navigation; target responses are protocol fixtures. */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { MachineRegistry } from '../src/registry.ts'
import { installPageCarrier } from '../src/page-carrier.ts'
const require = createRequire(new URL('../../game/package.json', import.meta.url))
const parent = new URL('./lib/recovery-checks/', import.meta.url)
await mkdir(parent, { recursive: true })
const directory = await mkdtemp(parent.pathname + 'case-')
const registry = new MachineRegistry(directory)
const initial = await registry.read()
const state = await registry.update({ revision: initial.revision, action: 'join', name: 'Fixture', address: 'https://relay.example.test/?shareId=fixture' })
const target = state.machines[0]!
const handlers: any[] = [], dispose: (() => void)[] = [], calls: string[] = []
let status = 503, networkError = false
const row = { id: '@khorsheed/dsh-collaboration', rev: 'fixture', url: 'fixture.js' }
const graph = { rev: 'fixture', entries: [row], batches: [] }
const document = `<html><head><script>globalThis.__DSH_LIVESHARE_VIEWER__={};globalThis.__DSH_TRANSPORT__={openStream(){}}</script></head><body><main id="restored">Restored</main><script>globalThis["__DSH_BOOT__"] = ${JSON.stringify(graph)}</script><script>(globalThis.__DSH_BOOT_READY__ = true)</script></body></html>`
const server = createServer((req, res) => {
  const handler = handlers.find(h => req.url?.startsWith(h.path))
  if (handler) void handler.handler(req, res)
  else res.writeHead(200, { 'content-type': 'text/html' }).end('<main id="entry">Own entry</main>')
})
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
const origin = 'http://127.0.0.1:' + (server.address() as any).port
const carrier = installPageCarrier({
  effect: (fn: () => (() => void) | undefined) => { const off = fn(); if (off) dispose.push(off) },
  get: () => ({ graph: () => graph }),
  webServer: { register: (handler: any) => { handlers.push(handler); return () => {} }, registerUpgrade: () => () => {} },
}, registry, () => undefined, { carrier: async () => ({ participant: true, origin: 'https://relay.example.test', expiresAt: Date.now() + 60_000,
  request: async (_path: string, init: RequestInit) => {
    calls.push(init.method ?? 'GET')
    if (networkError) throw Error('private-upstream-detail')
    return new Response(status === 200 ? document : 'private-upstream-detail', { status, headers: { 'content-type': 'text/html' } })
  },
}) } as any)
const browser = await require('puppeteer-core').launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
try {
  const page = await browser.newPage()
  await page.goto(await carrier.open(target.id, origin))
  await page.waitForSelector('#retry')
  assert.equal(new URL(page.url()).search, '')
  assert.ok(!(await page.content()).includes('private-upstream-detail'))
  status = 200; await page.click('#retry'); await page.waitForSelector('#restored')
  console.log('PASS an initial outage consumes the handoff once; retry restores the document using its existing admission')
  for (const [code, title] of [[401, '登录已失效'], [403, '当前账号没有访问权限'], [410, '邀请已结束']] as const) {
    status = code; await page.goto(await carrier.open(target.id, origin))
    assert.equal(await page.$eval('h1', (e: Element) => e.textContent), title)
    assert.equal(await page.$('#retry'), null)
    await page.click('#return-entry'); await page.waitForSelector('#entry')
  }
  console.log('PASS authentication, denied access and ended invitations preserve their status and return through the entry site')
  networkError = true; await page.goto(await carrier.open(target.id, origin)); await page.waitForSelector('#retry')
  networkError = false; status = 200; await page.click('#retry'); await page.waitForSelector('#restored')
  assert.ok(calls.every(method => method === 'GET'))
  console.log('PASS transport failure recovery never resends a prompt or substitutes administrator credentials')
} finally {
  await browser.close(); dispose.reverse().forEach(fn => fn()); server.closeAllConnections()
  await new Promise<void>(resolve => server.close(() => resolve())); await rm(directory, { recursive: true, force: true })
}
