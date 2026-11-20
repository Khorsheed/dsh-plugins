// Run against the isolated --game profile. Creates its own projects and grants, without calling a model.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { seedGame } from './seed-game.mts'
import { emptyGrant } from '../src/access/permissions.ts'

const root = new URL('./lib/game-acceptance/', import.meta.url)
const { processes } = JSON.parse(await readFile(new URL('runtime.json', root), 'utf8'))
const { target } = processes
assert.equal(target.origin, 'http://127.0.0.1:4998')
async function post(entry: typeof target, method: string, body: object) {
  const response = await fetch(entry.origin + '/api/' + method, { method: 'POST', headers: { cookie: entry.cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const json = await response.json(), result = json.result ?? json
  assert.equal(result.ok, true, method + ' ' + result.error?.message)
  return result.value
}
const rpc = (method: string, args: object) => post(target, method, { type: 'client-request', rpcId: crypto.randomUUID(), method, payload: { args } })
const shared = await seedGame(target.home, rpc, '协作验收')
const privateGame = await seedGame(target.home, rpc, '另一个工作区')
const context = await rpc('collaborationMembers/context', {})
async function update(request: object) {
  const state = await rpc('collaborationMembers/state', {})
  return rpc('collaborationMembers/update', { request: { ...request, revision: state.revision } })
}
await update({ action: 'enable', enabled: true })
const require = createRequire(new URL('../../game/package.json', import.meta.url))
const browser = await require('puppeteer-core').launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
const { sessionId, workspaceId } = shared
const file = join(shared.project.root, 'game.json'), shot = join(shared.project.root, '.game/shots/1.webp')
try {
  for (const actor of ['bob', 'alice']) {
    const who = context.accounts.find((a: any) => a.account.subjectId === actor)
    const grant = { ...emptyGrant(), ...(actor === 'bob' ? { memberWorkspaces: [workspaceId] } : { sharedSessions: [sessionId] }) }
    const state = await update({ action: 'put', ...who, grant, expiresAt: null })
    const member = state.members.find((m: any) => m.account.subjectId === actor)
    const entry = processes[actor]
    const registry = await post(entry, 'collaboration.registry', { method: 'state' })
    const address = context.origin + '/?collaborationHost=' + context.host.id + '&member=' + member.id
    const row = registry.machines.find((m: any) => m.address === address) ?? (await post(entry, 'collaboration.participant', { method: 'join', revision: registry.revision, address, name: '权限验收' })).machines.find((m: any) => m.address === address)
    const invitation = await fetch(entry.origin + '/api/collaboration.open?id=' + row.id, { headers: { cookie: entry.cookie }, redirect: 'manual' })
    assert.equal(invitation.status, 303)
    const page = await (await browser.createBrowserContext()).newPage()
    await page.setViewport({ width: 1500, height: 940 })
    await page.evaluateOnNewDocument('globalThis.__name = value => value')
    await page.goto(invitation.headers.get('location'), { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => !!(globalThis as any).__DSH_TRANSPORT__)
    const ws = '[data-row-key="workspace:' + workspaceId + '"]'
    const sessionRow = '[data-row-key="session:' + sessionId + '"]'
    await page.waitForSelector(ws)
    if (actor === 'bob') {
      if (await page.$eval(ws, (e: Element) => e.getAttribute('aria-expanded') === 'false')) await page.click(ws)
      await page.waitForSelector(sessionRow)
      await page.click(sessionRow)
    }
    const clickTool = (label: string) => page.evaluate((label: string) => {
      const button = [...document.querySelectorAll<HTMLElement>('button,[role="menuitem"]')].find(b => b.textContent?.trim().startsWith(label) || b.getAttribute('aria-label') === label)
      button?.click()
      return !!button
    }, label)
    if (actor === 'alice') {
      await page.waitForFunction(() => document.body.innerText.includes('选择一个工作区开始'))
      await page.waitForSelector('button::-p-text(打开共享会话)', { visible: true })
      await page.click('button::-p-text(打开共享会话)')
    }
    await page.waitForSelector('[aria-label="打开右侧边栏"],[aria-label="收起右侧边栏"],[aria-label="关闭右侧边栏"]').catch(async () => { throw Error(actor + ' navigation: ' + await page.evaluate(() => document.body.innerText.slice(-500))) })
    await clickTool('打开右侧边栏')
    const tab = actor === 'bob' ? '工作区文件' : '游戏开发'
    await page.waitForFunction((tab: string) => [...document.querySelectorAll('button')].some(b => b.textContent?.trim().startsWith(tab) || b.getAttribute('aria-label') === '更多工具'), {}, tab)
    if (!await clickTool(tab)) { await clickTool('更多工具'); assert.ok(await clickTool(tab), tab) }
    if (actor === 'bob') await page.waitForSelector('[data-files-entry]')
    else {
      await page.waitForSelector('[aria-label^="开始试玩 v"]')
      await page.click('[aria-label^="开始试玩 v"]')
      await page.waitForSelector('iframe[title^="协作验收 v"]')
    }
    const call = (method: string, args: object) => page.evaluate(async ({ method, args }: any) => {
      const response = await (globalThis as any).__DSH_TRANSPORT__.fetch('/api/' + method, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'client-request', rpcId: crypto.randomUUID(), method, payload: { args } }) })
      return response.ok ? (await response.json()).result : { ok: false }
    }, { method, args })
    const image = (path: string) => page.evaluate(async (path: string) => {
      const r = await (globalThis as any).__DSH_TRANSPORT__.fetch('/api/file?path=' + encodeURIComponent(path))
      return { ok: r.ok, type: r.headers.get('content-type'), length: (await r.arrayBuffer()).byteLength }
    }, path)
    const files = (path: string) => ({ workspaceFileScopeId: sessionId, path, range: {} })
    if (actor === 'bob') {
      const listing = await call('workspaceFiles/list', { workspaceFileScopeId: sessionId, path: shared.project.root })
      assert.ok(listing.ok && listing.value.entries.some((e: any) => e.name === 'game.json'), JSON.stringify(listing.error))
      const text = await call('workspaceFiles/read', files(file))
      assert.equal(JSON.parse(text.value.text).title, '协作验收')
      const preview = await image(shot)
      assert.ok(preview.ok && preview.type === 'image/webp' && preview.length > 0, JSON.stringify(preview))
      const decoded = await page.evaluate(async (path: string) => {
        const img = new Image()
        img.src = new URL('api/file?path=' + encodeURIComponent(path), document.baseURI).href
        await img.decode()
        return img.naturalWidth
      }, shot)
      assert.ok(decoded > 0)
      assert.equal((await call('workspaceFiles/read', files(join(privateGame.project.root, 'game.json')))).ok, false)
      assert.equal((await image(join(privateGame.project.root, '.game/shots/1.webp'))).ok, false)
      console.log('PASS workspace file listing, project text, image, and private-workspace exclusion through Bob’s entry')
    } else {
      const games = await call('game/sessionGame', { sessionId })
      assert.deepEqual(games.value.map((g: any) => g.id), [shared.project.id])
      assert.equal((await call('game/sessionBundle', { sessionId, request: { projectId: shared.project.id } })).value.ok, true)
      assert.equal((await call('game/sessionBundle', { sessionId, request: { projectId: privateGame.project.id } })).value.ok, false)
      assert.equal((await call('workspaceFiles/read', files(file))).ok, false)
      assert.equal((await call('game/workspaceGames', { sessionId })).ok, false)
      assert.equal((await image(shot)).ok, false)
      const request = { sessionId, id: crypto.randomUUID(), text: '可以再试一次' }
      for (let i = 0; i < 2; i++) assert.equal((await call('collaborationMembers/addFeedback', { request })).ok, true)
      const notes = await rpc('collaborationMembers/feedback', { request: { sessionId } })
      assert.equal(notes.filter((n: any) => n.text === request.text && n.author === 'Alice').length, 1)
      await update({ action: 'revoke', id: member.id })
      assert.equal((await call('game/sessionGame', { sessionId }).catch(() => ({ ok: false }))).ok, false)
      console.log('PASS bound game, session-only file restrictions, named feedback with retry, and revocation through Alice’s entry')
    }
  }
  const ownerPage = await browser.newPage()
  await ownerPage.setViewport({ width: 1460, height: 900 })
  await ownerPage.goto(target.url, { waitUntil: 'domcontentloaded' })
  await ownerPage.waitForSelector('[aria-label="插件"]')
  await ownerPage.click('[aria-label="插件"]')
  await ownerPage.waitForSelector('[aria-label="查看 开发机连接"]')
  await ownerPage.click('[aria-label="查看 开发机连接"]')
  const clickText = async (label: string) => {
    const selector = 'button,[role="tab"]'
    await ownerPage.waitForFunction((selector: string, label: string) => [...document.querySelectorAll(selector)].some(e => e.textContent?.trim() === label), {}, selector, label)
    await ownerPage.evaluate((selector: string, label: string) => [...document.querySelectorAll<HTMLElement>(selector)].find(e => e.textContent?.trim() === label)!.click(), selector, label)
  }
  await clickText('邀请其他人')
  await ownerPage.waitForSelector('[aria-label="工作区"]')
  await ownerPage.select('[aria-label="工作区"]', workspaceId)
  await clickText('编辑 Bob 的权限')
  for (const width of [1460, 420]) {
    await ownerPage.setViewport({ width, height: 900 })
    const aligned = await ownerPage.$eval('[data-collaboration-members] input[type=checkbox]', (input: HTMLInputElement) => {
      const box = input.getBoundingClientRect(), label = input.closest('label')!.querySelector('span')!.getBoundingClientRect()
      return box.width > 0 && box.right <= label.left && box.top < label.bottom && box.bottom > label.top
    })
    assert.ok(aligned, 'checkbox and its label share a row at ' + width)
  }
  console.log('PASS native host permission editor and aligned checkboxes at desktop and phone widths')
} finally { await browser.close() }
