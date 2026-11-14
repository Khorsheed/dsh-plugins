import assert from 'node:assert/strict'
import { readFile, writeFile, glob } from 'node:fs/promises'
import { zstdDecompressSync } from 'node:zlib'
import { createRequire } from 'node:module'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
const require = createRequire(new URL('../../../game/package.json', import.meta.url))
const runtime = JSON.parse(await readFile(new URL(process.env.PROBE_PARTICIPANTS === '1' ? './lib/participants-runtime.json' : './lib/runtime.json', import.meta.url), 'utf8'))
assert.ok(runtime.agentMode && runtime.selectorMode)
const cloud = runtime.hosts.find((h: any) => h.id === 'cloud')
const sid = '11111111-1111-4111-8111-111111111111'
const results: any[] = [], errors: string[] = []
const pass = (name: string, evidence: unknown = true) => { results.push({ name, evidence }); console.log('PASS', name, JSON.stringify(evidence)) }
const read = async (path: string) => (await fetch(new URL('multi-host-probe/' + path, cloud.origin), { headers: { authorization: `Bearer ${cloud.actors[0].token}` }, signal: AbortSignal.timeout(15_000) })).json()
const browser = await require('puppeteer-core').launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
const open = async (actor: string) => {
  const context = await browser.createBrowserContext(), page = await context.newPage()
  await page.setViewport({ width: 1440, height: 1100 })
  page.on('pageerror', (e: Error) => errors.push(e.message))
  await page.goto(`http://cloud-${actor.toLowerCase()}.localhost:${new URL(runtime.hosts[0].origin).port}/native-switch/cloud/?access=${cloud.actors.find((a: any) => a.name === actor).token}#session=${sid}`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('textarea', { visible: true })
  await page.waitForFunction(() => document.body.innerText.includes('Builder'))
  return page
}
const rpc = (page: any, request: any) => page.evaluate(async (request: any) => (await (await fetch('/native-switch/cloud/api/room/postMessage', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'client-request', rpcId: 'native-send-check', method: 'room/postMessage', payload: { args: { request } } }) })).json()), request)
const send = async (page: any, text: string) => {
  await page.type('textarea', text)
  const [response] = await Promise.all([
    page.waitForResponse((r: any) => new URL(r.url()).pathname.endsWith('/api/room/postMessage') && r.request().method() === 'POST'),
    page.click('button[aria-label="发送"]'),
  ])
  const payload = JSON.parse(response.request().postData())
  const receipt = await response.json()
  assert.equal(receipt.result?.ok, true, JSON.stringify(receipt))
  assert.equal(receipt.result.value.ok, true, JSON.stringify(receipt))
  await page.waitForFunction(() => (document.querySelector('textarea') as HTMLTextAreaElement)?.value === '')
  return payload.payload.args.request
}
let last: any, alice: any, bob: any
try {
  last = await read('agent-state'); assert.equal(last.ok, true); const originalHash = last.checkHash; const seededDispatches = last.dispatches.length
  alice = await open('Alice'); bob = await open('Bob'); const viewer = await open('Viewer')
  for (const [page, request] of [
    [viewer, { sessionId: sid, text: '@Builder do not execute', requestId: 'denied-viewer' }],
    [alice, { sessionId: '33333333-3333-4333-8333-333333333333', text: '@Builder do not execute', requestId: 'denied-session' }],
    [alice, { sessionId: sid, text: '@Builder  @dsh do not execute', requestId: 'denied-target' }],
  ]) assert.equal((await rpc(page, request)).result?.ok, false)
  assert.equal((await read('agent-state')).dispatches.length, seededDispatches)
  pass('native Gateway rejects viewer, another Room and additional target before any execution')

  const first = await send(alice, '@Builder In this game project, change the player color in index.html to #3b82f6. Keep score initially 0 and input behavior unchanged. Set game.json pitch to ALICE_COLOR_DONE. Do not edit tests. Run node check-game.mjs color. Finish with ALICE_DONE and the actual check result.')
  for (const page of [alice, bob]) await page.waitForSelector('[data-room-run-live]', { timeout: 120_000 })
  pass('original Room composer dispatches; both native timelines show the running member')
  await send(bob, '@Builder Continue the SAME project after Alice: preserve #3b82f6, make window.dshGame.input("score") increase score by 1, initially 0. Set game.json pitch to BOB_SCORE_DONE. Do not edit tests. Run node check-game.mjs score. Finish with BOB_DONE and the actual check result.')
  await bob.reload({ waitUntil: 'domcontentloaded' }); await bob.waitForSelector('textarea', { visible: true })
  const deadline = Date.now() + 10 * 60_000
  let previous = ''
  while (Date.now() < deadline) {
    last = await read('agent-state')
    const progress = JSON.stringify({ states: (last.executions ?? []).map((e: any) => e.state), tools: last.toolEvents.length, replies: last.speeches.length })
    if (progress !== previous) { console.log('PROGRESS', progress); previous = progress }
    assert.ok(!(last.executions ?? []).some((e: any) => ['failed','cancelled','uncertain'].includes(e.state)), JSON.stringify(last.executions))
    if (last.executions?.length === 2 && last.executions.every((e: any) => e.state === 'done') && last.speeches.some((s: any) => s.text.includes('BOB_DONE'))) break
    await new Promise(resolve => setTimeout(resolve, 1000))
  }
  assert.equal(last.executions.length, 2); assert.ok(last.executions.every((e: any) => e.state === 'done'))
  const journalPaths: string[] = []
  for await (const path of glob(`${runtime.processes.cloud.home}/sessions/**/${last.childSessionId}/session.v4.jsonl.zstd`)) journalPaths.push(path)
  assert.equal(journalPaths.length, 1)
  const edges = zstdDecompressSync(await readFile(journalPaths[0]!)).toString().trim().split('\n').map(line => JSON.parse(line)).filter(e => e.type === 'local-agent/execution')
  assert.deepEqual(edges.map(e => e.data.phase), ['start','end','start','end'])
  assert.ok(edges[2].data.admittedAt >= edges[1].data.endedAt)
  assert.equal(new Set(last.executions.map((e: any) => e.childSessionId)).size, 1)
  if (runtime.participantsMode) {
    assert.deepEqual(last.authors.map((source: any) => source.principal?.actor), ['Alice', 'Bob'])
    assert.deepEqual(last.childAuthors.map((source: any) => source.principal?.actor), ['Alice', 'Bob'])
    pass('native parent and real CLI child both retain the authenticated authors')
  }
  pass('two native sends serialize through one persistent cloud local-agent', { provider: runtime.agentProvider, models: last.executions.map((e: any) => e.model), toolEvents: last.toolEvents.length })
  for (const page of [alice,bob]) {
    await page.waitForFunction(() => [...document.querySelectorAll('[data-room-run]')].some(e => e.textContent?.includes('BOB_DONE')), { timeout: 30_000 })
    await page.waitForFunction(() => [...document.querySelectorAll('[data-room-run]')].some(e => e.textContent?.includes('ALICE_DONE')), { timeout: 30_000 })
    assert.equal(await page.$$eval('iframe', (elements: Element[]) => elements.length), 0)
  }
  pass('both original timelines render real Agent replies, including the viewer reloaded during execution')
  assert.equal(last.checkHash, originalHash)
  const checked = await promisify(execFile)(process.execPath, ['check-game.mjs','score'], { cwd: last.member.cwd })
  assert.match(checked.stdout, /GAME_CHECK_PASS score/)
  const game = await browser.newPage(); await game.setContent(last.files['index.html'])
  const behavior = await game.evaluate(() => { const g = (window as any).dshGame; const before = g.state(); g.input('score'); g.input('score'); return { before, after: g.state() } })
  assert.deepEqual(behavior, { before: { color: '#3b82f6', score: 0 }, after: { color: '#3b82f6', score: 2 } })
  assert.equal(JSON.parse(last.files['game.json']).pitch, 'BOB_SCORE_DONE')
  pass('actual cloud files pass unchanged Node check and Chromium gameplay', behavior)
  assert.equal((await rpc(alice, first)).result?.value?.ok, true)
  const afterRetry = await read('agent-state'); assert.equal(afterRetry.dispatches.length, seededDispatches + 2); assert.equal(afterRetry.executions.length, 2)
  const traces = await read('trace')
  assert.ok(traces.some((t: any) => t.nativePage && t.action === 'room/postMessage' && t.actor === 'Alice'))
  assert.ok(traces.some((t: any) => t.nativePage && t.action === 'room/postMessage' && t.actor === 'Bob'))
  const messages = await read('messages')
  const sentMessages = messages.filter((m: any) => m.text.includes('_DONE'))
  assert.equal(sentMessages.length, 2)
  if (!runtime.participantsMode) assert.ok(sentMessages.every((m: any) => m.author === undefined))
  pass('native retry adds no dispatch or Agent execution')
  await Promise.all([alice.waitForNavigation({ waitUntil: 'domcontentloaded' }), alice.select('[aria-label="当前工作环境"]','local/Alice')])
  await alice.waitForSelector('textarea', { visible: true })
  assert.equal(await alice.evaluate(() => document.body.innerText.includes('BOB_SCORE_DONE')), false)
  const localState = await alice.evaluate(async (sid: string) => (await (globalThis as any).__nativePageProbe.ctx.get('remote.game').state(sid)), sid)
  // Keep the raw typed-client result in evidence; the host-owned local file is the final oracle.
  const localGameFiles: string[] = []
  for await (const path of glob(`${runtime.processes.local.projectRoot}/**/game.json`)) localGameFiles.push(path)
  assert.equal(localGameFiles.length, 1)
  assert.equal(JSON.parse(await readFile(localGameFiles[0]!, 'utf8')).pitch, 'local original')
  await Promise.all([alice.waitForNavigation({ waitUntil: 'domcontentloaded' }), alice.select('[aria-label="当前工作环境"]','cloud/Alice')])
  await alice.waitForFunction(() => [...document.querySelectorAll('[data-room-run]')].some(e => e.textContent?.includes('BOB_DONE')))
  pass('local project stays unchanged; returning to cloud restores the completed conversation', { localStateOk: localState.ok })
  const parentBlank = await alice.evaluate((sid: string) => (globalThis as any).__nativePageProbe.ctx.get('sessions').list.getSnapshot().byId[sid].blank, sid)
  assert.equal(parentBlank, true)
  assert.equal(await alice.$(`[data-row-key="session:${sid}"] [aria-label^="会话"]`), null)
  pass('parent with only child turns remains blank; native row actions are suppressed by that predicate')
  await alice.evaluate((id: string) => (globalThis as any).__nativePageProbe.ctx.uiWorkspace.openSession(id), last.childSessionId)
  await alice.waitForFunction(() => document.body.innerText.includes('GAME_CHECK_PASS') && !document.body.innerText.includes('历史加载失败'), { timeout: 30_000 })
  await alice.reload({ waitUntil: 'domcontentloaded' })
  await alice.waitForFunction(() => document.body.innerText.includes('GAME_CHECK_PASS') && !document.body.innerText.includes('access denied'), { timeout: 30_000 })
  const activeChild = await alice.evaluate(() => Object.values((globalThis as any).__nativePageProbe.ctx.get('sessions').list.getSnapshot().byId).find((s: any) => s.retainedBy.mainView > 0) as any)
  assert.equal(activeChild.id, last.childSessionId)
  const privateHistory = await alice.evaluate(async () => {
    const response = await fetch('/native-switch/cloud/stream', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endpoint: 'session/follow', payload: { args: { request: { address: { kind: 'session', sessionId: '22222222-2222-4222-8222-222222222222' }, activate: true } } } }) })
    const body = await response.text()
    return { status: response.status, body }
  })
  assert.equal(privateHistory.status, 403)
  pass('shared child history loads and survives refresh; unrelated private Session history stays denied')
  await alice.click('[aria-label="设置"]')
  await alice.waitForFunction(() => [...document.querySelectorAll('button')].some(e => e.textContent?.trim() === 'Agent 预设'))
  await alice.evaluate(() => ([...document.querySelectorAll('button')].find(e => e.textContent?.trim() === 'Agent 预设') as HTMLElement).click())
  await alice.waitForFunction(() => document.body.innerText.includes('标准') && !document.body.innerText.includes('access denied'))
  const presetRead = await alice.evaluate(async () => (await (globalThis as any).__nativePageProbe.ctx.get('remote.agentPresets').list()).ok)
  assert.equal(presetRead, true)
  pass('native Agent preset settings renders its authorized roster without access denied')
  await alice.screenshot({ path: new URL('./lib/conversation-desktop.png', import.meta.url).pathname, fullPage: true })
  assert.deepEqual(errors, [])
  await writeFile(new URL('./lib/conversation-results.json', import.meta.url), JSON.stringify({ results, errors, executions: last.executions, executionEdges: edges, knownGaps: [...runtime.participantsMode ? [] : ['native human authorship'], 'parent with only child turns remains blank', 'production authentication', 'ordinary coordinator/model selection and full member permissions'] }, null, 2))
} catch (error) {
  const pages = await Promise.all((await browser.pages()).map((p: any) => p.evaluate(() => document.body.innerText.slice(-4500)).catch(() => 'unavailable')))
  await writeFile(new URL('./lib/conversation-failure.json', import.meta.url), JSON.stringify({ error: String(error), results, errors, snapshot: last, pages }, null, 2))
  throw error
} finally { await browser.close() }
