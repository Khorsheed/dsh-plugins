import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
const dir = import.meta.dirname
const require = createRequire(resolve(dir, '../../../game/package.json'))
const puppeteer = require('puppeteer-core')
const runtime = JSON.parse(await readFile(join(dir, 'lib/runtime.json'), 'utf8'))
assert.equal(runtime.nativeMode, true)
const cloud = runtime.hosts.find((h: any) => h.id === 'cloud')
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
const results: any[] = [], errors: string[] = []
const pass = (name: string, evidence: unknown) => { results.push({ name, evidence }); console.log('PASS', name, JSON.stringify(evidence)) }
async function open(actor: string, first = false) {
  const page = await (await browser.createBrowserContext()).newPage()
  page.on('pageerror', (e: Error) => errors.push(e.message))
  page.setDefaultTimeout(30_000)
  await page.setViewport({ width: 1500, height: 1000 })
  await page.goto(runtime.processes.local.url, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => Boolean((globalThis as any).__multiHostProbe), { timeout: 60_000 })
  if (first) {
    await page.waitForFunction(() => [...document.querySelectorAll('button')].some(e => e.textContent?.trim() === '继续'))
    await page.evaluate(() => ([...document.querySelectorAll('button')].find(e => e.textContent?.trim() === '继续') as HTMLElement).click())
    await page.waitForFunction(() => !document.getElementById('root')?.inert && !document.body.innerText.includes('预览版说明'))
  }
  await page.waitForFunction(() => [...document.querySelectorAll('button,a,[role="button"]')].some(e => e.textContent?.includes('双宿主验证')))
  await page.evaluate(() => ([...document.querySelectorAll('button,a,[role="button"]')].find(e => e.textContent?.includes('双宿主验证')) as HTMLElement).click())
  await page.waitForSelector('[aria-label="云端成员"]')
  await page.select('[aria-label="云端成员"]', actor)
  await page.waitForFunction(() => (globalThis as any).__multiHostProbe.scopes.every((s: any) => s.online && s.nativeChanges.includes('replace')), { timeout: 60_000 })
  return page
}
async function send(page: any, actor: string, text: string) {
  await page.bringToFront()
  await page.type(`[aria-label="cloud:${actor} 消息"]`, text)
  const button = await page.evaluateHandle((actor: string) => [...document.querySelectorAll(`[data-scope="cloud:${actor}"] button`)].find(e => e.textContent === '发送讨论'), actor)
  await button.asElement().click(); await button.dispose()
  await page.waitForFunction((actor: string) => (document.querySelector(`[aria-label="cloud:${actor} 消息"]`) as HTMLTextAreaElement).value === '', {}, actor)
}
async function see(page: any, actor: string, text: string) {
  await page.bringToFront()
  await page.waitForFunction((actor: string, text: string) => document.querySelector(`[data-scope="cloud:${actor}"]`)?.textContent?.includes(text), { polling: 100 }, actor, text)
}
try {
  const alice = await open('Alice', true), bob = await open('Bob')
  pass('three host/actor scoped native Session baselines', await alice.evaluate(() => (globalThis as any).__multiHostProbe.scopes.map((s: any) => ({ key: s.key, count: s.nativeEntries.length, generation: s.ctx.get('connection').generation.getSnapshot()?.id }))))
  await send(alice, 'Alice', 'NATIVE_ALICE'); await see(bob, 'Bob', 'NATIVE_ALICE')
  await bob.type('[aria-label="cloud:Bob 消息"]', 'BOB_DRAFT')
  await bob.select('[aria-label="云端成员"]', 'Alice')
  assert.equal(await bob.$eval('[aria-label="cloud:Alice 消息"]', (e: HTMLTextAreaElement) => e.value), '')
  await bob.select('[aria-label="云端成员"]', 'Bob')
  assert.equal(await bob.$eval('[aria-label="cloud:Bob 消息"]', (e: HTMLTextAreaElement) => e.value), 'BOB_DRAFT')
  pass('draft survives remount and remains actor scoped', true)
  const before = await bob.evaluate(() => (globalThis as any).__multiHostProbe.scopes[2].ctx.get('connection').generation.getSnapshot().id)
  const followsBefore = await bob.evaluate(() => (globalThis as any).__multiHostProbe.scopes[2].streamOpens['session/follow'])
  // Block new browser requests, then destroy live responses below; no painted offline state.
  const cdp = await bob.createCDPSession()
  await cdp.send('Network.enable')
  await cdp.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 })
  await bob.waitForFunction(() => (globalThis as any).__multiHostProbe.scopes.every((s: any) => !s.online))
  const fault = await fetch(new URL('multi-host-probe/disconnect-streams', cloud.origin), { method: 'POST', headers: { authorization: `Bearer ${cloud.actors.find((a: any) => a.name === 'Bob').token}`, 'content-type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(15_000) })
  assert.equal(fault.status, 200)
  const dropped = await fault.json()
  assert.ok(dropped.disconnected >= 1)
  assert.ok(await bob.$eval('[data-scope="cloud:Bob"]', (e: HTMLElement) => e.textContent?.includes('NATIVE_ALICE')))
  assert.equal(await bob.$eval('[aria-label="cloud:Bob 消息"]', (e: HTMLTextAreaElement) => e.value), 'BOB_DRAFT')
  const blocked = await bob.evaluate(async () => { try { await (globalThis as any).__multiHostProbe.scopes[2].post('OFFLINE_NOT_SENT'); return false } catch { return true } })
  assert.equal(blocked, true)
  pass('offline browser plus destroyed response streams retain history/draft and block submission', dropped)
  await send(alice, 'Alice', 'WHILE_BOB_OFFLINE')
  // Give any surviving old HTTP stream time to reveal a false offline test.
  await new Promise(resolve => setTimeout(resolve, 1200))
  assert.equal(await bob.evaluate(async () => (await (globalThis as any).__multiHostProbe.scopes[2].messages()).some((m: any) => m.text === 'WHILE_BOB_OFFLINE')), false)
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
  await see(bob, 'Bob', 'WHILE_BOB_OFFLINE')
  await bob.waitForFunction((before: number) => (globalThis as any).__multiHostProbe.scopes[2].ctx.get('connection').generation.getSnapshot()?.id > before, {}, before)
  assert.ok(await bob.evaluate((count: number) => (globalThis as any).__multiHostProbe.scopes[2].streamOpens['session/follow'] > count, followsBefore))
  assert.equal(await bob.$eval('[aria-label="cloud:Bob 消息"]', (e: HTMLTextAreaElement) => e.value), 'BOB_DRAFT')
  await bob.$eval('[aria-label="cloud:Bob 消息"]', (e: HTMLTextAreaElement) => { e.focus(); e.select() })
  await bob.keyboard.press('Backspace')
  await send(bob, 'Bob', 'BOB_AFTER_RECONNECT'); await see(alice, 'Alice', 'BOB_AFTER_RECONNECT')
  const state = await bob.evaluate(async () => Promise.all((globalThis as any).__multiHostProbe.scopes.map(async (s: any) => ({ key: s.key, changes: s.nativeChanges, errors: s.nativeErrors, streamOpens: s.streamOpens, messages: await s.messages(), seqs: s.nativeEntries.map((r: any) => r.event.seq), generation: s.ctx.get('connection').generation.getSnapshot()?.id }))))
  for (const s of state) { assert.deepEqual(s.errors, []); assert.equal(new Set(s.seqs).size, s.seqs.length) }
  assert.deepEqual(state[2].messages.map((m: any) => m.text), ['NATIVE_ALICE', 'WHILE_BOB_OFFLINE', 'BOB_AFTER_RECONNECT'])
  assert.deepEqual(state[2].messages.map((m: any) => m.author), ['Alice', 'Alice', 'Bob'])
  assert.equal(state[0].messages.length, 0)
  assert.ok(state[2].changes.includes('append'))
  pass('native reconnect catches up without duplicate records or cross-host writes', state)
  const denied = await fetch(new URL('multi-host-probe/stream', cloud.origin), { method: 'POST', headers: { authorization: `Bearer ${cloud.actors[0].token}`, 'content-type': 'application/json' }, body: JSON.stringify({ endpoint: 'session/follow', payload: { args: { request: { address: { kind: 'session', sessionId: '22222222-2222-4222-8222-222222222222' }, activate: true } } } }), signal: AbortSignal.timeout(15_000) })
  const denial = await denied.text()
  assert.equal(denied.status, 403, denial)
  assert.equal(JSON.parse(denial).failure.code, 'remote-access/denied')
  pass('ungranted Session stream rejected by host Gateway', { status: denied.status, body: denial })
  assert.deepEqual(errors, [])
  await writeFile(join(dir, 'lib/native-results.json'), JSON.stringify({ results, errors }, null, 2))
} catch (e) {
  const diagnostic = await Promise.all((await browser.pages()).map((p: any) => p.evaluate(() => ({ text: document.body.innerText.slice(-2500), scopes: (globalThis as any).__multiHostProbe?.scopes.map((s: any) => ({ key: s.key, online: s.online, errors: s.nativeErrors, changes: s.nativeChanges })) })).catch(() => null)))
  await writeFile(join(dir, 'lib/native-failure.json'), JSON.stringify({ results, errors, error: String(e), diagnostic }, null, 2)); throw e
} finally { await browser.close() }
