// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { MOBILE_CSS } from '../src/client/styles.ts'

afterEach(() => {
  document.head.querySelectorAll('[data-mobile-test-style]').forEach(style => style.remove())
  document.documentElement.removeAttribute('data-dsh-mobile')
  document.body.innerHTML = ''
})

describe('mobile hero geometry', () => {
  it('keeps workspace and preset pickers on the composer width axis', () => {
    const style = document.createElement('style')
    style.dataset.mobileTestStyle = ''
    style.textContent = MOBILE_CSS
    document.head.append(style)
    document.documentElement.setAttribute('data-dsh-mobile', '')
    document.body.innerHTML = `<div data-slot="main.conversation"><div data-phase="hero">
      <div data-composer-seat><div data-chain-overlay-fallback="conversation.composer"><div>
        <div><div data-mobile-welcome></div></div>
        <div data-testid="hero-pickers"><button>Writing</button><span data-slot="conversation.hero.workspace"></span><span data-slot="conversation.hero.agentPreset"></span></div>
        <div><div data-composer-card></div></div>
      </div></div></div>
    </div></div>`
    const pickers = document.querySelector<HTMLElement>('[data-testid="hero-pickers"]')!
    const computed = getComputedStyle(pickers)
    expect(computed.alignSelf).toBe('center')
    expect(computed.boxSizing).toBe('border-box')
    expect(computed.width).toBe('min(calc(var(--dsh-composer-card-max-width) + 2 * var(--dsh-composer-side-clearance)),100%)')
    expect(computed.flexWrap).toBe('wrap')
    expect(computed.padding).toBe('6px 18px')
  })
})
