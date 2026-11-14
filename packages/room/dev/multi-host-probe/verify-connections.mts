import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
const require = createRequire(new URL('../../../game/package.json', import.meta.url))
const runtime = JSON.parse(await readFile(new URL('./lib/connections-runtime.json', import.meta.url), 'utf8'))
const cloud = runtime.hosts.find((h: any) => h.id === 'cloud')
const sid = '11111111-1111-4111-8111-111111111111'
const port = new URL(runtime.hosts[0].origin).port
const browser = await require('puppeteer-core').launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
const page = await browser.newPage(), errors: string[] = [], results: string[] = []
page.on('pageerror', (e: Error) => errors.push(e.message))
const pass = (name: string) => { results.push(name); console.log('PASS', name) }
const manager = async () => {
  // The lab launcher opens its initial Session after the catalog arrives.
  // Wait for that one-time navigation before choosing a global panel.
  await page.waitForFunction(() => (globalThis as any).__nativePageProbe?.opened === true)
  await page.click('[aria-label="插件"]')
  await page.waitForFunction(() => document.querySelector('[aria-label="查看 开发机连接"]') || document.querySelector('[data-plugin-item-detail="collaboration"]'))
  if (await page.$('[data-plugin-item-detail="collaboration"]')) await page.click('[aria-label="返回插件"]')
  await page.waitForSelector('[aria-label="查看 开发机连接"]')
  assert.equal(await page.$('[data-collaboration-manager]'), null, 'the list shows a summary, not the whole form')
  await page.click('[aria-label="查看 开发机连接"]')
  await page.waitForSelector('[data-plugin-item-detail="collaboration"] [data-collaboration-manager]')
  assert.equal(await page.$('dialog[open]'), null)
}
const click = async (label: string, id?: string) => page.evaluate((label: string, id?: string) => {
  const root = id ? [...document.querySelectorAll('[data-connection-id]')].find(e => e.getAttribute('data-connection-id') === id)! : document.querySelector('[data-collaboration-manager]')!
  const button = [...root.querySelectorAll('button')].find(e => e.textContent === label)
  if (!button) throw Error(`Missing button ${label}`)
  button.click()
}, label, id)
try {
  await page.setViewport({ width: 1440, height: 1000 })
  await page.goto(`http://cloud-alice.localhost:${port}/native-switch/cloud/?access=${cloud.actors[0].token}#session=${sid}`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[aria-label="切换开发机"]')
  await page.waitForFunction(() => [...document.querySelectorAll('[aria-label="切换开发机"] option')].some(e => e.getAttribute('value') === 'local/Alice'))
  await page.waitForSelector('[aria-label="工作区“CapCut”的操作"]')
  assert.equal(await page.$$eval('[data-row-key^="workspace:"]', (rows: Element[]) => rows.length), 3)
  assert.ok(await page.$('[aria-label="插件"]')); assert.ok(await page.$('[aria-label="设置"]'))
  assert.equal(await page.$('[data-host-selector]'), null)
  pass('installable connection selector decorates the original shell and replaces the lab-only picker')
  await manager()
  pass('native Plugins list shows a summary card and opens the connection settings in its own detail page')
  await page.type('[aria-label="开发机名称"]', 'My cloud')
  await page.type('[aria-label="开发机访问地址"]', 'https://example.invalid/')
  await click('添加开发机')
  await page.waitForSelector('[data-connection-id="https://example.invalid/"]')
  await click('检查连接', 'https://example.invalid/')
  await page.waitForFunction(() => document.querySelector('[data-collaboration-manager]')?.textContent?.includes('此入口暂不支持连接检测'))
  pass('saved address remains explicitly unverified when no supported authentication adapter is available')
  await click('重命名', 'https://example.invalid/')
  await page.$eval('[aria-label="连接新名称"]', (e: HTMLInputElement) => e.select())
  await page.type('[aria-label="连接新名称"]', 'Team cloud'); await click('保存名称', 'https://example.invalid/')
  await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForSelector('[aria-label="插件"]'); await manager()
  await page.waitForFunction(() => document.querySelector('[data-collaboration-manager]')?.textContent?.includes('Team cloud'))
  await page.type('[aria-label="开发机名称"]', 'Unsafe')
  await page.type('[aria-label="开发机访问地址"]', 'https://example.invalid/?token=DO_NOT_STORE')
  await click('添加开发机')
  await page.waitForFunction(() => document.querySelector('[data-collaboration-manager] [role="alert"]')?.textContent?.includes('不含令牌'))
  assert.equal(await page.evaluate(() => localStorage.getItem('dsh.collaboration.connections.v1')?.includes('DO_NOT_STORE')), false)
  await click('移除连接', 'https://example.invalid/')
  assert.equal(await page.$('[data-connection-id="https://example.invalid/"]'), null)
  pass('add/rename survive reload, credential links are rejected, and removing an entry only removes the saved preference')
  await click('检查连接', 'cloud/Alice')
  await page.waitForFunction(() => document.querySelector('[data-connection-id="cloud/Alice"] [role="status"]')?.textContent === '已验证')
  await page.setRequestInterception(true)
  const intercept = (request: any) => { void (new URL(request.url()).pathname.endsWith('/catalog') ? request.abort() : request.continue()).catch(() => {}) }
  page.on('request', intercept)
  await click('检查连接', 'cloud/Alice')
  await page.waitForFunction(() => document.querySelector('[data-connection-id="cloud/Alice"] [role="status"]')?.textContent === '暂不可用')
  await page.setRequestInterception(false); page.off('request', intercept)
  await click('检查连接', 'cloud/Alice')
  await page.waitForFunction(() => document.querySelector('[data-connection-id="cloud/Alice"] [role="status"]')?.textContent === '已验证')
  pass('the disposable adapter reports actual authenticated catalog success, network failure and successful retry')
  await page.click('[data-row-key="session:' + sid + '"]')
  await page.waitForSelector('textarea', { visible: true }); await page.type('textarea', 'CONNECTION_CLOUD_DRAFT')
  await page.waitForFunction((sid: string) => localStorage.getItem('dsh.conversation.' + sid)?.includes('CONNECTION_CLOUD_DRAFT'), {}, sid)
  const attachmentId = await page.evaluate(async (sid: string) => {
    const c = (globalThis as any).__nativePageProbe.ctx, conversation = c.get('conversation')
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1
    const blob = await new Promise<Blob>(resolve => canvas.toBlob(value => resolve(value!)))
    const [attachment] = conversation.createDrafts(sid, [new File([blob], 'unsent.png', { type: 'image/png' })], false)
    conversation.input.for(c.get('sessions').scope(sid)).addAttachments([attachment.id]); return attachment.id
  }, sid)
  await page.select('[aria-label="切换开发机"]', 'local/Alice')
  await page.waitForFunction(() => [...document.querySelectorAll('[role="alert"]')].some(e => e.textContent?.includes('未发送的附件')))
  assert.equal(new URL(page.url()).hostname, 'cloud-alice.localhost')
  await page.evaluate((sid: string, id: string) => {
    const c = (globalThis as any).__nativePageProbe.ctx, conversation = c.get('conversation')
    conversation.input.for(c.get('sessions').scope(sid)).removeAttachment(id); conversation.releaseDraftAttachment(id)
  }, sid, attachmentId)
  await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), page.select('[aria-label="切换开发机"]', 'local/Alice')])
  await page.waitForSelector('textarea', { visible: true })
  assert.equal(await page.$eval('textarea', (e: HTMLTextAreaElement) => e.value), '')
  await page.waitForFunction(() => [...document.querySelectorAll('[aria-label="切换开发机"] option')].some(e => e.getAttribute('value') === 'cloud/Alice'))
  await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), page.select('[aria-label="切换开发机"]', 'cloud/Alice')])
  await page.waitForFunction(() => (document.querySelector('textarea') as HTMLTextAreaElement)?.value === 'CONNECTION_CLOUD_DRAFT')
  pass('real image drafts block switching; same-ID local/cloud native text drafts remain isolated and restore on return')
  await manager(); await page.screenshot({ path: new URL('./lib/connections-wide.png', import.meta.url).pathname, fullPage: true })
  await page.setViewport({ width: 390, height: 844 })
  await page.evaluate(() => (globalThis as any).__nativePageProbe.ctx.get('layout').toggleSidebar())
  await page.waitForFunction(() => document.querySelector('[data-collaboration-manager]')!.getBoundingClientRect().width <= 390)
  assert.ok(await page.$eval('[data-collaboration-manager]', (e: HTMLElement) => e.scrollWidth <= e.clientWidth + 1))
  await page.screenshot({ path: new URL('./lib/connections-narrow.png', import.meta.url).pathname, fullPage: true })
  pass('one connection manager adapts to wide and narrow browser widths without horizontal overflow')
  assert.deepEqual(errors, [])
  await writeFile(new URL('./lib/connections-results.json', import.meta.url), JSON.stringify({ results, errors }, null, 2))
} catch (error) {
  await writeFile(new URL('./lib/connections-failure.json', import.meta.url), JSON.stringify({ results, errors, error: String(error), body: await page.evaluate(() => document.body.innerText) }, null, 2))
  throw error
} finally { await browser.close() }
