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
  it('keeps the real Room coordinator readable, scrollable and above the composer', async () => {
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
    for (const [index, name] of ['ada', 'bill', 'claude', 'codex', 'erin', 'frank', 'grace', 'henry'].entries()) {
      promoted.session.append('room/member-added', { id: `m-${name}`, name, kind: 'cli', provider: index % 2 === 0 ? 'kimi' : 'codex', invitedBy: 'human' })
    }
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
    const menu = page.locator('[data-mobile-coordinator-menu]')
    await menu.waitFor()
    expect(await menu.evaluate(element => element.closest('[data-composer-card]') !== null)).toBe(false)
    const seat = page.locator('[data-composer-seat]')
    const expectAboveComposer = async () => {
      const menuBox = await menu.boundingBox(), seatBox = await seat.boundingBox()
      expect(menuBox).not.toBeNull(); expect(seatBox).not.toBeNull()
      expect(menuBox!.y + menuBox!.height).toBeLessThanOrEqual(seatBox!.y + 1)
    }
    await expectAboveComposer()
    let menuBox = await menu.boundingBox()
    const phoneContainer = await menu.evaluate(element => {
      const rect = element.offsetParent?.getBoundingClientRect()
      return { left: rect?.left ?? 0, right: rect?.right ?? innerWidth }
    })
    expect(Math.abs(menuBox!.x - phoneContainer.left - 16)).toBeLessThanOrEqual(1)
    expect(Math.abs(menuBox!.x + menuBox!.width - phoneContainer.right + 16)).toBeLessThanOrEqual(1)
    expect(menuBox!.height).toBeLessThanOrEqual(338)

    const list = menu.locator(':scope > [role=presentation]')
    const label = list.locator('[role=presentation]').first()
    await expect.poll(() => list.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true)
    const labelTop = (await label.boundingBox())!.y
    await list.evaluate(element => { element.scrollTop = element.scrollHeight })
    await expect.poll(() => list.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
    expect((await label.boundingBox())!.y).toBeCloseTo(labelTop, 0)
    await page.getByRole('menuitem', { name: /henry/ }).waitFor()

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

    const editor = page.locator('[data-composer-seat] textarea').first()
    await editor.click()
    await menu.waitFor({ state: 'hidden' })
    expect(await editor.evaluate(element => document.activeElement === element)).toBe(true)
    const reopen = async () => {
      if (!(await menu.isVisible().catch(() => false))) await trigger.click()
      await menu.waitFor()
    }
    await reopen()

    await page.setViewportSize({ width: 1366, height: 1024 })
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('dsh-mobile-display', { detail: { mode: 'mobile' } })))
    await page.locator('html[data-dsh-mobile]').waitFor()
    await reopen()
    await expectAboveComposer()
    await expect.poll(async () => {
      const menuLeft = (await menu.boundingBox())!.x, triggerLeft = (await trigger.boundingBox())!.x
      return Math.abs(menuLeft - triggerLeft)
    }).toBeLessThanOrEqual(1)
    expect((await menu.boundingBox())!.width).toBe(480)

    await page.setViewportSize({ width: 844, height: 390 })
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('dsh-mobile-display', { detail: { mode: 'mobile' } })))
    await reopen()
    await expectAboveComposer()
    menuBox = await menu.boundingBox()
    expect(menuBox!.height).toBeLessThanOrEqual(156)
    await expect.poll(() => list.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true)

    await page.setViewportSize({ width: 1280, height: 900 })
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('dsh-mobile-display', { detail: { mode: 'desktop' } })))
    await page.waitForFunction(() => !document.documentElement.hasAttribute('data-dsh-mobile'))
    const nativeMenu = page.getByRole('menu').filter({ hasText: 'Switch coordinator' })
    if (!(await nativeMenu.isVisible().catch(() => false))) await trigger.click()
    await nativeMenu.waitFor()
    expect(await nativeMenu.getAttribute('data-mobile-coordinator-menu')).toBeNull()
    expect(errors).toEqual([])
  }, 120_000)
})
