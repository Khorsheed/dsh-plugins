/** End-to-end acceptance against isolated native hosts; credentials stay in ignored runtime files. */
import assert from 'node:assert/strict'
import { readFile, writeFile, realpath } from 'node:fs/promises'
import { createRequire } from 'node:module'
const require = createRequire(new URL('../../game/package.json', import.meta.url))
const root = new URL('../lib/product-acceptance/', import.meta.url)
const runtime = JSON.parse(await readFile(new URL('runtime.json', root), 'utf8'))
const browser = await require('puppeteer-core').launch({ executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
const errors: string[] = [], results: string[] = []
const pass = (label: string) => { results.push(label); console.log('PASS', label) }
const click = (page: any, label: string) => page.evaluate((label: string) => {
  const button = [...document.querySelectorAll('button,[role="tab"]')].find(n => n.textContent?.trim() === label) as HTMLElement
  if (!button) throw Error('Missing control: ' + label)
  button.click()
}, label)
try {
  for (const host of Object.values(runtime.processes) as any[]) assert.notEqual(await realpath(host.home+'/profiles/product/node_modules/@khorsheed/dsh-collaboration'),await realpath(new URL('../',import.meta.url)), 'collaboration must be installed from its tarball')
  const fixture=JSON.parse(await readFile(new URL('acceptance-fixture.json',root),'utf8')), pages:any[]=[]
  const guide=await browser.newPage(); await guide.goto(new URL('acceptance.html',root).href); await guide.waitForSelector('[data-entry="alice"]')
  for(const actor of ['alice','bob']) {
    await guide.bringToFront(); const href=await guide.$eval('[data-entry="'+actor+'"]',(a:Element)=>(a as HTMLAnchorElement).href); const page=await browser.newPage(); await page.goto(href,{waitUntil:'domcontentloaded'});pages.push(page)
    await page.evaluateOnNewDocument('globalThis.__name = value => value');await page.setViewport({width:1440,height:1000})
    page.on('pageerror',(e:Error)=>errors.push(e.message))
    await page.waitForSelector('[aria-label="切换开发机"]')
    const options=await page.$$eval('[aria-label="切换开发机"] option',(es:Element[])=>es.map(e=>({id:(e as HTMLOptionElement).value,text:e.textContent})))
    const destination=options.find((e:any)=>e.text==='共同开发机');assert.ok(destination)
    await page.select('[aria-label="切换开发机"]',destination.id)
    await page.waitForFunction(()=>location.hostname.startsWith('machine-')&&!!document.querySelector('[aria-label="切换开发机"]'))
    await page.waitForSelector(`[data-row-key="workspace:${fixture.workspaces[0].workspaceId}"]`)
    assert.equal(await page.$(`[data-row-key="workspace:${fixture.workspaces[2].workspaceId}"]`),null)
    await page.evaluate(()=>{document.querySelectorAll('[data-row-key^="workspace:"][aria-expanded="false"]').forEach(e=>(e as HTMLElement).click())})
    await page.waitForSelector(`[data-row-key="session:${fixture.room}"]`);await page.click(`[data-row-key="session:${fixture.room}"]`)
    await click(page,'成员');await page.waitForSelector('[data-person-key="acceptance:local:alice"]');await page.waitForSelector('[data-person-key="acceptance:local:bob"]')
    await page.waitForSelector('[data-member="Builder"]');await page.evaluate(()=>([...document.querySelectorAll('[data-member="Builder"] button')].find(b=>b.textContent?.includes('轨迹')) as HTMLElement).click())
    await page.waitForSelector('textarea[placeholder="给成员发消息，继续同一会话…"]')
    pass(actor+' opens the delivered private launcher, own entry and only the granted workspaces')
  }
  const tasks=process.env.COLLABORATION_SKIP_EDITS ? [] : [
    '请修改当前项目：将 game.json 的 color 改为 #3b82f6，并将 index.html 按钮的背景颜色改为 #3b82f6。保留 score 为 0，不修改其他文件。读取验证后简短回复“蓝色已准备好”。',
    '接着 Alice 的修改继续：保留蓝色 #3b82f6，将 game.json 的 score 改为 1，并将 index.html 的初始分数和初始显示改为 1，点击后继续递增。不要修改其他文件。读取验证后简短回复“计分已接上”。',
  ]
  for(const [i,text] of tasks.entries()){
    await pages[i].bringToFront();await pages[i].type('textarea[placeholder="给成员发消息，继续同一会话…"]',text);await pages[i].click('button[aria-label="发送"]')
    const deadline=Date.now()+180000;let ready=false
    while(Date.now()<deadline){try{const state=JSON.parse(await readFile(fixture.gameRoot+'/game.json','utf8'));if(state.color==='#3b82f6'&&state.score===i){ready=true;break}}catch{}await new Promise(r=>setTimeout(r,1000))}
    assert.ok(ready,'real target file was not updated')
    await pages[i].waitForFunction((marker:string)=>document.body.innerText.includes(marker),{timeout:180000},i?'计分已接上':'蓝色已准备好')
    await pages[i].waitForFunction(()=>!(document.querySelector('textarea[placeholder="给成员发消息，继续同一会话…"]') as HTMLTextAreaElement)?.disabled,{timeout:180000})
    pass((i?'Bob':'Alice')+' edits the same target game through the persistent member')
  }
  assert.ok((await readFile(fixture.gameRoot+'/index.html','utf8')).includes('#3b82f6'))
  for(const [i,actor] of ['alice','bob'].entries()){
    await pages[i].bringToFront();await pages[i].reload({waitUntil:'domcontentloaded'});await pages[i].waitForSelector('textarea[placeholder="给成员发消息，继续同一会话…"]')
    await pages[i].waitForSelector('[data-author-key="acceptance:local:'+actor+'"][data-side="self"]');await pages[i].waitForSelector('[data-author-key="acceptance:local:'+(['bob','alice'][i])+'"][data-side="other"]')
    await pages[i].screenshot({path:new URL('acceptance-'+actor+'.png',root).pathname})
    const entry=await pages[i].$$eval('[aria-label="切换开发机"] option',(es:Element[])=>es.find(e=>e.textContent?.includes('本地宿主'))?.getAttribute('value'))
    assert.ok(entry);await pages[i].select('[aria-label="切换开发机"]',entry)
    await pages[i].waitForFunction(()=>location.hostname==='127.0.0.1'&&!!document.querySelector('[aria-label="切换开发机"]'))
    assert.equal(await pages[i].$(`[data-row-key="workspace:${fixture.workspaces[0].workspaceId}"]`),null)
  }
  pass('refresh restores author layout and returning to each own entry restores local workspaces')
  assert.deepEqual(errors,[])
  await writeFile(new URL('delivery-results.json',root),JSON.stringify({results,errors,tarball:true,editsExecuted:!process.env.COLLABORATION_SKIP_EDITS}))
}finally{await browser.close()}
