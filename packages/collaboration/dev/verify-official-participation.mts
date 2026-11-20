/** Real official owner, tunnel and viewer; loopback fixture identities only. */
import assert from 'node:assert/strict'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createRequire } from 'node:module'
import { SessionInvitations, currentRoomScope } from '../src/client/invitations.ts'
await mkdir(new URL('./lib/', import.meta.url), { recursive: true })
const require = createRequire(new URL('../../game/package.json', import.meta.url))
const runtime = JSON.parse(await readFile(new URL('../../room/dev/multi-host-probe/lib/official-runtime.json', import.meta.url), 'utf8'))
const host = runtime.processes.cloud
const fixture = JSON.parse(await readFile(host.home + '/official-fixture.json', 'utf8'))
const sid = fixture.sessionId
const browser = await require('puppeteer-core').launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
const owner = await browser.newPage()
await owner.setViewport({ width: 1440, height: 1100 })
const revokeOnly = process.argv.includes('--revoke-only')
await owner.evaluateOnNewDocument('globalThis.__name = (value) => value')
const rpc = (page: any, method: string, args: object) => page.evaluate(async ({ method, args }: any) => {
  const envelope = { type: 'client-request', rpcId: crypto.randomUUID(), method, payload: { args } }
  const transport = (globalThis as any).__DSH_TRANSPORT__
  const response = await (transport?.fetch ?? fetch)('/api/' + method, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(envelope) })
  return (await response.json()).result
}, { method, args })
const remote: any = new Proxy({}, { get: (_, method: string) => (request?: object) => rpc(owner, `liveshareShares/${method}`, request ? { request } : {}) })
const ctx = { get: (name: string) => name === 'remote.room' ? new Proxy({}, { get: (_, method: string) => (request: object) => rpc(owner, `room/${method}`, { request }) }) : { memberOf: (sessionId: string) => rpc(owner, 'localAgentGateway/memberOf', { childSessionId: sessionId }) } }
const invitations = new SessionInvitations(remote, sid, () => currentRoomScope(ctx, sid))
const read = () => owner.evaluate(async () => (await fetch('/multi-host-probe/agent-state')).json())
const results: string[] = []
const pass = (label: string) => { results.push(label); console.log('PASS', label) }
try {
  await owner.goto(host.url, { waitUntil: 'domcontentloaded' })
  await owner.waitForSelector('[data-slot="sidebar.session.action"]')
  assert.equal((await remote.setRelay({ relayUrl: runtime.relay })).ok, true)
  if (!(await currentRoomScope(ctx, sid)).children.length) {
    const seeded = await rpc(owner, 'room/postMessage', { request: { sessionId: sid, requestId: 'official-owner-ready', text: '@Builder Do not change files. Reply READY_FOR_COLLABORATION.' } })
    assert.equal(seeded.value?.ok, true, JSON.stringify(seeded))
    for (let i = 0; i < 120; i++) { const state = await read(); if (state.executions?.some((e: any) => e.state === 'done')) break; await new Promise(r => setTimeout(r, 1000)) }
  }
  assert.ok((await currentRoomScope(ctx, sid)).children.length)
  const links: any = {}
  for (const actor of ['alice', 'bob']) {
    const old = (await invitations.read()).shares.find(s => s.access?.shareAllowedSubjectIds.includes(`fixture:local:${actor}`))
    if (old) await invitations.syncMembers(old.shareId)
    links[actor] = old?.link ?? await invitations.invite(`fixture:local:${actor}`, '多人协作验收', 10080)
  }
  await writeFile(new URL('./lib/official-invitations.json', import.meta.url), JSON.stringify({ links, sessionId: sid }), { mode: 0o600 })
  pass('official create/addSessions/setCapabilities over a real registered owner tunnel')
  const pages: any = {}
  for (const actor of ['alice', 'bob']) {
    const page = await (await browser.createBrowserContext()).newPage()
    await page.evaluateOnNewDocument('globalThis.__name = (value) => value')
    page.on('pageerror', (error: Error) => console.log('PAGE_ERROR', actor, error.message.slice(0,300)))
    await page.setViewport({ width: 1440, height: 1100 })
    await page.goto(links[actor], { waitUntil: 'domcontentloaded' })
    await page.click(`button[value="${actor}"]`)
    await page.waitForSelector('textarea', { visible: true, timeout: 60000 }).catch(async (e: Error) => { console.log('VIEWER_BODY', (await page.evaluate(() => document.body.innerText)).slice(0,3000)); throw e })
    await page.waitForFunction(() => !document.body.innerText.includes('正在连接分享…'))
    assert.equal(await page.$('[data-collaboration-manager]'), null)
    assert.equal(await page.$('[aria-label="管理协作者"]'), null)
    assert.equal(await page.evaluate(() => document.body.innerText.includes('配置开发机（插件）')), false)
    pages[actor] = page
  }
  pass('Alice and Bob open the official native viewer in independent browser contexts')
  const before = await read(), originalHash = before.checkHash, baseline = before.executions.length
  for (const [method, args] of [
    ['room/postMessage', { request: { sessionId: '22222222-2222-4222-8222-222222222222', requestId: 'foreign-denied', text: '@Builder MUST_NOT_EXECUTE' } }],
    ['localAgentGateway/memberOf', { childSessionId: '22222222-2222-4222-8222-222222222222' }],
    ['game/projectCards', {}],
    ['game/workingFile', { request: { projectId: fixture.projectId, path: 'index.html' } }],
  ] as const) assert.equal((await rpc(pages.alice, method, args)).ok, false, method)
  const outsider = await (await browser.createBrowserContext()).newPage()
  const wrong = new URL(links.alice); wrong.hostname = 'outsider.localhost'
  assert.equal((await outsider.goto(wrong.href)).status(), 403)
  pass('official policy refuses unrelated Sessions and project-only APIs; Relay fixture refuses an uninvited identity')
  const send = async (page: any, text: string, method = 'room/postMessage') => {
    await page.type('textarea', text)
    const [response] = await Promise.all([
      page.waitForResponse((r: any) => {
        try { const body = JSON.parse(r.request().postData()); return body.op === 'call' && body.body.method === method } catch { return false }
      }, { timeout: 60000 }), page.click('button[aria-label="发送"]'),
    ])
    const envelope = JSON.parse(response.request().postData()).body
    const answer = await response.json()
    assert.equal(answer.result?.ok, true, JSON.stringify(answer))
    assert.equal(answer.result?.value?.ok, true, JSON.stringify(answer))
    return envelope.payload.args
  }
  let last: any = await read()
  if (!revokeOnly) {
  const first = await send(pages.alice, '@Builder In the game project, change the player color in index.html to #3b82f6. Keep score initially 0. Set game.json pitch to ALICE_COLOR_DONE. Do not edit tests. Run node check-game.mjs color. Finish with ALICE_DONE and the actual check result.')
  await send(pages.bob, '@Builder Continue the SAME project after Alice: preserve #3b82f6, make window.dshGame.input("score") increase score by 1, initially 0. Set game.json pitch to BOB_SCORE_DONE. Do not edit tests. Run node check-game.mjs score. Finish with BOB_DONE and the actual check result.')
  await pages.bob.reload({ waitUntil: 'domcontentloaded' })
  const deadline = Date.now() + 600000
  let previous = ''
  while (Date.now() < deadline) {
    last = await read()
    const pending = last.executions.slice(baseline), progress = JSON.stringify(pending.map((e: any) => e.state))
    if (progress !== previous) { console.log('PROGRESS', progress); previous = progress }
    assert.ok(!pending.some((e: any) => ['failed', 'cancelled', 'uncertain'].includes(e.state)), progress)
    if (pending.length === 2 && pending.every((e: any) => e.state === 'done')) break
    await new Promise(r => setTimeout(r, 1000))
  }
  assert.equal(last.executions.length, baseline + 2)
  assert.ok(last.executions.slice(baseline).every((e: any) => e.state === 'done'))
  assert.deepEqual(last.childAuthors.slice(before.childAuthors.length).map((s: any) => s.principal?.actor?.subjectId), ['alice', 'bob'])
  assert.deepEqual(last.authors.slice(before.authors.length).map((s: any) => s.principal?.actor?.subjectId), ['alice', 'bob'])
  for (const page of [pages.alice, pages.bob]) await page.waitForFunction(() => document.body.innerText.includes('BOB_DONE'), { timeout: 30000 })
  assert.equal((await rpc(pages.alice, 'room/postMessage', first)).value?.ok, true)
  assert.equal((await read()).executions.length, baseline + 2)
  pass('two native Room sends serialize on one real Kimi child, retain official authors, survive reload and deduplicate retry')
  assert.equal(last.checkHash, originalHash)
  assert.match((await promisify(execFile)(process.execPath, ['check-game.mjs', 'score'], { cwd: fixture.projectRoot })).stdout, /GAME_CHECK_PASS score/)
  const game = await browser.newPage(); await game.setContent(last.files['index.html'])
  assert.deepEqual(await game.evaluate(() => { const g = (window as any).dshGame; g.input('score'); g.input('score'); return g.state() }), { color: '#3b82f6', score: 2 })
  await game.close()
  pass('actual project files pass the unchanged Node check and Chromium gameplay')
  }
  const child = last.childSessionId
  for (const page of [pages.alice, pages.bob]) {
    await page.click('button[aria-label="查看成员会话"]')
    await page.waitForSelector('textarea[placeholder="给成员发消息，继续同一会话…"]', { timeout: 30000 })
  }
  if (!revokeOnly) {
  const direct = await send(pages.alice, 'Do not change files. Read game.json and reply DIRECT_MEMBER_REPLY plus its pitch. Continue this same session.', 'localAgentGateway/promptMember')
  await pages.bob.waitForFunction(() => (document.body.innerText.match(/DIRECT_MEMBER_REPLY/g)?.length ?? 0) >= 2 && document.body.innerText.includes('BOB_SCORE_DONE'), { timeout: 180000 })
  pass('native child composer continues the same member and Bob receives the real reply')
  // Wait for completion before testing a queued revocation.
  for (let i = 0; i < 180; i++) { const inbox = (await rpc(pages.bob, 'localAgentGateway/memberInbox', { childSessionId: child })).value; if (!inbox.messages.some((m: any) => ['queued', 'running', 'starting'].includes(m.status))) { assert.equal(inbox.messages.find((m: any) => m.key === direct.requestId)?.status, 'done'); break }; await new Promise(r => setTimeout(r, 1000)) }
  }
  const queueBefore = await read(), key = 'official-revoke-' + Date.now()
  assert.equal((await rpc(pages.alice, 'localAgentGateway/controlMemberInbox', { childSessionId: child, action: 'pause' })).value?.ok, true)
  assert.equal((await rpc(pages.alice, 'localAgentGateway/promptMember', { childSessionId: child, requestId: key, text: 'Do not change files. Reply REVOKED_INPUT_MUST_NOT_EXECUTE.' })).value?.ok, true)
  const aliceShare = (await invitations.read()).shares.find(s => s.access?.shareAllowedSubjectIds.includes('fixture:local:alice'))!
  await owner.reload({ waitUntil: 'domcontentloaded' })
  await owner.waitForSelector('[data-row-key^="workspace:"]')
  await owner.evaluate(() => {
    const row = [...document.querySelectorAll('[data-row-key^="workspace:"]')].find(r => r.textContent?.includes('多人协作验收')) as HTMLElement
    if (row?.getAttribute('aria-expanded') === 'false') row.click()
  })
  await owner.waitForSelector(`[data-row-key="session:${sid}"]`)
  await owner.click(`[data-row-key="session:${sid}"]`)
  await owner.waitForSelector('::-p-text(成员)', { visible: true }); await owner.click('::-p-text(成员)')
  await owner.waitForSelector('summary::-p-text(更多操作)'); await owner.click('summary::-p-text(更多操作)')
  await owner.click('button::-p-text(官方 Liveshare 分享)')
  await owner.waitForSelector(`[data-share-id="${aliceShare.shareId}"]`)
  await owner.evaluate((id: string) => {
    const row = document.querySelector(`[data-share-id="${id}"]`)!
    const stop = [...row.querySelectorAll('button')].find(b => b.textContent?.includes('停止'))!
    stop.click()
  }, aliceShare.shareId)
  await owner.waitForFunction((id: string) => !document.querySelector(`[data-share-id="${id}"]`), {}, aliceShare.shareId)
  assert.equal((await fetch(links.alice)).status, 410)
  assert.equal((await rpc(pages.bob, 'localAgentGateway/controlMemberInbox', { childSessionId: child, action: 'resume' })).value?.ok, true)
  let row: any
  for (let i = 0; i < 100; i++) { row = (await rpc(pages.bob, 'localAgentGateway/memberInbox', { childSessionId: child })).value.messages.find((m: any) => m.key === key); if (row.status === 'failed') break; await new Promise(r => setTimeout(r, 100)) }
  assert.equal(row.status, 'failed')
  const after = await read()
  assert.equal(after.childAuthors.length, queueBefore.childAuthors.length)
  assert.equal(after.toolEvents.length, queueBefore.toolEvents.length)
  assert.equal(after.files['index.html'], queueBefore.files['index.html'])
  assert.equal((await rpc(pages.bob, 'localAgentGateway/memberOf', { childSessionId: child })).ok, true)
  pass('owner UI stops Alice’s actual share: her queued input fails before Kimi, while Bob remains admitted')
  await pages.bob.reload({ waitUntil: 'domcontentloaded' })
  await pages.bob.waitForSelector('textarea')
  if (!(await pages.bob.$('textarea[placeholder="给成员发消息，继续同一会话…"]'))) {
    await pages.bob.waitForSelector('button[aria-label="查看成员会话"]')
    await pages.bob.click('button[aria-label="查看成员会话"]')
  }
  await pages.bob.waitForSelector('textarea[placeholder="给成员发消息，继续同一会话…"]')
  const bobInput = await send(pages.bob, 'Do not change files. Reply BOB_AFTER_REVOCATION to confirm this same conversation continues.', 'localAgentGateway/promptMember')
  let bobRow: any
  for (let i = 0; i < 180; i++) {
    bobRow = (await rpc(pages.bob, 'localAgentGateway/memberInbox', { childSessionId: child })).value.messages.find((m: any) => m.key === bobInput.requestId)
    if (['done', 'failed', 'cancelled'].includes(bobRow.status)) break
    await new Promise(r => setTimeout(r, 1000))
  }
  assert.equal(bobRow.status, 'done', JSON.stringify(bobRow))
  assert.equal((await read()).childAuthors.at(-1).principal?.actor?.subjectId, 'bob')
  await pages.bob.waitForFunction(() => (document.body.innerText.match(/BOB_AFTER_REVOCATION/g)?.length ?? 0) >= 2)
  pass('after revocation Bob reloads and sends another native member message; real Kimi completes it as Bob')

  links.alice = await invitations.invite('fixture:local:alice', '多人协作验收', 10080)
  await writeFile(new URL('./lib/official-invitations.json', import.meta.url), JSON.stringify({ links, sessionId: sid, childSessionId: child }), { mode: 0o600 })
  const previousEvidence = JSON.parse(await readFile(new URL('./lib/official-results.json', import.meta.url), 'utf8').catch(() => '{}'))
  const verified = revokeOnly && previousEvidence.childSessionId === child ? [...new Set([...(previousEvidence.results ?? []), ...results])] : results
  await writeFile(new URL('./lib/official-results.json', import.meta.url), JSON.stringify({ results: verified, lastRun: revokeOnly ? 'revocation follow-up' : 'full journey', provider: runtime.agentProvider, testIdentityOnly: true, childSessionId: child, projectCheck: 'GAME_CHECK_PASS score' }, null, 2))
  await pages.bob.screenshot({ path: new URL('./lib/official-bob.png', import.meta.url).pathname, fullPage: true })
  const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')
  const actorUrl = (actor: string) => { const url = new URL(links[actor]); url.hostname = actor + '.localhost'; return url.href }
  await writeFile(new URL('./lib/acceptance-content.html', import.meta.url), `<!doctype html><html lang="zh"><meta charset="utf-8"><title>多人协作验收入口</title>
  <style>body{font:17px/1.7 system-ui;max-width:900px;margin:48px auto;padding:0 24px;color:#20242b}a{color:#3266dc}li{margin:14px 0}code{background:#f2f4f7;padding:3px 6px}nav{display:flex;gap:24px;flex-wrap:wrap;padding:24px;background:#f2f4f7;border-radius:14px}</style>
  <h1>多人协作 · 本机验收</h1><p>官方宿主、原生 Room、真实 Kimi 执行。身份使用本机测试服务，尚未接公网 Relay 或真实账号登录。</p>
  <nav><a target="_blank" rel="noreferrer" href="${escape(host.url)}">宿主管理界面</a><a target="_blank" rel="noreferrer" href="${escape(actorUrl('alice'))}">作为 Alice 参与</a><a target="_blank" rel="noreferrer" href="${escape(actorUrl('bob'))}">作为 Bob 参与</a></nav>
  <ol><li>同时打开 Alice 和 Bob，看到同一个 Room 和既有记录。不同本地域名隔离身份，可在同一浏览器开两个标签页。</li>
  <li>在 Room 直接输入 <code>不要改文件，请介绍当前游戏颜色和计分规则。</code>（默认协调者为已配置凭据的 Kimi Builder）；另一页应看到消息和回复。也可点击回复下方的“查看成员会话”，直接续聊 Kimi。</li>
  <li>宿主管理界面 → 展开“多人协作验收”工作区 → 打开 cloud Room → 顶部“协作”。停止 Alice 的分享，Alice 刷新或继续发送应被拒绝，Bob 仍可参与。</li>
  <li>恢复邀请时填写 <code>fixture:local:alice</code>，创建后使用新链接并选择 Alice。停止之前的旧链接不会恢复。</li></ol>
  <p>历史中的 REVOKED_INPUT 失败记录是撤销测试的预期结果。范围：同一工作区的 Room 和成员会话。不同目录成员暂不能合并分享；游戏全局目录与项目面板接口尚未开放给参与者。Agent 已共同修改项目文件并通过实际运行检查。旧 4296／4297 和 3080 保留。</p>
  <p>身份是本机模拟；不要将本测试服务用于公网。参与者沿用目标 Kimi 的已有执行权限，工作目录不等于文件系统沙箱。</p></html>`, { mode: 0o600 })

} finally { await browser.close() }
