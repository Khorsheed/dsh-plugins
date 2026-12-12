import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { afterEach, describe, expect, it } from 'vitest'
import type { Browser, Page } from 'playwright'

const harness = process.env.DSH_HARNESS
const resources: { scaffold?: { close(): Promise<void> }; browser?: Browser } = {}
afterEach(async () => {
  await resources.browser?.close()
  await resources.scaffold?.close()
  resources.browser = undefined
  resources.scaffold = undefined
})

interface NotificationInventory {
  readonly entries: readonly {
    readonly moduleName: string
    readonly enabled: boolean
    readonly fiberPhase: string | null
    readonly meta?: { readonly title?: string | { readonly en: string } }
  }[]
}

describe.skipIf(harness === undefined)('account notifications on the plain Web client', () => {
  it('keeps the signed-out sign-in entry and notifications active with complete client metadata', async () => {
    const { launchWebScaffold } = await import(pathToFileURL(join(harness!, 'apps/web/tests/scaffold.ts')).href) as {
      launchWebScaffold(options: object): Promise<{
        ctx: { pluginInventory: { list(): Promise<NotificationInventory> } }
        authenticatedUrl: string
        workspaceCwd: string
        close(): Promise<void>
      }>
    }
    const { chromium } = createRequire(pathToFileURL(join(harness!, 'apps/web/tests/scaffold.ts')))('playwright') as typeof import('playwright')
    const { newEnglishPage, connectFreshWorkspace, openSettings } = await import(pathToFileURL(join(harness!, 'apps/web/tests/support.ts')).href) as {
      newEnglishPage(browser: Browser): Promise<Page>
      connectFreshWorkspace(page: Page, root: string): Promise<void>
      openSettings(page: Page, locale: 'en' | 'zh' | 'ja'): Promise<void>
    }
    const scaffold = await launchWebScaffold({ profile: { packages: [] } })
    resources.scaffold = scaffold
    resources.browser = await chromium.launch()
    const page = await newEnglishPage(resources.browser)
    const errors: string[] = []
    page.on('pageerror', error => { errors.push(error.message) })
    await page.goto(scaffold.authenticatedUrl)
    await connectFreshWorkspace(page, scaffold.workspaceCwd)
    await page.getByRole('button', { name: 'Account menu', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Sign in', exact: true }).waitFor()
    await page.keyboard.press('Escape')

    await openSettings(page, 'en')
    const dialog = page.getByRole('dialog', { name: 'Settings', exact: true })
    expect(await dialog.getByRole('button', { name: 'Account', exact: true }).count()).toBe(0)
    const { version } = createRequire(pathToFileURL(join(harness!, 'package.json')))('./package.json') as { version: string }
    await dialog.getByRole('button', { name: 'General', exact: true }).click()
    const currentVersion = dialog.getByText(`Current version: ${version}`, { exact: true })
    await currentVersion.scrollIntoViewIfNeeded()
    await currentVersion.waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('navigation', { name: 'Global panels' }).getByRole('button', { name: 'Plugins', exact: true }).click()
    const plugins = page.locator('[data-plugin-panel]')
    await plugins.locator('[data-plugin-scope="global"] [data-plugin-package]').first().waitFor()
    const { entries } = await scaffold.ctx.pluginInventory.list()
    expect(entries.find(entry => entry.moduleName === '@deepseek-ai/dsh-client-ui-account-notifications')).toMatchObject({
      enabled: true,
      fiberPhase: 'active',
      meta: { title: { en: 'Account notifications' } },
    })
    expect(await page.getByText(/waiting for activation/).count()).toBe(0)
    expect(errors).toEqual([])
  }, 90_000)
})
