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
  it('keeps the menu and its material opaque in light and dark themes', async () => {
    const packageRoot = process.cwd()
    const { launchWebScaffold } = await import(pathToFileURL(join(harness!, 'apps/web/tests/scaffold.ts')).href) as {
      launchWebScaffold(options: object): Promise<{
        authenticatedUrl: string
        workspaceCwd: string
        close(): Promise<void>
      }>
    }
    const { chromium } = createRequire(pathToFileURL(join(harness!, 'apps/web/tests/scaffold.ts')))('playwright') as typeof import('playwright')
    const { connectFreshWorkspace } = await import(pathToFileURL(join(harness!, 'apps/web/tests/support.ts')).href) as {
      connectFreshWorkspace(page: import('playwright').Page, root: string): Promise<void>
    }
    const scaffold = await launchWebScaffold({ profile: { packages: [{ dir: packageRoot, enabled: true }] } })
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
    const card = page.locator('[data-composer-card]').first()
    await card.waitFor()
    await card.evaluate(element => {
      const menu = document.createElement('div')
      menu.setAttribute('role', 'menu')
      const material = document.createElement('div')
      material.dataset.menuMaterialProbe = ''
      material.textContent = 'dsh · 协调者'
      material.style.backgroundColor = 'var(--dsw-menu-surface-fill)'
      material.style.backdropFilter = 'var(--dsw-menu-backdrop-filter)'
      menu.append(material)
      element.append(menu)
    })
    const readings: { dark: boolean; position: string; menuBackground: string; materialBackground: string; filter: string }[] = []
    for (const dark of [false, true]) {
      readings.push(await page.evaluate(dark => {
        document.body.toggleAttribute('data-ds-dark-theme', dark)
        const menu = document.querySelector('[data-menu-material-probe]')!.parentElement!
        const material = document.querySelector('[data-menu-material-probe]')!
        const menuStyle = getComputedStyle(menu)
        const materialStyle = getComputedStyle(material)
        return {
          dark,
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
