/** Follow the delivered file link with empty cookies, then send ordinary Room messages. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFile, writeFile } from 'node:fs/promises'

const runtime = JSON.parse(await readFile(new URL('../../room/dev/multi-host-probe/lib/official-runtime.json', import.meta.url), 'utf8'))
const host = runtime.processes.cloud
const fixture = JSON.parse(await readFile(host.home + '/official-fixture.json', 'utf8'))
const contentPath = new URL('./lib/acceptance-content.html', import.meta.url)
const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')
let content = await readFile(contentPath, 'utf8')
content = content.replace(/href="[^"]*">宿主管理界面/, `href="${escape(host.url)}">宿主管理界面`)
content = content.replace('@Builder 不要改文件，请介绍当前游戏颜色和计分规则。', '不要改文件，请介绍当前游戏颜色和计分规则。')
content = content.replace(/<p>默认协调者是已有凭据的 Kimi Builder[^<]*<\/p>/g, '')
content = content.replace('<h1>多人协作 · 本机验收</h1>', '<h1>多人协作 · 本机验收</h1><p>默认协调者是已有凭据的 Kimi Builder，可直接发送。当前页面验证分享参与链路；从各自实例接入尚未完成。</p>')
await writeFile(contentPath, content, { mode: 0o600 })
const require = createRequire(new URL('../../game/package.json', import.meta.url))
const browser = await require('puppeteer-core').launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
const rpc = (page: any, method: string, args: object) => page.evaluate(async ({ method, args }: any) => {
  const response = await fetch('/api/' + method, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'client-request', rpcId: crypto.randomUUID(), method, payload: { args } }) })
  return (await response.json()).result
}, { method, args })
try {
  const owners: any[] = []
  let guide: any
  for (let i = 0; i < 2; i++) {
    const context = await browser.createBrowserContext()
    guide = await context.newPage()
    await guide.goto(new URL('./lib/acceptance.html', import.meta.url).href)
    await guide.waitForSelector('nav a')
    await guide.bringToFront()
    const popup = new Promise(resolve => guide.once('popup', resolve))
    await guide.click('nav a')
    const owner: any = await popup
    await owner.setViewport({ width: 1440, height: 1100 })
    await owner.waitForSelector('[data-slot="sidebar.session.action"]', { timeout: 60000 })
    await owner.reload()
    await owner.waitForSelector('[data-slot="sidebar.session.action"]')
    owners.push(owner)
  }
  console.log('PASS delivered file → HTTP entry → owner login and reload in two fresh browser contexts')
  const owner = owners[0]
  await owner.bringToFront()
  const state = (await rpc(owner, 'room/getState', { request: { sessionId: fixture.sessionId } })).value.value
  assert.equal(state.coordinator.memberId, fixture.targetId)
  console.log('PASS configured Kimi coordinator')
  const pages: any[] = []
  for (const index of [2, 3]) {
    await guide.bringToFront()
    const popup = new Promise(resolve => guide.once('popup', resolve))
    await guide.click(`nav a:nth-child(${index})`)
    const page: any = await popup
    await page.bringToFront()
    console.log('OPEN participant', index)
    await page.waitForSelector('textarea', { timeout: 60000 })
    await page.waitForFunction(() => document.querySelector('textarea')?.placeholder.includes('Builder'))
    pages.push(page)
  }
  const before = await owner.evaluate(async () => (await fetch('/multi-host-probe/agent-state')).json())
  for (const [i, actor] of ['alice', 'bob'].entries()) {
    const marker = 'PLAIN_' + actor.toUpperCase() + '_' + Date.now()
    const page = pages[i]
    await page.bringToFront()
    await page.type('textarea', `不要调用工具或修改文件。只回复 ${marker}。`)
    await page.click('button[aria-label="发送"]')
    console.log('SENT', actor)
    for (const viewer of pages) {
      await viewer.bringToFront()
      await viewer.waitForFunction((value: string) => (document.body.innerText.match(new RegExp(value, 'g'))?.length ?? 0) >= 2, { timeout: 180000 }, marker)
    }
    console.log('PASS ordinary native Room send and shared real Kimi reply as', actor)
  }
  let after: any
  for (let i = 0; i < 180; i++) {
    after = await owner.evaluate(async () => (await fetch('/multi-host-probe/agent-state')).json())
    if (after.executions.slice(before.executions.length).length === 2 && after.executions.slice(before.executions.length).every((e: any) => e.state === 'done')) break
    await new Promise(resolve => setTimeout(resolve, 1000))
  }
  assert.equal(after.executions.length, before.executions.length + 2)
  assert.ok(after.executions.slice(before.executions.length).every((e: any) => e.state === 'done'))
  assert.equal(after.childSessionId, before.member.childSessionId)
  assert.deepEqual(after.childAuthors.slice(-2).map((s: any) => s.principal?.actor?.subjectId), ['alice', 'bob'])
  assert.equal(after.files['index.html'], before.files['index.html'])
  assert.equal(after.checkHash, before.checkHash)
  await writeFile(new URL('./lib/entry-results.json', import.meta.url), JSON.stringify({ ownerFreshContexts: 2, ordinaryRoomSend: ['alice', 'bob'], provider: 'kimi', sameChild: true, filesUnchanged: true, testIdentityOnly: true }, null, 2))
  console.log('PASS both turns completed on the same member, with correct authors and unchanged project files')
} finally { await browser.close() }
