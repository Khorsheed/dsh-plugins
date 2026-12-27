import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { afterEach, describe, expect, it } from 'vitest'

const harness = process.env.DSH_HARNESS
const importerAvailable = harness !== undefined && existsSync(join(harness, 'packages/experimental/deepseek-chat-import/package.json'))
const resources: { scaffold?: { close(): Promise<void> }; browser?: { close(): Promise<void> } } = {}
afterEach(async () => {
  await resources.browser?.close()
  await resources.scaffold?.close()
  resources.browser = undefined
  resources.scaffold = undefined
})

describe.skipIf(harness === undefined)('the reusable Workspace picker on a mobile client', () => {
  it.skipIf(!importerAvailable)('uses the mobile directory flow for the official Session importer and creates the chosen Workspace', async () => {
    const packageRoot = fileURLToPath(new URL('..', import.meta.url))
    const { launchWebScaffold } = await import(pathToFileURL(join(harness!, 'apps/web/tests/scaffold.ts')).href) as {
      launchWebScaffold(options: object): Promise<{
        authenticatedUrl: string
        workspaceCwd: string
        ctx: { workspaceRegistry: {
          list(): Array<{ path?: string, defaultEnvironmentId: string }>
          environments: { mainDirectory(id: string): string | undefined }
        } }
        close(): Promise<void>
      }>
    }
    const { chromium } = createRequire(pathToFileURL(join(harness!, 'apps/web/tests/scaffold.ts')))('playwright') as typeof import('playwright')
    const { connectFreshWorkspace } = await import(pathToFileURL(join(harness!, 'apps/web/tests/support.ts')).href) as {
      connectFreshWorkspace(page: import('playwright').Page, root: string): Promise<void>
    }
    const scaffold = await launchWebScaffold({
      remoteAuthority: 'dsh.localhost',
      profile: { packages: [
        { dir: packageRoot, enabled: true },
        { dir: join(harness!, 'packages/experimental/deepseek-chat-import'), enabled: true },
      ] },
    })
    resources.scaffold = scaffold
    const browser = await chromium.launch()
    resources.browser = browser
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: 'en-US', hasTouch: true })
    const errors: string[] = []
    page.on('pageerror', error => { errors.push(error.message) })
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await connectFreshWorkspace(page, scaffold.workspaceCwd)

    await page.getByRole('button', { name: 'Import DeepSeek chats', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Import DeepSeek chat history' })
    await dialog.waitFor()
    await dialog.getByRole('button', { name: 'workspace', exact: false }).click()
    await page.getByRole('menuitem', { name: 'Add workspace…', exact: true }).waitFor()
    await page.setViewportSize({ width: 390, height: 844 })
    await page.locator('html[data-dsh-mobile]').waitFor()
    await page.getByRole('menuitem', { name: 'Add workspace…', exact: true }).click()

    const directory = page.getByRole('dialog', { name: 'Add workspace', exact: true })
    await directory.waitFor()
    expect(await directory.getByRole('textbox').count()).toBe(0)
    const options = directory.getByRole('button', { name: 'More directory options', exact: true })
    await options.click()
    await directory.getByRole('button', { name: 'Enter a path…', exact: true }).click()
    const target = join(scaffold.workspaceCwd, 'import-target')
    mkdirSync(target, { recursive: true })
    mkdirSync(join(scaffold.workspaceCwd, '.hidden-target'), { recursive: true })
    await directory.getByRole('textbox').fill(scaffold.workspaceCwd)
    await directory.getByRole('button', { name: 'Go', exact: true }).click()
    await directory.getByRole('button', { name: 'import-target', exact: true }).waitFor()
    expect(await directory.getByRole('button', { name: '.hidden-target', exact: true }).count()).toBe(0)
    await options.click()
    await directory.getByRole('switch', { name: 'Show hidden folders', exact: true }).check()
    await directory.getByRole('button', { name: '.hidden-target', exact: true }).waitFor()
    await options.click()
    await directory.getByRole('searchbox').fill('import-target')
    expect(await directory.getByRole('button', { name: '.hidden-target', exact: true }).count()).toBe(0)
    await directory.getByRole('button', { name: 'import-target', exact: true }).click()
    await directory.locator('[aria-current=location]').filter({ hasText: 'import-target' }).waitFor()
    const confirm = directory.getByRole('button', { name: 'Add this directory', exact: true })
    await expect.poll(() => confirm.evaluate(button => (button as HTMLButtonElement).disabled)).toBe(false)
    await confirm.click()

    await directory.waitFor({ state: 'hidden' })
    await dialog.locator('button[title]').filter({ hasText: 'import-target' }).waitFor()
    expect(scaffold.ctx.workspaceRegistry.list().some(workspace =>
      (workspace.path ?? scaffold.ctx.workspaceRegistry.environments.mainDirectory(workspace.defaultEnvironmentId)) === target)).toBe(true)
    expect(errors).toEqual([])
  }, 120_000)

  it.skipIf(importerAvailable)('keeps mobile loading without the reusable picker and without page errors', async () => {
    const packageRoot = fileURLToPath(new URL('..', import.meta.url))
    const { launchWebScaffold } = await import(pathToFileURL(join(harness!, 'apps/web/tests/scaffold.ts')).href) as {
      launchWebScaffold(options: object): Promise<{ authenticatedUrl: string; workspaceCwd: string; close(): Promise<void> }>
    }
    const { chromium } = createRequire(pathToFileURL(join(harness!, 'apps/web/tests/scaffold.ts')))('playwright') as typeof import('playwright')
    const { connectFreshWorkspace } = await import(pathToFileURL(join(harness!, 'apps/web/tests/support.ts')).href) as {
      connectFreshWorkspace(page: import('playwright').Page, root: string): Promise<void>
    }
    const scaffold = await launchWebScaffold({
      remoteAuthority: 'dsh.localhost', profile: { packages: [{ dir: packageRoot, enabled: true }] } })
    resources.scaffold = scaffold
    const browser = await chromium.launch()
    resources.browser = browser
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: 'en-US', hasTouch: true })
    const errors: string[] = []
    page.on('pageerror', error => { errors.push(error.message) })
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await connectFreshWorkspace(page, scaffold.workspaceCwd)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.locator('html[data-dsh-mobile]').waitFor()
    expect(await page.getByRole('button', { name: 'Import DeepSeek chats', exact: true }).count()).toBe(0)
    expect(errors).toEqual([])
  }, 120_000)
})
