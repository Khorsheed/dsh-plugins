// Native browser acceptance against run-product.mts --game. No model calls.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { GameService } from '../../game/src/store.ts'
import { emptyGrant } from '../src/access/permissions.ts'

const root = new URL('./lib/game-acceptance/', import.meta.url)
const { processes } = JSON.parse(await readFile(new URL('runtime.json', root), 'utf8'))
const target = processes.target
assert.equal(target.origin, 'http://127.0.0.1:4998')
const rpc = async (method: string, args: object) => {
  const r = await fetch(target.origin + '/api/' + method, { method: 'POST',
    headers: { cookie: target.cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'client-request', rpcId: crypto.randomUUID(), method, payload: { args } }) })
  const result = (await r.json()).result
  assert.equal(result.ok, true, method + ' ' + result.error?.code)
  return result.value
}
const store = new GameService({} as any, { stateRoot: join(target.home, 'state/game') }, {
  writer: async (path, contents) => { await mkdir(join(path, '..'), { recursive: true }); await writeFile(path, contents) },
})
async function seed(title: string) {
  const path = await mkdtemp(join(target.home, 'documents', 'game-'))
  const { workspace } = await rpc('workspace/create', { request: { path } })
  const { sessionId } = await rpc('session/create', { request: { workspaceId: workspace.workspaceId } })
  await rpc('session/rename', { request: { sessionId, title } })
  const created = await store.create({ title, pitch: 'Play together', elementTypes: '角色', artStyle: 'pixel' }, { id: sessionId, header: { cwd: path } } as any)
  assert.ok(created.ok)
  const project = created.project, manifestPath = join(project.root, 'game.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  manifest.params = [{ key: 'speed', label: '速度', min: 1, max: 9, step: 1, value: 3 }]
  await writeFile(manifestPath, JSON.stringify(manifest))
  // Exercise Game's ordinary check-and-publish path before any invitations exist.
  const source = join(project.root, 'src')
  await mkdir(source, { recursive: true })
  await writeFile(join(project.root, 'index.html'), `<!doctype html><meta charset="utf-8">
<style>body{margin:0;background:#101b30;color:#e3f1fc;font:16px system-ui}header{display:flex;justify-content:space-between;padding:12px 20px}canvas{width:100%;display:block;touch-action:manipulation}small{display:block;padding:6px 20px;color:#c5dbef}</style>
<header><b>捕捉流星</b><span>积分 <output id="score">0</output> · 速度 <output id="speed"></output></span></header>
<canvas width="600" height="230"></canvas><small>流星经过光圈时，点击画面或按空格得分。</small><script type="module" src="src/main.js"></script>`)
  await writeFile(join(source, 'main.js'), `
const canvas = document.querySelector('canvas'), pen = canvas.getContext('2d')
let position = 0, score = 0
function hit() { if (Math.abs(position - 300) < 48) score++; document.querySelector('#score').textContent = score }
function step(dt) {
  const speed = window.dshParams.speed
  position = (position + dt * speed * 55) % 600
  pen.fillStyle = '#14223b'; pen.fillRect(0, 0, 600, 230)
  pen.fillStyle = '#627c9e'
  for (let i = 0; i < 40; i++) pen.fillRect(i * 83 % 600, i * 47 % 230, 2, 2)
  pen.strokeStyle = '#78dab8'; pen.lineWidth = 3; pen.beginPath(); pen.arc(300, 115, 48, 0, 2*Math.PI); pen.stroke()
  pen.fillStyle = '#ffd381'; pen.beginPath(); pen.arc(position, 115, 12, 0, 2*Math.PI); pen.fill()
  document.querySelector('#speed').textContent = speed
}
canvas.onclick = hit
onkeydown = e => { if (e.code === 'Space') hit() }
window.dshGame = { ready:true, step, input(key,down) { if (down && key === 'Space') hit() }, state() {return {position,score}} }
function animate() {step(1/60);requestAnimationFrame(animate)} animate()
`)
  const tests = join(project.root, 'tests')
  await mkdir(tests, { recursive: true })
  await writeFile(join(tests, 'move.test.js'), "test('star moves', () => { const before = game.state().position; step(1); assert(game.state().position !== before) })")
  const outcome = await store.checkTurn({ id: sessionId, header: { cwd: path } } as any, 0, 2)
  assert.ok(outcome.kind === 'pass' && outcome.deployed, JSON.stringify(outcome))

  return { sessionId, workspaceId: workspace.workspaceId, project }
}
const [shared, personal] = await (async () => {
  try { return [await seed('共同试玩'), await seed('私人草稿')] as const }
  finally { await store.dispose() }
})()
const ownerProject = await rpc('game/state', { sessionId: shared.sessionId })
assert.equal(ownerProject.bound.id, shared.project.id)
assert.ok(ownerProject.projects.some((row: any) => row.id === personal.project.id))
async function update(patch: object) {
  const state = await rpc('collaborationMembers/state', {})
  return rpc('collaborationMembers/update', { request: { revision: state.revision, ...patch } })
}
await update({ action: 'enable', enabled: true })
const ctx = await rpc('collaborationMembers/context', {})
assert.equal(ctx.workspaceGames, true)
const require = createRequire(new URL('../../game/package.json', import.meta.url))
const browser = await require('puppeteer-core').launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
async function memberCall(page: any, method: string, args: object) {
  return page.evaluate(async ({ method, args }: any) => {
    const response = await (globalThis as any).__DSH_TRANSPORT__.fetch('/api/' + method, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'client-request', rpcId: crypto.randomUUID(), method, payload: { args } }),
    })
    if (!response.ok) return { ok: false }
    return (await response.json()).result
  }, { method, args })
}
const pages = [], ids = []
const click = (page: any, label: string) => page.evaluate((text: string) => {
  const control = [...document.querySelectorAll<HTMLElement>('button,[role=menuitem]')].find(e => e.textContent?.trim() === text || e.getAttribute('aria-label') === text)
  if (!control) throw Error('Missing control ' + text)
  control.click()
}, label)
try {
  for (const actor of ['alice', 'bob']) {
    const account = ctx.accounts.find((a: any) => a.account.subjectId === actor)
    const grant = { ...emptyGrant(), workspaces: [shared.workspaceId], permissions: ['sessions.read', 'sessions.create', 'workspaces.read', ...(actor === 'bob' ? ['game.tune'] : [])] }
    const state = await update({ action: 'put', account: account.account, name: account.name, grant, expiresAt: null })
    const member = state.members.find((m: any) => m.account.subjectId === actor)
    ids.push(member.id)
    const page = await (await browser.createBrowserContext()).newPage()
    pages.push(page)
    await page.evaluateOnNewDocument('globalThis.__name = value => value')
    await page.setViewport({ width: 1550, height: 960 })
    await page.goto(processes[actor].url, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('[aria-label="插件"]'); await page.click('[aria-label="插件"]')
    await page.waitForSelector('[aria-label="查看 开发机连接"]'); await page.click('[aria-label="查看 开发机连接"]')
    await page.waitForSelector('[data-collaboration-manager]')
    // A re-run can replace Bob's previous, revoked invitation.
    if (await page.$('[data-connection-id] button') && await page.evaluate(() => [...document.querySelectorAll('button')].some(e => e.textContent === '移除连接'))) {
      await click(page, '移除连接')
      await page.waitForFunction(() => document.querySelectorAll('[data-connection-id]').length === 1)
    }
    await click(page, '接受协作邀请')
    await page.type('[aria-label="协作名称"]', '试玩宿主')
    await page.type('[aria-label="协作邀请链接"]', ctx.origin + '/?collaborationHost=' + ctx.host.id + '&member=' + member.id)
    await click(page, '接受邀请')
    await page.waitForFunction(() => document.querySelectorAll('[data-connection-id]').length === 2)
    const id = await page.$eval('[data-connection-id]:last-child', (e: HTMLElement) => e.dataset.connectionId)
    await page.select('[aria-label="切换开发机"]', id)
    await page.waitForSelector('[data-row-key="workspace:' + shared.workspaceId + '"]')
    await page.waitForFunction(() => location.hostname.startsWith('machine-'))
    await page.click('[data-row-key="workspace:' + shared.workspaceId + '"]')
    await page.waitForSelector('[data-slot="sidebar.session.action"] [aria-label="新建会话"]')
    await page.click('[data-slot="sidebar.session.action"] [aria-label="新建会话"]')
    await page.waitForSelector('[contenteditable="true"],[aria-label="打开右侧边栏"]')
    const open = await page.$('[aria-label="打开右侧边栏"]')
    if (open) await open.click()
    await page.waitForFunction(() => [...document.querySelectorAll('button')].some(b => b.textContent?.includes('游戏开发') || b.getAttribute('aria-label') === '更多工具'))
    if (!await page.evaluate(() => [...document.querySelectorAll('button')].some(b => b.textContent?.includes('游戏开发')))) await click(page, '更多工具')
    await page.evaluate(() => {
      const node = [...document.querySelectorAll<HTMLElement>('button,[role=menuitem]')].find(e => e.textContent?.includes('游戏开发'))
      if (!node) throw Error('Game guide entry missing')
      node.click()
    })
    await page.waitForSelector('select[aria-label="工作区游戏"] option')
    assert.deepEqual(await page.$$eval('select[aria-label="工作区游戏"] option', (options: Element[]) => options.map(e => e.textContent)), ['共同试玩'])
    assert.equal(await page.$eval('[aria-label="速度"]', (e: HTMLInputElement) => e.disabled), actor === 'alice')
    const privateBundle = await memberCall(page, 'game/workspaceBundle', { sessionId: shared.sessionId, request: { projectId: personal.project.id } })
    assert.ok(!privateBundle.ok || privateBundle.value.ok === false)
    if (actor === 'alice') {
      const readOnly = await memberCall(page, 'game/workspaceSetParam', { sessionId: shared.sessionId, request: { projectId: shared.project.id, key: 'speed', expected: 3, value: 4 } })
      assert.equal(readOnly.ok, false)
    }
    await click(page, '试玩')
    await page.waitForSelector('iframe[title="共同试玩"]')
    console.log('PASS', actor, 'joins once, opens the native Game tab and sees only the workspace game')
  }
  await pages[1].focus('[aria-label="速度"]'); await pages[1].keyboard.press('ArrowRight')
  for (const page of pages) {
    await page.waitForFunction(() => (document.querySelector('[aria-label="速度"]') as HTMLInputElement)?.value === '4')
    const frame = await (await page.$('iframe[title="共同试玩"]')).contentFrame()
    await frame.waitForFunction(() => document.getElementById('speed')?.textContent === '4')
  }
  const stale = await memberCall(pages[1], 'game/workspaceSetParam', { sessionId: shared.sessionId, request: { projectId: shared.project.id, key: 'speed', expected: 3, value: 5 } })
  assert.equal(stale.ok && stale.value.ok, false)
  const ownerAfter = await rpc('game/state', { sessionId: shared.sessionId })
  assert.equal(ownerAfter.bound.paramOverrides.speed, 4)
  for (const [index, page] of pages.entries()) {
    const tab = await page.$('select[aria-label="工作区游戏"]')
    const container = await tab.evaluateHandle((node: Element) => node.parentElement!)
    await container.screenshot({ path: new URL(index ? 'bob.png' : 'alice.png', root).pathname })
  }
  console.log('PASS both running games reflect Bob’s tuning change')
  await update({ action: 'revoke', id: ids[1] })
  await pages[1].waitForFunction(() => !document.querySelector('iframe[title="共同试玩"]'))
  const revoked = await memberCall(pages[1], 'game/workspaceGames', { sessionId: shared.sessionId }).catch(() => ({ ok: false }))
  assert.equal(revoked.ok, false)
  assert.ok(await pages[0].$('iframe[title="共同试玩"]'))
  console.log('PASS revocation closes Bob’s game while Alice continues playing')
} catch (error) {
  const page = pages.at(-1)
  if (page) console.error('Visible controls:', await page.evaluate(() => [...document.querySelectorAll('button,[data-row-key],[role=menuitem]')].map(e => e.getAttribute('data-row-key') ?? e.getAttribute('aria-label') ?? e.textContent?.slice(0, 24)).filter(Boolean).slice(-75)))
  throw error
} finally { await browser.close() }
