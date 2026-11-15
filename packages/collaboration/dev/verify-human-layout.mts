/** Read-only browser geometry check on the existing acceptance conversation. */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
const require = createRequire(new URL('../../game/package.json', import.meta.url))
const root = new URL('../lib/product-acceptance/', import.meta.url)
const runtime = JSON.parse(await readFile(new URL('runtime.json', root), 'utf8'))
const fixture = JSON.parse(await readFile(new URL('acceptance-fixture.json', root), 'utf8'))
const browser = await require('puppeteer-core').launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
try {
  const page = await browser.newPage()
  await page.evaluateOnNewDocument('globalThis.__name = value => value')
  await page.setViewport({ width: 1440, height: 1000 })
  await page.goto(runtime.processes.bob.url, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[aria-label="切换开发机"]')
  const id = await page.$$eval('[aria-label="切换开发机"] option', (rows: Element[]) => rows.find(r => r.textContent === '共同开发机')?.getAttribute('value'))
  assert.ok(id)
  await page.select('[aria-label="切换开发机"]', id)
  await page.waitForSelector(`[data-row-key="workspace:${fixture.workspaces[0].workspaceId}"]`)
  await page.evaluate(() => document.querySelectorAll('[data-row-key^="workspace:"][aria-expanded="false"]').forEach(e => (e as HTMLElement).click()))
  await page.waitForSelector(`[data-row-key="session:${fixture.room}"]`)
  await page.click(`[data-row-key="session:${fixture.room}"]`)
  const check = async (view: string) => {
    await page.waitForSelector('[data-collaboration-author][data-side="self"]')
    for (const width of [1440, 390]) {
      await page.setViewport({ width, height: 1000 })
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      const rows = await page.$$eval('[data-collaboration-author]', (labels: Element[]) => labels.flatMap(label => {
        const row = label.parentElement?.parentElement
        const bubble = row?.querySelector('[data-message-bubble]')
        const avatar = label.querySelector('span'), name = label.querySelector('strong')
        const side = label.getAttribute('data-side')
        if (!bubble || !avatar || !name || !['self', 'other'].includes(side!)) return []
        const rect = (element: Element) => { const r = element.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom } }
        return [{ side, avatar: rect(avatar), name: rect(name), bubble: rect(bubble) }]
      }))
      assert.ok(rows.length)
      for (const row of rows) {
        if (row.side === 'self') {
          assert.ok(row.avatar.left >= Math.max(row.bubble.right, row.name.right) + 8, 'self avatar must have its own right column')
          assert.ok(Math.abs(row.bubble.right - row.name.right) < 2, 'self name and bubble must share the right edge')
        } else {
          assert.ok(row.avatar.right <= Math.min(row.bubble.left, row.name.left) - 8, 'other avatar must have its own left column')
          assert.ok(Math.abs(row.bubble.left - row.name.left) < 2, 'other name and bubble must share the left edge')
        }
      }
      console.log(`PASS ${view} ${width}px: ${rows.length} human messages have separate avatar columns and aligned names/bubbles`)
      if (width === 1440) {
        await page.$eval('[data-collaboration-author][data-side="self"]', (e: Element) => e.scrollIntoView({ block: 'center' }))
        await page.screenshot({ path: new URL(`human-layout-${view}.png`, root).pathname })
      }
    }
  }
  await check('room')
  await page.setViewport({ width: 1440, height: 1000 })
  await page.evaluate(() => ([...document.querySelectorAll('button,[role="tab"]')].find(e => e.textContent?.trim() === '成员') as HTMLElement).click())
  await page.waitForSelector('[data-member="Builder"]')
  await page.evaluate(() => ([...document.querySelectorAll('[data-member="Builder"] button')].find(e => e.textContent?.includes('轨迹')) as HTMLElement).click())
  await page.waitForSelector('[data-author-key="acceptance:local:alice"]')
  await check('member')
} finally { await browser.close() }
