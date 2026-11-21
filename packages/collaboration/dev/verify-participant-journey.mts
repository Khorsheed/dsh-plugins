import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
const require = createRequire(new URL('../../game/package.json', import.meta.url))
const entries = await Promise.all([4796, 4797].map(async port => JSON.parse(await readFile(new URL(`../lib/development-${port}/runtime.json`, import.meta.url), 'utf8'))))
const invitations = JSON.parse(await readFile(new URL('./lib/official-invitations.json', import.meta.url), 'utf8'))
const runtime = JSON.parse(await readFile(new URL('../../room/dev/multi-host-probe/lib/official-runtime.json', import.meta.url), 'utf8'))
const browser = await require('puppeteer-core').launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
const pages: any[] = [], states: any[] = [], localSessions: string[] = [], shared: string[] = [], results: string[] = []
const pass = (s: string) => { results.push(s); console.log('PASS', s) }
const call = (page: any, path: string, body: object) => page.evaluate(async ({ path, body }: any) => (await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json(), { path, body })
const clickText = (page: any, text: string) => page.evaluate((text: string) => { const button = [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === text); if (!button) throw Error('Missing button: ' + text); button.click() }, text)
const manager = async (page: any) => {
  await page.bringToFront()
  await page.select('[aria-label="切换开发机"]', 'manage')
  await page.waitForFunction(() => [...document.querySelectorAll('button')].some(b => b.textContent?.trim() === '开发机连接'))
  await clickText(page, '开发机连接')
  await page.waitForSelector('[data-collaboration-manager]')
}
const enter = async (page: any, id: string) => {
  await page.bringToFront()
  await page.select('[aria-label="切换开发机"]', id)
  await page.waitForFunction((id: string) => [...document.querySelectorAll('[aria-label="切换开发机"]')].some(s => (s as HTMLSelectElement).value === id), { timeout: 60000 }, id)
  await page.waitForSelector('textarea', { timeout: 60000 })
}
try {
  for (const [i, actor] of ['alice', 'bob'].entries()) {
    const page = await (await browser.createBrowserContext()).newPage(); pages.push(page)
    await page.evaluateOnNewDocument('globalThis.__name = value => value')
    await page.setViewport({ width: 1440, height: 1100 })
    page.on('pageerror', (e: Error) => console.log('PAGE_ERROR', actor, e.message.slice(0, 180)))
    await page.goto(entries[i].url, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('[aria-label="切换开发机"]')
    let state = (await call(page, '/api/collaboration.registry', { method: 'state' })).value
    states[i] = state
    // Create a native ordinary local Session, leaving an unsent local draft.
    await page.click('[aria-label="新建会话"]')
    await page.waitForSelector('[contenteditable="true"]', { visible: true })
    localSessions[i] = await page.$eval('[data-conversation-session]', (e: Element) => e.getAttribute('data-conversation-session'))
    await page.type('[contenteditable="true"]', actor.toUpperCase() + '_LOCAL_DRAFT')
    await manager(page)
    const own = `[data-connection-id="${state.entry.id}"]`
    await page.click(own + ' button[aria-haspopup="menu"]')
    await page.$eval(own, (row: Element) => [...row.querySelectorAll('button')].find(b => b.textContent === '重命名')!.click())
    await page.$eval('[aria-label="连接新名称"]', (e: HTMLInputElement) => { e.focus(); e.select() })
    await page.type('[aria-label="连接新名称"]', actor === 'alice' ? 'Alice 的实例' : 'Bob 的实例')
    await clickText(page, '保存名称')
    await page.waitForFunction(() => !document.querySelector('[aria-label="连接新名称"]'))
    await clickText(page, '接受协作邀请')
    await page.type('[aria-label="协作名称"]', '共同开发 · cloud Room')
    await page.type('[aria-label="协作邀请链接"]', invitations.links[actor])
    // Re-runnable: retain an already saved matching invitation.
    state = (await call(page, '/api/collaboration.registry', { method: 'state' })).value
    let target = state.machines.find((m: any) => m.kind === 'share' && m.address === invitations.links[actor])
    if (!target) {
      await clickText(page, '加入')
      await page.waitForFunction(() => [...document.querySelectorAll('[data-connection-id]')].some(e => e.textContent?.includes('共享会话')), { timeout: 30000 })
      state = (await call(page, '/api/collaboration.registry', { method: 'state' })).value
      target = state.machines.find((m: any) => m.kind === 'share' && m.address === invitations.links[actor])
    }
    assert.ok(target); shared[i] = target.id
    await enter(page, target.id)
    assert.ok(new URL(page.url()).hostname.startsWith('machine-'))
    assert.equal(new URL(page.url()).port, String(4796 + i))
    assert.equal(await page.$('iframe'), null)
    assert.equal(await page.$('[aria-label="管理协作者"]'), null)
    assert.ok(await page.evaluate(() => !!(globalThis as any).__DSH_LIVESHARE_VIEWER__))
    pass(actor + ' accepts an invitation in their own native instance and switches into the official shared conversation')
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.waitForSelector('textarea')
    await page.select('[aria-label="切换开发机"]', state.entry.id)
    await page.waitForFunction((origin: string) => location.origin === origin && !!document.querySelector('[aria-label="切换开发机"]'), { timeout: 60000 }, new URL(entries[i].url).origin)
    // Opening the plugin manager may be restored; return to the original local Session through the native row.
    await page.waitForSelector(`[data-row-key="session:${localSessions[i]}"]`)
    await page.click(`[data-row-key="session:${localSessions[i]}"]`)
    await page.waitForFunction((draft: string) => document.querySelector('[contenteditable="true"]')?.textContent?.includes(draft), {}, actor.toUpperCase() + '_LOCAL_DRAFT')
    pass(actor + ' returns to their own ordinary local Session with its draft preserved')
    await enter(page, target.id)
  }
  const owner = await browser.newPage()
  await owner.setViewport({ width: 1440, height: 1100 })
  await owner.goto(runtime.processes.cloud.url, { waitUntil: 'domcontentloaded' })
  await owner.waitForSelector('[data-slot="sidebar.session.action"]')
  const before = await owner.evaluate(async () => (await fetch('/multi-host-probe/agent-state')).json())
  if (!process.argv.includes('--revoke-only')) for (const [i, actor] of ['alice', 'bob'].entries()) {
    await pages[i].bringToFront()
    const marker = 'OWN_INSTANCE_' + actor.toUpperCase() + '_' + Date.now()
    await pages[i].type('textarea', `不要调用工具，不要修改文件。只回复 ${marker}。`)
    await pages[i].click('[aria-label="发送"]')
    for (const page of pages) { await page.bringToFront(); await page.waitForFunction((marker: string) => (document.body.innerText.match(new RegExp(marker, 'g'))?.length ?? 0) >= 2, { timeout: 180000 }, marker) }
    pass(actor + ' sends an ordinary message from their own instance; both receive the real Kimi reply')
  }
  const after = await owner.evaluate(async () => (await fetch('/multi-host-probe/agent-state')).json())
  if (!process.argv.includes('--revoke-only')) assert.deepEqual(after.childAuthors.slice(-2).map((s: any) => s.principal?.actor?.subjectId), ['alice', 'bob'])
  assert.equal(after.member.childSessionId, before.member.childSessionId)
  assert.equal(after.files['index.html'], before.files['index.html'])
  // Participant authority survives the local carrier; it never becomes the target owner.
  const denied = await pages[1].evaluate(async () => {
    const method = 'session/create'
    const r = await (globalThis as any).__DSH_TRANSPORT__.fetch('/api/' + method, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'client-request', rpcId: crypto.randomUUID(), method, payload: { args: { request: {} } } }) })
    return (await r.json()).result
  })
  assert.equal(denied.ok, false)
  pass('participant carrier does not grant owner Session creation')
  await owner.bringToFront()
  await owner.waitForSelector('[data-row-key^="workspace:"]')
  await owner.evaluate(() => {
    const row = [...document.querySelectorAll('[data-row-key^="workspace:"]')].find(r => r.textContent?.includes('多人协作验收')) as HTMLElement
    if (row?.getAttribute('aria-expanded') === 'false') row.click()
  })
  await owner.waitForSelector(`[data-row-key="session:${invitations.sessionId}"]`)
  await owner.click(`[data-row-key="session:${invitations.sessionId}"]`)
  await owner.waitForSelector('::-p-text(成员)', { visible: true }); await owner.click('::-p-text(成员)')
  await owner.waitForSelector('summary::-p-text(更多操作)'); await owner.click('summary::-p-text(更多操作)')
  await owner.click('button::-p-text(官方 Liveshare 分享)')
  const stoppedId = new URL(invitations.links.alice).searchParams.get('shareId')
  await owner.waitForSelector(`[data-share-id="${stoppedId}"]`)
  await owner.$eval(`[data-share-id="${stoppedId}"]`, (row: Element) => [...row.querySelectorAll('button')].find(b => b.textContent === '停止此分享')!.click())
  await owner.waitForFunction((id: string) => !document.querySelector(`[data-share-id="${id}"]`), {}, stoppedId)
  await pages[0].bringToFront(); await pages[0].reload({ waitUntil: 'domcontentloaded' })
  await pages[0].waitForSelector('#return')
  await pages[0].click('#return')
  await pages[0].waitForSelector('[aria-label="切换开发机"]')
  assert.equal(new URL(pages[0].url()).origin, new URL(entries[0].url).origin)
  pass('owner stops Alice through native UI; her saved connection refuses access and returns to her own instance')
  await pages[1].bringToFront()
  const marker = 'BOB_OWN_ENTRY_AFTER_REVOKE_' + Date.now()
  await pages[1].type('textarea', `不要调用工具或修改文件。只回复 ${marker}。`)
  await pages[1].click('[aria-label="发送"]')
  await pages[1].waitForFunction((value: string) => (document.body.innerText.match(new RegExp(value, 'g'))?.length ?? 0) >= 2, { timeout: 180000 }, marker)
  pass('Bob continues a real Kimi turn through his own instance after Alice is revoked')
  // Reinvite through owner UI, then accept and remove the obsolete connection through Alice's UI.
  await owner.bringToFront()
  await owner.type('[aria-label="协作者身份标识"]', 'fixture:local:alice')
  await owner.select('[aria-label="邀请有效期"]', '10080')
  await clickText(owner, '创建参与邀请')
  await owner.waitForSelector('[aria-label="邀请链接"]')
  const fresh = await owner.$eval('[aria-label="邀请链接"]', (input: HTMLInputElement) => input.value)
  assert.notEqual(fresh, invitations.links.alice)
  invitations.links.alice = fresh
  await writeFile(new URL('./lib/official-invitations.json', import.meta.url), JSON.stringify(invitations), { mode: 0o600 })
  await manager(pages[0])
  await clickText(pages[0], '接受协作邀请')
  await pages[0].$eval(`[data-connection-id="${shared[0]}"]`, (row: Element) => [...row.querySelectorAll('button')].find(b => b.textContent === '移除连接')!.click())
  await pages[0].waitForFunction((id: string) => !document.querySelector(`[data-connection-id="${id}"]`), {}, shared[0])
  await pages[0].type('[aria-label="协作名称"]', '共同开发 · cloud Room')
  await pages[0].type('[aria-label="协作邀请链接"]', fresh)
  await clickText(pages[0], '加入')
  await pages[0].waitForFunction(() => [...document.querySelectorAll('[data-connection-id]')].some(e => e.textContent?.includes('共享会话')))
  const restored = (await call(pages[0], '/api/collaboration.registry', { method: 'state' })).value
  shared[0] = restored.machines.find((m: any) => m.address === fresh).id
  await enter(pages[0], shared[0]!)
  pass('owner creates a replacement invitation; Alice accepts it in her own instance and removes the obsolete saved entry')
  await writeFile(new URL('./lib/participant-journey-results.json', import.meta.url), JSON.stringify({ results, localSessions, shared, entryIds: states.map(s => s.entry.id), testIdentityOnly: true }, null, 2))
} catch (error) {
  for (const [i, page] of pages.entries()) await writeFile(new URL(`./lib/participant-journey-failure-${i}.json`, import.meta.url), JSON.stringify({ results, error: String(error), body: await page.evaluate(() => document.body.innerText).catch(() => 'unavailable') }, null, 2))
  throw error
} finally { await browser.close() }
