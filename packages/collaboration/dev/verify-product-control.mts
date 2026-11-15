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
  const previous=JSON.parse(await readFile(new URL('room-results.json',root),'utf8')), child=previous.child
  const owner=await login('target'), pages:any[]=[]
  let state=(await rpc(owner,'collaborationMembers/state',{})).value
  const alice=state.members.find((m:any)=>m.account.subjectId==='alice'), bob=state.members.find((m:any)=>m.account.subjectId==='bob')
  for(const role of ['alice','bob']) {
    const page=await login(role); pages.push(page)
    const registry=await page.evaluate(async()=> (await(await fetch('/api/collaboration.registry',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({method:'state'})})).json()).value)
    await page.select('[aria-label="切换开发机"]',registry.machines.find((m:any)=>m.kind==='member').id)
    await page.waitForFunction(()=>location.hostname.startsWith('machine-')&&!!document.querySelector('[aria-label="切换开发机"]'))
  }
  assert.equal((await rpc(pages[0],'pluginManager/listBundles',{})).ok,true)
  assert.equal((await rpc(pages[1],'pluginManager/listBundles',{})).ok,false)
  assert.equal((await rpc(pages[1],'settings/describe',{})).ok,false)
  const grant={...alice.grant,permissions:[...new Set([...alice.grant.permissions,'sessions.write','settings.write','credentials.read','credentials.write'])],settings:['ui-theme'],credentials:['ACCEPTANCE_EXAMPLE']}
  assert.equal((await rpc(owner,'collaborationMembers/update',{request:{action:'put',revision:state.revision,account:alice.account,name:alice.name,expiresAt:null,grant}})).ok,true)
  await pages[0].reload({waitUntil:'domcontentloaded'}); await pages[0].waitForSelector('[aria-label="切换开发机"]')
  const settings=(await rpc(pages[0],'settings/describe',{})).value
  const theme=settings.namespaces.find((r:any)=>r.ns==='ui-theme')
  assert.ok(theme)
  assert.equal((await rpc(pages[0],'settings/update',{ns:'ui-theme',patch:{},expectedRevision:theme.revision})).ok,true)
  assert.equal((await rpc(pages[0],'settings/update',{ns:'permission',patch:{}})).ok,false)
  assert.equal((await rpc(pages[0],'credentials/set',{ref:'ACCEPTANCE_EXAMPLE',value:'local-acceptance-placeholder'})).ok,true)
  assert.equal((await rpc(pages[0],'credentials/describe',{refs:['ACCEPTANCE_EXAMPLE']})).ok,true)
  assert.equal((await rpc(pages[0],'credentials/set',{ref:'NOT_GRANTED',value:'must-not-be-written'})).ok,false)
  assert.equal((await rpc(pages[0],'credentials/unset',{ref:'ACCEPTANCE_EXAMPLE'})).ok,true)
  pass('native plugin visibility and exact settings/credential writes follow target grants')
  await pages[0].select('[aria-label="切换开发机"]','manage'); await pages[0].waitForSelector('[aria-label="管理开发机连接"][open]')
  await pages[0].click('[aria-label="关闭连接管理"]')
  await pages[1].select('[aria-label="切换开发机"]','manage'); await pages[1].waitForSelector('[aria-label="管理开发机连接"][open]')
  await pages[1].click('[aria-label="关闭连接管理"]')
  pass('entry management remains reachable without plugin inspection permission')
  for (const page of pages) {
    await page.evaluate(() => { document.querySelectorAll('[data-row-key^="workspace:"][aria-expanded="false"]').forEach(row=>(row as HTMLElement).click()) })
    await page.waitForSelector(`[data-row-key="session:${previous.sessionId}"]`); await page.click(`[data-row-key="session:${previous.sessionId}"]`)
    await click(page, '成员'); await page.waitForSelector('[data-member="Builder"]')
    await page.evaluate(() => ([...document.querySelectorAll('[data-member="Builder"] button')].find(b=>b.textContent?.includes('轨迹')) as HTMLElement).click())
    await page.waitForSelector('textarea[placeholder="给成员发消息，继续同一会话…"]')
  }
  const before=(await rpc(owner,'localAgentGateway/memberInbox',{childSessionId:child})).value
  for(const row of before.messages.filter((r:any)=>r.status==='queued')) await rpc(owner,'localAgentGateway/controlMemberInbox',{childSessionId:child,action:'cancel',requestId:row.id})
  assert.equal((await rpc(owner,'localAgentGateway/controlMemberInbox',{childSessionId:child,action:'pause'})).value.ok,true)
  const aKey=crypto.randomUUID(), bKey=crypto.randomUUID()
  assert.equal((await rpc(pages[0],'localAgentGateway/promptMember',{childSessionId:child,text:'只回复 REVOKED_INPUT_MUST_NOT_RUN，不调用工具。',requestId:aKey})).value.ok,true)
  assert.equal((await rpc(pages[1],'localAgentGateway/promptMember',{childSessionId:child,text:'只回复 BOB_STILL_ALLOWED，不调用工具。',requestId:bKey})).value.ok,true)
  state=(await rpc(owner,'collaborationMembers/state',{})).value
  const readonly={...grant,permissions:grant.permissions.filter((p:string)=>p!=='sessions.write')}
  assert.equal((await rpc(owner,'collaborationMembers/update',{request:{action:'put',revision:state.revision,account:alice.account,name:alice.name,expiresAt:null,grant:readonly}})).ok,true)
  const inbox=(await rpc(owner,'localAgentGateway/memberInbox',{childSessionId:child})).value
  assert.equal(inbox.messages.find((r:any)=>r.key===aKey).status,'cancelled')
  assert.equal(inbox.messages.find((r:any)=>r.key===bKey).status,'queued')
  assert.equal((await rpc(pages[0],'localAgentGateway/promptMember',{childSessionId:child,text:'DENIED',requestId:crypto.randomUUID()})).ok,false)
  assert.equal((await rpc(owner,'localAgentGateway/controlMemberInbox',{childSessionId:child,action:'resume'})).value.ok,true)
  const deadline=Date.now()+180000
  let done=false
  while(Date.now()<deadline) {const rows=(await rpc(owner,'localAgentGateway/memberInbox',{childSessionId:child})).value.messages; if(rows.find((r:any)=>r.key===bKey)?.status==='done'){done=true;break}; await new Promise(r=>setTimeout(r,1000))}
  assert.ok(done); pass('removing Alice write permission cancels her queued execution while Bob completes his own')
  state=(await rpc(owner,'collaborationMembers/state',{})).value
  assert.equal((await rpc(owner,'collaborationMembers/update',{request:{action:'put',revision:state.revision,account:alice.account,name:alice.name,expiresAt:null,grant}})).ok,true)
  await pages[0].reload({waitUntil:'domcontentloaded'}); await pages[0].waitForSelector('[aria-label="切换开发机"]')
  assert.equal((await rpc(pages[0],'session/state',{request:{sessionId:previous.sessionId}})).ok,true)
  await writeFile(new URL('control-results.json',root),JSON.stringify({results,errors}))
} finally { await browser.close() }
