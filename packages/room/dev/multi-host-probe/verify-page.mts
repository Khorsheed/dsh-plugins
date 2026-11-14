import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
const require = createRequire(new URL('../../../game/package.json', import.meta.url))
const runtime = JSON.parse(await readFile(new URL('./lib/runtime.json', import.meta.url), 'utf8'))
assert.equal(runtime.pageMode, true)
const browser = await require('puppeteer-core').launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
const results: string[] = [], errors: string[] = [], warnings: string[] = []
const pass = (name: string) => { results.push(name); console.log('PASS', name) }
const cloud = runtime.hosts[1], sid = '11111111-1111-4111-8111-111111111111', foreign = '22222222-2222-4222-8222-222222222222'
async function ready(page: any, text: string) {
  page.on('pageerror', (e: Error) => errors.push(e.message))
  page.on('console', (m: any) => { if (['error', 'warn'].includes(m.type())) warnings.push(m.text().slice(0, 250)) })
  await page.setViewport({ width: 1500, height: 1000 })
  await page.waitForFunction(() => (globalThis as any).__nativePageProbe?.opened, { timeout: 30_000 })
  await page.evaluate(() => ([...document.querySelectorAll('button')].find(e => e.textContent?.trim() === '继续') as HTMLElement)?.click())
  await page.waitForFunction((text: string) => document.body.innerText.includes(text), {}, text)
}
try {
  const local = await browser.newPage()
  await local.goto(runtime.processes.local.url, { waitUntil: 'domcontentloaded' }); await ready(local, 'LOCAL_NATIVE_HISTORY')
  console.log('READY local native conversation')
  const popup = new Promise<any>((resolve, reject) => { const timeout = setTimeout(() => reject(new Error('popup timeout')), 15000); local.once('popup', (page: any) => { clearTimeout(timeout); resolve(page) }) })
  await local.click('[data-native-page-entry]')
  const member = await popup; await ready(member, 'CLOUD_NATIVE_HISTORY')
  assert.equal(await member.evaluate(() => window.top === window && window.opener === null), true)
  assert.equal(await member.evaluate(() => document.body.innerText.includes('LOCAL_NATIVE_HISTORY')), false)
  pass('public footer opens an independent native remote document; equal Session IDs stay isolated')
  const catalogs = await Promise.all([local, member].map(p => p.evaluate(() => (globalThis as any).__nativePageProbe.ctx.get('sessions').list.getSnapshot().ids)))
  assert.ok(catalogs[0].includes(foreign)); assert.ok(catalogs[1].includes(sid)); assert.ok(!catalogs[1].includes(foreign))
  pass('native catalog filters a real existing ungranted Session')
  const response = await fetch(new URL('multi-host-probe/discussion', cloud.origin), { method: 'POST', headers: { authorization: `Bearer ${cloud.actors[0].token}`, 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: sid, requestId: `page-${Date.now()}`, text: 'NATIVE_PAGE_LIVE_APPEND' }) })
  assert.equal(response.ok, true)
  await member.waitForFunction(() => document.body.innerText.includes('NATIVE_PAGE_LIVE_APPEND'))
  assert.equal(await local.evaluate(() => document.body.innerText.includes('NATIVE_PAGE_LIVE_APPEND')), false)
  pass('trusted participant write appears in the original remote conversation live')
  const denied = await member.evaluate(async (foreign: string) => {
    const r = await fetch('/native-page-probe/stream', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endpoint: 'session/follow', payload: { args: { request: { address: { kind: 'session', sessionId: foreign }, activate: true } } } }) })
    return { status: r.status, body: await r.text() }
  }, foreign)
  assert.equal(denied.status, 403); assert.match(denied.body, /remote-access\/denied/)
  pass('Gateway rejects direct access to the ungranted Session')
  await member.evaluate(() => (globalThis as any).__nativePageProbe.ctx.get('sidebarRight').openTab('game', { params: {} }))
  await new Promise(resolve => setTimeout(resolve, 1500))
  const gameText = await member.evaluate(() => document.body.innerText)
  await writeFile(new URL('./lib/page-game-text.txt', import.meta.url), gameText)
  assert.ok(gameText.includes('cloud game'), gameText)
  pass('original registered game panel opens in the remote native shell')
  await member.reload({ waitUntil: 'domcontentloaded' }); await ready(member, 'NATIVE_PAGE_LIVE_APPEND')
  assert.equal(new URL(member.url()).search, '')
  pass('remote page reload restores history using the lab scoped cookie')
  assert.deepEqual(errors, [])
  await writeFile(new URL('./lib/page-results.json', import.meta.url), JSON.stringify({ results, errors, warnings, limits: ['Loopback fixture identity, not production Relay', 'Room member composer permission/author adapter remains incomplete', 'Project resource isolation and model execution not tested in page mode'] }, null, 2))
} finally { await browser.close() }
