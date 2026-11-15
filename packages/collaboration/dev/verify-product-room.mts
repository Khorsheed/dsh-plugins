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
  const previous = JSON.parse(await readFile(new URL('results.json', root), 'utf8'))
  const sessionId = previous.sessionId, pages: any[] = []
  for (const role of ['alice', 'bob']) {
    const page = await login(role); pages.push(page)
    const registry = await page.evaluate(async () => (await (await fetch('/api/collaboration.registry', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ method: 'state' }) })).json()).value)
    await page.select('[aria-label="切换开发机"]', registry.machines.find((m:any)=>m.kind==='member').id)
    await page.waitForFunction(() => location.hostname.startsWith('machine-') && !!document.querySelector('[aria-label="切换开发机"]'))
    await page.evaluate(() => { document.querySelectorAll('[data-row-key^="workspace:"][aria-expanded="false"]').forEach(row=>(row as HTMLElement).click()) })
    await page.waitForSelector(`[data-row-key="session:${sessionId}"]`)
    await page.click(`[data-row-key="session:${sessionId}"]`)
  }
  let room = await rpc(pages[0], 'room/getState', { request: { sessionId } })
  if (!room.value?.value?.members?.some((m:any)=>m.name==='Builder')) {
    await pages[0].waitForSelector('[contenteditable="true"]')
    await pages[0].type('[contenteditable="true"]', '请用 room_invite 邀请一个可以持续对话的 Kimi 成员，名字 Builder，provider kimi-cli。将此普通会话按需升级为 Room。firstTask 为：只回复 BUILDER_READY，不调用工具不改文件。不要使用一次性 subagent。邀请成功后回复 ROOM_READY。')
    await pages[0].click('[aria-label="发送消息"],[aria-label="发送"]')
    const deadline = Date.now() + 180000
    while (Date.now() < deadline) {
      room = await rpc(pages[0], 'room/getState', { request: { sessionId } })
      if (room.value?.value?.members?.some((m:any)=>m.name==='Builder' && m.childSessionId)) break
      await new Promise(r=>setTimeout(r,1000))
    }
  }
  const member = room.value?.value?.members?.find((m:any)=>m.name==='Builder')
  assert.ok(member?.childSessionId, JSON.stringify(room)); const child = member.childSessionId
  pass('existing Room agent tool upgrades ordinary Session and creates a persistent Kimi member')
  for (const page of pages) {
    await click(page, '成员'); await page.waitForSelector('[data-person-key="acceptance:local:alice"]')
    await page.waitForSelector('[data-person-key="acceptance:local:bob"]')
    await page.waitForSelector('[data-member="Builder"]')
    await page.evaluate(() => { const buttons=[...document.querySelectorAll('[data-member="Builder"] button')]; const open=buttons.find(b=>b.textContent?.includes('轨迹')) as HTMLElement; if (!open) throw Error('No member action'); open.click() })
    await page.waitForSelector('textarea[placeholder="给成员发消息，继续同一会话…"]')
    assert.equal(await page.$eval('[data-conversation-session]', (e:Element)=>e.getAttribute('data-conversation-session')),child)
  }
  pass('both members open the native continuing member composer and see the human roster')
  for (const [i, role] of ['ALICE','BOB'].entries()) {
    const marker = role + '_CONTINUE_' + Date.now(), textarea='textarea[placeholder="给成员发消息，继续同一会话…"]'
    await pages[i].waitForFunction((selector:string)=>!(document.querySelector(selector) as HTMLTextAreaElement)?.disabled, {timeout:180000}, textarea)
    await pages[i].type(textarea, '不要调用工具或修改文件，只回复 '+marker+'。')
    await pages[i].click('button[aria-label="发送"]')
    for (const page of pages) await page.waitForFunction((marker:string)=>(document.body.innerText.match(new RegExp(marker,'g'))?.length??0)>=2,{timeout:180000},marker)
    pass(role+' continues the same target Kimi member and the other entry receives the reply')
  }
  for(const page of pages) { await page.reload({waitUntil:'domcontentloaded'}); await page.waitForSelector('textarea[placeholder="给成员发消息，继续同一会话…"]') }
  await pages[1].screenshot({path:new URL('room-bob.png',root).pathname})
  await writeFile(new URL('room-results.json',root),JSON.stringify({results,errors,sessionId,child}))
} catch(error) { console.log('FAIL', String(error)); throw error } finally { await browser.close() }
