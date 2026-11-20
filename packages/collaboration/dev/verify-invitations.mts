/** Built plugin on a native owner page. Publication replies are explicit protocol fixtures, not Relay authentication. */
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
const require = createRequire(new URL('../../game/package.json', import.meta.url))
const root = new URL('../lib/development-4596/', import.meta.url)
const runtime = JSON.parse(await readFile(new URL('runtime.json', root), 'utf8'))
const browser = await require('puppeteer-core').launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
const page = await browser.newPage(), errors: string[] = [], results: string[] = []
await page.evaluateOnNewDocument('globalThis.__name = (value) => value')
page.on('pageerror', (error: Error) => errors.push(error.message))
const pass = (label: string) => { results.push(label); console.log('PASS', label) }
const click = (label: string, selector = '[data-collaboration-invitations]') => page.evaluate(({ label, selector }: any) => {
  const button = [...document.querySelector(selector)!.querySelectorAll('button')].find(node => node.textContent === label) as HTMLButtonElement | undefined
  if (!button || button.disabled) throw Error('Button unavailable: ' + label)
  button.click()
}, { label, selector })
const shares: any[] = [], calls: any[] = []
let sequence = 0, fixture = false, failCapabilities = false
const relay = 'https://relay.example.test'
await page.setRequestInterception(true)
page.on('request', async (request: any) => {
  const path = new URL(request.url()).pathname
  if (!fixture || !path.startsWith('/api/liveshareShares/')) { await request.continue(); return }
  const body = JSON.parse(request.postData()), method = path.split('/').at(-1), input = body.payload?.args?.request
  calls.push({ method, input })
  let value: any, error: any
  if (method === 'relay') value = { effective: relay, override: relay }
  else if (method === 'identity') value = { state: 'verified', relay, subjectId: 'owner' }
  else if (method === 'list') value = { shares }
  else if (method === 'capabilities') value = { capabilities: [] }
  else if (method === 'create') {
    const shareId = `ui-${++sequence}`
    const access = { mode: input.accessMode, selected: [], shareAllowedSubjectIds: input.allowedSubjectIds,
      deploymentAllowedSubjectIds: [], broadenedByDeploymentSubjects: false, identityKeyAcl: true }
    const share = { shareId, sessionId: input.sessionId, sessionIds: [input.sessionId], sessionTitle: input.sessionTitle,
      link: `${relay}/?shareId=${shareId}`, createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + input.ttlMinutes * 60000).toISOString(),
      allowsFork: input.allowsFork, sessionMode: input.sessionMode, viewerPluginAccess: 'none', viewerPlugins: [], online: true, access }
    shares.push(share); value = { shareId, sessionId: share.sessionId, sessionIds: share.sessionIds, sessionMode: share.sessionMode, link: share.link, access }
  } else if (method === 'setCapabilities') {
    if (failCapabilities) error = { code: 'liveshareShares/owner-state-unavailable', message: 'fixture capability save failed', details: {} }
    else { const share = shares.find(row => row.shareId === input.shareId); Object.assign(share, input); value = { shareId: share.shareId, viewerPluginAccess: share.viewerPluginAccess, viewerPlugins: share.viewerPlugins } }
  } else if (method === 'stop') { const i = shares.findIndex(row => row.shareId === input.shareId); if (i >= 0) shares.splice(i, 1); value = { ok: true } }
  else error = { code: 'fixture/unsupported', message: 'Unexpected method', details: {} }
  await request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ type: 'server-response', rpcId: body.rpcId, result: error ? { ok: false, error } : { ok: true, value } }) })
})
try {
  await page.setViewport({ width: 1440, height: 1100, isMobile: true, hasTouch: true, deviceScaleFactor: 1 })
  await page.goto(runtime.url, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-slot="sidebar.session.action"] [aria-label="新建会话"]')
  await page.evaluate(async (path: string) => {
    const rpc = async (method: string, args: object) => {
      const response = await fetch('/api/' + method, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'client-request', rpcId: crypto.randomUUID(), method, payload: { args } }) })
      const result = (await response.json()).result
      if (!result.ok) throw Error(result.error.message)
      return result.value
    }
    const created = await rpc('workspace/create', { request: { path } })
    await rpc('workspace/rename', { request: { workspaceId: created.workspace.workspaceId, title: '协作验证' } })
    await rpc('session/create', { request: { workspaceId: created.workspace.workspaceId } })
  }, runtime.home + '/documents')
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-slot="sidebar.session.action"] [aria-label="新建会话"]')
  await page.click('[data-slot="sidebar.session.action"] [aria-label="新建会话"]')
  await page.waitForSelector('[data-conversation-session]')
  // The native header is hidden on the blank Hero. Use a real accepted input,
  // which may fail without a model credential; do not append synthetic turns.
  await page.evaluate(async () => {
    const sessionId = document.querySelector('[data-conversation-session]')!.getAttribute('data-conversation-session')
    const response = await fetch('/api/session/prompt', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'client-request', rpcId: crypto.randomUUID(), method: 'session/prompt', payload: { args: { request: { sessionId, requestId: crypto.randomUUID(), mode: 'queue', content: [{ type: 'text', text: 'Invitation UI verification only. Do not use tools or modify files.' }] } } } }) })
    const result = (await response.json()).result
    if (!result.ok) throw Error(result.error.message)
  })
  await page.waitForSelector('::-p-text(成员)', { visible: true }); await page.click('::-p-text(成员)')
  await page.waitForSelector('summary::-p-text(更多操作)'); await page.click('summary::-p-text(更多操作)')
  await page.click('button::-p-text(官方 Liveshare 分享)')
  await page.waitForFunction(() => document.body.innerText.includes('尚未配置分享服务'))
  assert.equal(await page.$eval('input[aria-label="协作者身份标识"]', (node: HTMLInputElement) => node.disabled), true)
  pass('native optional Liveshare service mounts the collaboration action; missing Relay disables publication honestly')
  fixture = true
  await click('刷新')
  await page.waitForFunction(() => !(document.querySelector('input[aria-label="协作者身份标识"]') as HTMLInputElement).disabled)
  for (const name of ['alice', 'bob']) {
    await page.type('[aria-label="协作者身份标识"]', `provider:team:${name}`)
    await click('创建参与邀请')
    await page.waitForFunction((name: string) => [...document.querySelectorAll('[data-share-id]')].some(row => row.textContent?.includes(`provider:team:${name}`)), {}, name)
  }
  assert.equal(shares.length, 2)
  assert.ok(calls.filter(call => call.method === 'create').every(call => call.input.accessMode === 'selected' && call.input.allowsFork === false && call.input.sessionMode === 'write'))
  assert.ok(calls.filter(call => call.method === 'setCapabilities').every(call => call.input.viewerPluginAccess === 'custom' && call.input.viewerPlugins.length === 0))
  pass('native Remote codecs accept per-recipient create/configure/list; ordinary Session receives no Room or global plugin grant')
  await page.click('[aria-label="关闭协作者管理"]')
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector('::-p-text(成员)', { visible: true }); await page.click('::-p-text(成员)')
  await page.waitForSelector('summary::-p-text(更多操作)'); await page.click('summary::-p-text(更多操作)')
  await page.click('button::-p-text(官方 Liveshare 分享)')
  await page.waitForSelector('[data-share-id="ui-2"]')
  await click('停止此分享', '[data-share-id="ui-1"]')
  await page.waitForFunction(() => !document.querySelector('[data-share-id="ui-1"]'))
  assert.equal(shares.length, 1); assert.equal(shares[0].shareId, 'ui-2')
  pass('refresh restores official share records; stopping Alice leaves Bob present')
  failCapabilities = true
  await page.type('[aria-label="协作者身份标识"]', 'provider:team:charlie'); await click('创建参与邀请')
  await page.waitForFunction(() => document.body.innerText.includes('fixture capability save failed'))
  assert.equal(shares.length, 1)
  assert.ok(calls.some(call => call.method === 'stop' && call.input.shareId === 'ui-3'))
  pass('failed capability configuration stops the partial share and shows the failure')
  for (const dark of [false, true]) {
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }])
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 1 })
    const overflow = await page.$eval('dialog[aria-label="协作者"]', (element: HTMLElement) => element.scrollWidth > element.clientWidth + 1)
    assert.equal(overflow, false)
    await page.screenshot({ path: new URL(dark ? 'invitations-dark.png' : 'invitations-light.png', root).pathname })
  }
  pass('built invitation dialog fits a 390px touch viewport in light and dark themes')
  assert.deepEqual(errors, [])
  await writeFile(new URL('invitation-results.json', root), JSON.stringify({ results, errors, publication: 'protocol-fixture-only' }, null, 2))
} catch (error) {
  await writeFile(new URL('invitation-failure.json', root), JSON.stringify({ error: String(error), errors, results, body: await page.evaluate(() => document.body.innerText) }, null, 2))
  throw error
} finally { await browser.close() }
