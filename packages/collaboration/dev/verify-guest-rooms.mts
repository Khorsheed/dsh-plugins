/** Exercise the native 5098 Room and plain session with Bob's independent 5097 host. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const root = new URL('./lib/canvas-demo/', import.meta.url)
const { processes: { target, bob } } = JSON.parse(await readFile(new URL('runtime.json', root), 'utf8'))
assert.equal(target.origin, 'http://127.0.0.1:5098')
assert.equal(bob.origin, 'http://127.0.0.1:5097')
async function rpc(method: string, args: object) {
  const response = await fetch(target.origin + '/api/' + method, { method: 'POST', headers: { cookie: target.cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'client-request', rpcId: crypto.randomUUID(), method, payload: { args } }) })
  const { result } = await response.json()
  assert.ok(result.ok, method + ' ' + result.error?.message)
  return result.value
}
const fixture = new URL('guest-sessions.json', root)
let sessions: { id: string; title: string; room: boolean }[]
try { sessions = JSON.parse(await readFile(fixture, 'utf8')) } catch (e: any) {
  if (e.code !== 'ENOENT') throw e
  const path = join(target.home, 'documents', 'shared-room-experience')
  await mkdir(path, { recursive: true })
  const { workspace } = await rpc('workspace/create', { request: { path } })
  await rpc('workspace/rename', { request: { workspaceId: workspace.workspaceId, title: '多人协作体验' } })
  sessions = []
  for (const room of [false, true]) {
    const title = room ? 'Room · 设计讨论' : '普通对话 · 试玩交流'
    const { sessionId: id } = await rpc('session/create', { request: { workspaceId: workspace.workspaceId } })
    await rpc('session/rename', { request: { sessionId: id, title } })
    if (room) {
      const result = await rpc('room/invite', { request: { sessionId: id, name: 'Builder', provider: 'kimi-cli', role: '开发协作' } })
      assert.ok(result.ok, JSON.stringify(result.error))
    }
    sessions.push({ id, title, room })
  }
  await writeFile(fixture, JSON.stringify(sessions), { mode: 0o600 })
}
if (process.argv.includes('--prepare')) {
  const file = new URL('guest-invites.json', root)
  let links: Record<string, string> = {}
  try { links = JSON.parse(await readFile(file, 'utf8')) } catch (e: any) { if (e.code !== 'ENOENT') throw e }
  for (const { id, title } of sessions) {
    if (links[id] && (await fetch(links[id]!)).status === 200) continue
    const { host, state } = await rpc('collaborationMembers/context', {})
    const next = await rpc('collaborationMembers/update', { request: { action: 'invite', singleUse: true, kind: 'session', resource: id, title, recipient: null, expiresAt: null, revision: state.revision } })
    links[id] = target.origin + '/collaboration/once/' + host.id + '/' + next.invites.at(-1).id
  }
  await writeFile(file, JSON.stringify(links), { mode: 0o600 })
  console.log('Two unclaimed invitations ready on the private guide.')
  process.exit(0)
}
const browser = await createRequire(new URL('../../game/package.json', import.meta.url))('puppeteer-core').launch({
  executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, defaultViewport: { width: 1600, height: 960 },
})
async function click(page: any, label: string) {
  const button = await page.waitForFunction((text: string) => [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === text && b.offsetWidth && !b.disabled), {}, label)
  await button.asElement().click()
}
async function plugin(page: any) {
  await page.waitForSelector('[aria-label="插件"]')
  await page.click('[aria-label="插件"]'); await page.waitForSelector('[aria-label="查看 开发机连接"]')
  await page.click('[aria-label="查看 开发机连接"]')
}
try {
  const host = await browser.newPage(), local = await (await browser.createBrowserContext()).newPage()
  await host.goto(target.url); await plugin(host); await click(host, '邀请其他人'); await click(host, '会话分享')
  await local.goto(bob.url); await plugin(local); await click(local, '接受协作邀请')
  for (const { id, title, room } of sessions) {
    // A native first turn makes the normal conversation tabs visible. Empty sessions use the hero actions.
    const page = await rpc('session/page', { request: { sessionId: id, limit: 100 } }).catch(() => undefined)
    if (!JSON.stringify(page ?? {}).includes('欢迎参加本次协作体验')) {
      await rpc('session/prompt', { request: { sessionId: id, requestId: 'welcome-' + id, mode: 'queue', content: [{ type: 'text', text: '欢迎参加本次协作体验。请只回复“欢迎”，无需调用工具或修改文件。' }] } })
    }
    await host.bringToFront()
    const tag = room ? 'Room' : '普通会话'
    const realRoom = await rpc('room/isRoom', { request: { sessionId: id } })
    assert.equal(realRoom, room)
    await host.waitForSelector('select[aria-label="会话"]'); await host.select('select[aria-label="会话"]', id)
    await click(host, '分享会话'); await click(host, '创建邀请链接')
    await host.waitForSelector('[aria-label="成员邀请链接"]')
    const invite = await host.$eval('[aria-label="成员邀请链接"]', (e: any) => e.value)
    assert.ok(new URL(invite).pathname.startsWith('/collaboration/once/'))
    assert.equal((await fetch(invite)).status, 200)
    await local.type('[aria-label="协作邀请链接"]', invite)
    await local.type('[aria-label="协作名称"]', 'Bob'); await click(local, '加入')
    const path = new URL(invite).pathname.replace('/once/', '/membership/')
    const row = await local.waitForFunction((path: string) => [...document.querySelectorAll('[data-connection-id]')].find(r => r.textContent?.includes(path)), {}, path)
    const machine = await row.asElement().evaluate((r: Element) => r.getAttribute('data-connection-id'))
    assert.equal((await fetch(invite)).status, 410)
    const anchor = '[aria-label="共享给我"] a[href$="' + machine + '"]'
    await local.waitForSelector(anchor)
    const next = browser.waitForTarget((t: any) => t.type() === 'page' && t.url().includes('machine-' + machine))
    await local.click(anchor)
    const remote = await (await next).page()
    await remote.waitForSelector('[data-conversation-session="' + id + '"]')
    await click(remote, '成员')
    await remote.waitForFunction(() => [...document.querySelectorAll('[data-person-key]')].some(e => e.textContent?.includes('Bob')))
    assert.equal(await remote.evaluate(() => [...document.querySelectorAll('button')].filter(b => b.textContent?.trim() === '成员' && b.offsetWidth).length), 1)
    if (room) assert.match(await remote.evaluate(() => document.body.innerText), /Builder/)
    await click(remote, '对话'); await click(remote, '留言')
    const dialog = await remote.waitForSelector('dialog[aria-label="会话留言"][open]')
    const note = tag + ' · Bob 加入验证 ' + Date.now()
    await (await dialog.$('textarea')).type(note)
    const submit = await dialog.$('button[type=submit], form button')
    await submit.click()
    await remote.waitForFunction((note: string) => Array.from(document.querySelectorAll('dialog[open] p')).some(p => p.textContent === note), {}, note)
    await (await dialog.waitForSelector('button::-p-text(关闭)')).click()
    await remote.waitForFunction((text: string) => [...document.querySelectorAll('[data-feedback-side="self"] p')].some(p => p.textContent === text), {}, note)
    const notes = await rpc('collaborationMembers/feedback', { request: { sessionId: id } })
    assert.ok(notes.some((n: any) => n.author === 'Bob' && n.text === note))
    const list = () => rpc('collaborationMembers/people', { request: { sessionId: id } })
    const member = (await list()).people.find((p: any) => p.identityKey.includes(path.split('/').at(-1)))
    assert.equal(member?.label, 'Bob')
    await local.bringToFront()
    await row.asElement().evaluate((r: Element) => [...r.querySelectorAll('button')].find(b => b.textContent === '退出协作')!.click())
    await local.waitForFunction((q: string) => !document.querySelector(q), {}, anchor)
    assert.ok(!(await list()).people.some((p: any) => p.identityKey === member.identityKey))
    assert.equal((await fetch(invite)).status, 410)
    const afterLeave = await remote.evaluate(() => fetch(new URL('api/collaborationMembers/people', document.baseURI), { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).then(r => r.status))
    assert.ok([401, 403].includes(afterLeave), 'open member page lost access')
    await remote.close()
    console.log('PASS', tag, title, 'named join, one-use link, native conversation, member tab, attributed feedback, leave')
  }
} catch (error) {
  for (const p of await browser.pages()) {
    const url = new URL(p.url())
    console.error(url.origin, (await p.evaluate(() => document.body.innerText)).replace(/https?:\/\/[^\s]+/g, '[链接]').slice(-1800))
  }
  throw error
} finally { await browser.close() }
