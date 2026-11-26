// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { MobilePickers } from '../src/client/pickers.ts'
let pickers: MobilePickers | undefined
afterEach(() => { pickers?.dispose(); document.body.innerHTML = ''; document.documentElement.removeAttribute('data-dsh-mobile') })
it('adapts a portaled preset menu without replacing its choices or selection callback', () => {
  document.documentElement.setAttribute('data-dsh-mobile','')
  document.body.innerHTML = '<span data-slot="conversation.hero.agentPreset"><button aria-haspopup="menu">Mode</button></span>'
  const trigger = document.querySelector('button')!, selected = vi.fn()
  pickers = new MobilePickers(document)
  trigger.addEventListener('click', () => {
    const current = document.querySelector('[role=menu]')
    if(current) { current.remove(); return }
    const menu = document.createElement('div'); menu.setAttribute('role','menu')
    const item = document.createElement('button'); item.setAttribute('role','menuitem'); item.textContent='Preset'; item.onclick=selected; menu.append(item); document.body.append(menu)
  })
  trigger.click(); pickers.sync(true)
  const item = document.querySelector<HTMLButtonElement>('[role=menuitem]')!
  expect(document.querySelector('[data-mobile-picker=preset]')).not.toBeNull()
  item.click(); expect(selected).toHaveBeenCalledOnce()
  document.querySelector<HTMLButtonElement>('[data-mobile-picker-chrome] button')!.click(); pickers.sync(true)
  expect(document.querySelector('[data-mobile-picker-shade]')).toBeNull()
  trigger.click(); pickers.sync(true); pickers.dispose()
  expect(document.querySelector('[role=menuitem]')).not.toBeNull()
  expect(document.querySelector('[data-mobile-picker-chrome]')).toBeNull()
})
it('does not capture unrelated menus or a menu opened on desktop', () => {
  document.body.innerHTML='<button aria-haspopup="menu">Other</button><div role="menu"><button role="menuitem">Action</button></div>'
  pickers = new MobilePickers(document); document.querySelector('button')!.click(); pickers.sync(false)
  expect(document.querySelector('[data-mobile-picker]')).toBeNull()
})
it('separates nested preset options without depending on menu wrappers or changing actions', () => {
  document.documentElement.setAttribute('data-dsh-mobile','')
  document.body.innerHTML = '<div data-slot="conversation.hero.agentPreset"><button aria-haspopup="menu">Mode</button></div>'
  const trigger = document.querySelector('button')!, action = vi.fn()
  pickers = new MobilePickers(document); trigger.click()
  document.body.insertAdjacentHTML('beforeend','<div role="menu"><div><div role="menuitem">One</div></div><div><div role="menuitem">Two</div></div></div>')
  const second = document.querySelectorAll<HTMLElement>('[role=menuitem]')[1]!
  second.addEventListener('click',action); pickers.sync(true)
  expect(second.hasAttribute('data-mobile-picker-divider')).toBe(true)
  expect(document.querySelector('[role=menuitem]')!.hasAttribute('data-mobile-picker-divider')).toBe(false)
  second.click(); expect(action).toHaveBeenCalledOnce()
  pickers.sync(false); expect(second.hasAttribute('data-mobile-picker-divider')).toBe(false)
})


it('marks workspace list and footer across the host hidden submenu anchor and cleans them up', () => {
  document.documentElement.setAttribute('data-dsh-mobile', '')
  document.body.innerHTML = '<div data-phase="hero"><div><button aria-haspopup="menu"><svg></svg></button><span data-slot="conversation.hero.workspace"></span></div></div>'
  const trigger = document.querySelector('button')!
  pickers = new MobilePickers(document)
  trigger.addEventListener('click', () => {
    document.body.insertAdjacentHTML('beforeend', '<div role="menu"><span aria-hidden="true"></span><div role="presentation"><button role="menuitem">Folder</button></div><div role="presentation"><button role="menuitem">Add workspace</button></div></div>')
  })
  trigger.click()
  pickers.sync(true)
  const regions = document.querySelectorAll<HTMLElement>('[role=presentation]')
  expect(regions[0]?.hasAttribute('data-mobile-picker-list')).toBe(true)
  expect(regions[1]?.hasAttribute('data-mobile-picker-footer')).toBe(true)
  expect(document.querySelector('[role=menu]')?.children[1]?.hasAttribute('data-mobile-picker-list')).toBe(false)
  pickers.sync(false)
  expect(regions[0]?.hasAttribute('data-mobile-picker-list')).toBe(false)
  expect(regions[1]?.hasAttribute('data-mobile-picker-footer')).toBe(false)
})


