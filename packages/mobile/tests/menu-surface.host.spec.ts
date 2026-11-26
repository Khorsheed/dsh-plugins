import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { afterEach, describe, expect, it } from 'vitest'

const harness = process.env.DSH_HARNESS
const resources: { scaffold?: { close(): Promise<void> }; browser?: { close(): Promise<void> } } = {}
afterEach(async () => {
  await resources.browser?.close()
  await resources.scaffold?.close()
  resources.browser = undefined
  resources.scaffold = undefined
})

describe.skipIf(harness === undefined)('Mobile composer menu surfaces', () => {
  it('keeps the real Room coordinator menu opaque in light and dark themes', async () => {
    const packageRoot = process.cwd()
    const { launchWebScaffold } = await import(pathToFileURL(join(harness!, 'apps/web/tests/scaffold.ts')).href) as {
      launchWebScaffold(options: object): Promise<{
        authenticatedUrl: string
        workspaceCwd: string
        close(): Promise<void>
        ctx: {
          room: { ensureRoom(sessionId: string): Promise<{ ok: boolean; session: { append(type: string, data: Record<string, unknown>): void } }> }
          sessions: {
            list(): Array<{ id: string; header: { cwd?: string } }>
            flush(session: { append(type: string, data: Record<string, unknown>): void }): Promise<unknown>
          }
        }
      }>
    }
    const { chromium } = createRequire(pathToFileURL(join(harness!, 'apps/web/tests/scaffold.ts')))('playwright') as typeof import('playwright')
    const { connectFreshWorkspace } = await import(pathToFileURL(join(harness!, 'apps/web/tests/support.ts')).href) as {
      connectFreshWorkspace(page: import('playwright').Page, root: string): Promise<void>
    }
    const scaffold = await launchWebScaffold({ profile: { packages: [
      { dir: packageRoot, enabled: true },
      { dir: join(packageRoot, '../room'), enabled: true },
    ] } })
    resources.scaffold = scaffold
    const browser = await chromium.launch()
    resources.browser = browser
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: 'en-US', hasTouch: true })
    const errors: string[] = []
    page.on('pageerror', error => { errors.push(error.message) })
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await connectFreshWorkspace(page, scaffold.workspaceCwd)
    const sessions = scaffold.ctx.sessions.list()
    const blank = sessions.find(session => session.header.cwd === join(scaffold.workspaceCwd, 'workspace')) ?? sessions.at(-1)
    expect(blank).toBeDefined()
    const promoted = await scaffold.ctx.room.ensureRoom(blank!.id)
    expect(promoted.ok).toBe(true)
    promoted.session.append('room/member-added', { id: 'm-ada', name: 'ada', kind: 'cli', provider: 'kimi', invitedBy: 'human' })
    await scaffold.ctx.sessions.flush(promoted.session)

    await page.setViewportSize({ width: 390, height: 844 })
    await page.reload({ waitUntil: 'load' })
    await page.locator('html[data-dsh-mobile]').waitFor()
    const trigger = page.getByRole('button', { name: /Coordinator · DSH/ })
    await trigger.waitFor()
    expect(await trigger.evaluate(element => element.closest('[data-composer-card]') !== null)).toBe(false)
    expect(await trigger.evaluate(element => element.closest('[data-composer-seat]') !== null)).toBe(true)
    const libraryClose = page.locator('[data-mobile-peek-close]')
    if (await libraryClose.count()) await libraryClose.click()
    await trigger.click()
    const menu = page.getByRole('menu').filter({ hasText: 'Switch coordinator' })
    await menu.waitFor()
    expect(await menu.evaluate(element => element.closest('[data-composer-card]') !== null)).toBe(false)

    const readings: { dark: boolean; position: string; menuBackground: string; materialBackground: string; filter: string }[] = []
    for (const dark of [false, true]) {
      readings.push(await menu.evaluate((element, darkTheme) => {
        document.body.toggleAttribute('data-ds-dark-theme', darkTheme)
        const material = element.querySelector(':scope > div[aria-hidden="true"]')
        if (!material) throw new Error('Menu material is missing')
        const menuStyle = getComputedStyle(element)
        const materialStyle = getComputedStyle(material)
        return {
          dark: darkTheme,
          position: menuStyle.position,
          menuBackground: menuStyle.backgroundColor,
          materialBackground: materialStyle.backgroundColor,
          filter: materialStyle.backdropFilter,
        }
      }, dark))
    }
    for (const reading of readings) {
      expect(reading.position).toBe('fixed')
      expect(reading.menuBackground).toMatch(/^rgb\(/)
      expect(reading.materialBackground).toBe(reading.menuBackground)
      expect(reading.filter).toBe('none')
    }
    expect(readings[0]!.menuBackground).not.toBe(readings[1]!.menuBackground)
    expect(errors).toEqual([])
  }, 120_000)
})
