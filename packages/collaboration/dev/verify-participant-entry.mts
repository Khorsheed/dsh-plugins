import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
const require = createRequire(new URL('../../game/package.json', import.meta.url))
const evidence = JSON.parse(await readFile(new URL('./lib/participant-journey-results.json', import.meta.url), 'utf8'))
const browser = await require('puppeteer-core').launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
try {
  const pages: any[] = []
  for (const [i, actor] of ['alice', 'bob'].entries()) {
    const context = await browser.createBrowserContext(), guide = await context.newPage()
    await guide.goto(new URL('./lib/acceptance.html', import.meta.url).href)
    await guide.waitForSelector(`[data-entry="${actor}"]`)
    const popup = new Promise(resolve => guide.once('popup', resolve))
    await guide.click(`[data-entry="${actor}"]`)
    const page: any = await popup
    await page.setViewport({ width: 1440, height: 1100 })
    await page.waitForSelector('[aria-label="切换开发机"]')
    const supportsInvitations = await page.evaluate(async () => {
      const response = await fetch('/api/collaboration.registry', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ method: 'state', payload: {} }) })
      return (await response.json()).value?.participantInvitations === true
    })
    assert.ok(supportsInvitations, 'entry advertises invitation acceptance to its native manager')
    await page.select('[aria-label="切换开发机"]', evidence.shared[i])
    await page.waitForSelector('textarea', { timeout: 60000 })
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.waitForSelector('textarea')
    await page.waitForSelector('[aria-label="切换开发机"]')
    const box = await page.$eval('[aria-label="切换开发机"]', (e: Element) => { const r = e.getBoundingClientRect(); return { top: r.top, width: r.width } })
    assert.ok(box.top < 100 && box.width > 80)
    pages.push(page)
    console.log('PASS delivered entry opens', actor, 'own instance and saved shared conversation with fresh cookies')
  }
  if (!process.argv.includes('--navigation-only')) {
  for (const page of pages) {
    await page.bringToFront()
    await page.click('button[aria-label="查看成员会话"]')
    await page.waitForSelector('textarea[placeholder="给成员发消息，继续同一会话…"]')
  }
  await pages[0].bringToFront()
  const marker = 'OWN_ENTRY_MEMBER_' + Date.now()
  await pages[0].type('textarea', `不要调用工具或修改文件。只回复 ${marker}。`)
  await pages[0].click('[aria-label="发送"]')
  for (const page of pages) { await page.bringToFront(); await page.waitForFunction((value: string) => (document.body.innerText.match(new RegExp(value, 'g'))?.length ?? 0) >= 2, { timeout: 180000 }, marker) }
  console.log('PASS both entry-composed views open the same native member; Alice continues and Bob receives the reply')
  }
  await pages[1].screenshot({ path: new URL('./lib/participant-entry.png', import.meta.url).pathname, fullPage: false })
  if (!process.argv.includes('--navigation-only')) await writeFile(new URL('./lib/participant-entry-results.json', import.meta.url), JSON.stringify({ freshEntryContexts: 2, nativeMemberContinuation: true, testIdentityOnly: true }))
} finally { await browser.close() }
