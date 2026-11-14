import assert from 'node:assert/strict'
import { readFile, writeFile, glob } from 'node:fs/promises'
import { zstdDecompressSync } from 'node:zlib'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const dir = import.meta.dirname
const require = createRequire(resolve(dir, '../../../game/package.json'))
const puppeteer = require('puppeteer-core')
const runtime = JSON.parse(await readFile(join(dir, 'lib/runtime.json'), 'utf8'))
assert.equal(runtime.agentMode, true, 'Start with pnpm start:agent')
const cloud = runtime.hosts.find((host: any) => host.id === 'cloud')
const results: object[] = []
const errors: string[] = []
const pass = (name: string, evidence: unknown) => { results.push({ name, evidence }); console.log(`PASS ${name}: ${JSON.stringify(evidence)}`) }
const request = async (actor: string, path: string, body?: object) => fetch(new URL(`multi-host-probe/${path}`, cloud.origin), {
  method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${cloud.actors.find((row: any) => row.name === actor).token}`, 'content-type': 'application/json' },
  ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(15_000),
})
const snapshot = async () => (await request('Alice', 'agent-state')).json()
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
async function click(page: any, actor: string, label: string) {
  await page.bringToFront()
  const button = await page.evaluateHandle((actor: string, label: string) => [...document.querySelectorAll(`[data-scope="cloud:${actor}"] button`)].find(element => element.textContent?.trim() === label), actor, label)
  assert.ok(button.asElement(), `Missing ${label}`); await button.asElement().click(); await button.dispose()
}
async function open(actor: string, first: boolean) {
  const context = await browser.createBrowserContext(); const page = await context.newPage()
  await page.setViewport({ width: 1500, height: 1100 }); page.setDefaultTimeout(30_000)
  page.on('pageerror', (error: Error) => errors.push(error.message))
  await page.goto(runtime.processes.local.url, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => Boolean((globalThis as any).__multiHostProbe), { timeout: 60_000 })
  if (first) {
    await page.waitForFunction(() => [...document.querySelectorAll('button')].some(e => e.textContent?.trim() === '继续'))
    await page.evaluate(() => ([...document.querySelectorAll('button')].find(e => e.textContent?.trim() === '继续') as HTMLElement).click())
    await page.waitForFunction(() => !document.getElementById('root')?.inert && !document.body.innerText.includes('预览版说明'))
  }
  await page.waitForFunction(() => [...document.querySelectorAll('button,a,[role="button"]')].some(e => e.textContent?.includes('双宿主验证')))
  await page.evaluate(() => ([...document.querySelectorAll('button,a,[role="button"]')].find(e => e.textContent?.includes('双宿主验证')) as HTMLElement).click())
  await page.waitForSelector('[aria-label="云端成员"]'); await page.select('[aria-label="云端成员"]', actor)
  await page.waitForSelector(`[data-scope="cloud:${actor}"] [data-agent-monitor]`)
  await page.evaluate(() => {
    ;(globalThis as any).probeObservations = []
    new MutationObserver(() => {
      const pane = document.querySelector('[data-scope^="cloud:"]')
      const state = pane?.querySelector('[data-agent-run-state]')?.textContent
      const tools = pane?.querySelector('[data-agent-tools]')?.textContent
      const text = `${state} ${tools}`
      const rows = (globalThis as any).probeObservations
      if (rows.at(-1)?.text !== text) rows.push({ at: Date.now(), text })
    }).observe(document.body, { childList: true, subtree: true, characterData: true })
  })
  return page
}
let last: any
try {
  last = await snapshot(); assert.equal(last.ok, true)
  const originalHash = last.checkHash
  const sessionId = '11111111-1111-4111-8111-111111111111'
  assert.equal((await request('Viewer', 'discussion', { sessionId, requestId: 'denied-viewer', text: 'Do not execute', runAgent: true })).status, 403)
  assert.equal((await request('Alice', 'discussion', { sessionId, requestId: 'denied-target', text: 'Do not execute', runAgent: true, agentIds: ['foreign-member'] })).status, 403)
  assert.equal((await snapshot()).dispatches.length, 0)
  pass('viewer and foreign target cannot enqueue execution', true)

  const alice = await open('Alice', true); const bob = await open('Bob', false)
  const aliceTask = 'In this game project, change the player color in index.html to #3b82f6. Keep score initially 0 and keep input behavior unchanged for this request. Set game.json pitch to ALICE_COLOR_DONE. Do not edit tests. Run node check-game.mjs color. Finish with ALICE_DONE and the actual check result.'
  const bobTask = 'Continue the SAME game project after Alice: preserve the blue #3b82f6 color, make window.dshGame.input("score") increase score by 1 each time, initially 0. Set game.json pitch to BOB_SCORE_DONE. Do not edit tests. Run node check-game.mjs score. Finish with BOB_DONE and the actual check result.'
  const sent = alice.waitForRequest((r: any) => r.url().endsWith('/discussion') && r.postData()?.includes('ALICE_COLOR_DONE'))
  await alice.type('[aria-label="cloud:Alice 消息"]', aliceTask); await click(alice, 'Alice', '交给 Builder')
  const alicePayload = JSON.parse((await sent).postData())
  for (const [page, actor] of [[alice, 'Alice'], [bob, 'Bob']] as const) {
    await page.waitForFunction((actor: string) => document.querySelector(`[data-scope="cloud:${actor}"] [data-agent-run-state]`)?.textContent?.includes('running'), { timeout: 120_000, polling: 100 }, actor)
  }
  pass('both humans observe the same real Agent running', true)
  await bob.type('[aria-label="cloud:Bob 消息"]', bobTask); await click(bob, 'Bob', '交给 Builder')
  const deadline = Date.now() + 10 * 60_000
  let reported = ''
  while (Date.now() < deadline) {
    last = await snapshot()
    const summary = JSON.stringify({ executions: last.executions?.map((row: any) => ({ state: row.state, model: row.model })), tools: last.toolEvents?.length, replies: last.speeches?.length })
    if (summary !== reported) { console.log('PROGRESS', summary); reported = summary }
    assert.ok(!last.executions?.some((row: any) => ['failed', 'cancelled', 'uncertain'].includes(row.state)), JSON.stringify(last.executions))
    if (last.executions?.filter((row: any) => row.state === 'done').length === 2 && last.speeches?.some((row: any) => row.text.includes('BOB_DONE'))) break
    await new Promise(resolve => setTimeout(resolve, 1000))
  }
  assert.equal(last.executions?.length, 2)
  assert.ok(last.executions.every((row: any) => row.state === 'done'))
  const ordered = [...last.executions].sort((a: any, b: any) => a.startedAt - b.startedAt)
  // Room UI startedAt/elapsedMs span different admission/projection boundaries.
  // Prove serialization from the durable core ledger, not their arithmetic.
  const journalPaths = []
  for await (const path of glob(`${runtime.processes.cloud.home}/sessions/**/${last.childSessionId}/session.v4.jsonl.zstd`)) journalPaths.push(path)
  assert.equal(journalPaths.length, 1)
  const journal = zstdDecompressSync(await readFile(journalPaths[0]!)).toString().trim().split('\n').map(line => JSON.parse(line))
  const edges = journal.filter((row: any) => row.type === 'local-agent/execution')
  assert.deepEqual(edges.map((row: any) => row.data.phase), ['start', 'end', 'start', 'end'])
  assert.equal(edges[0].data.executionId, edges[1].data.executionId)
  assert.equal(edges[2].data.executionId, edges[3].data.executionId)
  assert.ok(edges[2].data.admittedAt >= edges[1].data.endedAt)
  assert.deepEqual([edges[0].data.cause.dispatchSeq, edges[2].data.cause.dispatchSeq], last.dispatches.map((row: any) => row.seq))
  assert.equal(new Set(last.executions.map((row: any) => row.childSessionId)).size, 1)
  assert.ok(last.toolEvents.some((row: any) => row.type === 'tool/call'))
  assert.ok(last.toolEvents.some((row: any) => row.type === 'tool/result'))
  assert.equal(last.checkHash, originalHash)
  for (const [page, actor] of [[alice, 'Alice'], [bob, 'Bob']] as const) {
    await page.waitForFunction((actor: string) => [...document.querySelectorAll(`[data-scope="cloud:${actor}"] [data-agent-reply]`)].some(e => e.textContent?.includes('BOB_DONE')), { polling: 100 }, actor)
    const observations = await page.evaluate(() => (globalThis as any).probeObservations)
    assert.ok(observations.some((row: any) => row.text.includes('running')))
    assert.ok(observations.some((row: any) => row.text.includes('running') && /[1-9]\d* 条真实工具事件/.test(row.text)))
    pass(`${actor} sees live tools and final shared reply`, observations)
  }
  pass('two requests serialize through one persistent child session', ordered.map((row: any) => ({ id: row.id, child: row.childSessionId, model: row.model, state: row.state, startedAt: row.startedAt, elapsedMs: row.elapsedMs })))
  assert.ok(last.member.cwd.startsWith(runtime.processes.cloud.projectRoot + '/'))
  const check = await promisify(execFile)(process.execPath, ['check-game.mjs', 'score'], { cwd: last.member.cwd })
  assert.match(check.stdout, /GAME_CHECK_PASS score/)
  const play = await browser.newPage(); await play.setContent(last.files['index.html'])
  const behavior = await play.evaluate(() => { const game = (window as any).dshGame; const before = game.state(); game.input('score'); game.input('score'); return { before, after: game.state() } })
  assert.deepEqual(behavior, { before: { color: '#3b82f6', score: 0 }, after: { color: '#3b82f6', score: 2 } })
  assert.equal(JSON.parse(last.files['game.json']).pitch, 'BOB_SCORE_DONE')
  pass('real project changes pass immutable Node check and Chromium execution', behavior)
  const retry = await request('Alice', 'discussion', { ...alicePayload, author: { id: 'Bob', displayName: 'Bob' } }); assert.equal(retry.status, 200)
  last = await snapshot(); assert.equal(last.dispatches.length, 2); assert.equal(last.executions.length, 2)
  const messages = await (await request('Alice', 'messages')).json()
  assert.deepEqual(messages.map((message: any) => message.author), ['Alice', 'Bob'])
  const local = await alice.evaluate(async () => { const p = (globalThis as any).__multiHostProbe; return p.scopes[0].api.state(p.sessionId) })
  assert.equal(local.value.bound.manifest.pitch, 'local original')
  pass('retry preserves authorship and does not repeat execution; local project unchanged', true)
  assert.deepEqual(errors, [])
  await writeFile(join(dir, 'lib/agent-results.json'), JSON.stringify({ results, errors, provider: runtime.agentProvider, dispatches: last.dispatches, executionEdges: edges, executions: last.executions, checkHash: last.checkHash, toolEvents: last.toolEvents }, null, 2))
} catch (error) {
  const observations = await Promise.all((await browser.pages()).map((page: any) => page.evaluate(() => (globalThis as any).probeObservations).catch(() => null)))
  await writeFile(join(dir, 'lib/agent-failure.json'), JSON.stringify({ results, errors, snapshot: last, observations, error: String(error) }, null, 2))
  throw error
} finally { await browser.close() }
