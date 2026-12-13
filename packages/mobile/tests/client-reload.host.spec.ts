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
  it('uses the official handshake and browser-session authentication without a legacy login route', async () => {
    const { launchWebScaffold } = await import(pathToFileURL(join(harness!, 'apps/web/tests/scaffold.ts')).href) as {
      launchWebScaffold(options: object): Promise<{ authenticatedUrl: string; baseUrl: string; ctx: import('@deepseek-ai/cordis').Context; close(): Promise<void> }>
    }
    let scaffold: { authenticatedUrl: string; baseUrl: string; ctx: import('@deepseek-ai/cordis').Context; close(): Promise<void> } | undefined
    try {
      scaffold = await launchWebScaffold({ remoteAuthority: 'dsh.localhost', profile: { packages: [{ dir: process.cwd(), enabled: true }] } })
      resources.scaffold = scaffold
      const carrier = scaffold.ctx.connection.createSharedFetchHandler('/api')
      const retired = await carrier.fetch(new Request(`${scaffold.baseUrl}/api/mobile/connect`), scaffold.ctx.connection.browserPeer)
      expect(retired.status).toBe(404)
      const direct = await carrier.fetch(new Request(`${scaffold.baseUrl}/api/mobile/handshake`), scaffold.ctx.connection.browserPeer)
      expect(direct.status).toBe(200)
      expect(await direct.json()).toMatchObject({
        bridgeVersion: 1, devicePairing: true, authentication: 'official-browser-session',
        capabilities: expect.arrayContaining(['official-device-hub']),
      })
      const exchanged = await fetch(scaffold.authenticatedUrl, { redirect: 'manual' })
      expect(exchanged.status).toBe(303)
      const cookie = exchanged.headers.getSetCookie()[0]?.split(';', 1)[0]
      expect(cookie).toBeDefined()
      const response = await fetch(`${scaffold.baseUrl}/api/mobile/handshake`, { headers: { cookie: cookie! } })
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({ devicePairing: true, authentication: 'official-browser-session' })
    } finally {
      await scaffold?.close()
      resources.scaffold = undefined
    }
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
