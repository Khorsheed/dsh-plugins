import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
const require = createRequire(new URL('../../../game/package.json', import.meta.url))
const runtime = JSON.parse(await readFile(new URL('./lib/local-only-runtime.json', import.meta.url), 'utf8'))
const cloud = runtime.hosts.find((h: any) => h.id === 'cloud')
const sid = '11111111-1111-4111-8111-111111111111'
const name = '@khorsheed/dsh-collaboration'
const results: string[] = [], errors: string[] = []
const pass = (text: string) => { results.push(text); console.log('PASS', text) }
for (const host of ['local', 'cloud']) {
  const profile = JSON.parse(await readFile(runtime.processes[host].home + '/profiles/probe/package.json', 'utf8'))
  assert.equal(name in profile.dependencies, host === 'local')
}
pass('collaboration is installed only in the local profile')
const browser = await require('puppeteer-core').launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
const page = await browser.newPage()
await page.evaluateOnNewDocument('globalThis.__name = (value) => value')
page.on('pageerror', (error: Error) => errors.push(error.message))
try {
  // Owner admission only opens the local test UI. The second connection uses
  // the cloud's explicitly scoped fixture Peer, never the local owner token.
  await page.goto(runtime.processes.local.url, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => (globalThis as any).__nativePageProbe?.opened === true)
  await page.waitForSelector('[aria-label="切换开发机"]')
  const observed = await page.evaluate(async ({ cloud, sid, name }: any) => {
    const ctx = (globalThis as any).__nativePageProbe.ctx
    const original = ctx.get('connection')
    const { Context } = await ctx.loader.import('@deepseek-ai/cordis')
    const { installConnection } = await ctx.loader.import('@deepseek-ai/dsh-client-connection/client')
    const scope = new Context(), lifetime = new AbortController()
    installConnection(scope, { interactions: 'none', location: new URL(cloud.origin), transport: {
      fetch: (input: string, init: RequestInit) => fetch(new URL('multi-host-probe/' + input, cloud.origin), {
        ...init, signal: AbortSignal.any([lifetime.signal, ...(init.signal ? [init.signal] : [])]),
        headers: { ...init.headers, authorization: 'Bearer ' + cloud.actors[0].token },
      }),
    } })
    const remote = scope.get('connection')
    const state = async (connection: any) => {
      const r = await connection.rpc.call('/api', 'game/state', { args: { sessionId: sid } })
      if (!r.ok) throw Error(JSON.stringify(r.error))
      return r.value
    }
    try {
      const localBefore = await state(original), remoteBefore = await state(remote)
      const written = await remote.rpc.call('/api', 'game/setOnePager', { args: { sessionId: sid, request: { projectId: remoteBefore.bound.manifest.id, pitch: 'LOCAL_ONLY_REMOTE_WRITE' } } })
      if (!written.ok || !written.value.ok) throw Error(JSON.stringify(written))
      const remoteAfter = await state(remote)
      original.reconnect()
      const localAfter = await state(original)
      ctx.get('collaborationUi').connections.add('Saved cloud', cloud.origin)
      return {
        localBefore: localBefore.bound.manifest.pitch, localAfter: localAfter.bound.manifest.pitch,
        cloudAfter: remoteAfter.bound.manifest.pitch,
        sameNativeConnection: original === ctx.get('connection'),
        connectionMethods: Object.keys(original),
        nativeHistoryRemainsLocal: document.body.textContent!.includes('LOCAL_NATIVE_HISTORY'),
        localBootContainsPlugin: (globalThis as any).__DSH_BOOT__.entries.some((e: any) => e.id === name),
      }
    } finally { lifetime.abort(); await scope.fiber.dispose() }
  }, { cloud, sid, name })
  assert.equal(observed.localBootContainsPlugin, true)
  assert.equal(observed.localBefore, 'local original')
  assert.equal(observed.localAfter, 'local original')
  assert.equal(observed.cloudAfter, 'LOCAL_ONLY_REMOTE_WRITE')
  pass('public installConnection reads and writes the cloud from the local page without installing collaboration there')
  assert.equal(observed.sameNativeConnection, true)
  assert.equal(observed.nativeHistoryRemainsLocal, true)
  pass('an independent cloud connection and native reconnect do not rebind the native shell')
  await page.goto(runtime.processes.cloud.url, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => (globalThis as any).__nativePageProbe?.opened === true)
  await page.waitForFunction(() => document.body.textContent!.includes('CLOUD_NATIVE_HISTORY'))
  const remoteUi = await page.evaluate((name: string) => ({
    installed: (globalThis as any).__DSH_BOOT__.entries.some((e: any) => e.id === name),
    picker: !!document.querySelector('[data-collaboration-picker]'),
    preferences: localStorage.getItem('dsh.collaboration.connections.v1'),
    cloudHistory: document.body.textContent!.includes('CLOUD_NATIVE_HISTORY'),
  }), name)
  assert.equal(remoteUi.installed, false); assert.equal(remoteUi.picker, false)
  assert.equal(remoteUi.preferences, null); assert.equal(remoteUi.cloudHistory, true)
  pass('ordinary remote navigation loses the local extension and does not share the saved connection registry')
  await page.goBack({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[aria-label="切换开发机"]')
  assert.ok(await page.evaluate(() => localStorage.getItem('dsh.collaboration.connections.v1')?.includes('Saved cloud')))
  pass('returning to the local page restores its saved connection preferences')
  assert.deepEqual(errors, [])
  await writeFile(new URL('./lib/local-only-results.json', import.meta.url), JSON.stringify({ results, observed, remoteUi, errors }, null, 2))
} catch (error) {
  await writeFile(new URL('./lib/local-only-failure.json', import.meta.url), JSON.stringify({ results, errors, error: String(error), body: await page.evaluate(() => document.body.innerText) }, null, 2))
  throw error
} finally { await browser.close() }
