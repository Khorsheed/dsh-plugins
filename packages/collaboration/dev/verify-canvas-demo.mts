/** Follow the delivered member links in two tabs of one fresh browser profile. */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'

const root = new URL('./lib/canvas-demo/', import.meta.url)
const { url } = JSON.parse(await readFile(new URL('guide.json', root), 'utf8'))
assert.equal(new URL(url).origin, 'http://127.0.0.1:5099')
const fixture = JSON.parse(await readFile(new URL('demo.json', root), 'utf8'))
const require = createRequire(new URL('../../game/package.json', import.meta.url))
const browser = await require('puppeteer-core').launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
async function memberCall(page: any, method: string, args: object) {
  return page.evaluate(async ({ method, args }: any) => {
    const response = await (globalThis as any).__DSH_TRANSPORT__.fetch('/api/' + method, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'client-request', rpcId: crypto.randomUUID(), method, payload: { args } }),
    })
    return response.ok ? (await response.json()).result : { ok: false }
  }, { method, args })
}
const { target } = JSON.parse(await readFile(new URL('runtime.json', root), 'utf8')).processes
assert.equal(target.origin, 'http://127.0.0.1:5098')
const ownerCall = async (method: string, args: object) => {
  const response = await fetch(target.origin + '/api/' + method, { method: 'POST',
    headers: { cookie: target.cookie, 'content-type': 'application/json' },
    body: JSON.stringify({type: 'client-request', rpcId: crypto.randomUUID(), method, payload: { args }}) })
  const {result} = await response.json()
  assert.ok(result.ok && result.value.ok, method)
  return result.value
}
const { sessionId, canvasId } = fixture
const catalog = await fetch(target.origin + '/api/session/list', { method: 'POST',
  headers: { cookie: target.cookie, 'content-type': 'application/json' },
  body: JSON.stringify({ type: 'client-request', rpcId: crypto.randomUUID(), method: 'session/list', payload: { args: { _request: {} } } }) })
