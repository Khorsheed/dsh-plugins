import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Browser, Page } from 'playwright'
import { connectInfo } from '../src/connect.ts'

declare global {
  interface Window { __roomOldStyle?: HTMLStyleElement | null }
}

const harness = process.env.DSH_HARNESS
const currentRoomRuntime = harness !== undefined && existsSync(join(harness, 'packages/session/session-store/package.json'))
const loginProvider = harness !== undefined && existsSync(join(harness, 'packages/client/connection/src/authentication.ts'))
const resources: { scaffold?: { close(): Promise<void> }; browser?: Browser } = {}
afterEach(async () => {
  await resources.browser?.close()
  await resources.scaffold?.close()
  resources.browser = undefined
  resources.scaffold = undefined
}, 60_000)

describe.skipIf(harness === undefined)('mobile real-composition acceptance', () => {
  it('reads connection information through the full official HTTP authentication composition', async () => {
    const { launchWebScaffold } = await import(pathToFileURL(join(harness!, 'apps/web/tests/scaffold.ts')).href) as {
      launchWebScaffold(options: object): Promise<{ authenticatedUrl: string; baseUrl: string; ctx: import('@deepseek-ai/cordis').Context; close(): Promise<void> }>
    }
    const previousOrigin = process.env.DSH_MOBILE_PUBLIC_ORIGIN
    let scaffold: { authenticatedUrl: string; baseUrl: string; ctx: import('@deepseek-ai/cordis').Context; close(): Promise<void> } | undefined
    try {
      process.env.DSH_MOBILE_PUBLIC_ORIGIN = 'https://dsh.localhost'
      scaffold = await launchWebScaffold({ remoteAuthority: 'dsh.localhost', profile: { packages: [{ dir: process.cwd(), enabled: true }] } })
      resources.scaffold = scaffold
      expect(connectInfo(scaffold.ctx.connection, 'https://dsh.localhost')).toEqual({ state: 'ready', origin: 'https://dsh.localhost' })
      const originalFetch = globalThis.fetch
      vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
        const url = typeof args[0] === 'string' ? args[0] : args[0] instanceof URL ? args[0].href : args[0].url
        return url === 'https://dsh.localhost/' ? new Response(null, { status: 401 }) : originalFetch(...args)
      })
      const carrier = scaffold.ctx.connection.createSharedFetchHandler('/api')
      const direct = await carrier.fetch(new Request(`${scaffold.baseUrl}/api/mobile/connect`), scaffold.ctx.connection.browserPeer)
      expect(direct.status).toBe(200)
      expect(await direct.json()).toEqual({ state: 'ready', origin: 'https://dsh.localhost' })
      const exchanged = await fetch(scaffold.authenticatedUrl, { redirect: 'manual' })
      expect(exchanged.status).toBe(303)
      const cookie = exchanged.headers.getSetCookie()[0]?.split(';', 1)[0]
      expect(cookie).toBeDefined()
      const response = await fetch(`${scaffold.baseUrl}/api/mobile/connect`, { headers: { cookie: cookie! } })
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ state: 'ready', origin: 'https://dsh.localhost' })
      const generated = await fetch(`${scaffold.baseUrl}/api/mobile/connect`, { method: 'POST',
        headers: { cookie: cookie!, 'content-type': 'application/json', origin: new URL(scaffold.baseUrl).origin }, body: '{}' })
      if (!loginProvider) {
        expect(generated.status).toBe(503)
        return
      }
      expect(generated.status).toBe(200)
      const body = await generated.json() as { origin: string; loginUrl: string }
      expect(body.origin).toBe('https://dsh.localhost')
      const login = new URL(body.loginUrl)
      expect(login.origin).toBe('https://dsh.localhost')
      expect(login.pathname).toBe('/')
      expect(login.searchParams.get('token')).toBeTruthy()
      expect([...login.searchParams]).toHaveLength(1)
    } finally {
      vi.unstubAllGlobals()
      if (previousOrigin === undefined) delete process.env.DSH_MOBILE_PUBLIC_ORIGIN
      else process.env.DSH_MOBILE_PUBLIC_ORIGIN = previousOrigin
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
