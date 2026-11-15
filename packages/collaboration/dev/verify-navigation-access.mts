/** Read-only audit of native navigation and the actual owner/viewer authorization boundary. */
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
const require = createRequire(new URL('../../game/package.json', import.meta.url))
const root = new URL('./lib/', import.meta.url)
const runtime = JSON.parse(await readFile(new URL('../../room/dev/multi-host-probe/lib/official-runtime.json', import.meta.url), 'utf8'))
const entry = JSON.parse(await readFile(new URL('../lib/development-4796/runtime.json', import.meta.url), 'utf8'))
const journey = JSON.parse(await readFile(new URL('participant-journey-results.json', root), 'utf8'))
const browser = await require('puppeteer-core').launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
const results: string[] = []
const pass = (s: string) => { results.push(s); console.log('PASS', s) }
const rpc = (page: any, method: string) => page.evaluate(async (method: string) => {
  const response = await ((globalThis as any).__DSH_TRANSPORT__?.fetch ?? fetch)('/api/' + method, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'client-request', rpcId: crypto.randomUUID(), method, payload: { args: {} } }) })
  return (await response.json()).result
}, method)
try {
  const owner = await browser.newPage(), local = await browser.newPage()
  for (const [page, url] of [[owner, runtime.processes.cloud.url], [local, entry.url]] as const) {
    await page.setViewport({ width: 1440, height: 1000 })
    await page.evaluateOnNewDocument('globalThis.__name = value => value')
    await page.goto(url); await page.waitForSelector('[aria-label="切换开发机"]')
    await page.waitForFunction(() => /插件|Plugins/.test(document.body.innerText) && /自动化任务|Scheduled|Automation/.test(document.body.innerText))
    assert.equal((await rpc(page, 'pluginManager/listBundles')).ok, true)
    assert.equal((await rpc(page, 'schedule/catalog')).ok, true)
  }
  pass('local entry and target owner both expose their own native plugin and automation management')
  const offered = (await rpc(owner, 'liveshareShares/capabilities')).value.capabilities.flatMap((c: any) => c.endpoints)
  for (const prefix of ['pluginManager/', 'schedule/', 'settings/', 'credentials/']) assert.ok(!offered.some((id: string) => id.startsWith(prefix)), prefix)
  pass('official share catalog excludes core plugin, automation, settings and credential management')
  await local.select('[aria-label="切换开发机"]', journey.shared[0])
  await local.waitForSelector('textarea', { timeout: 60000 })
  assert.equal(await local.evaluate(() => !!(globalThis as any).__DSH_LIVESHARE_VIEWER__), true)
  for (const method of ['pluginManager/listBundles', 'schedule/catalog', 'liveshareShares/list']) {
    const answer = await rpc(local, method)
    assert.equal(answer.ok, false, method)
    assert.equal(answer.error.code, 'remote-access/denied')
  }
  assert.equal(await local.evaluate(() => [...document.querySelectorAll('nav button')].some(b => ['插件', '自动化任务'].includes(b.textContent?.trim() ?? ''))), false)
  pass('participant navigation follows denied native management capabilities; no administrator identity is substituted')
  await writeFile(new URL('navigation-access-results.json', root), JSON.stringify({ results, accountAuthentication: 'loopback-fixture' }, null, 2))
} finally { await browser.close() }
