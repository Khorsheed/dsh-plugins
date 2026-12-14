import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it } from 'vitest'
import { MOBILE_CSS } from '../src/client/styles.ts'

const harness = process.env.DSH_HARNESS

// jsdom cannot measure a CSS anchor or the intrinsic size of a dialog in the top layer.
it.skipIf(!harness)('aligns body menus to sheet controls and keeps directory rows between search and actions', async () => {
  const { chromium } = createRequire(pathToFileURL(join(harness!, 'apps/web/tests/scaffold.ts')))('playwright') as typeof import('playwright')
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ hasTouch: true })
    await page.setContent(`<!doctype html><html data-dsh-mobile><style>
      [data-mobile-room-form] { display:flex; flex-direction:column }
      [data-room-dialog] { min-height:0; overflow:auto; height:840px }
      [role=combobox] { display:block; height:44px; width:200px; margin:12px; anchor-name:--trigger }
      #popup { position:fixed; position-anchor:--trigger; top:calc(anchor(bottom) + 4px); left:anchor(left); width:anchor-size(width); height:44px }
    </style><body>
      <div data-mobile-room-overlay data-mobile-room-owner>
        <div data-mobile-room-form><div data-room-dialog="invite">
          <button role="combobox">Provider</button><div style="height:900px"></div>
        </div></div>
      </div>
      <div id="popup" role="menu"></div>
      <dialog data-mobile-dialog data-mobile-directory>
        <div data-mobile-picker-chrome><h2>Directory</h2><button>Cancel</button><input type="search"></div>
        <div data-directory-scroll></div>
        <footer><button>Browse computer</button></footer>
      </dialog>
    </body></html>`)
    await page.addStyleTag({ content: MOBILE_CSS })
    for (const [width, height, rows] of [[1366, 1024, 1], [1024, 768, 28], [390, 844, 1], [844, 390, 20]] as const) {
      await page.setViewportSize({ width, height })
      const form = page.locator('[data-mobile-room-form]')
      // WebKit resolves portal anchors before ancestor transforms.
      expect(await form.evaluate(el => getComputedStyle(el).transform)).toBe('none')
      const button = (await page.getByRole('combobox').boundingBox())!
      const menu = (await page.locator('#popup').boundingBox())!
      expect(menu.x).toBeCloseTo(button.x)
      expect(menu.y).toBeCloseTo(button.y + button.height + 4)
      const dialog = page.locator('dialog')
      await dialog.evaluate((el: HTMLDialogElement, count) => {
        el.querySelector('[data-directory-scroll]')!.innerHTML = '<button data-directory-row>Folder</button>'.repeat(count)
        el.showModal()
      }, rows)
      const sheet = (await dialog.boundingBox())!
      const list = (await dialog.locator('[data-directory-scroll]').boundingBox())!
      const footer = (await dialog.locator('footer').boundingBox())!
      expect(list.height).toBeGreaterThanOrEqual(52)
      expect(list.y + list.height).toBeCloseTo(footer.y)
      expect(footer.y + footer.height).toBeLessThanOrEqual(height)
      if (width >= 768 && height >= 600) expect(sheet.y * 2 + sheet.height).toBeCloseTo(height, 1)
      else expect(sheet.y + sheet.height).toBeCloseTo(height, 1)
      if (rows > 1) {
        await dialog.locator('[data-directory-row]').last().scrollIntoViewIfNeeded()
        expect(await dialog.locator('[data-directory-scroll]').evaluate(el => el.scrollTop)).toBeGreaterThan(0)
        expect((await dialog.locator('footer').boundingBox())!.y).toBe(footer.y)
      }
      await dialog.evaluate((el: HTMLDialogElement) => el.close())
    }
  } finally { await browser.close() }
}, 30_000)
