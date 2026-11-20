/** Browser acceptance against run-product --oidc and serve-oidc. No model or directory lookup. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFile, writeFile } from 'node:fs/promises'
import { seedGame } from './seed-game.mts'

const root = new URL('./lib/oidc-acceptance/', import.meta.url)
const { processes: { target, bob: localBob } } = JSON.parse(await readFile(new URL('runtime.json', root), 'utf8'))
assert.equal(target.origin, 'http://127.0.0.1:5198')
const accounts = JSON.parse(await readFile(new URL('test-accounts.json', root), 'utf8'))
const rpc = async (method: string, args: any) => {
  const r = await fetch(target.origin + '/api/' + method, { method: 'POST', headers: { cookie: target.cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'client-request', rpcId: crypto.randomUUID(), method, payload: { args } }) })
  const result = (await r.json()).result
  assert.ok(result.ok, method + ' ' + result.error?.message); return result.value
}
const context = () => rpc('collaborationMembers/context', {})
const update = async (patch: object) => rpc('collaborationMembers/update', { request: { revision: (await context()).state.revision, ...patch } })
assert.equal((await context()).origin, 'http://localhost:5199')
if (!(await context()).state.enabled) await update({ action: 'enable', enabled: true })
const route = async (id: string) => 'http://localhost:5199/collaboration/join/' + (await context()).host.id + '/' + id
const browser = await createRequire(new URL('../../game/package.json', import.meta.url))('puppeteer-core').launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, defaultViewport: { width: 1500, height: 940 } })
async function login(page: any, link: string, name: string) {
  const user = accounts.find((a: any) => a.name === name)
  await page.goto(link)
  await page.click('a::-p-text(登录并查看邀请)')
  await page.waitForSelector('input[type=password]')
  await page.type('input[name=login]', user.email)
  await page.type('input[type=password]', user.password)
  await Promise.all([page.waitForNavigation(), page.click('button[type=submit]')])
  await page.waitForFunction((label: string) => document.body.innerText.includes('当前账号 · ' + label) || location.pathname === '/collaboration/host/', {}, name)
}
async function submit(page: any, label: string) {
  await Promise.all([page.waitForNavigation(), page.click('button::-p-text(' + label + ')')])
}
async function run() {
  if (process.argv.includes('--bookmark')) {
    const detail = JSON.parse(await readFile(new URL('try-invite.json', root), 'utf8'))
    assert.equal(localBob.origin, 'http://127.0.0.1:5197')
    const state = await context(), member = state.state.members.find((m: any) => m.name === 'Bob')
    const invite = (await update({ action: 'invite', kind: 'session', resource: detail.sessionId, title: '书签验收', recipient: member.account, expiresAt: null })).invites.at(-1)
    const address = await route(invite.id), link = address + '#title=' + encodeURIComponent(invite.title)
    const profile = await browser.createBrowserContext(), local = await profile.newPage()
    const remoteRequests: string[] = []
    local.on('request', (request: any) => { if (request.url().startsWith('http://localhost:5199/')) remoteRequests.push(request.url()) })
    await local.goto(localBob.url)
    const received = async () => {
      await local.waitForSelector('[aria-label="插件"]')
      await local.click('[aria-label="插件"]')
      await local.waitForSelector('[aria-label="查看 开发机连接"]')
      await local.click('[aria-label="查看 开发机连接"]')
      await local.waitForSelector('button::-p-text(接受协作邀请)')
      await local.click('button::-p-text(接受协作邀请)')
    }
    await received()
    await local.type('[aria-label="协作邀请链接"]', link)
    await local.click('button::-p-text(接受邀请)')
    const saved = '[aria-label="共享给我"] a[href="' + address + '"]'
    await local.waitForSelector(saved)
    await local.reload()
    await local.waitForSelector(saved)
    assert.match(await local.$eval(saved, (a: HTMLElement) => a.innerText), /书签验收/)
    assert.deepEqual(remoteRequests, [])
    assert.equal((await context()).state.invites.find((i: any) => i.id === invite.id).memberId, null)
    const openBookmark = async () => {
      const next = browser.waitForTarget((t: any) => t.type() === 'page' && (t.url().startsWith(address) || t.url().includes('#shared-session=')))
      await local.click(saved)
      return (await next).page()
    }
    const remote = await openBookmark()
    await login(remote, address, 'Bob')
    await submit(remote, '接受邀请')
    await remote.waitForSelector('[data-conversation-session="' + detail.sessionId + '"]')
    assert.equal(new URL(remote.url()).origin, 'http://localhost:5199')
    await remote.close()
    const reopened = await openBookmark()
    await reopened.waitForSelector('[data-conversation-session="' + detail.sessionId + '"]')
    await reopened.close()
    await update({ action: 'withdraw', id: invite.id })
    const revoked = await openBookmark()
    await revoked.waitForFunction(() => document.body.innerText.includes('已撤销'))
    await revoked.close()
    await received()
    const row = await local.waitForSelector('[aria-label="收到的邀请"] [data-connection-id]:has(a[href="' + address + '"])')
    await (await row.waitForSelector('button::-p-text(移除连接)')).click()
    await local.waitForFunction((selector: string) => !document.querySelector(selector), {}, saved)
    console.log('PASS connector-free personal host saved and reloaded offline, opened the invited session with Bob, reused login, and showed revocation')
    return
  }
  if (process.argv.includes('--reopen')) {
    const detail = JSON.parse(await readFile(new URL('try-invite.json', root), 'utf8'))
    const bob = await (await browser.createBrowserContext()).newPage()
    await login(bob, detail.namedLink, 'Bob')
    await bob.waitForSelector('[data-conversation-session="' + detail.sessionId + '"]')
    assert.ok((await bob.evaluate(() => (globalThis as any).__DSH_COLLABORATION_MEMBER__.sharedSessions)).includes(detail.sessionId))
    const status = await bob.evaluate(async () => (await fetch('/collaboration/login/logout', { method: 'POST' })).status)
    assert.equal(status, 200)
    assert.equal((await bob.goto('http://localhost:5199/collaboration/host/context')).status(), 401)
    console.log('PASS re-login after target restart restored the same session scope; sign-out ended access')
    return
  }
  const shared = await seedGame(target.home, rpc, '账号邀请验收')
  await rpc('workspace/rename', { request: { workspaceId: shared.workspaceId, title: '账号邀请验收' } })
  const owner = await browser.newPage()
  await owner.goto(target.url)
  await owner.click('[aria-label="插件"]')
  await owner.waitForSelector('[aria-label="查看 开发机连接"]')
  await owner.click('[aria-label="查看 开发机连接"]')
  await owner.click('button::-p-text(邀请其他人)')
  await owner.waitForSelector('[aria-label="工作区"]')
  await owner.select('[aria-label="工作区"]', shared.workspaceId)
  await owner.click('button::-p-text(邀请成员)')
  await owner.click('button::-p-text(创建邀请链接)')
  await owner.waitForSelector('[aria-label="成员邀请链接"]')
  const link = await owner.$eval('[aria-label="成员邀请链接"]', (e: any) => e.value)
  const id = new URL(link).pathname.split('/').at(-1)
  console.log('PASS host created an invitation without an account directory')
  const bob = await (await browser.createBrowserContext()).newPage()
  const alice = await (await browser.createBrowserContext()).newPage()
  await login(bob, link, 'Bob')
  await submit(bob, '申请加入')
  assert.match(await bob.evaluate(() => document.body.innerText), /等待宿主确认/)
  const waiting = (await context()).state.invites.find((i: any) => i.id === id)
  assert.equal(waiting.memberId, null)
  assert.equal(waiting.applicants.length, 1)
  await bob.goto(link)
  await owner.evaluate(() => window.dispatchEvent(new Event('focus')))
  await owner.waitForSelector('button::-p-text(同意加入)')
  await owner.click('button::-p-text(同意加入)')
  await owner.waitForSelector('button::-p-text(撤销本次分享)')
  await bob.reload()
  await bob.click('a::-p-text(打开协作空间)')
  await bob.waitForSelector('[data-row-key="workspace:' + shared.workspaceId + '"]')
  const fileCheck = await bob.evaluate(async (url: string) => (await (globalThis as any).__DSH_TRANSPORT__.fetch('/api/file?path=' + encodeURIComponent(url))).status, shared.project.root + '/.game/shots/1.webp')
  assert.equal(fileCheck, 200)
  const member = (await context()).state.members.find((m: any) => m.name === 'Bob')
  assert.ok(member)
  console.log('PASS Bob signed in through Dex, waited for approval and opened the native workspace')
  const named = (await update({ action: 'invite', kind: 'session', resource: shared.sessionId, title: '指定账号试玩', recipient: member.account, expiresAt: null })).invites.at(-1)
  const namedLink = await route(named.id)
  await login(alice, namedLink, 'Alice')
  assert.ok((await alice.evaluate(() => document.body.innerText)).includes('无法接受'))
  const aliceCookies = await alice.browserContext().cookies()
  const denied = await fetch(namedLink, { method: 'POST', headers: { 'content-type': 'application/json',
    cookie: aliceCookies.filter((c: any) => c.domain === 'localhost').map((c: any) => c.name + '=' + c.value).join('; ') } })
  assert.equal(denied.status, 403)
  await bob.goto(namedLink); await submit(bob, '接受邀请')
  assert.equal(new URL(bob.url()).hash, '#shared-session=' + shared.sessionId)
  await update({ action: 'withdraw', id })
  assert.equal((await bob.goto(link)).status(), 410)
  await bob.goto(namedLink)
  await bob.waitForSelector('button::-p-text(打开共享会话)')
  const rights = await bob.evaluate(() => (globalThis as any).__DSH_COLLABORATION_MEMBER__.sharedSessions)
  assert.ok(rights.includes(shared.sessionId))
  console.log('PASS forwarded named invitation denied, workspace revoked while the separate session remains accessible')
  // A fresh unclaimed invitation remains available for a human to experience.
  const demo = (await update({ action: 'invite', kind: 'workspace', resource: shared.workspaceId, title: '账号邀请验收', recipient: null, expiresAt: null })).invites.at(-1)
  await writeFile(new URL('try-invite.json', root), JSON.stringify({ url: await route(demo.id), workspaceId: shared.workspaceId, sessionId: shared.sessionId, namedLink }), { mode: 0o600 })
}
try { await run() } finally { await browser.close() }
