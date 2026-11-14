import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
const require = createRequire(new URL('../../game/package.json', import.meta.url))
const entry = JSON.parse(await readFile(new URL('../lib/development/runtime.json', import.meta.url), 'utf8'))
const target = JSON.parse(await readFile(new URL('../lib/development-target/runtime.json', import.meta.url), 'utf8'))
const previous = JSON.parse(await readFile(new URL('../lib/development/conversation-results.json', import.meta.url), 'utf8'))
const room = JSON.parse(await readFile(new URL('../lib/development/conversation-room.json', import.meta.url), 'utf8')).value
const child = room.members.find((m: any) => m.name === 'Builder')?.childSessionId
assert.ok(child)
const browser = await require('puppeteer-core').launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
const page = await browser.newPage(), errors: string[] = []
await page.setViewport({ width: 1440, height: 1000 }); await page.evaluateOnNewDocument('globalThis.__name = value => value')
page.on('pageerror', (e: Error) => errors.push(e.message))
try {
  await page.goto(entry.url, { waitUntil: 'domcontentloaded' }); await page.waitForSelector('[aria-label="切换开发机"]')
  const state = await page.evaluate(async () => (await (await fetch('/api/collaboration.registry', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ method: 'state' }) })).json()).value)
  const targetId = state.machines.find((m: any) => new URL(m.address).origin === new URL(target.url).origin)?.id
  assert.ok(targetId)
  await page.select('[aria-label="切换开发机"]', targetId)
  await page.waitForFunction((id: string) => (document.querySelector('[aria-label="切换开发机"]') as HTMLSelectElement)?.value === id, {}, targetId)
  // Existing conversations use the host's tree navigation, without private URL routing.
  await page.evaluate(() => { document.querySelectorAll('[data-row-key^="workspace:"][aria-expanded="false"]').forEach(row => (row as HTMLElement).click()) })
  await page.waitForSelector(`[data-row-key="session:${previous.sessionId}"]`, { visible: true })
  await page.click(`[data-row-key="session:${previous.sessionId}"]`)
  await page.waitForSelector(`[data-conversation-session="${previous.sessionId}"]`)
  await page.waitForFunction(() => Array.from(document.querySelectorAll('button')).some(b => b.textContent?.trim() === '成员'))
  await page.evaluate(() => { Array.from(document.querySelectorAll('button')).find(b => b.textContent?.trim() === '成员')!.click() })
  await page.waitForSelector('[data-member="Builder"]')
  await page.evaluate(() => { Array.from(document.querySelectorAll('[data-member="Builder"] button')).find(b => b.textContent?.includes('轨迹'))?.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
  const composer = 'textarea[placeholder="给成员发消息，继续同一会话…"]'
  await page.waitForSelector(composer, { visible: true })
  const marker = 'MEMBER_CONTINUED_' + crypto.randomUUID()
  await page.type(composer, `继续同一个项目和会话，把 ${previous.agentFile} 的内容修改为 ${marker}，然后读取检查并回复 ${marker}。`)
  await page.click('button[aria-label="发送"]')
  let done = false
  for (let i = 0; i < 180; i++) {
    try { if ((await readFile(join(target.home, 'documents/game', previous.agentFile), 'utf8')).includes(marker)) { done = true; break } } catch {}
    await new Promise(resolve => setTimeout(resolve, 1000))
  }
  assert.ok(done, 'Member did not continue on the target')
  await page.waitForFunction((marker: string) => (document.body.innerText.match(new RegExp(marker, 'g')) ?? []).length >= 3, { timeout: 120_000 }, marker)
  await page.waitForFunction(() => !(document.querySelector('textarea[placeholder="给成员发消息，继续同一会话…"]') as HTMLTextAreaElement)?.disabled, { timeout: 120_000 })
  await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForSelector(composer, { visible: true })
  assert.equal((await page.$eval('[data-conversation-session]', (e: Element) => e.getAttribute('data-conversation-session'))), child)
  assert.deepEqual(errors, [])
  await page.screenshot({ path: new URL('../lib/development/member.png', import.meta.url).pathname })
  await writeFile(new URL('../lib/development/member-results.json', import.meta.url), JSON.stringify({ sessionId: previous.sessionId, child, results: ['Native member composer continues the same real Kimi session on the target', 'Refresh restores the child history and continuing composer'], errors }, null, 2))
  console.log('PASS native member composer, real target continuation and refresh')
} catch (error) {
  await writeFile(new URL('../lib/development/member-failure.json', import.meta.url), JSON.stringify({ error: String(error), errors, body: await page.evaluate(() => document.body.innerText) }, null, 2)); throw error
} finally { await browser.close() }
