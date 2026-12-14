// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { MOBILE_CSS } from '../src/client/styles.ts'

afterEach(() => {
  document.head.querySelectorAll('[data-mobile-test-style]').forEach(style => style.remove())
  document.documentElement.removeAttribute('data-dsh-mobile')
  document.body.removeAttribute('data-ds-dark-theme')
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

  it('centers picker sheets only when the viewport has room in both dimensions', () => {
    const style = document.createElement('style')
    style.dataset.mobileTestStyle = ''
    style.textContent = MOBILE_CSS
    document.head.append(style)
    const media = Array.from(style.sheet!.cssRules).find((rule): rule is CSSMediaRule => rule.type === CSSRule.MEDIA_RULE
      && (rule as CSSMediaRule).conditionText.replaceAll(' ', '') === '(min-width:768px)and(min-height:600px)'
      && Array.from((rule as CSSMediaRule).cssRules).some(inner => inner.cssText.includes('--mobile-modal-start')))
    const centered = Array.from(media!.cssRules).find((rule): rule is CSSStyleRule => rule.type === CSSRule.STYLE_RULE
      && (rule as CSSStyleRule).selectorText === 'html[data-dsh-mobile]')
    expect(centered!.style.getPropertyValue('--mobile-modal-start')).toBe('var(--mobile-top,0px)')
    expect(centered!.style.getPropertyValue('--mobile-modal-radius')).toBe('24px')
  })

  it('lets preset descriptions use the full menu item content width', () => {
    const style = document.createElement('style')
    style.dataset.mobileTestStyle = ''
    style.textContent = '[data-mobile-picker=preset] [role=menuitem] > span > span:first-child { max-width:280px; }' + MOBILE_CSS
    document.head.append(style)
    document.documentElement.setAttribute('data-dsh-mobile', '')
    document.body.innerHTML = '<div role="menu" data-mobile-picker="preset"><button role="menuitem"><span><span><span>标准模式</span><span>处理代码、文件和资料，适合大多数任务。</span></span></span></button></div>'
    const copy = document.querySelector<HTMLElement>('[role=menuitem] > span > span:first-child')!
    expect(getComputedStyle(copy).maxWidth).toBe('none')
  })
})


describe('mobile composer menu material', () => {
  it.each([
    { name: 'light', dark: false, face: 'rgb(255, 255, 255)', translucent: 'rgba(248, 249, 250, 0.7)' },
    { name: 'dark', dark: true, face: 'rgb(48, 49, 54)', translucent: 'rgba(48, 49, 54, 0.64)' },
  ])('keeps the coordinator menu opaque in $name theme', ({ dark, face, translucent }) => {
    const style = document.createElement('style')
    style.dataset.mobileTestStyle = ''
    style.textContent = `
      body {
        --dsw-alias-button-floating-fill: ${face};
        --dsw-menu-surface-fill: ${translucent};
        --dsw-menu-backdrop-filter: blur(20px);
      }
      [data-testid="menu-material"] {
        background-color: var(--dsw-menu-surface-fill);
        backdrop-filter: var(--dsw-menu-backdrop-filter);
      }
    ` + MOBILE_CSS
    document.head.append(style)
    document.documentElement.setAttribute('data-dsh-mobile', '')
    if (dark) document.body.setAttribute('data-ds-dark-theme', '')
    document.body.innerHTML = '<div data-composer-seat><div data-room-composer-takeover><div role="menu"><div data-testid="menu-material"></div></div></div></div>'
    const menu = document.querySelector<HTMLElement>('[role="menu"]')!
    const material = document.querySelector<HTMLElement>('[data-testid="menu-material"]')!
    const bodyStyle = getComputedStyle(document.body)
    const menuStyle = getComputedStyle(menu)
    const materialStyle = getComputedStyle(material)
    expect(bodyStyle.getPropertyValue('--dsw-alias-button-floating-fill').replaceAll(' ', '')).toBe(face.replaceAll(' ', ''))
    expect(bodyStyle.getPropertyValue('--mobile-face')).toBe('var(--dsw-alias-button-floating-fill,#fff)')
    expect(menuStyle.position).toBe('fixed')
    expect(menuStyle.getPropertyValue('--dsw-menu-surface-fill')).toBe('var(--mobile-face)')
    expect(menuStyle.getPropertyValue('--dsw-menu-backdrop-filter')).toBe('none')
    expect(menuStyle.backgroundColor).toBe('var(--mobile-face)')
    expect(materialStyle.getPropertyValue('--dsw-menu-surface-fill')).toBe('var(--mobile-face)')
    expect(materialStyle.getPropertyValue('--dsw-menu-backdrop-filter')).toBe('none')
  })
})


