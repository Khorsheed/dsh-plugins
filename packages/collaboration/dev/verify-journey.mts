import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
const require = createRequire(new URL('../../game/package.json', import.meta.url))
const entry = JSON.parse(await readFile(new URL('../lib/development/runtime.json', import.meta.url), 'utf8'))
const target = JSON.parse(await readFile(new URL('../lib/development-target/runtime.json', import.meta.url), 'utf8'))
const browser = await require('puppeteer-core').launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
const page = await browser.newPage(), errors: string[] = [], results: string[] = [], diagnostics: string[] = []
await page.setViewport({ width: 1440, height: 1000 })
await page.evaluateOnNewDocument('globalThis.__name = (value) => value')
page.on('pageerror', (e: Error) => errors.push(e.message))
page.on('console', (m: any) => { if (['error', 'warn'].includes(m.type())) diagnostics.push(m.text().replace(/(?:token|handoff)=[^&#\s]+/g, 'credential=redacted')) })
const pass = (name: string) => { results.push(name); console.log('PASS', name) }
const call = (path: string, body: object) => page.evaluate(async ({ path, body }: any) => (await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json(), { path, body })
try {
  await page.goto(entry.url, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[aria-label="切换开发机"]')
  let state = (await call('/api/collaboration.registry', { method: 'state' })).value
  let machine = state.machines.find((m: any) => new URL(m.address).origin === new URL(target.url).origin)
  if (!machine) {
    const added = await call('/api/collaboration.registry', { method: 'update', payload: { revision: state.revision, action: 'add', name: '云端验收机', address: new URL(target.url).origin + '/' } })
    assert.equal(added.ok, true); state = added.value
    machine = state.machines.find((m: any) => new URL(m.address).origin === new URL(target.url).origin)
  }
  assert.equal((await call('/api/collaboration.access', { method: 'authorize', id: machine.id, loginUrl: target.url })).value.state, 'authenticated')
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForFunction((id: string) => !!document.querySelector(`option[value="${id}"]`), {}, machine.id)
  await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), page.select('[aria-label="切换开发机"]', machine.id)])
  await page.waitForFunction((id: string) => (document.querySelector('[aria-label="切换开发机"]') as HTMLSelectElement)?.value === id, { timeout: 45_000 }, machine.id)
  assert.ok(new URL(page.url()).hostname.startsWith('machine-'))
  assert.equal(new URL(page.url()).search, '')
  assert.equal(await page.$('iframe'), null)
  pass('same-window selection loads the native target with the entry selector and no embedded page')
  const [response] = await Promise.all([
    page.waitForResponse((r: any) => new URL(r.url()).pathname.endsWith('/api/session/create') && r.request().method() === 'POST'),
    page.click('[data-slot="sidebar.session.action"] [aria-label="新建会话"]'),
  ])
  const created = (await response.json()).result
  assert.equal(created.ok, true)
  await page.waitForSelector('[contenteditable="true"]', { visible: true })
  assert.equal(await page.$eval('[data-conversation-session]', (e: Element) => e.getAttribute('data-conversation-session')), created.value.sessionId)
  pass('native target New Session opens an ordinary composer through the authenticated carrier')
  await page.type('[contenteditable="true"]', 'CLOUD_DRAFT_ISOLATION')
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => document.querySelector('[contenteditable="true"]')?.textContent?.includes('CLOUD_DRAFT_ISOLATION'))
  pass('remote refresh restores the ordinary session and unsent draft')
  await page.select('[aria-label="切换开发机"]', state.entry.id)
  await page.waitForFunction((origin: string) => location.origin === origin && !!document.querySelector('[aria-label="切换开发机"]'), { timeout: 45_000 }, new URL(entry.url).origin)
  assert.equal((await page.evaluate(() => document.body.innerText)).includes('CLOUD_DRAFT_ISOLATION'), false)
  pass('returning to the entry uses its native login and keeps the target draft isolated')
  await page.select('[aria-label="切换开发机"]', machine.id)
  await page.waitForFunction((id: string) => (document.querySelector('[aria-label="切换开发机"]') as HTMLSelectElement)?.value === id, { timeout: 45_000 }, machine.id)
  await page.waitForFunction(() => document.querySelector('[contenteditable="true"]')?.textContent?.includes('CLOUD_DRAFT_ISOLATION'))
  assert.equal(await page.$eval('[data-conversation-session]', (e: Element) => e.getAttribute('data-conversation-session')), created.value.sessionId)
  // Leave the acceptance instance clean, with this ordinary session available.
  await page.focus('[contenteditable="true"]'); await page.keyboard.down('Meta'); await page.keyboard.press('KeyA'); await page.keyboard.up('Meta'); await page.keyboard.press('Backspace')
  const group = await page.$('[data-row-key^="workspace:"]')
  const key = await group.evaluate((e: Element) => e.getAttribute('data-row-key'))
  await group.click()
  const expanded = await group.evaluate((e: Element) => e.getAttribute('aria-expanded'))
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForFunction(({ key, expanded }: any) => document.querySelector('[data-row-key="' + key + '"]')?.getAttribute('aria-expanded') === expanded, {}, { key, expanded })
  assert.ok(await page.$('[aria-label="搜索会话"]'))
  assert.ok(await page.$('[aria-label="视图选项"]'))
  pass('native workspace folding persists and native search/filter controls remain available')
  await page.screenshot({ path: new URL('../lib/development/journey.png', import.meta.url).pathname })
  assert.deepEqual(errors, [])
  await writeFile(new URL('../lib/development/journey-results.json', import.meta.url), JSON.stringify({ results, errors, sessionId: created.value.sessionId, targetId: machine.id }, null, 2))
} catch (error) {
  await writeFile(new URL('../lib/development/journey-failure.json', import.meta.url), JSON.stringify({ results, errors, diagnostics, error: String(error), url: page.url().replace(/handoff=[^&#]+/g, 'handoff=redacted'), body: await page.evaluate(() => document.body.innerText), bootstrap: await page.evaluate(() => ({base:document.baseURI,view:(globalThis as any).__DSH_COLLABORATION_VIEW__,row:(globalThis as any).__DSH_BOOT__?.entries.find((e:any)=>e.id.includes('collaboration'))})) }, null, 2))
  throw error
} finally { await browser.close() }
