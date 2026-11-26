// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { MobileSurface } from '../src/client/surface.ts'
const instances: MobileSurface[] = []
afterEach(() => { instances.splice(0).forEach(x => x.dispose()); document.body.innerHTML = '' })
function fixture() {
  document.body.innerHTML = `<div data-mobile-frame><div data-slot="main.conversation"><div data-phase="active">
  <div data-slot="conversation.session.header"><header><div data-test-row><div><nav><span><button disabled>Title</button><div data-slot="conversation.session.header.lineage"></div></span></nav><div data-slot="conversation.session.header.actions"><span title="Preset description"><svg><mask id="mask0_agent_preset_16"></mask></svg>Standard</span></div></div><div data-slot="conversation.session.header.utilities"><span><div data-open-target="directory"><button aria-label="Finder"><img src="data:image/png;base64,x"></button><button aria-haspopup="menu">Apps</button></div></span><span><button aria-label="More actions" data-context-menu-trigger aria-haspopup="menu" aria-busy="false">More</button></span></div><div data-conversation-header-corner><button data-sidebar-right-expand>Panel</button></div></div><div data-test-views><div role="tablist"><button role="tab" aria-selected="true">对话</button><button role="tab" aria-selected="false">轨迹</button></div><span><button aria-label="More conversation views" aria-haspopup="menu">More views</button></span></div></header></div>
  <div data-conversation-scroll><div data-composer-seat><div data-composer-card><textarea>Unsent draft</textarea></div><div>51 tokens</div></div></div>
  </div></div></div>`
  document.body.insertAdjacentHTML('beforeend', '<button data-mobile-panel-entry>Panels</button>')
  const frame = document.querySelector<HTMLElement>('[data-mobile-frame]')!
  const surface = new MobileSurface(document); instances.push(surface)
  return { frame, surface }
}
it('projects the real preset label, collapses accounted chrome and restores the original DOM', () => {
  const { frame, surface } = fixture(), original = frame.innerHTML
  const listener = vi.fn(); surface.subscribe(listener); surface.sync(frame)
  expect(surface.getSnapshot()).toBe('Standard')
  expect(surface.getActions().map(action => action.label)).toEqual(['More conversation views'])
  expect(listener).toHaveBeenCalledOnce()
  expect(document.querySelector('[data-test-row]')!.hasAttribute('data-mobile-header-hidden')).toBe(true)
  expect(document.querySelector('[data-test-views]')!.hasAttribute('data-mobile-hidden-tab')).toBe(true)
  surface.sync(frame); expect(listener).toHaveBeenCalledOnce()
  surface.dispose(); expect(frame.innerHTML).toBe(original)
})
it('keeps the official panel entry when the optional mobile replacement is unavailable', () => {
  const { frame, surface } = fixture()
  document.querySelector('[data-mobile-panel-entry]')!.remove()
  surface.sync(frame)
  expect(document.querySelector('[data-sidebar-right-expand]')!.closest('[data-mobile-header-hidden]')).toBeNull()
})
it('moves named plugin controls into overflow while preserving callbacks and ancestor navigation', () => {
  const { frame, surface } = fixture()
  const actions = document.querySelector('[data-slot="conversation.session.header.actions"]')!
  actions.insertAdjacentHTML('beforeend', '<button id="plugin-action">Plugin action</button>')
  const button = document.getElementById('plugin-action')!, owner = button.parentElement, action = vi.fn()
  button.addEventListener('click', action); surface.sync(frame)
  expect(document.querySelector('[data-test-row]')!.hasAttribute('data-mobile-header-hidden')).toBe(true)
  expect(button.hasAttribute('data-mobile-header-hidden')).toBe(true)
  expect(button.parentElement).toBe(owner)
  surface.invoke(surface.getActions().find(item => item.button === button)!)
  expect(action).toHaveBeenCalledOnce()
  document.querySelector('nav')!.insertAdjacentHTML('afterbegin', '<span><button>Parent</button></span>')
  surface.sync(frame); expect(surface.getSnapshot()).toBe('Standard')
  expect(document.querySelector('nav')!.hasAttribute('data-mobile-header-hidden')).toBe(false)
  expect(document.querySelector('[data-test-row]')!.hasAttribute('data-mobile-header-hidden')).toBe(false)
  surface.sync(undefined); expect(document.querySelector('[data-mobile-hidden-tab]')).toBeNull()
  expect(surface.getActions()).toHaveLength(0)
  expect(document.querySelector('textarea')!.value).toBe('Unsent draft')
})
it('keeps selected trajectory and unrelated views available', () => {
  const { frame, surface } = fixture()
  const tabs = document.querySelector('[role="tablist"]')!, chat = tabs.firstElementChild!, trajectory = tabs.lastElementChild!
  chat.setAttribute('aria-selected', 'false')
  trajectory.setAttribute('aria-selected', 'true'); surface.sync(frame)
  expect(document.querySelector('[data-mobile-hidden-tab]')).toBeNull()
  trajectory.setAttribute('aria-selected', 'false'); tabs.insertAdjacentHTML('beforeend', '<button role="tab">Plugin view</button>'); surface.sync(frame)
  expect(trajectory.hasAttribute('data-mobile-hidden-tab')).toBe(true)
  expect(tabs.hasAttribute('data-mobile-hidden-tab')).toBe(false)
  expect(tabs.lastElementChild!.hasAttribute('data-mobile-hidden-tab')).toBe(false)
})
it('folds the selected chat independently of tab count and restores it for another selected view', () => {
  const { frame, surface } = fixture()
  const tabs = document.querySelector('[role="tablist"]')!, chat = tabs.firstElementChild!
  surface.sync(frame)
  expect(chat.hasAttribute('data-mobile-hidden-tab')).toBe(true)
  tabs.insertAdjacentHTML('beforeend', '<button role="tab" aria-selected="false">Plugin view</button>')
  surface.sync(frame)
  expect(chat.hasAttribute('data-mobile-hidden-tab')).toBe(true)
  chat.setAttribute('aria-selected', 'false')
  tabs.lastElementChild!.setAttribute('aria-selected', 'true')
  surface.sync(frame)
  expect(chat.hasAttribute('data-mobile-hidden-tab')).toBe(false)
  expect(document.querySelector('[data-test-views]')!.hasAttribute('data-mobile-hidden-tab')).toBe(false)
})
it('restyles only the checked Room form and restores its original nodes on desktop', () => {
  const { frame, surface } = fixture()
  frame.insertAdjacentHTML('beforeend', '<div role="presentation"><div role="dialog" aria-modal="true"><div data-member="ada"></div><details><input /></details><button aria-label="Random name">Dice</button></div></div><div role="dialog" aria-modal="true"><input /></div>')
  const original = frame.innerHTML
  surface.sync(frame)
  expect(frame.querySelectorAll('[data-mobile-room-form]')).toHaveLength(1)
  expect(frame.querySelectorAll('[data-mobile-room-overlay]')).toHaveLength(1)
  surface.dispose(); expect(frame.innerHTML).toBe(original)
})