it('fades only while more workspace rows remain below the viewport and cleans up scrolling state', () => {
  document.documentElement.setAttribute('data-dsh-mobile', '')
  document.body.innerHTML = '<div data-phase="hero"><div><button aria-haspopup="menu"><svg></svg></button><span data-slot="conversation.hero.workspace"></span></div></div>'
  const trigger = document.querySelector('button')!
  pickers = new MobilePickers(document)
  trigger.addEventListener('click', () => {
    document.body.insertAdjacentHTML('beforeend', '<div role="menu"><span aria-hidden="true"></span><div role="presentation"><button role="menuitem">Folder</button></div><div role="presentation"><button role="menuitem">Add workspace</button></div></div>')
  })
  trigger.click()
  const list = document.querySelector<HTMLElement>('[role=presentation]')!
  Object.defineProperties(list, {
    scrollHeight: { configurable: true, value: 200 },
    clientHeight: { configurable: true, value: 100 },
  })
  list.scrollTop = 0
  pickers.sync(true)
  expect(list.hasAttribute('data-mobile-picker-list-overflow')).toBe(true)
  list.scrollTop = 100
  list.dispatchEvent(new Event('scroll'))
  expect(list.hasAttribute('data-mobile-picker-list-overflow')).toBe(false)
  list.scrollTop = 50
  list.dispatchEvent(new Event('scroll'))
  expect(list.hasAttribute('data-mobile-picker-list-overflow')).toBe(true)
  pickers.sync(false)
  expect(list.hasAttribute('data-mobile-picker-list-overflow')).toBe(false)
  list.scrollTop = 0
  list.dispatchEvent(new Event('scroll'))
  expect(list.hasAttribute('data-mobile-picker-list-overflow')).toBe(false)
})


it.each([
  { title: 'Switch coordinator · un-@ed messages go to them from now on', trigger: 'dsh · Coordinator · DSH' },
  { title: '切换协调者 · 之后不带 @ 的消息都交给他', trigger: 'dsh · 协调者 · DSH' },
])('marks the checked coordinator menu and tracks its trigger without changing ownership', ({ title, trigger }) => {
  document.documentElement.setAttribute('data-dsh-mobile', '')
  document.body.innerHTML = `<div data-composer-seat><span><button aria-haspopup="menu">${trigger}</button><div role="menu"><div role="presentation"><div role="presentation">${title}</div><div><button role="menuitem">Member</button></div></div></div></span><span><button aria-haspopup="menu">Other</button><div role="menu"><div role="presentation"><div role="presentation">Other choices</div></div></div></span></div>`
  const triggerElement = document.querySelector<HTMLButtonElement>('button')!
  const seatElement = document.querySelector<HTMLElement>('[data-composer-seat]')!
  seatElement.getBoundingClientRect = () => ({ left: 21 }) as DOMRect
  const menuElement = document.querySelector<HTMLElement>('[role=menu]')!
  Object.defineProperty(menuElement, 'offsetParent', { value: seatElement })
  let left = 237
  triggerElement.getBoundingClientRect = () => ({ left }) as DOMRect
  pickers = new MobilePickers(document)
  pickers.sync(true)
  const menu = document.querySelector<HTMLElement>('[data-mobile-coordinator-menu]')!
  expect(menu).not.toBeNull()
  expect(menu.style.getPropertyValue('--mobile-coordinator-anchor-left')).toBe('216px')
  expect(document.querySelectorAll('[data-mobile-coordinator-menu]')).toHaveLength(1)
  left = 29
  pickers.sync(true)
  expect(menu.style.getPropertyValue('--mobile-coordinator-anchor-left')).toBe('8px')
  pickers.sync(false)
  expect(menu.hasAttribute('data-mobile-coordinator-menu')).toBe(false)
  expect(menu.style.getPropertyValue('--mobile-coordinator-anchor-left')).toBe('')
})