const summary = (await catalog.json()).result.value.items.find((row: any) => row.sessionId === sessionId)
assert.ok(summary, 'stored conversation is readable')
const original = '试玩反馈 ' + crypto.randomUUID().slice(0, 8)
const pages: any[] = []
let card: { id: string, text: string } | undefined
async function openCanvas(href: string, guest = false) {
  const page = await browser.newPage()
  pages.push(page)
  await page.evaluateOnNewDocument('globalThis.__name = value => value')
  await page.setViewport({ width: 1500, height: 950 })
  await page.goto(href, { waitUntil: 'domcontentloaded' })
  const workspace = '[data-row-key="workspace:' + fixture.workspaceId + '"]'
  const session = '[data-row-key="session:' + fixture.sessionId + '"]'
  await page.waitForSelector(workspace)
  if (await page.$eval(workspace, (el: Element) => el.getAttribute('aria-expanded') === 'false')) await page.click(workspace)
  if (summary.blank && guest) {
    await page.waitForSelector('button::-p-text(打开共享会话)', { visible: true })
    await page.click('button::-p-text(打开共享会话)')
  } else if (summary.blank) {
    // A fresh fixture has one reusable blank in this workspace.
    await page.click('[aria-label="在“游戏设计室”中新建会话"]')
  } else {
    await page.waitForSelector(session)
    await page.click(session)
  }
  await page.waitForSelector('[contenteditable="true"],[aria-label="打开右侧边栏"],[aria-label="关闭右侧边栏"]')
  const open = await page.$('[aria-label="打开右侧边栏"]')
  if (open) await open.click()
  await page.waitForFunction(() => [...document.querySelectorAll('button')].some(e => e.textContent?.includes('画布') || e.getAttribute('aria-label') === '更多工具'))
  if (!await clickTool(page, '画布')) { await clickTool(page, '更多工具'); assert.ok(await clickTool(page, '画布')) }
  return page
}
async function clickTool(page: any, text: string) {
  return page.evaluate((text: string) => {
    const node = [...document.querySelectorAll<HTMLElement>('button,[role=menuitem]')].find(e => e.textContent?.trim().startsWith(text) || e.getAttribute('aria-label') === text)
    node?.click()
    return !!node
  }, text)
}
try {
  const ownerBookmark = JSON.parse(await readFile(new URL('owner-guide.json', root), 'utf8'))
  const ownerPage = await openCanvas(ownerBookmark.url)
  await ownerPage.waitForSelector('[aria-label="打开或新建画布"]')
  await ownerPage.waitForSelector('[data-canvas-scroll="board"]')
  assert.ok(await clickTool(ownerPage, '新增'))
  await ownerPage.waitForSelector('[placeholder="写点什么…"],[data-placeholder="写点什么…"]')
  await ownerPage.keyboard.sendCharacter(original)
  await ownerPage.keyboard.press('Enter')
  await ownerPage.waitForFunction((original: string) => document.body.textContent?.includes(original), {}, original)
  for (let i = 0; i < 30 && !card; i++) {
    const board = await ownerCall('canvas/readBoard', { request: { canvasId } })
    card = board.board.cards.find((row: any) => row.text === original)
    if (!card) await new Promise(resolve => setTimeout(resolve, 200))
  }
  assert.ok(card, 'card created through the owner Canvas UI')
  await ownerPage.click('[aria-label="新标签页"]')
  if (!await clickTool(ownerPage, '游戏开发')) { await clickTool(ownerPage, '更多工具'); assert.ok(await clickTool(ownerPage, '游戏开发')) }
  await ownerPage.waitForFunction(() => ['元素', '策划', '版本'].every(label => [...document.querySelectorAll('button,[role=tab]')].some(el => el.textContent?.trim() === label)))
  console.log('PASS owner bookmark, native Canvas card creation and native Game workbench')
  const guide = await browser.newPage()
  await guide.goto(url)
  const members: any[] = []
  for (const actor of ['alice', 'bob']) {
    const href = await guide.$eval('a[href$="/' + actor + '"]', (a: HTMLAnchorElement) => a.href)
    const page = await openCanvas(href, actor === 'alice')
    members.push(page)
    await page.waitForSelector('[data-shared-canvas] [data-canvas-scroll="board"]')
    await page.waitForFunction((original: string) => [...document.querySelectorAll('[data-canvas-scroll="board"] *')].some(e => e.textContent === original), {}, original)
    await page.evaluate((original: string) => {
      const e = [...document.querySelectorAll<HTMLElement>('[data-canvas-scroll="board"] *')].find(e => e.textContent === original)
      e!.click()
    }, original)
    await page.waitForSelector('[aria-label="回到卡板"]')
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('[data-shared-canvas] button')].some(b => b.textContent === '编辑')), actor === 'bob')
    assert.equal((await memberCall(page, 'canvas/readBoard', { request: { canvasId: fixture.privateCanvasId } })).ok, false)
  }
  const [alice, bob] = members
  const text = original + ' · 已确认'
  const request = { canvasId, cardId: card.id, expectedText: card.text, text }
  assert.equal((await memberCall(alice, 'canvas/editSharedCard', { sessionId, request })).ok, false)
  const other = await memberCall(bob, 'canvas/editSharedCard', { sessionId, request: { ...request, canvasId: fixture.privateCanvasId } })
  assert.ok(!other.ok || !other.value)
  await bob.bringToFront()
  await bob.evaluate(() => [...document.querySelectorAll<HTMLButtonElement>('[data-shared-canvas] button')].find(b => b.textContent === '编辑')!.click())
  await bob.waitForSelector('[data-shared-canvas] textarea')
  await bob.$eval('[data-shared-canvas] textarea', (e: HTMLTextAreaElement) => e.select())
  await bob.keyboard.sendCharacter(text)
  await bob.keyboard.down('Control'); await bob.keyboard.press('Enter'); await bob.keyboard.up('Control')
  for (const page of members) {
    await page.bringToFront()
    await page.waitForFunction((text: string) => document.querySelector('[data-mode="read"]')?.textContent?.includes(text), {}, text)
  }
  const owner = await ownerCall('canvas/readBoard', { request: { canvasId } })
  assert.equal(owner.board.cards.find((c: any) => c.id === card.id)?.text, text)
  const stale = await memberCall(bob, 'canvas/editSharedCard', { sessionId, request })
  assert.ok(!stale.ok || !stale.value)
  for (const [i, page] of members.entries()) {
    await page.bringToFront()
    await page.click('[aria-label="新标签页"]')
    const selectGame = () => page.evaluate(() => {
      const node = [...document.querySelectorAll<HTMLElement>('button,[role=menuitem]')].find(e => e.textContent?.includes('游戏开发'))
      node?.click()
      return !!node
    })
    if (!await selectGame()) {
      await page.waitForSelector('[aria-label="更多工具"]')
      await page.click('[aria-label="更多工具"]')
      assert.ok(await selectGame())
    }
    await page.waitForSelector('select[aria-label="工作区游戏"] option')
    assert.equal(await page.$eval('[aria-label="速度"]', (e: HTMLInputElement) => e.disabled), i === 0)
    await page.click('[aria-label^="开始试玩 v"]')
    await page.waitForSelector('iframe[title^="捕捉流星 v"]')
  }
  console.log('PASS both Game players and role-specific tuning controls')
  console.log('PASS both native Canvas tabs, live saved edits, stale draft, read-only account and private board isolation')
} catch (e) {
  const last = pages.at(-1)
  if (last) console.error('Visible controls:', await last.evaluate(() => [...document.querySelectorAll('button,[data-row-key],[role=menuitem]')].map(e => e.getAttribute('data-row-key') ?? e.getAttribute('aria-label') ?? e.textContent?.trim().slice(0, 35)).filter(Boolean).slice(-75)))
  throw e
} finally {
  await browser.close()
  if (card) await ownerCall('canvas/deleteCard', { sessionId, request: { canvasId, cardId: card.id } })
}
