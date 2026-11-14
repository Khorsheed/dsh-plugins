import assert from 'node:assert/strict'
import { readFile, writeFile, access } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
const require = createRequire(new URL('../../game/package.json', import.meta.url))
const entry = JSON.parse(await readFile(new URL('../lib/development/runtime.json', import.meta.url), 'utf8'))
const target = JSON.parse(await readFile(new URL('../lib/development-target/runtime.json', import.meta.url), 'utf8'))
const browser = await require('puppeteer-core').launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
const page = await browser.newPage(), results: any[] = [], errors: string[] = []
await page.setViewport({ width: 1440, height: 1000 })
await page.evaluateOnNewDocument('globalThis.__name = (value) => value')
page.on('pageerror', (e: Error) => errors.push(e.message))
const call = (path: string, body: object) => page.evaluate(async ({ path, body }: any) => (await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json(), { path, body })
const rpc = async (method: string, args: object) => {
  const result = (await call('api/' + method, { type: 'client-request', rpcId: crypto.randomUUID(), method, payload: { args } })).result
  assert.equal(result.ok, true, result.error?.message)
  return result.value
}
const pass = (name: string, evidence: any = true) => { results.push({ name, evidence }); console.log('PASS', name, JSON.stringify(evidence)) }
const send = async (text: string) => { await page.type('[contenteditable="true"]', text); await page.click('[aria-label="发送消息"]') }
const waitFile = async (path: string, text: string) => {
  const deadline = Date.now() + 5 * 60_000
  let reported = ''
  while (Date.now() < deadline) {
    try { if ((await readFile(path, 'utf8')).includes(text)) return } catch {}
    const body = await page.evaluate(() => document.body.innerText)
    const status = body.slice(-400)
    if (status !== reported) { console.log('PROGRESS', status.replace(/\n/g, ' ').slice(-240)); reported = status }
    await new Promise(resolve => setTimeout(resolve, 1000))
  }
  throw Error('Real Agent did not produce the expected target file')
}
let sessionId = ''
try {
  await page.goto(entry.url, { waitUntil: 'domcontentloaded' }); await page.waitForSelector('[aria-label="切换开发机"]')
  const state = (await call('/api/collaboration.registry', { method: 'state' })).value
  const machine = state.machines.find((m: any) => new URL(m.address).origin === new URL(target.url).origin)
  assert.ok(machine)
  assert.equal((await call('/api/collaboration.access', { method: 'authorize', id: machine.id, loginUrl: target.url })).value.state, 'authenticated')
  await page.select('[aria-label="切换开发机"]', machine.id)
  await page.waitForFunction((id: string) => (document.querySelector('[aria-label="切换开发机"]') as HTMLSelectElement)?.value === id, { timeout: 30_000 }, machine.id)
  const workspace = await rpc('workspace/create', { request: { path: join(target.home, 'documents/game') } })
  const group = '[data-row-key="workspace:' + workspace.workspace.workspaceId + '"]'
  await page.waitForSelector(group)
  await page.hover(group)
  await page.click(group + ' button[aria-label*="新建会话"]')
  await page.waitForSelector('[contenteditable="true"]', { visible: true })
  const needsPreset = await page.evaluate(() => Array.from(document.querySelectorAll('button')).some(b => b.textContent?.trim() === '标准模式'))
  if (needsPreset) {
  await page.evaluate(() => { const button = Array.from(document.querySelectorAll('button')).find(b => b.textContent?.trim() === '标准模式'); button?.click() })
  await page.waitForSelector('[role="menuitem"]')
  await page.evaluate(() => { const item = Array.from(document.querySelectorAll('[role="menuitem"]')).find(b => b.textContent?.includes('开发验收')); (item as HTMLElement)?.click() })
  await page.waitForFunction(() => Array.from(document.querySelectorAll('button')).some(b => b.textContent?.trim() === '开发验收'))
  }
  sessionId = await page.$eval('[data-conversation-session]', (node: Element) => node.getAttribute('data-conversation-session'))
  assert.ok(sessionId)
  assert.equal(await rpc('room/isRoom', { request: { sessionId } }), false)
  const marker = 'native-' + crypto.randomUUID(), filename = 'acceptance-' + marker + '.txt'
  await send(`请只在当前工作区创建 ${filename}，内容为 ${marker}。使用文件工具实际写入，然后简短回复已完成。不要升级 Room，不要委派其他 Agent。`)
  await waitFile(join(target.home, 'documents/game', filename), marker)
  await page.waitForFunction(() => !document.querySelector('[aria-label="停止生成"]') && !!document.querySelector('[aria-label="发送消息"]'), { timeout: 60_000 })
  await assert.rejects(access(join(entry.home, 'documents/game', filename)))
  assert.equal(await rpc('room/isRoom', { request: { sessionId } }), false)
  pass('ordinary native Session executes a real model tool on the selected target only and remains an ordinary Session', { sessionId, filename })
  await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForSelector('[contenteditable="true"]', { visible: true })
  await page.waitForFunction((filename: string) => document.body.innerText.includes(filename), {}, filename)
  const continuation = marker + '-continued'
  await send(`继续刚才的同一个会话：把 ${filename} 的内容改为 ${continuation}，不要创建别的文件，回复已继续。`)
  await waitFile(join(target.home, 'documents/game', filename), continuation)
  await page.waitForSelector('[aria-label="发送消息"]', { visible: true })
  pass('refresh restores real history and the same ordinary session continues writing the target project')
  const agentFile = 'acceptance-member-' + marker + '.txt'
  await send(`现在需要持续协作，请使用 room_invite 邀请 kimi，成员名 Builder，保持可继续对话。firstTask 是：只在当前工作区创建 ${agentFile}，内容为 MEMBER_FIRST_DONE，并检查文件后回复 MEMBER_FIRST_DONE。请实际调用 Room 工具，不要自己代做，不要使用一次性 subagent。`)
  const deadline = Date.now() + 5 * 60_000
  let room: any
  while (Date.now() < deadline) {
    room = await rpc('room/getState', { request: { sessionId } })
    if (room.ok && room.value.executions?.some((run: any) => run.member === 'Builder' && run.state === 'done')) break
    await new Promise(resolve => setTimeout(resolve, 1500))
  }
  assert.equal(await rpc('room/isRoom', { request: { sessionId } }), true)
  await writeFile(new URL('../lib/development/conversation-room.json', import.meta.url), JSON.stringify(room, null, 2), { mode: 0o600 })
  assert.ok(room.ok && room.value.executions?.some((run: any) => run.member === 'Builder' && run.state === 'done'), JSON.stringify(room))
  await waitFile(join(target.home, 'documents/game', agentFile), 'MEMBER_FIRST_DONE')
  await assert.rejects(access(join(entry.home, 'documents/game', agentFile)))
  pass('existing Room tool promotes the ordinary Session and a real Kimi member runs on the target')
  await page.screenshot({ path: new URL('../lib/development/conversation.png', import.meta.url).pathname })
  assert.deepEqual(errors, [])
  await writeFile(new URL('../lib/development/conversation-results.json', import.meta.url), JSON.stringify({ results, errors, sessionId, targetId: machine.id, agentFile }, null, 2))
} catch (error) {
  await writeFile(new URL('../lib/development/conversation-failure.json', import.meta.url), JSON.stringify({ results, errors, sessionId, error: String(error), body: await page.evaluate(() => document.body.innerText) }, null, 2))
  throw error
} finally { await browser.close() }