it('keeps Room navigation and worktree context while moving header actions into overflow', () => {
  const { frame, surface } = fixture()
  document.querySelector('[data-slot="conversation.session.header.lineage"]')!.innerHTML = '<button>Room parent</button>'
  document.querySelector('[data-slot="conversation.session.header.actions"]')!.insertAdjacentHTML('beforeend', '<button data-room-members>Agent Team</button>')
  document.querySelector('[data-slot="conversation.session.header.utilities"]')!.insertAdjacentHTML('beforeend', '<span role="status"><button data-git-branch aria-label="Open worktree">main</button></span>')
  surface.sync(frame)
  expect(surface.getSnapshot()).toBe('Standard')
  expect(document.querySelector('img')!.closest('[data-mobile-header-hidden]')).not.toBeNull()
  expect(document.querySelector('[aria-label="More actions"]')!.hasAttribute('data-mobile-header-hidden')).toBe(true)
  expect(document.querySelector('[data-room-members]')!.hasAttribute('data-mobile-header-hidden')).toBe(true)
  expect(surface.getActions().some(action => action.label === 'Agent Team')).toBe(true)
  for (const selector of ['[data-git-branch]', 'nav']) expect(document.querySelector(selector)!.closest('[data-mobile-header-hidden]')).toBeNull()
})

