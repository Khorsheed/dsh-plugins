/** Native owner/participant pages, with fixture accounts and no synthetic message rendering. */
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { SessionInvitations, currentRoomScope } from '../src/client/invitations.ts'
const require = createRequire(new URL('../../game/package.json', import.meta.url))
const root = new URL('./lib/', import.meta.url)
const runtime = JSON.parse(await readFile(new URL('../../room/dev/multi-host-probe/lib/official-runtime.json', import.meta.url), 'utf8'))
const fixture = JSON.parse(await readFile(runtime.processes.cloud.home + '/official-fixture.json', 'utf8'))
const evidence = JSON.parse(await readFile(new URL('participant-journey-results.json', root), 'utf8'))
const browser = await require('puppeteer-core').launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
const owner = await browser.newPage(), pages: any[] = [owner], errors: string[] = [], results: string[] = []
const pass = (label: string) => { results.push(label); console.log('PASS', label) }
const rpc = (page: any, method: string, args: object) => page.evaluate(async ({ method, args }: any) => {
  const response = await ((globalThis as any).__DSH_TRANSPORT__?.fetch ?? fetch)('/api/' + method, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'client-request', rpcId: crypto.randomUUID(), method, payload: { args } }),
  })
  return (await response.json()).result
}, { method, args })
const clickText = (page: any, label: string) => page.evaluate((label: string) => {
  const button = [...document.querySelectorAll('button,[role="tab"]')].find(n => n.textContent?.trim() === label) as HTMLElement
  if (!button) throw Error('Missing control: ' + label)
  button.click()
}, label)
const remote: any = new Proxy({}, { get: (_, method: string) => (request?: object) => rpc(owner, `liveshareShares/${method}`, request ? { request } : {}) })
const ctx = { get: (name: string) => name === 'remote.room' ? new Proxy({}, { get: (_, method: string) => (request: object) => rpc(owner, `room/${method}`, { request }) }) : { memberOf: (sessionId: string) => rpc(owner, 'localAgentGateway/memberOf', { childSessionId: sessionId }) } }
const invitations = new SessionInvitations(remote, fixture.sessionId, () => currentRoomScope(ctx, fixture.sessionId))
try {
  await owner.evaluateOnNewDocument('globalThis.__name = value => value')
  await owner.setViewport({ width: 1440, height: 1100 })
  await owner.goto(runtime.processes.cloud.url, { waitUntil: 'domcontentloaded' })
  await owner.waitForSelector('[data-slot="sidebar.session.action"]')
  const diagnostic = await owner.evaluate(async () => (await fetch('/multi-host-probe/agent-state')).json())
  const inbox = diagnostic.childSessionId && (await rpc(owner, 'localAgentGateway/memberInbox', { childSessionId: diagnostic.childSessionId })).value
  assert.ok(!diagnostic.executions?.some((r: any) => ['queued', 'running', 'starting'].includes(r.state)), 'Room execution active')
  assert.ok(!inbox?.messages?.some((r: any) => ['queued', 'running', 'starting'].includes(r.status)), 'Member execution active')
  pass('current acceptance Session and member have no active execution')
  if (process.argv.includes('--preflight')) process.exitCode = 0
  else {
    const shares = (await invitations.read()).shares
    for (const actor of ['alice', 'bob']) {
      const share = shares.find(s => s.access?.shareAllowedSubjectIds.includes(`fixture:local:${actor}`))
      assert.ok(share, 'existing accepted invitation remains available')
      await invitations.syncMembers(share.shareId)
    }
    const roster = (await rpc(owner, 'room/getParticipants', { request: { sessionId: fixture.sessionId } })).value
    assert.ok(roster?.people.some((p: any) => p.identityKey === 'fixture:local:alice'))
    assert.ok(roster?.people.some((p: any) => p.identityKey === 'fixture:local:bob'))
    assert.ok(!JSON.stringify(roster).includes('shareId'))
    pass('existing per-account shares gain the Session-scoped roster read without replacing invitations')
    await owner.waitForSelector('[data-row-key^="workspace:"]')
    await owner.evaluate(() => {
      const row = [...document.querySelectorAll('[data-row-key^="workspace:"]')].find(r => r.textContent?.includes('多人协作验收')) as HTMLElement
      if (row?.getAttribute('aria-expanded') === 'false') row.click()
    })
    await owner.waitForSelector(`[data-row-key="session:${fixture.sessionId}"]`)
    await owner.click(`[data-row-key="session:${fixture.sessionId}"]`)
    await clickText(owner, '成员')
    await owner.waitForSelector('[data-person-key="fixture:local:alice"]')
    await owner.click('summary::-p-text(更多操作)'); await owner.click('button::-p-text(官方 Liveshare 分享)')
    await owner.waitForSelector('[data-share-id]')
    pass('native Room members include humans and open the same invitation/permission manager')
    await owner.type('[aria-label="协作者身份标识"]', 'fixture:local:roster-check')
    await clickText(owner, '创建参与邀请')
    await owner.waitForSelector('[aria-label="邀请链接"]')
    await owner.click('[aria-label="关闭协作者管理"]')
    await owner.waitForSelector('[data-person-key="fixture:local:roster-check"]')
    await owner.click('button::-p-text(官方 Liveshare 分享)')
    await owner.waitForSelector('[data-share-id]')
    await owner.evaluate(() => {
      const row = [...document.querySelectorAll('[data-share-id]')].find(r => r.textContent?.includes('fixture:local:roster-check'))!
      const stop = [...row.querySelectorAll('button')].find(b => b.textContent?.trim() === '停止此分享')!
      stop.click()
    })
    await owner.waitForFunction(() => ![...document.querySelectorAll('[data-share-id]')].some(r => r.textContent?.includes('fixture:local:roster-check')))
    await owner.click('[aria-label="关闭协作者管理"]')
    await owner.waitForSelector('[data-person-key="fixture:local:roster-check"]', { hidden: true })
    pass('inviting and revoking through the members dialog updates the roster without a second member database')
    await owner.screenshot({ path: new URL('people-owner.png', root).pathname })
    for (const [i, actor] of ['alice', 'bob'].entries()) {
      const context = await browser.createBrowserContext(), guide = await context.newPage()
      await guide.goto(new URL('acceptance.html', root).href)
      await guide.waitForSelector(`[data-entry="${actor}"]`)
      const popup = new Promise(resolve => guide.once('popup', resolve))
      await guide.click(`[data-entry="${actor}"]`)
      const page: any = await popup; pages.push(page)
      await page.evaluateOnNewDocument('globalThis.__name = value => value')
      page.on('pageerror', (error: Error) => errors.push(error.message))
      await page.setViewport({ width: 1440, height: 1100 })
      await page.waitForSelector('[aria-label="切换开发机"]')
      await page.select('[aria-label="切换开发机"]', evidence.shared[i])
      await page.waitForSelector('textarea', { timeout: 60000 })
      await page.waitForSelector('[data-collaboration-author][data-side="self"]')
      const state = await rpc(page, 'room/getParticipants', { request: { sessionId: fixture.sessionId } })
      assert.equal(state.value.currentIdentityKey, `fixture:local:${actor}`)
      assert.equal((await rpc(page, 'room/getParticipants', { request: { sessionId: diagnostic.childSessionId } })).value?.currentIdentityKey, `fixture:local:${actor}`)
      assert.equal((await rpc(page, 'room/getParticipants', { request: { sessionId: '22222222-2222-4222-8222-222222222222' } })).ok, false)
      assert.equal((await rpc(page, 'liveshareShares/list', {})).ok, false)
      const layout = await page.$$eval('[data-collaboration-author]', (nodes: Element[]) => nodes.map(node => {
        const row = node.closest('[data-slot="conversation.chat.user.before"]')!.parentElement!, bubble = row.querySelector('[data-message-bubble]')
        return { key: node.getAttribute('data-author-key'), side: node.getAttribute('data-side'), alignment: getComputedStyle(row).alignItems,
          copy: [...row.querySelectorAll('button')].some(b => b.getAttribute('aria-label')?.includes('复制')), bubble: !!bubble }
      }))
      assert.ok(layout.some((r: any) => r.key === `fixture:local:${actor}` && r.side === 'self' && r.alignment === 'flex-end' && r.bubble && r.copy), JSON.stringify(layout))
      assert.ok(layout.some((r: any) => r.key === `fixture:local:${actor === 'alice' ? 'bob' : 'alice'}` && r.side === 'other' && r.alignment === 'flex-start' && r.bubble && r.copy), JSON.stringify(layout))
      await context.overridePermissions(new URL(page.url()).origin, ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write'])
      await page.bringToFront()
      const copy = await page.evaluateHandle((key: string) => {
        const labels = [...document.querySelectorAll('[data-collaboration-author]')].filter(n => n.getAttribute('data-author-key') === key)
        const row = labels.at(-1)!.closest('[data-slot="conversation.chat.user.before"]')!.parentElement!
        return row.querySelector('button[aria-label="复制"]')
      }, `fixture:local:${actor}`)
      await copy.evaluate((element: HTMLButtonElement) => element.click())
      await page.waitForFunction((element: Element) => element.getAttribute('aria-label') === '复制成功', {}, copy)
      assert.ok((await page.evaluate(() => navigator.clipboard.readText())).trim().length > 0)
      await page.screenshot({ path: new URL(`people-${actor}.png`, root).pathname })
      await clickText(page, '成员')
      await page.waitForSelector('[data-person-key="fixture:local:alice"]')
      assert.equal(await page.$('[aria-label="邀请真人协作者"]'), null)
      await page.setViewport({ width: 390, height: 844 })
      await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }])
      if (await page.$('button[aria-label="收起侧边栏"]')) await page.click('button[aria-label="收起侧边栏"]')
      await page.waitForFunction(() => {
        const row = document.querySelector('[data-person-key="fixture:local:alice"]')!, rect = row.getBoundingClientRect()
        return row.contains(document.elementFromPoint(rect.left + 8, rect.top + rect.height / 2))
      })
      await page.screenshot({ path: new URL(`people-${actor}-narrow.png`, root).pathname })
      assert.equal(await page.$eval('[data-person-key="fixture:local:alice"]', (e: Element) => e.scrollWidth > e.clientWidth + 1), false)
      pass(`${actor} enters from their own instance: self right, other human left, native copy retained, full identity checked, roster read-only`)
    }
    await clickText(owner, '对话')
    const history = await owner.$$eval('details', (nodes: HTMLDetailsElement[]) => nodes.filter(n => n.textContent?.includes('REVOKED_INPUT_MUST_NOT_EXECUTE')).map(n => ({ open: n.open, label: n.querySelector('summary')?.textContent })))
    assert.ok(history.length && history.every((n: any) => !n.open), JSON.stringify(history))
    pass('historical denied input remains inspectable in collapsed native failure history')
    assert.deepEqual(errors, [])
    await writeFile(new URL('people-results.json', root), JSON.stringify({ results, errors, testIdentityOnly: true }, null, 2))
  }
} catch (error) {
  await writeFile(new URL('people-failure.json', root), JSON.stringify({ error: String(error), errors, results, bodies: await Promise.all(pages.map(p => p.evaluate(() => document.body.innerText).catch(() => 'unavailable'))) }, null, 2))
  throw error
} finally {
  if (!process.argv.includes('--preflight')) {
    for (const share of (await invitations.read().catch(() => ({ shares: [] }))).shares) {
      if (share.access?.shareAllowedSubjectIds.includes('fixture:local:roster-check')) await invitations.stop(share.shareId)
    }
  }
  await browser.close()
}
