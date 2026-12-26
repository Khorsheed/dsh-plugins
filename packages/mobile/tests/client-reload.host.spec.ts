import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { afterEach, describe, expect, it } from 'vitest'
import type { Browser, Page } from 'playwright'

declare global {
  interface Window { __roomOldStyle?: HTMLStyleElement | null }
}

const harness = process.env.DSH_HARNESS
const currentRoomRuntime = harness !== undefined && existsSync(join(harness, 'packages/session/session-store/package.json'))
const resources: { scaffold?: { close(): Promise<void> }; browser?: Browser } = {}
afterEach(async () => {
  await resources.browser?.close()
  await resources.scaffold?.close()
  resources.browser = undefined
  resources.scaffold = undefined
}, 60_000)

describe.skipIf(harness === undefined)('mobile real-composition acceptance', () => {
  it('keeps standard authentication and scopes immutable startup scripts to opted-in shells', async () => {
    const { launchWebScaffold } = await import(pathToFileURL(join(harness!, 'apps/web/tests/scaffold.ts')).href) as {
      launchWebScaffold(options: object): Promise<{ authenticatedUrl: string; baseUrl: string; ctx: import('@deepseek-ai/cordis').Context; close(): Promise<void> }>
    }
    let scaffold: { authenticatedUrl: string; baseUrl: string; ctx: import('@deepseek-ai/cordis').Context; close(): Promise<void> } | undefined
    try {
      scaffold = await launchWebScaffold({ remoteAuthority: 'dsh.localhost', profile: { packages: [{ dir: process.cwd(), enabled: true }] } })
      resources.scaffold = scaffold
      const carrier = scaffold.ctx.connection.createSharedFetchHandler('/api')
      const exchanged = await fetch(scaffold.authenticatedUrl, { redirect: 'manual' })
      expect(exchanged.status).toBe(303)
      const cookie = exchanged.headers.getSetCookie()[0]?.split(';', 1)[0]
      expect(cookie).toBeDefined()
      for (const path of ['connect', 'handshake', 'directories', 'tunnel']) {
        const response = await carrier.fetch(new Request(`${scaffold.baseUrl}/api/mobile/${path}`), scaffold.ctx.connection.browserPeer)
        expect(response.status).toBe(404)
      }
      const desktop = await fetch(scaffold.baseUrl, { headers: { cookie: cookie! } })
      expect(desktop.status).toBe(200)
      expect(await desktop.text()).not.toContain('dsh-mobile-static/')
      const headers = { cookie: cookie!, 'user-agent': 'AppleWebKit DSHMobileCache/1' }
      const recent = new URL('/dsh-mobile/recent', scaffold.baseUrl)
      expect((await fetch(recent)).status).toBe(401)
      const initial = await fetch(recent, { headers })
      expect(initial.status).toBe(200)
      expect(initial.headers.get('cache-control')).toContain('no-store')
      expect(Array.isArray(await initial.json())).toBe(true)
      const page = await (await fetch(scaffold.baseUrl, { headers })).text()
      expect(page).not.toMatch(/<script src="[^"]*dsh-client-modules\/client\.js/)
      expect(page).toContain('window.__ModuleLoader__.load(')
      expect(page.indexOf('__dshMobileTakeRecent')).toBeGreaterThan(0)
      expect(page.indexOf('__dshMobileTakeRecent')).toBeLessThan(page.indexOf('dsh-mobile-static/'))
      const path = page.match(/dsh-mobile-static\/[0-9a-f]{64}\.js/)?.[0]
      expect(path).toBeDefined()
      const url = new URL(path!, scaffold.baseUrl)
      expect((await fetch(url)).status).toBe(401)
      const script = await fetch(url, { headers })
      expect(script.status).toBe(200)
      expect(script.headers.get('cache-control')).toContain('immutable')
      expect(await script.text()).toContain('__ModuleLoader__')
      expect((await fetch(scaffold.baseUrl, { headers: { cookie: cookie! } })).status).toBe(200)
    } finally {
      await scaffold?.close()
      resources.scaffold = undefined
    }
  }, 120_000)
  it('shows official pairing requests in mobile settings and admits only the approved browser', async () => {
    const tests = join(harness!, 'apps/web/tests')
    const { launchWebScaffold } = await import(pathToFileURL(join(tests, 'scaffold.ts')).href)
    const { chromium } = createRequire(pathToFileURL(join(tests, 'scaffold.ts')))('playwright') as typeof import('playwright')
    const scaffold = await launchWebScaffold({ profile: { packages: [{ dir: process.cwd(), enabled: true }] } })
    resources.scaffold = scaffold
    const browser = await chromium.launch()
    resources.browser = browser
    const owner = await browser.newPage({ userAgent: 'AppleWebKit DSHMobileCache/1', locale: 'zh-CN', hasTouch: true, viewport: { width: 390, height: 844 } })
    const errors: string[] = []
    owner.on('pageerror', error => { errors.push(error.message) })
    await owner.addInitScript(() => {
      window.__DSH_MOBILE_SHELL__ = { bridgeVersion: 1, capabilities: ['settings', 'pairingSettings'] }
      window.webkit = { messageHandlers: { dshMobile: { postMessage(value: unknown) {
        const message = value as { type: string; available?: boolean }
        if (message.type === 'pairingSettings') document.documentElement.toggleAttribute('data-can-pair', !!message.available)
      } } } }
    })
    const scripts: string[] = []
    owner.on('request', request => {
      if (request.resourceType() === 'script' || request.url().includes('/dsh-mobile-static/')) scripts.push(request.url())
    })
    await owner.goto(scaffold.authenticatedUrl)
    await owner.locator('html[data-can-pair]').waitFor({ timeout: 10_000 })
    expect(scripts.some(url => url.includes('dsh-mobile-static/'))).toBe(true)
    expect(scripts.filter(url => url.includes('plugins/??') && url.includes(','))).toEqual([])
    const stats = () => owner.evaluate(() => (window as unknown as {
      __dshMobileScriptStats: { hits: number; downloads: number; invalid: number }
    }).__dshMobileScriptStats)
    expect((await stats()).downloads).toBeGreaterThan(0)
    await owner.waitForFunction(async () => (await (await caches.open('dsh-mobile-scripts-v1')).keys()).length >=
      (window as unknown as { __dshMobileScriptStats: { downloads: number } }).__dshMobileScriptStats.downloads)
    scripts.length = 0
    await owner.reload()
    await owner.locator('html[data-can-pair]').waitFor({ timeout: 15_000 })
    expect((await stats()).hits).toBeGreaterThan(0)
    expect((await stats()).downloads).toBe(0)
    expect(scripts.filter(url => url.includes('/dsh-mobile-static/') || url.includes('plugins/??'))).toEqual([])
    expect(await owner.evaluate(() => window.dispatchEvent(new Event('dsh-mobile-pairing-settings', { cancelable: true })))).toBe(false)
    const dialog = owner.locator('dialog[data-mobile-remote][open]')
    const requests = dialog.getByRole('region', { name: '配对申请', exact: true })
    await requests.waitFor({ timeout: 8000 })
    const applicant = await browser.newPage({ locale: 'zh-CN' })
    expect((await applicant.goto(scaffold.baseUrl))?.status()).toBe(401)
    await applicant.locator('#auth-pair-request').click()
    await applicant.locator('#auth-pair-panel[data-state="waiting"]').waitFor()
    const code = await applicant.locator('#auth-pair-code').innerText()
    await requests.getByText(code, { exact: true }).waitFor()
    expect(await applicant.evaluate(() => '__DSH_BOOT__' in window)).toBe(false)
    await requests.getByRole('button', { name: '批准', exact: true }).click()
    await applicant.waitForFunction(() => '__DSH_BOOT__' in window)
    expect((await applicant.reload())?.status()).toBe(200)
    await dialog.getByRole('button', { name: '完成', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    expect(errors).toEqual([])
  }, 90_000)

  it('redeems a host-issued invitation on a touch device with mobile installed', async () => {
    const tests = join(harness!, 'apps/web/tests')
    const { launchWebScaffold } = await import(pathToFileURL(join(tests, 'scaffold.ts')).href)
    const { openSettings, connectFreshWorkspaceZh } = await import(pathToFileURL(join(tests, 'support.ts')).href)
    const { chromium } = createRequire(pathToFileURL(join(tests, 'scaffold.ts')))('playwright') as typeof import('playwright')
    const scaffold = await launchWebScaffold({
      remoteAuthority: 'qr-login.test',
      extraOverlayPath: join(tests, 'remote-connection-reachable.overlay.yml'),
      profile: { packages: [{ dir: process.cwd(), enabled: true }] },
    })
    resources.scaffold = scaffold
    const browser = await chromium.launch({ proxy: { server: 'http://127.0.0.1:9', bypass: '*' }, args: ['--host-resolver-rules=MAP qr-login.test 127.0.0.1'] })
    resources.browser = browser
    const owner = await browser.newPage({ locale: 'zh-CN' })
    await owner.goto(scaffold.authenticatedUrl)
    await connectFreshWorkspaceZh(owner, scaffold.workspaceCwd)
    await openSettings(owner, 'zh')
    await owner.getByRole('dialog', { name: '设置', exact: true }).getByRole('button', { name: '远程连接', exact: true }).click()
    const generated = owner.waitForResponse(response => new URL(response.url()).pathname === '/api/remoteConnection/create')
    await owner.getByRole('button', { name: '生成二维码', exact: true }).click()
    const ticket = (await (await generated).json()).result.value
    await owner.getByRole('img', { name: '一次性登录二维码' }).waitFor()
    expect(await owner.getByText('远程隧道', { exact: true }).count()).toBe(0)
    const phone = await browser.newPage({
      viewport: { width: 390, height: 844 }, hasTouch: true,
      userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
    })
    await phone.goto(ticket.url)
    await phone.locator('html[data-dsh-mobile] [data-mobile-toolbar]').waitFor({ state: 'attached' })
    expect(new URL(phone.url()).hash).toBe('')
    expect(new URL(phone.url()).searchParams.has('login')).toBe(false)
    const pane = phone.locator('[data-mobile-library-pane]')
    await pane.waitFor()
    for (const [width, height] of [[820, 1180], [1194, 834], [1366, 1024]] as const) {
      await phone.setViewportSize({ width, height })
      await expect.poll(() => phone.locator('[data-mobile-frame] > div:has(> [data-slot="main"], > div > [data-slot="main"])').first().evaluate(el => el.getBoundingClientRect().x)).toBeGreaterThan(250)
      const left = await pane.boundingBox()
      const chat = await phone.locator('[data-mobile-frame] > div:has(> [data-slot="main"], > div > [data-slot="main"])').first().boundingBox()
      expect(left!.x + left!.width).toBeLessThanOrEqual(chat!.x + 1)
      expect(chat!.width).toBeGreaterThan(400)
    }
    const entry = phone.locator('[data-mobile-panel-entry]')
    const strip = phone.locator('[data-mobile-panel-navigation]')
    const resize = strip.locator('[data-mobile-panel-resize]')
    const toolbar = phone.locator('[data-mobile-toolbar]')
    const dock = phone.locator('[data-sidebar-right-panel][data-sidebar-right-open]')
    await entry.click()
    await phone.locator('html[data-mobile-panel-docked] [data-mobile-panel-navigation]').waitFor()
    await pane.waitFor()
    expect(await phone.locator('[data-dockkit-strip]:visible, [data-sidebar-right-toggle]:visible').count()).toBe(0)
    expect(await strip.getByRole('tablist').count()).toBe(1)
    const bar = (await toolbar.boundingBox())!
    const tabs = (await strip.boundingBox())!
    expect(tabs.y).toBe(bar.y)
    expect(tabs.x).toBeCloseTo(bar.x + bar.width, 0)
    await expect.poll(async () => (await dock.boundingBox())?.y).toBe(tabs.y + tabs.height)
    await expect.poll(async () => (await dock.boundingBox())?.x).toBeCloseTo(tabs.x, 0)
    await resize.click()
    await phone.locator('html[data-mobile-panel-open] [data-mobile-panel-navigation]').waitFor()
    expect(await toolbar.isVisible()).toBe(false)
    await resize.click()
    await toolbar.waitFor()
    await phone.setViewportSize({ width: 1024, height: 768 })
    await pane.waitFor({ state: 'hidden' })
    expect(await strip.isVisible()).toBe(true)
    await phone.setViewportSize({ width: 820, height: 1180 })
    await phone.locator('html[data-mobile-panel-open] [data-mobile-panel-navigation]').waitFor()
    expect(await resize.count()).toBe(0)
    await strip.locator('button:has([data-mobile-icon="back"])').click()
    await toolbar.waitFor()
    await phone.setViewportSize({ width: 390, height: 844 })
    await phone.locator('[data-mobile-peek-close]').click()
    await pane.waitFor({ state: 'hidden' })
    const replay = await browser.newPage()
    await replay.goto(ticket.url)
    await replay.locator('#qr-notice').waitFor()
    expect(await replay.locator('html[data-dsh-mobile]').count()).toBe(0)
  }, 120_000)
  it.skipIf(!currentRoomRuntime)('replaces Room through the official watcher without duplicate or orphaned styles', async () => {
    const packageRoot = process.cwd()
    const { launchWebScaffold } = await import(pathToFileURL(join(harness!, 'apps/web/tests/scaffold.ts')).href) as {
      launchWebScaffold(options: object): Promise<{ authenticatedUrl: string; workspaceCwd: string; close(): Promise<void> }>
    }
    const { chromium } = createRequire(pathToFileURL(join(harness!, 'apps/web/tests/scaffold.ts')))('playwright') as typeof import('playwright')
    const { newEnglishPage, connectFreshWorkspace } = await import(pathToFileURL(join(harness!, 'apps/web/tests/support.ts')).href) as {
      newEnglishPage(browser: Browser): Promise<Page>
      connectFreshWorkspace(page: Page, root: string): Promise<void>
    }
    const scaffold = await launchWebScaffold({ profile: { packages: [
      { dir: packageRoot, enabled: true },
      { dir: join(packageRoot, '../room'), enabled: true },
    ] } })
    resources.scaffold = scaffold
    resources.browser = await chromium.launch()
    const page = await newEnglishPage(resources.browser)
    const errors: string[] = []
    page.on('pageerror', error => { errors.push(error.message) })
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await connectFreshWorkspace(page, scaffold.workspaceCwd)
    const selector = 'style[data-plugin="@khorsheed/dsh-room"]'
    await page.locator(selector).first().waitFor({ state: 'attached' })
    const readStyles = () => page.locator(selector).evaluateAll(nodes => nodes.map(node => ({
      path: node.getAttribute('data-path'), text: node.textContent,
    })))
    const before = await readStyles()
    expect(before.length).toBeGreaterThan(0)
    expect(before.every(style => style.path?.endsWith('.module.css'))).toBe(true)
    await page.evaluate((styleSelector) => {
      window.__roomOldStyle = document.querySelector(styleSelector)
    }, selector)
    const artifact = join(packageRoot, '../room/lib/client.js')
    const original = readFileSync(artifact)
    try {
      // Only the disposable build artifact changes; the original bytes return
      // before the scaffold closes, and the host publishes its real revision.
      appendFileSync(artifact, '\n/* browser HMR acceptance */\n')
      await page.waitForFunction(() => window.__roomOldStyle?.isConnected === false, undefined, { timeout: 30_000 })
      await page.locator(selector).first().waitFor({ state: 'attached' })
      expect(await readStyles()).toEqual(before)
      expect(errors).toEqual([])
    } finally {
      writeFileSync(artifact, original)
    }
  }, 120_000)
})
