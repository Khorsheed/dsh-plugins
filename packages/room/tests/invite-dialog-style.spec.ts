/**
 * Pins the invite dialog's visual contract to the official design tokens
 * (harness ui-theme design-platform.css + ui-primitives Button/Modal): the
 * one filled action rides button-primary-fill / label-primary-foreground /
 * button-primary-hover (near-black on light, near-white on dark), and the
 * blue accent tokens stay out of the dialog. Inputs and menu triggers share
 * the official layer-3 input surface and level-4 border.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync(
  new URL('../src/client/InviteDialog.module.css', import.meta.url),
  'utf8',
)

describe('InviteDialog styling', () => {
  it('the submit button rides the official primary-button tokens', () => {
    expect(css).toContain('background: var(--dsw-alias-button-primary-fill')
    expect(css).toContain('color: var(--dsw-alias-label-primary-foreground')
    expect(css).toContain('background: var(--dsw-alias-button-primary-hover')
  })

  it('keeps the blue accent out — fills and the focus ring stay neutral', () => {
    expect(css).not.toContain('bg-accent')
    expect(css).not.toContain('border-accent')
  })

  it('re-declares left alignment on the dialog card — inherited centered text (the members guide state) must not reach the form labels', () => {
    expect(css).toMatch(/\.card\[role='dialog'\] \{[^}]*text-align: left/s)
  })

  it('distinguishes inputs and menu triggers from the light dialog surface', () => {
    for (const selector of ['.input,\n.select,\n.textarea', '.modelField', '.menuTrigger']) {
      const rule = css.split('}').find(candidate => candidate.replace(/\/\*[\s\S]*?\*\//g, '').trim().startsWith(`${selector} {`))
      expect(rule).toContain('border: 0.5px solid var(--dsw-alias-border-l4')
      expect(rule).toContain('background: var(--room-control-fill')
    }
    expect(css).toContain('--room-control-fill: color-mix(in srgb, var(--dsw-alias-bg-layer-1, #ffffff) 96%, var(--dsw-alias-label-primary, #1f2329) 4%)')
  })

  it('keeps the title and actions outside the independently scrolling form body', () => {
    expect(css).toMatch(/\.sheet\s*\{[^}]*overflow:\s*hidden;/)
    expect(css).toMatch(/\.body\s*\{[^}]*overflow-y:\s*auto;/)
    expect(css).toMatch(/\.buttons\s*\{[^}]*flex:\s*none;/)
  })

  it('the narrow layout is a bottom sheet docked to the viewport bottom', () => {
    expect(css).toMatch(/@media \(max-width: 560px\) \{[^@]*bottom: 0;[^@]*border-radius: 18px 18px 0 0/s)
  })
})