describe('mobile workspace picker footer', () => {
  it('uses explicit header, scrolling list and pinned-action rows only on short sheets', () => {
    const style = document.createElement('style')
    style.dataset.mobileTestStyle = ''
    style.textContent = MOBILE_CSS
    document.head.append(style)
    const media = Array.from(style.sheet!.cssRules).find((rule): rule is CSSMediaRule => rule.type === CSSRule.MEDIA_RULE
      && (rule as CSSMediaRule).conditionText.replaceAll(' ', '') === '(max-width:767px),(max-height:599px)')
    expect(media).toBeDefined()
    const short = Array.from(media!.cssRules).find((rule): rule is CSSStyleRule => rule.type === CSSRule.STYLE_RULE
      && (rule as CSSStyleRule).selectorText === 'html[data-dsh-mobile] [data-mobile-picker=workspace]')!
    expect(short.style.display).toBe('grid')
    expect(short.style.gridTemplateRows).toBe('auto minmax(0,1fr) auto')
    const trailing = Array.from(media!.cssRules).find((rule): rule is CSSStyleRule => rule.type === CSSRule.STYLE_RULE
      && (rule as CSSStyleRule).selectorText === 'html[data-dsh-mobile] [data-mobile-picker=workspace] > [data-mobile-picker-list]')!
    expect(trailing.style.paddingBottom).toBe('8px')
    expect(trailing.style.scrollPaddingBottom).toBe('8px')
    const shared = Array.from(media!.cssRules).find((rule): rule is CSSStyleRule => rule.type === CSSRule.STYLE_RULE
      && (rule as CSSStyleRule).selectorText === 'html[data-dsh-mobile] :is([data-mobile-picker=workspace],[data-mobile-directory])')!
    expect(shared.style.height).toBe('var(--mobile-modal-limit)')
    expect(MOBILE_CSS).toContain('[data-mobile-picker-list][data-mobile-picker-list-overflow]')
    expect(MOBILE_CSS).toContain('-webkit-mask-image:linear-gradient(to bottom,#000 calc(100% - 16px),transparent 100%)')
    expect(MOBILE_CSS).toContain('mask-image:linear-gradient(to bottom,#000 calc(100% - 16px),transparent 100%)')
    const centered = Array.from(style.sheet!.cssRules).find((rule): rule is CSSMediaRule => rule.type === CSSRule.MEDIA_RULE
      && (rule as CSSMediaRule).conditionText.replaceAll(' ', '') === '(min-width:768px)and(min-height:600px)')!
    expect(Array.from(centered.cssRules).some(rule => rule.cssText.includes('display:grid'))).toBe(false)

    const pinned = Array.from(style.sheet!.cssRules).find((rule): rule is CSSStyleRule => rule.type === CSSRule.STYLE_RULE
      && (rule as CSSStyleRule).selectorText.endsWith('[data-mobile-picker=workspace] > [data-mobile-picker-footer]'))!
    expect(pinned.style.borderTopWidth).toBe('0px')
    expect(pinned.style.marginTop).toBe('0px')
    expect(pinned.style.paddingTop).toBe('12px')
    const item = Array.from(style.sheet!.cssRules).find((rule): rule is CSSStyleRule => rule.type === CSSRule.STYLE_RULE
      && (rule as CSSStyleRule).selectorText === 'html[data-dsh-mobile] [data-mobile-picker=workspace] [role=menuitem]')!
    expect(item.style.minHeight).toBe('52px')
    document.documentElement.setAttribute('data-dsh-mobile', '')
    document.body.innerHTML = '<div role="menu" data-mobile-picker="workspace"><div data-mobile-picker-chrome></div><span aria-hidden="true"></span><div role="presentation" data-mobile-picker-list><button role="menuitem">Folder</button></div><div role="presentation" data-mobile-picker-footer><button role="menuitem">Add workspace</button></div></div>'
    const regions = document.querySelectorAll<HTMLElement>('[role=presentation]')
    expect(getComputedStyle(regions[0]!).overflowY).toBe('auto')
    expect(getComputedStyle(regions[0]!).minHeight).toBe('0px')
  })
})


describe('mobile binding menu surfaces', () => {
  it('presents the original plugin menu as a bottom sheet with a sticky owner heading', () => {
    const style = document.createElement('style')
    style.dataset.mobileTestStyle = ''
    style.textContent = MOBILE_CSS
    document.head.append(style)
    document.documentElement.setAttribute('data-dsh-mobile', '')
    document.body.innerHTML = '<div role="menu" data-mobile-binding-menu><div role="presentation"><div role="presentation">这次对话写哪块画布</div><button role="menuitem">Agent 手记（七）</button><button role="menuitem">打开画布</button><button role="menuitem">解除绑定</button></div></div>'
    const menu = document.querySelector<HTMLElement>('[data-mobile-binding-menu]')!
    const viewport = document.querySelector<HTMLElement>('[role=menu] > [role=presentation]')!
    const heading = document.querySelector<HTMLElement>('[role=menu] > [role=presentation] > [role=presentation]')!
    expect(getComputedStyle(menu).position).toBe('fixed')
    expect(getComputedStyle(menu).inset).toBe('var(--mobile-modal-start) 0 var(--mobile-modal-end)')
    expect(getComputedStyle(menu).transform).toBe('none')
    expect(getComputedStyle(menu).maxHeight).toBe('var(--mobile-modal-limit)')
    expect(getComputedStyle(menu).overflow).toBe('hidden')
    expect(getComputedStyle(viewport).overflowY).toBe('auto')
    expect(getComputedStyle(heading).position).toBe('sticky')
    expect(getComputedStyle(heading).fontSize).toBe('17px')
    expect(getComputedStyle(heading).fontWeight).toBe('600')
    expect(getComputedStyle(document.querySelector('[role=menuitem]')!).minHeight).toBe('46px')
    expect(MOBILE_CSS).not.toContain('data-mobile-session-action-title')
  })
})


