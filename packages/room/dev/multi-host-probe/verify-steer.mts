import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'

const require = createRequire(new URL('../../../game/package.json', import.meta.url))
const runtime = JSON.parse(await readFile(new URL('./lib/participants-runtime.json', import.meta.url), 'utf8'))
const cloud = runtime.hosts.find((host: any) => host.id === 'cloud')
const actor = cloud.actors.find((entry: any) => entry.name === 'Alice')
const sid = '11111111-1111-4111-8111-111111111111'
const browser = await require('puppeteer-core').launch({
  executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: false,
})
const page = await browser.newPage()
const errors: string[] = []
page.on('pageerror', (error: Error) => errors.push(error.message))
await page.setViewport({ width: 1440, height: 1100 })
const click = async (label: string) => {
  await page.evaluate((name) => {
    const button = [...document.querySelectorAll('button')].find(entry => entry.getAttribute('aria-label') === name || entry.textContent?.includes(name))
    if (!(button instanceof HTMLButtonElement)) throw new Error(`Missing button: ${name}`)
    button.click()
  }, label)
}
const send = async (text: string) => {
  await page.type('textarea', text)
  await page.waitForSelector('button[aria-label="发送"]:not([disabled])')
  const [response] = await Promise.all([
    page.waitForResponse((entry: any) => new URL(entry.url()).pathname.endsWith('/api/room/postMessage') && entry.request().method() === 'POST'),
    page.click('button[aria-label="发送"]'),
  ])
  const receipt = await response.json()
  assert.equal(receipt.result?.value?.ok, true, JSON.stringify(receipt))
  console.log(`SEND accepted: ${text.slice(0, 24)}`)
}
const close = async () => { await browser.close() }
process.once('SIGINT', () => { void close() })
process.once('SIGTERM', () => { void close() })

try {
  await page.goto(`http://cloud-alice.localhost:${new URL(runtime.hosts[0].origin).port}/native-switch/cloud/?access=${actor.token}#session=${sid}`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('textarea', { visible: true })
  await page.waitForFunction(() => document.body.innerText.includes('Builder'))
  await page.evaluate(() => {
    const url = new URL(location.href)
    url.search = ''
    history.replaceState(null, '', url)
  })
  console.log('READY: full host Room in the visible browser')

  if (await page.$('[data-room-run-live]') === null) {
    await send('@Builder 请在隔离项目做一轮完整代码审查，不要修改文件：先阅读 AGENTS.md、index.html、check-game.mjs，再运行 node check-game.mjs color。然后分 8 个步骤检查游戏行为、边界条件与测试覆盖，每一步单独报告一小段进度，最后给出不少于 1200 字的中文报告；完成前不要提前结束。')
  } else console.log('REUSE: the existing live Codex execution')
  await page.waitForSelector('[data-room-run-live]', { timeout: 120_000 })
  await send('@Builder 先补失败测试，再改实现')
  await send('@Builder 这条用于验证删除')
  await page.waitForFunction(() => document.body.innerText.includes('2 条排队消息'))
  console.log('PASS: two pending messages use the collapsed host queue')

  await click('2 条排队消息')
  await page.click('button[aria-label="编辑排队消息"]')
  await page.click('textarea[aria-label="编辑排队消息"]')
  await page.keyboard.down(process.platform === 'darwin' ? 'Meta' : 'Control')
  await page.keyboard.press('A')
  await page.keyboard.up(process.platform === 'darwin' ? 'Meta' : 'Control')
  await page.type('textarea[aria-label="编辑排队消息"]', '@Builder 先补失败测试，再改实现（已编辑）')
  await page.click('button[aria-label="保存排队消息"]')
  await page.waitForFunction(() => document.body.innerText.includes('@Builder 先补失败测试，再改实现（已编辑）'))
  console.log('PASS: editing preserves the leading @Builder')

  await page.$$eval('button[aria-label="删除排队消息"]', (buttons) => {
    const button = buttons.at(-1)
    if (!(button instanceof HTMLButtonElement)) throw new Error('Remove button missing')
    button.click()
  })
  await page.waitForFunction(() => !(document.querySelector('[data-testid="room-queue-strip"]')?.textContent ?? '').includes('这条用于验证删除'))
  console.log('PASS: removing a queued message removes its row')

  if (runtime.agentProvider === 'kimi') {
    assert.equal(await page.$$eval('button[aria-label="插话发送"]', buttons => buttons.length > 0 && buttons.every(button => (button as HTMLButtonElement).disabled)), true)
    console.log('PASS: Kimi correctly remains queue-only; steering is disabled')
    console.log('QUEUE_UI_PASS')
    await new Promise(() => {})
  }
  await page.waitForFunction(() => [...document.querySelectorAll('button[aria-label="插话发送"]')].some(button => !(button as HTMLButtonElement).disabled), { timeout: 60_000 })
  await page.click('button[aria-label="插话发送"]')
  await page.waitForFunction(() => !(document.querySelector('[data-testid="room-queue-strip"]')?.textContent ?? '').includes('先补失败测试，再改实现（已编辑）'))
  await page.waitForFunction(() => !document.body.innerText.includes('吸收'))
  await page.screenshot({ path: new URL('./lib/queue-live-after-steer.png', import.meta.url).pathname, fullPage: true })
  assert.deepEqual(errors, [])
  console.log('PASS: live Codex steer leaves the queue immediately, with no absorption state')
  console.log('QUEUE_UI_PASS')
  await new Promise(() => {})
} catch (error) {
  await page.screenshot({ path: new URL('./lib/queue-live-failure.png', import.meta.url).pathname, fullPage: true }).catch(() => {})
  await close()
  throw error
}