it('compacts the current title without replacing the live catalog or ancestor navigation', () => {
  const { frame, surface } = fixture()
  const nav = document.querySelector('nav')!
  nav.insertAdjacentHTML('afterbegin', '<span><button data-parent>Parent</button></span>')
  const slot = document.querySelector('[data-slot="conversation.session.header.lineage"]')!
  slot.innerHTML = '<div><span>/</span><button aria-haspopup="tree" aria-expanded="false"><span>1 个子代理</span></button></div>'
  const original = frame.innerHTML
  const count = slot.querySelector('button')!, parent = nav.querySelector<HTMLButtonElement>('[data-parent]')!
  const open = vi.fn(), back = vi.fn()
  count.addEventListener('click', open); parent.addEventListener('click', back)
  surface.sync(frame)
  expect(nav.querySelector('button:disabled')!.hasAttribute('data-mobile-header-hidden')).toBe(true)
  expect(count.previousElementSibling!.hasAttribute('data-mobile-header-hidden')).toBe(true)
  expect(count.hasAttribute('data-mobile-lineage-count')).toBe(true)
  expect(parent.closest('[data-mobile-header-hidden]')).toBeNull()
  count.querySelector('span')!.textContent = '12 个子代理'; surface.sync(frame)
  expect(count.textContent).toBe('12 个子代理')
  count.click(); parent.click(); expect(open).toHaveBeenCalledOnce(); expect(back).toHaveBeenCalledOnce()
  count.querySelector('span')!.textContent = '1 个子代理'
  surface.dispose(); expect(frame.innerHTML).toBe(original)
})
it('leaves unknown lineage shapes and interactive subagent switchers unchanged', () => {
  const { frame, surface } = fixture()
  const slot = document.querySelector('[data-slot="conversation.session.header.lineage"]')!
  slot.innerHTML = '<div><button aria-haspopup="tree">Child title</button></div>'
  surface.sync(frame)
  expect(document.querySelector('nav [data-mobile-header-hidden]')).toBeNull()
  expect(document.querySelector('[data-mobile-lineage-count]')).toBeNull()
})

it('compacts the text crumb without relying on Agent Team being present', () => {
  const { frame, surface } = fixture()
  const title = document.querySelector('nav button:disabled')!
  const plain = document.createElement('span'); plain.textContent = title.textContent
  title.replaceWith(plain)
  surface.sync(frame)
  expect(document.querySelector('[data-test-row]')!.hasAttribute('data-mobile-header-hidden')).toBe(true)
  const slot = document.querySelector('[data-slot="conversation.session.header.lineage"]')!
  slot.innerHTML = '<div><span>/</span><button aria-haspopup="tree">2 个子代理</button></div>'
  surface.sync(frame)
  expect(plain.hasAttribute('data-mobile-header-hidden')).toBe(true)
  expect(slot.querySelector('button')!.hasAttribute('data-mobile-lineage-count')).toBe(true)
})
it('keeps invitation in overflow until a real member shortcut replaces it', () => {
  const { frame, surface } = fixture()
  const actions = document.querySelector('[data-slot="conversation.session.header.actions"]')!
  actions.insertAdjacentHTML('beforeend', '<button aria-label="邀请 agent">＋ 邀请 agent</button>')
  document.body.insertAdjacentHTML('beforeend', '<button data-mobile-tools-open>+</button>')
  const invite = actions.querySelector('button')!
  surface.sync(frame)
  expect(invite.hasAttribute('data-mobile-header-hidden')).toBe(true)
  expect(surface.getActions().some(action => action.button === invite)).toBe(true)
  document.body.insertAdjacentHTML('beforeend', '<button data-mobile-members-open>Members</button>')
  surface.sync(frame)
  expect(invite.hasAttribute('data-mobile-header-hidden')).toBe(true)
  expect(surface.getActions().some(action => action.button === invite)).toBe(false)
})
it('reads the current host preset artwork and folds directory and named utility controls', () => {
  const { frame, surface } = fixture()
  document.querySelector('[title="Preset description"]')!.innerHTML = '<svg><path d="M6.51867 12.3282C7 12 8 12 9 12"/></svg>开发模式'
  const utilities = document.querySelector('[data-slot="conversation.session.header.utilities"]')!
  utilities.insertAdjacentHTML('beforeend', '<div data-open-target="directory"><button aria-label="Finder"><img src="data:image/png;base64,x"></button><button aria-haspopup="menu">More ways to open</button></div><button data-unrelated>Other</button>')
  surface.sync(frame)
  expect(surface.getSnapshot()).toBe('开发模式')
  expect(document.querySelector('[data-open-target="directory"]')!.hasAttribute('data-mobile-header-hidden')).toBe(true)
  expect(document.querySelector('[data-unrelated]')!.hasAttribute('data-mobile-header-hidden')).toBe(true)
  expect(surface.getActions().some(action => action.label === 'Other')).toBe(true)
  surface.dispose(); expect(document.querySelector('[data-open-target="directory"]')!.hasAttribute('data-mobile-header-hidden')).toBe(false)
})

