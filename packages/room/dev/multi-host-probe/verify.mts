import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'

const require = createRequire(resolve(import.meta.dirname, '../../../game/package.json'))
const puppeteer = require('puppeteer-core')
const runtime = JSON.parse(await readFile(join(import.meta.dirname, 'lib/runtime.json'), 'utf8'))
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--no-first-run'] })
const results: object[] = []
const errors: string[] = []
const welcomed = new Set<string>()
const network = new Map<any, Map<any, string>>()
const pass = (name: string, evidence: unknown) => { results.push({ name, evidence }); console.log(`PASS ${name}: ${JSON.stringify(evidence)}`) }
async function open(url: string, actor = 'Alice') {
  const context = await browser.createBrowserContext()
  const page = await context.newPage()
  page.setDefaultTimeout(10_000)
  const pending = new Map<any, string>(); network.set(page, pending)
  page.on('request', (request: any) => { pending.set(request, `${request.method()} ${new URL(request.url()).pathname}`) })
  page.on('requestfinished', (request: any) => pending.delete(request))
  page.on('requestfailed', (request: any) => pending.delete(request))
  await page.setViewport({ width: 1500, height: 1100 })
  page.on('pageerror', (error: Error) => errors.push(error.message))
  page.on('response', (response: any) => { if (response.status() >= 400) console.error('HTTP', response.status(), new URL(response.url()).pathname) })
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => Boolean((globalThis as any).__multiHostProbe), { timeout: 60_000 })
  if (!welcomed.has(new URL(url).origin)) {
    await page.waitForFunction(() => [...document.querySelectorAll('button')].some(element => element.textContent?.trim() === '继续'))
    await page.evaluate(() => ([...document.querySelectorAll('button')].find(element => element.textContent?.trim() === '继续') as HTMLElement).click())
    await page.waitForFunction(() => !document.getElementById('root')?.inert && !document.body.innerText.includes('预览版说明'))
    welcomed.add(new URL(url).origin)
  }
  await page.waitForFunction(() => [...document.querySelectorAll('button,a,[role="button"]')].some(element => element.textContent?.includes('双宿主验证')))
  await page.evaluate(() => ([...document.querySelectorAll('button,a,[role="button"]')].find(element => element.textContent?.includes('双宿主验证')) as HTMLElement)?.click())
  await page.waitForSelector('[data-scope="cloud:Alice"]')
  if (actor === 'Bob') await page.select('[aria-label="云端成员"]', 'Bob')
  await page.waitForFunction(() => (globalThis as any).__multiHostProbe.scopes.every((scope: any) => scope.online))
  return page
}
async function clickText(page: any, scope: string, text: string) {
  await page.bringToFront()
  const selector = `[data-scope="${scope}"]`
  await page.waitForFunction((selector: string, text: string) => [...document.querySelectorAll(`${selector} button`)].some(element => element.textContent?.trim() === text), {}, selector, text)
  const button = await page.evaluateHandle((selector: string, text: string) => [...document.querySelectorAll(`${selector} button`)].find(element => element.textContent?.trim() === text), selector, text)
  await button.asElement().click()
  await button.dispose()
}
async function states(page: any) {
  return page.evaluate(async () => {
    const probe = (globalThis as any).__multiHostProbe
    return Promise.all(probe.scopes.map(async (scope: any) => ({ key: scope.key, room: await scope.room.getState({ sessionId: probe.sessionId }), game: await scope.api.state(probe.sessionId) })))
  })
}
try {
  const alice = await open(runtime.processes.local.url)
  const bob = await open(runtime.processes.local.url, 'Bob')
  const initial = await states(alice)
  assert.equal(initial.length, 3)
  for (const item of initial) { assert.equal(item.room.ok, true, JSON.stringify(item)); assert.equal(item.room.value.ok, true); assert.equal(item.game.ok, true, JSON.stringify(item)) }
  assert.equal(initial[0].game.value.bound.manifest.pitch, 'local original')
  assert.equal(initial[1].game.value.bound.manifest.pitch, 'cloud original')
  const changeReads = await alice.evaluate(async () => {
    const p = (globalThis as any).__multiHostProbe
    return Promise.all(p.scopes.map(async (s: any) => { const state = await s.api.state(p.sessionId); return (await s.api.changes(state.value.bound.id)).ok }))
  })
  assert.deepEqual(changeReads, [true, true, true])
  pass('three independent typed clients / identical SessionId', initial.map((row: any) => ({ key: row.key, pitch: row.game.value.bound.manifest.pitch })))

  await alice.type('[aria-label="cloud:Alice 消息"]', 'Alice 云端讨论')
  await clickText(alice, 'cloud:Alice', '发送讨论')
  await bob.bringToFront()
  await bob.waitForFunction(() => document.querySelector('[data-scope="cloud:Bob"]')?.textContent?.includes('Alice 云端讨论'), { polling: 100 })
  await bob.type('[aria-label="cloud:Bob 消息"]', 'Bob 云端回复')
  await clickText(bob, 'cloud:Bob', '发送讨论')
  await alice.bringToFront()
  await alice.waitForFunction(() => document.querySelector('[data-scope="cloud:Alice"]')?.textContent?.includes('Bob 云端回复'), { polling: 100 })
  assert.equal(await alice.evaluate(() => document.querySelector('[data-scope="local:Alice"]')?.textContent?.includes('云端回复')), false)
  const authors = await alice.evaluate(async () => (await (globalThis as any).__multiHostProbe.scopes[1].messages()).map((message: any) => message.author))
  assert.deepEqual(authors, ['Alice', 'Bob'])
  pass('two browser contexts / real Room journal / trusted authors', ['Alice', 'Bob'])

  await clickText(alice, 'cloud:Alice', '策划')
  await clickText(bob, 'cloud:Bob', '策划')
  await clickText(alice, 'cloud:Alice', '编辑')
  const pitchInput = '[data-scope="cloud:Alice"] textarea[rows="2"]'
  await alice.$eval(pitchInput, (element: HTMLTextAreaElement) => { element.focus(); element.select() }); await alice.type(pitchInput, '共同修改后的游戏策划')
  await clickText(alice, 'cloud:Alice', '保存')
  await alice.waitForSelector(pitchInput, { hidden: true })
  await bob.bringToFront()
  await bob.waitForFunction(() => document.querySelector('[data-scope="cloud:Bob"]')?.textContent?.includes('共同修改后的游戏策划'), { polling: 100 })
  const saved = await states(alice)
  assert.equal(saved[0].game.value.bound.manifest.pitch, 'local original')
  assert.equal(saved[2].game.value.bound.manifest.pitch, '共同修改后的游戏策划')
  pass('unmodified GameTab saves cloud project / Bob sees push / local untouched', saved.map((row: any) => ({ key: row.key, pitch: row.game.value.bound.manifest.pitch })))

  const delayedRequest = alice.waitForRequest((request: any) => request.url().endsWith('/game/setOnePager') && request.postData()?.includes('DELAY:'))
  await alice.evaluate(() => {
    const probe = (globalThis as any).__multiHostProbe
    const scope = probe.scopes.find((scope: any) => scope.key === 'cloud:Alice')
    ;(globalThis as any).pendingSave = scope.api.state(probe.sessionId).then((state: any) => scope.api.setOnePager(probe.sessionId, state.value.bound.id, { pitch: 'DELAY:cloud destination retained' }))
  })
  await delayedRequest
  await alice.select('[aria-label="云端成员"]', 'Bob')
  const pending = await alice.evaluate(() => (globalThis as any).pendingSave)
  assert.equal(pending.ok, true); assert.equal(pending.value.ok, true)
  const late = await states(alice)
  assert.equal(late[0].game.value.bound.manifest.pitch, 'local original')
  assert.equal(late[1].game.value.bound.manifest.pitch, 'DELAY:cloud destination retained')
  pass('in-flight save keeps original destination across pane remount', true)

  const cloud = runtime.hosts.find((host: any) => host.id === 'cloud')
  const local = runtime.hosts.find((host: any) => host.id === 'local')
  assert.equal((await fetch(new URL('multi-host-probe/messages', cloud.origin), { headers: { authorization: `Bearer ${local.actors[0].token}` } })).status, 401)
  assert.equal((await fetch(new URL('multi-host-probe/api/settings/update', cloud.origin), { method: 'POST', headers: { authorization: `Bearer ${cloud.actors[0].token}` }, body: '{}' })).status, 403)
  pass('wrong-host credential and management endpoint refused', [401, 403])
  assert.equal(await alice.evaluate(() => document.querySelectorAll('iframe').length), 0)
  pass('two game design panes without iframe or WebView', true)

  const direct = await open(runtime.processes.cloud.url, 'Bob')
  process.kill(-runtime.processes.local.pid, 'SIGTERM')
  await alice.waitForFunction(() => !(globalThis as any).__multiHostProbe.scopes[0].online)
  await alice.bringToFront()
  await alice.type('[aria-label="cloud:Bob 消息"]', '本地宿主停止后继续云端讨论')
  await clickText(alice, 'cloud:Bob', '发送讨论')
  await direct.bringToFront()
  await direct.waitForFunction(() => document.querySelector('[data-scope="cloud:Bob"]')?.textContent?.includes('本地宿主停止后继续云端讨论'))
  await direct.setViewport({ width: 390, height: 844 })
  await direct.type('[aria-label="cloud:Bob 消息"]', '手机直连云端')
  await clickText(direct, 'cloud:Bob', '发送讨论')
  await bob.bringToFront()
  await bob.waitForFunction(() => document.querySelector('[data-scope="cloud:Bob"]')?.textContent?.includes('手机直连云端'))
  pass('local host stopped / existing client continues / cloud page at phone width sends', true)
  assert.deepEqual(errors, [])
  pass('browser page exceptions', 0)
  await writeFile(join(import.meta.dirname, 'lib/results.json'), JSON.stringify({ results, errors }, null, 2))
} catch (error) {
  console.error('Browser exceptions:', errors)
  for (const pending of network.values()) console.error('Outstanding requests', [...pending.values()])
  for (const page of await browser.pages()) console.error('Scopes', await page.evaluate(() => (globalThis as any).__multiHostProbe?.scopes.map((s: any) => ({ key: s.key, online: s.online, revision: s.revision, listeners: s.listenerCount, notifications: s.notifications, ui: document.querySelector(`[data-scope="${s.key}"]`)?.getAttribute('data-revision') }))).catch(() => null))
  for (const page of await browser.pages()) console.error((await page.evaluate(() => document.body.innerText).catch(() => '')).slice(0, 3500))
  throw error
} finally { await browser.close() }
