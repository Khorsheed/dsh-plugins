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
 const page=await login('alice'); const options=await page.$$eval('[aria-label="切换开发机"] option',(es:Element[])=>es.map(e=>({id:(e as HTMLOptionElement).value,text:e.textContent})))
 await page.select('[aria-label="切换开发机"]',options.find((e:any)=>e.text==='共同开发机').id)
 await page.waitForFunction(()=>location.hostname.startsWith('machine-')&&!!document.querySelector('[aria-label="切换开发机"]'))
 await page.click('button[aria-label="设置"]'); await click(page,'模型'); await new Promise(r=>setTimeout(r,1500))
 await page.waitForSelector('input[type="password"]');await page.type('input[type="password"]','acceptance-placeholder-not-a-real-key');await click(page,'保存');await new Promise(r=>setTimeout(r,1500))
 await page.waitForFunction(()=>document.body.innerText.includes('已保存 DeepSeek'))
 assert.equal((await rpc(page,'credentials/describe',{refs:['DEEPSEEK_API_KEY']})).value.DEEPSEEK_API_KEY.configured,true)
 assert.equal((await rpc(page,'credentials/unset',{ref:'DEEPSEEK_API_KEY'})).ok,true)
 pass('native Models page saves the granted credential and the test removes its placeholder')
 await page.screenshot({path:new URL('settings-inspect.png',root).pathname})
 const entry=await page.$$eval('[aria-label="切换开发机"] option',(es:Element[])=>es.find(e=>e.textContent?.includes('本地宿主'))?.getAttribute('value'))

 await page.keyboard.press('Escape');await page.select('[aria-label="切换开发机"]',entry);await new Promise(r=>setTimeout(r,3000))
 assert.equal(new URL(page.url()).origin,runtime.processes.alice.origin);pass('returning from target settings restores the own entry')
 await writeFile(new URL('settings-results.json',root),JSON.stringify({results,errors}))
}finally{await browser.close()}
