/** End-to-end acceptance against isolated native hosts; credentials stay in ignored runtime files. */
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
const require = createRequire(new URL('../../game/package.json', import.meta.url))
const root = new URL('../lib/product-acceptance/', import.meta.url)
const runtime = JSON.parse(await readFile(new URL('runtime.json', root), 'utf8'))
const browser = await require('puppeteer-core').launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
const errors: string[] = [], results: string[] = []
const pass = (label: string) => { results.push(label); console.log('PASS', label) }
const rpc = (page: any, method: string, args: object) => page.evaluate(async ({ method, args }: any) => {
  const response = await ((globalThis as any).__DSH_TRANSPORT__?.fetch ?? fetch)('/api/' + method, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'client-request', rpcId: crypto.randomUUID(), method, payload: { args } }),
  })
  return (await response.json()).result
}, { method, args })
const click = (page: any, label: string) => page.evaluate((label: string) => {
  const button = [...document.querySelectorAll('button,[role="tab"]')].find(n => n.textContent?.trim() === label) as HTMLElement
  if (!button) throw Error('Missing control: ' + label)
  button.click()
}, label)
const login = async (role: string) => {
  const context = await browser.createBrowserContext(), page = await context.newPage()
  await page.evaluateOnNewDocument('globalThis.__name = value => value')
  await page.setViewport({ width: 1440, height: 1100 })
  page.on('console', (m: any) => { if (['error', 'warn'].includes(m.type())) console.log(role, m.type(), m.text().slice(0, 700)) })
  const cdp = await page.createCDPSession(); await cdp.send('Network.enable'); cdp.on('Network.webSocketFrameReceived', (e: any) => { if (e.response.payloadData.includes('\"error\"')) console.log(role, 'WS', e.response.payloadData.slice(0, 600)) })
  page.on('response', (r: any) => { if (r.status() >= 400) console.log(role, 'HTTP', r.status(), new URL(r.url()).pathname) })
  page.on('pageerror', (e: Error) => errors.push(role + ': ' + e.message))
  await page.goto(runtime.processes[role].url, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[aria-label="切换开发机"]')
  return page
}
try {
  const owner = await login('target')
  await owner.waitForSelector('[data-row-key^="workspace:"]')
  await owner.select('[aria-label="切换开发机"]', 'manage')
  await owner.waitForFunction(() => [...document.querySelectorAll('button')].some(n => n.textContent?.trim() === '开发机连接'))
  await click(owner, '开发机连接')
  await click(owner, '成员与共享')
  await owner.waitForSelector('[data-collaboration-members]')
  await click(owner, '宿主管理')
  const enabled = '[data-collaboration-members] input[type="checkbox"]'
  if (!await owner.$eval(enabled, (e: HTMLInputElement) => e.checked)) await owner.click(enabled)
  await owner.waitForFunction((sel: string) => { const box = document.querySelector<HTMLInputElement>(sel); return box?.checked && !box.disabled }, {}, enabled)
  const invitations: Record<string, string> = {}
  await click(owner, '工作区成员')
  for (const actor of ['alice', 'bob']) {
    const account = JSON.stringify(['acceptance', 'local', actor])
    await click(owner, '邀请成员')
    await owner.select('[aria-label="协作账号"]', account)
    if (await owner.evaluate(() => [...document.querySelectorAll('button')].some(b => b.textContent === '升级为工作区成员'))) await click(owner, '升级为工作区成员')
    await click(owner, '保存成员授权')
    await owner.waitForSelector('[aria-label="成员邀请链接"]')
    if (actor === 'alice') {
      await click(owner, '宿主管理')
      await click(owner, '添加管理授权')
      await owner.select('[aria-label="协作账号"]', account)
      for (const label of ['查看插件', '查看设置（密钥已隐藏）', '查看成员和授权']) {
        await owner.evaluate((label: string) => {
          const box = [...document.querySelectorAll('label')].find(node => node.textContent === label)?.querySelector('input')
          if (!box) throw Error(label)
          if (!box.checked) box.click()
        }, label)
      }
      await click(owner, '保存成员授权')
    }
    await owner.waitForSelector('[aria-label="成员邀请链接"]')
    invitations[actor] = await owner.$eval('[aria-label="成员邀请链接"]', (e: HTMLInputElement) => e.value)
    if (actor === 'alice') await click(owner, '工作区成员')
  }
  pass('owner uses native plugin page to enable sharing and grant Alice/Bob separate permissions')
  const pages: any[] = []
  for (const actor of ['alice', 'bob']) {
    const page = await login(actor); pages.push(page)
    await page.select('[aria-label="切换开发机"]', 'manage')
    await page.waitForFunction(() => [...document.querySelectorAll('button')].some(n => n.textContent?.trim() === '开发机连接'))
    await click(page, '开发机连接'); await click(page, '接受协作邀请')
    await page.type('[aria-label="协作名称"]', '共同开发机')
    await page.type('[aria-label="协作邀请链接"]', invitations[actor])
    await click(page, '接受邀请')
    await page.waitForFunction(() => [...document.querySelectorAll('[data-connection-id]')].some(e => e.textContent?.includes('共同开发机')))
    const id = await page.$eval('[data-connection-id]:last-child', (e: Element) => e.getAttribute('data-connection-id'))
    await page.select('[aria-label="切换开发机"]', id)
    await page.waitForFunction(() => location.hostname.startsWith('machine-') && !!document.querySelector('[aria-label="切换开发机"]'), { timeout: 45000 })
    await new Promise(r => setTimeout(r, 1500))
    console.log(actor, 'body', (await page.$eval('body', (e: HTMLElement) => e.innerText)).slice(0, 2200))
    console.log(actor, 'controls', await page.$$eval('button', (es: Element[]) => es.map(e=>({text:e.textContent?.trim(), label:e.getAttribute('aria-label')})).filter(e=>e.label?.includes('会话')||e.text==='选择工作区')))
    await page.screenshot({ path: new URL(actor + '.png', root).pathname })
    assert.equal(await page.$('iframe'), null)
    pass(actor + ' accepts account-bound invitation from own entry and opens the target in the same window')
  }
  await pages[0].click('[data-row-key^="workspace:"]')
  console.log('afterworkspace', (await pages[0].$eval('body', (e: HTMLElement) => e.innerText)).slice(0, 2000))
  const [response] = await Promise.all([pages[0].waitForResponse((r: any) => new URL(r.url()).pathname.endsWith('/api/session/create') && r.request().method() === 'POST'), pages[0].click('[data-slot="sidebar.session.action"] [aria-label="新建会话"]')])
  const created = (await response.json()).result; console.log('created', JSON.stringify(created)); assert.equal(created.ok, true)
  await pages[0].waitForSelector('[contenteditable="true"]')
  pass('native New Session creates an ordinary Session in the granted target workspace')
  const sessionId = created.value.sessionId
  const ordinary = await rpc(pages[0], 'room/isRoom', { request: { sessionId } }); console.log('ordinary', ordinary)
  await pages[1].waitForSelector(`[data-row-key="session:${sessionId}"]`)
  await pages[1].click(`[data-row-key="session:${sessionId}"]`)
  await pages[1].waitForSelector('[contenteditable="true"]')
  for (const [i, actor] of ['ALICE', 'BOB'].entries()) {
    const marker = actor + '_PRODUCT_' + Date.now()
    await pages[i].waitForSelector('[aria-label="发送消息"],[aria-label="发送"]', { visible: true, timeout: 180000 })
    await pages[i].focus('[contenteditable="true"]'); await pages[i].keyboard.down('Meta'); await pages[i].keyboard.press('KeyA'); await pages[i].keyboard.up('Meta'); await pages[i].keyboard.press('Backspace')
    await pages[i].type('[contenteditable="true"]', '不要调用工具或修改文件，只回复 ' + marker + '。')
    await pages[i].click('[aria-label="发送消息"],[aria-label="发送"]')
    for (const page of pages) await page.waitForFunction((marker: string) => (document.body.innerText.match(new RegExp(marker, 'g'))?.length ?? 0) >= 2, { timeout: 180000 }, marker)
    await pages[i].waitForSelector('[aria-label="停止生成"]', { hidden: true, timeout: 180000 })
    pass(actor + ' sends a real native model turn and both entries receive its response')
  }
  for (const [i, actor] of ['alice', 'bob'].entries()) {
    const labels = await pages[i].$$eval('[data-collaboration-author]', (es: Element[]) => es.map(e=>({ name: e.textContent, side: e.getAttribute('data-side'), key:e.getAttribute('data-author-key') })))
    console.log(actor, 'authors', labels)
    assert.ok(labels.some((e:any) => e.side === 'self')); assert.ok(labels.some((e:any) => e.side === 'other'))
    await pages[i].screenshot({ path: new URL(actor + '.png', root).pathname })
  }
  await writeFile(new URL('results.json', root), JSON.stringify({ results, errors, sessionId }))
  console.log('errors', errors)
} finally { await browser.close() }
