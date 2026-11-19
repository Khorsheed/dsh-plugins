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
const pages: any[] = []
try {
  const guide = await browser.newPage()
  await guide.goto(url)
  for (const actor of ['alice', 'bob']) {
    const page = await browser.newPage()
    pages.push(page)
    await page.evaluateOnNewDocument('globalThis.__name = value => value')
    await page.setViewport({ width: 1500, height: 950 })
    const href = await guide.$eval('a[href$="/' + actor + '"]', (a: HTMLAnchorElement) => a.href)
    await page.goto(href, { waitUntil: 'domcontentloaded' })
    const workspace = '[data-row-key="workspace:' + fixture.workspaceId + '"]'
    const session = '[data-row-key="session:' + fixture.sessionId + '"]'
    await page.waitForSelector(workspace)
    if (await page.$eval(workspace, (el: Element) => el.getAttribute('aria-expanded') === 'false')) await page.click(workspace)
    await page.waitForSelector(session)
    await page.click(session)
    await page.waitForSelector('[contenteditable="true"],[aria-label="打开右侧边栏"],[aria-label="关闭右侧边栏"]')
    const open = await page.$('[aria-label="打开右侧边栏"]')
    if (open) await open.click()
    await page.waitForFunction(() => [...document.querySelectorAll('button')].some(e => e.textContent?.includes('画布') || e.getAttribute('aria-label') === '更多工具'))
    async function clickTool(text: string) {
      return page.evaluate((text: string) => {
        const node = [...document.querySelectorAll<HTMLElement>('button,[role=menuitem]')].find(e => e.textContent?.trim().startsWith(text) || e.getAttribute('aria-label') === text)
        node?.click()
        return !!node
      }, text)
    }
    if (!await clickTool('画布')) { await clickTool('更多工具'); assert.ok(await clickTool('画布')) }
    await page.waitForSelector('[data-shared-canvas] article')
    assert.equal(await page.$eval('[data-shared-canvas] h2', (e: HTMLElement) => e.textContent), '捕捉流星 · 试玩笔记')
    assert.equal(!!await page.$('[data-shared-canvas] article button'), actor === 'bob')
    assert.equal((await memberCall(page, 'canvas/readBoard', { request: { canvasId: fixture.privateCanvasId } })).ok, false)
  }
  const [alice, bob] = pages
  const { sessionId, canvasId } = fixture
  const { value: board } = await memberCall(bob, 'canvas/sharedBoard', { sessionId })
  const card = board.cards[0]
  const text = card.text + '（双人同步验收）'
  const request = { canvasId, cardId: card.id, expectedText: card.text, text }
  assert.equal((await memberCall(alice, 'canvas/editSharedCard', { sessionId, request })).ok, false)
  const other = await memberCall(bob, 'canvas/editSharedCard', { sessionId, request: { ...request, canvasId: fixture.privateCanvasId } })
  assert.ok(!other.ok || !other.value)
  await bob.bringToFront()
  await bob.waitForFunction(() => {
    const button = document.querySelector('[data-shared-canvas] article button')
    const box = button?.getBoundingClientRect()
    return box && document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === button
  })
  await bob.click('[data-shared-canvas] article button')
  await bob.$eval('[data-shared-canvas] textarea', (e: HTMLTextAreaElement) => e.select())
  await bob.keyboard.sendCharacter(text)
  await bob.click('[data-shared-canvas] button[type="submit"]')
  try {
    for (const page of pages) {
      await page.bringToFront()
      await page.waitForFunction((text: string) => [...document.querySelectorAll('[data-shared-canvas] article p')].some(e => e.textContent === text), {}, text)
    }
    const stale = await memberCall(bob, 'canvas/editSharedCard', { sessionId, request })
    assert.ok(!stale.ok || !stale.value)
  } finally {
    const restored = await memberCall(bob, 'canvas/editSharedCard', { sessionId, request: { ...request, expectedText: text, text: card.text } })
    assert.ok(restored.ok && restored.value)
  }
  for (const [i, page] of pages.entries()) {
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
    await page.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent === '试玩')!.click())
    await page.waitForSelector('iframe[title="捕捉流星"]')
  }
  console.log('PASS both Game players and role-specific tuning controls')
  console.log('PASS both native Canvas tabs, live saved edits, stale draft, read-only account and private board isolation')
} catch (e) {
  const last = pages.at(-1)
  if (last) console.error('Visible controls:', await last.evaluate(() => [...document.querySelectorAll('button,[data-row-key],[role=menuitem]')].map(e => e.getAttribute('data-row-key') ?? e.getAttribute('aria-label') ?? e.textContent?.trim().slice(0, 35)).filter(Boolean).slice(-75)))
  throw e
} finally { await browser.close() }
