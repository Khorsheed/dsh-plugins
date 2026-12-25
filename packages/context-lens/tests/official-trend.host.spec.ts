import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { afterEach, describe, expect, it } from 'vitest'
import type { Browser } from 'playwright'
import type { SessionTrend } from '../src/types.ts'
import { Context } from '@deepseek-ai/cordis'
import { apply } from '../src/index.ts'

const harness = process.env.DSH_HARNESS
const resources: { scaffold?: { close(): Promise<void> }; browser?: Browser; installation?: { close(): void } } = {}
afterEach(async () => {
  await resources.browser?.close()
  await resources.scaffold?.close()
  resources.installation?.close()
  resources.browser = undefined
  resources.scaffold = undefined
  resources.installation = undefined
})

describe('session trend composition', () => {
  it('exposes the core and its Remote', async () => {
    const ctx = new Context()
    try {
      apply(ctx)
      await expect.poll(() => ctx.get('requestInspector')).toBeDefined()
      await expect.poll(() => ctx.get('requestInspectorRemote')).toBeDefined()
    } finally {
      await ctx.fiber.dispose()
    }
  })
})

describe.skipIf(harness === undefined)('session trend in the real composition', () => {
  it('keeps the request bars visible and adds whole-log totals', async () => {
    const { launchWebScaffold } = await import(pathToFileURL(join(harness!, 'apps/web/tests/scaffold.ts')).href) as {
      launchWebScaffold(options: object): Promise<{
        authenticatedUrl: string
        workspaceCwd: string
        harnessHome: string
        whenTurnSettled(): Promise<string>
        hostFetch(path: string, init: RequestInit): Promise<Response>
        close(): Promise<void>
      }>
    }
    const { chromium } = createRequire(pathToFileURL(join(harness!, 'apps/web/tests/scaffold.ts')))('playwright') as typeof import('playwright')
    const { newEnglishPage, connectFreshWorkspace } = await import(pathToFileURL(join(harness!, 'apps/web/tests/support.ts')).href) as {
      newEnglishPage(browser: Browser): Promise<import('playwright').Page>
      connectFreshWorkspace(page: import('playwright').Page, root: string): Promise<void>
    }
    const packageDir = fileURLToPath(new URL('..', import.meta.url))
    const verifiedHost = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8')) as { dsh: { compat: { verifiedHost: string } } }
    const hostVersion = JSON.parse(readFileSync(join(harness!, 'packages/core/session/package.json'), 'utf8')) as { version: string }
    const directPackages = hostVersion.version === verifiedHost.dsh.compat.verifiedHost
      && readFileSync(join(harness!, 'apps/web/tests/scaffold.ts'), 'utf8').includes('packages: { dir: string; enabled?: boolean }[]')
    let legacy: { home: string; overlayPath: string; installAnchors: readonly string[] } | undefined
    if (!directPackages) {
      const { installPackagesForScaffold } = await import('../../build/scaffold-package-install.ts')
      resources.installation = installPackagesForScaffold(harness!, [packageDir])
      legacy = resources.installation
    }
    // Replay a completed turn so the per-message inspector action is mounted.
    // With no provider the scaffold ends the turn with NO_ADAPTER.
    const replay = { replayFixture: join(harness!, 'snapshots/web/lifecycle-chrome/session.v3.jsonl'), compareReplaySession: false, paceMs: 5 }
    const scaffold = await launchWebScaffold(directPackages
      ? { ...replay, profile: { packages: [{ dir: packageDir, enabled: true }] } }
      : { ...replay, harnessHome: legacy?.home, extraOverlayPath: legacy?.overlayPath, extraInstallAnchors: legacy?.installAnchors })
    resources.scaffold = scaffold
    resources.browser = await chromium.launch()
    const page = await newEnglishPage(resources.browser)
    const errors: string[] = []
    page.on('pageerror', error => { errors.push(error.message) })
    await page.goto(scaffold.authenticatedUrl)
    await connectFreshWorkspace(page, scaffold.workspaceCwd)
    const settled = scaffold.whenTurnSettled()
    await page.locator('[data-composer-input]').fill('Trend fixture')
    await page.keyboard.press('Enter')
    const sessionId = await settled
    const response = await scaffold.hostFetch('/api/requestInspector/getSessionTrend', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'client-request', rpcId: 'trend-probe', method: 'requestInspector/getSessionTrend', payload: { args: { sessionId } } }),
    })
    expect(response.status).toBe(200)
    const answer = await response.json() as { result: { ok: true; value: SessionTrend } | { ok: false; error: unknown } }
    if (!answer.result.ok) throw new Error(JSON.stringify(answer.result.error))
    const trend = answer.result.value
    expect(trend.requests.length).toBeGreaterThan(0)
    if (trend.official?.session === undefined) expect(trend.official).toBeUndefined()
    else expect(trend.official.session.turns).toBeGreaterThan(0)

    await page.getByRole('button', { name: 'Request inspector', exact: true }).click()
    await page.getByRole('region', { name: 'Main conversation · Input trend', exact: true }).waitFor()
    expect(await page.locator('button[class*="trendTarget"]').count()).toBeGreaterThan(0)
    if (trend.official?.session === undefined) {
      await expect(page.getByRole('note').filter({ hasText: 'Whole log' })).toHaveCount(0)
    } else {
      await page.getByRole('note').filter({ hasText: 'Whole log' }).waitFor()
    }
    expect(errors).toEqual([])
  }, 90_000)
})