describe('mobile session context bar', () => {
  it('gives binding chips the remaining width and keeps the direct inspector quiet on the right', () => {
    const style = document.createElement('style')
    style.dataset.mobileTestStyle = ''
    style.textContent = MOBILE_CSS
    document.head.append(style)
    document.documentElement.setAttribute('data-dsh-mobile', '')
    document.body.innerHTML = '<div data-mobile-session-context><div><div data-slot="conversation.session.header.actions"><span><span><button data-bound="true"><span>学习 · 数学</span></button></span></span></div></div><div data-slot="conversation.session.header.utilities"><span role="status" data-mobile-worktree-status><button><span>main</span><span>+1 −0</span></button></span><span><button data-mobile-request-details></button></span></div></div>'
    const row = document.querySelector<HTMLElement>('[data-mobile-session-context]')!
    const binding = document.querySelector<HTMLElement>('[data-bound]')!
    const request = document.querySelector<HTMLElement>('[data-mobile-request-details]')!
    expect(getComputedStyle(row).display).toBe('flex')
    expect(getComputedStyle(row).minHeight).toBe('48px')
    expect(getComputedStyle(row.children[0]!).display).toBe('contents')
    expect(getComputedStyle(binding).flexGrow).toBe('1')
    expect(getComputedStyle(binding.parentElement!).display).toBe('contents')
    expect(getComputedStyle(document.querySelector('[data-mobile-worktree-status]')!).display).not.toBe('contents')
    expect(getComputedStyle(binding).maxWidth).toBe('none')
    expect(getComputedStyle(binding).height).toBe('36px')
    expect(getComputedStyle(request).marginLeft).toBe('auto')
    expect(getComputedStyle(request).width).toBe('36px')
    expect(getComputedStyle(request).height).toBe('36px')
    expect(getComputedStyle(request).backgroundColor).toBe('rgba(0, 0, 0, 0)')
    expect(getComputedStyle(document.querySelector('[data-mobile-worktree-status]')!).borderTopWidth).not.toBe('0px')
  })

  it('left-aligns worktree when no binding is offered and keeps unbound bindings actionable', () => {
    const style = document.createElement('style')
    style.dataset.mobileTestStyle = ''
    style.textContent = MOBILE_CSS
    document.head.append(style)
    document.documentElement.setAttribute('data-dsh-mobile', '')
    document.body.innerHTML = '<div data-mobile-session-context><span role="status" data-mobile-worktree-status><button>main</button></span><button data-mobile-request-details></button></div><div data-mobile-session-context><button data-bound="false"><span>绑定作品</span></button></div>'
    const [worktreeRow, unboundRow] = document.querySelectorAll<HTMLElement>('[data-mobile-session-context]')
    expect(getComputedStyle(worktreeRow!.querySelector('[data-mobile-worktree-status]')!).flexGrow).toBe('0')
    expect(getComputedStyle(unboundRow!.querySelector('[data-bound]')!.querySelector('span')!).whiteSpace).toBe('nowrap')
    expect(getComputedStyle(unboundRow!.querySelector('[data-bound]')!).fontWeight).toBe('400')
  })
})


describe('mobile coordinator popover', () => {
  it('stays above the composer with bounded internal scrolling anchored to the trigger', () => {
    const style = document.createElement('style')
    style.dataset.mobileTestStyle = ''
    style.textContent = MOBILE_CSS
    document.head.append(style)
    document.documentElement.setAttribute('data-dsh-mobile', '')
    document.body.innerHTML = '<div data-composer-seat><div role="menu" data-mobile-coordinator-menu><div role="presentation"><div role="presentation">Switch coordinator</div><button role="menuitem">Member</button></div></div></div>'
    const menu = document.querySelector<HTMLElement>('[data-mobile-coordinator-menu]')!
    const viewport = document.querySelector<HTMLElement>('[role=menu] > [role=presentation]')!
    const label = document.querySelector<HTMLElement>('[role=menu] > [role=presentation] > [role=presentation]')!
    expect(getComputedStyle(menu).position).toBe('absolute')
    expect(getComputedStyle(menu).inset).toBe('auto auto calc(100% + 6px)')
    expect(getComputedStyle(menu).insetInlineStart).toBe('8px')
    expect(getComputedStyle(menu).overflow).toBe('hidden')
    expect(getComputedStyle(viewport).overflowY).toBe('auto')
    expect(getComputedStyle(label).position).toBe('sticky')

  })
})