it('retains library binding and worktree status as session context and projects named actions', () => {
  const { frame, surface } = fixture()
  const actions = document.querySelector('[data-slot="conversation.session.header.actions"]')!
  actions.insertAdjacentHTML('beforeend', '<button data-bound="true" aria-label="The project or book this conversation studies">学习 · 数学</button><button id="inspect" aria-label="Request inspector"><svg></svg></button>')
  document.querySelector('[data-slot="conversation.session.header.utilities"]')!.insertAdjacentHTML('beforeend', '<span role="status"><button aria-label="Open worktree">main +2 −1</button></span>')
  surface.sync(frame)
  expect(document.querySelector('[data-bound]')!.hasAttribute('data-mobile-header-hidden')).toBe(false)
  expect(document.querySelector('[role="status"]')!.hasAttribute('data-mobile-header-hidden')).toBe(false)
  expect(document.querySelector('[data-test-row]')!.hasAttribute('data-mobile-session-context')).toBe(true)
  expect(document.querySelector('#inspect')!.hasAttribute('data-mobile-header-hidden')).toBe(true)
  expect(document.querySelector('[aria-label="More conversation views"]')!.hasAttribute('data-mobile-header-hidden')).toBe(true)
  expect(surface.getActions().map(action => action.label)).toEqual(['Request inspector', 'More conversation views'])
  const inspect = document.getElementById('inspect')! as HTMLButtonElement
  inspect.disabled = true; surface.sync(frame)
  expect(surface.getActions().find(action => action.button === inspect)?.disabled).toBe(true)
})

it('styles only menus produced by an overflow action, including asynchronous and nested menus', () => {
  const { frame, surface } = fixture()
  surface.sync(frame)
  document.body.insertAdjacentHTML('beforeend', '<div id="existing" role="menu"></div>')
  const target = surface.getActions().find(action => action.label === 'More conversation views')!
  target.button.addEventListener('click', () => document.body.insertAdjacentHTML('beforeend', '<div id="owned" role="menu"></div>'))
  surface.invoke(target); surface.sync(frame)
  expect(document.getElementById('owned')!.hasAttribute('data-mobile-session-action-popup')).toBe(true)
  expect(document.getElementById('owned')!.getAttribute('data-mobile-session-action-title')).toBe('More conversation views')
  expect(document.getElementById('existing')!.hasAttribute('data-mobile-session-action-popup')).toBe(false)
  document.body.insertAdjacentHTML('beforeend', '<div id="nested" role="menu"></div>'); surface.sync(frame)
  expect(document.getElementById('nested')!.hasAttribute('data-mobile-session-action-popup')).toBe(true)
  for (const id of ['owned', 'nested']) document.getElementById(id)!.remove()
  surface.sync(frame)
  document.body.insertAdjacentHTML('beforeend', '<div id="later" role="menu"></div>'); surface.sync(frame)
  expect(document.getElementById('later')!.hasAttribute('data-mobile-session-action-popup')).toBe(false)
})

it('does not adopt an unrelated menu after a direct action', () => {
  const { frame, surface } = fixture()
  const actions = document.querySelector('[data-slot="conversation.session.header.actions"]')!
  actions.insertAdjacentHTML('beforeend', '<button aria-label="Request inspector">Inspect</button>')
  surface.sync(frame)
  surface.invoke(surface.getActions().find(action => action.label === 'Request inspector')!)
  document.body.insertAdjacentHTML('beforeend', '<div id="unrelated" role="menu"></div>')
  surface.sync(frame)
  expect(document.getElementById('unrelated')!.hasAttribute('data-mobile-session-action-popup')).toBe(false)
})

it('keeps the mobile overflow launcher out of its own action projection', () => {
  const { frame, surface } = fixture()
  const utilities = document.querySelector('[data-slot="conversation.session.header.utilities"]')!
  utilities.insertAdjacentHTML('beforeend', '<button data-mobile-session-actions-open aria-label="会话操作">···</button><div data-mobile-session-actions><button aria-label="完成">Done</button><button aria-label="请求明细">Inspect</button></div>')
  surface.sync(frame)
  const launcher = document.querySelector('[data-mobile-session-actions-open]')!
  expect(launcher.hasAttribute('data-mobile-header-hidden')).toBe(false)
  expect(document.querySelector('[data-mobile-session-actions] button')!.hasAttribute('data-mobile-header-hidden')).toBe(false)
  expect(surface.getActions().some(action => action.label === '会话操作')).toBe(false)
  expect(surface.getActions().some(action => action.label === '完成')).toBe(false)
  expect(surface.getActions().filter(action => action.label === '请求明细')).toHaveLength(0)
})

it('hides the original session context menu by its semantic trigger in any locale', () => {
  const { frame, surface } = fixture()
  const trigger = document.querySelector('[data-context-menu-trigger]')!
  trigger.setAttribute('aria-label', 'その他の操作')
  surface.sync(frame)
  expect(trigger.hasAttribute('data-mobile-header-hidden')).toBe(true)
  expect(surface.getActions().some(action => action.button === trigger)).toBe(false)
})
