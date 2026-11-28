// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { MobileSurface } from '../src/client/surface.ts'
const instances: MobileSurface[] = []
afterEach(() => { instances.splice(0).forEach(x => x.dispose()); document.body.innerHTML = ''; vi.useRealTimers() })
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
function addBinding(label = '学习 · 数学', bound = 'true', aria = '这次对话学的项目或书') {
  const actions = document.querySelector('[data-slot="conversation.session.header.actions"]')!
  actions.insertAdjacentHTML('beforeend', `<span><button data-bound="${bound}" aria-label="${aria}" aria-haspopup="menu">${label}<svg></svg></button></span>`)
  return actions.lastElementChild!.querySelector('button') as HTMLButtonElement
}
function addRequest(label = '请求明细') {
  const utilities = document.querySelector('[data-slot="conversation.session.header.utilities"]')!
  utilities.insertAdjacentHTML('beforeend', `<span><button aria-label="${label}"><svg></svg></button></span>`)
  return utilities.lastElementChild!.querySelector('button') as HTMLButtonElement
}
function addWorktree(english = false) {
  const utilities = document.querySelector('[data-slot="conversation.session.header.utilities"]')!
  const statusLabel = english ? 'Current session repository and worktree status' : '当前会话的仓库与 worktree 状态'
  const actionLabel = english ? 'Open the worktrees tab' : '打开改动详情'
  utilities.insertAdjacentHTML('beforeend', `<span role="status" aria-label="${statusLabel}"><button aria-label="${actionLabel}"><span>main</span><span>+2 −1</span></button></span>`)
  return utilities.lastElementChild as HTMLElement
}
it('projects the real preset, folds unsupported chrome and restores the original DOM', () => {
  const { frame, surface } = fixture(), original = frame.innerHTML
  const listener = vi.fn(); surface.subscribe(listener); surface.sync(frame)
  expect(surface.getSnapshot()).toBe('Standard')
  expect(listener).toHaveBeenCalledOnce()
  expect(document.querySelector('[data-test-row]')!.hasAttribute('data-mobile-header-hidden')).toBe(true)
  expect(document.querySelector('[data-test-views]')!.hasAttribute('data-mobile-hidden-tab')).toBe(true)
  expect(document.querySelector('[data-context-menu-trigger]')!.hasAttribute('data-mobile-header-hidden')).toBe(true)
  surface.sync(frame); expect(listener).toHaveBeenCalledOnce()
  surface.dispose(); expect(frame.innerHTML).toBe(original)
})
it('keeps the official panel entry as a fallback when the mobile replacement is unavailable', () => {
  const { frame, surface } = fixture()
  document.querySelector('[data-mobile-panel-entry]')!.remove()
  surface.sync(frame)
  expect(document.querySelector('[data-sidebar-right-expand]')!.closest('[data-mobile-header-hidden]')).toBeNull()
  expect(document.querySelector('[data-test-row]')!.hasAttribute('data-mobile-session-context')).toBe(true)
})
it('keeps only binding, worktree and the direct request inspector with their original callbacks', () => {
  const { frame, surface } = fixture()
  const binding = addBinding(), worktree = addWorktree(), inspect = addRequest()
  const actions = document.querySelector('[data-slot="conversation.session.header.actions"]')!
  actions.insertAdjacentHTML('beforeend', '<span><button id="future-plugin">A future plugin action</button></span>')
  const opened = vi.fn(); inspect.addEventListener('click', opened)
  surface.sync(frame)
  expect(binding.hasAttribute('data-mobile-binding-chip')).toBe(true)
  expect(worktree.hasAttribute('data-mobile-worktree-status')).toBe(true)
  expect(inspect.hasAttribute('data-mobile-request-details')).toBe(true)
  expect(document.querySelector('[data-test-row]')!.hasAttribute('data-mobile-session-context')).toBe(true)
  expect(document.querySelector('#future-plugin')!.closest('[data-mobile-header-hidden]')).not.toBeNull()
  expect(document.querySelector('[aria-label="More conversation views"]')!.hasAttribute('data-mobile-header-hidden')).toBe(true)
  expect(document.querySelector('nav')!.hasAttribute('data-mobile-header-hidden')).toBe(true)
  inspect.click(); expect(opened).toHaveBeenCalledOnce()
  surface.sync(undefined)
  expect(document.querySelector('[data-mobile-request-details]')).toBeNull()
  expect(document.querySelector('textarea')!.value).toBe('Unsent draft')
})
it('retains independent library and canvas chips, including an actionable unbound state', () => {
  const { frame, surface } = fixture()
  const library = addBinding('绑定书', 'false'), canvas = addBinding('作品 · Agent 手记（七）', 'true', '这次对话写的作品')
  const chooseLibrary = vi.fn(), chooseCanvas = vi.fn()
  library.addEventListener('click', chooseLibrary); canvas.addEventListener('click', chooseCanvas)
  surface.sync(frame)
  expect(document.querySelectorAll('[data-mobile-binding-chip]')).toHaveLength(2)
  expect(library.dataset.bound).toBe('false')
  expect(canvas.textContent).toBe('作品 · Agent 手记（七）')
  library.click(); canvas.click()
  expect(chooseLibrary).toHaveBeenCalledOnce(); expect(chooseCanvas).toHaveBeenCalledOnce()
})
it('supports the English inspector and hides it when unavailable', () => {
  const { frame, surface } = fixture()
  const inspect = addRequest('Request inspector')
  surface.sync(frame)
  expect(inspect.hasAttribute('data-mobile-request-details')).toBe(true)
  inspect.disabled = true; surface.sync(frame)
  expect(inspect.hasAttribute('data-mobile-request-details')).toBe(false)
  expect(inspect.closest('[data-mobile-header-hidden]')).not.toBeNull()
  expect(document.querySelector('[data-test-row]')!.hasAttribute('data-mobile-header-hidden')).toBe(true)
})
it('recognizes the English worktree but does not retain arbitrary status contributions', () => {
  const { frame, surface } = fixture()
  const worktree = addWorktree(true)
  const utilities = document.querySelector('[data-slot="conversation.session.header.utilities"]')!
  utilities.insertAdjacentHTML('beforeend', '<span role="status" aria-label="Another plugin"><button>Other status</button></span>')
  surface.sync(frame)
  expect(worktree.hasAttribute('data-mobile-worktree-status')).toBe(true)
  expect(document.querySelector('[aria-label="Another plugin"]')!.hasAttribute('data-mobile-header-hidden')).toBe(true)
})
it('keeps selected trajectory and unrelated views available without a more-views overflow', () => {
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
it.each(['Members', '成员'])('folds the %s tab only while the mobile member editor is available', label => {
  const { frame, surface } = fixture()
  const tabs = frame.querySelector('[role="tablist"]')!
  tabs.insertAdjacentHTML('beforeend', `<button role="tab" aria-selected="false">${label}</button>`)
  const members = tabs.lastElementChild!
  surface.sync(frame)
  expect(members.hasAttribute('data-mobile-hidden-tab')).toBe(false)

  frame.insertAdjacentHTML('beforeend', '<button data-mobile-member-editor>Manage members</button>')
  surface.sync(frame)
  expect(members.hasAttribute('data-mobile-hidden-tab')).toBe(true)
  expect(frame.querySelector('[data-test-views]')!.hasAttribute('data-mobile-hidden-tab')).toBe(true)

  surface.sync(undefined)
  expect(members.hasAttribute('data-mobile-hidden-tab')).toBe(false)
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
it('styles Room forms portaled to the body without affecting other dialogs', () => {
  const { frame, surface } = fixture()
  document.body.insertAdjacentHTML('beforeend', '<div role="presentation"><div aria-hidden="true"></div><div role="dialog" aria-modal="true"><section data-room-dialog="invite"></section></div></div><div role="dialog" aria-modal="true"></div>')
  surface.sync(frame)
  expect(document.querySelectorAll('[data-mobile-room-form]')).toHaveLength(1)
  expect(document.querySelectorAll('[data-mobile-room-owner]')).toHaveLength(1)
  expect(frame.querySelector('[data-mobile-room-form]')).toBeNull()
  surface.sync(undefined)
  expect(document.querySelector('[data-mobile-room-form]')).toBeNull()
})

it('styles only menus opened by a binding chip and leaves their real rows and callbacks intact', () => {
  const { frame, surface } = fixture()
  const trigger = addBinding('作品 · Agent 手记（七）', 'true', '这次对话写的作品')
  surface.sync(frame)
  document.body.insertAdjacentHTML('beforeend', '<div id="existing" role="menu"></div>')
  const unbind = vi.fn()
  trigger.addEventListener('click', () => {
    document.body.insertAdjacentHTML('beforeend', '<div id="canvas-menu" role="menu"><div role="presentation"><div role="presentation">这次对话写哪块画布</div><button role="menuitem">Agent 手记（七）</button><button role="menuitem">打开画布</button><button id="unbind" role="menuitem">解除绑定</button></div></div>')
    document.getElementById('unbind')!.addEventListener('click', unbind)
  })
  trigger.click(); surface.sync(frame)
  const menu = document.getElementById('canvas-menu')!
  expect(menu.hasAttribute('data-mobile-binding-menu')).toBe(true)
  expect(document.getElementById('existing')!.hasAttribute('data-mobile-binding-menu')).toBe(false)
  expect(menu.textContent).toContain('打开画布')
  expect(menu.textContent).toContain('解除绑定')
  document.getElementById('unbind')!.click(); expect(unbind).toHaveBeenCalledOnce()
  menu.remove(); surface.sync(frame)
  document.body.insertAdjacentHTML('beforeend', '<div id="unrelated" role="menu"></div>'); surface.sync(frame)
  expect(document.getElementById('unrelated')!.hasAttribute('data-mobile-binding-menu')).toBe(false)
})
it('does not adopt an unrelated menu after the direct inspector action', () => {
  const { frame, surface } = fixture()
  addRequest().click()
  surface.sync(frame)
  document.body.insertAdjacentHTML('beforeend', '<div id="unrelated" role="menu"></div>')
  surface.sync(frame)
  expect(document.getElementById('unrelated')!.hasAttribute('data-mobile-binding-menu')).toBe(false)
})
it('restores binding menu marks and stops menu ownership on disposal', () => {
  const { frame, surface } = fixture()
  const trigger = addBinding()
  surface.sync(frame)
  trigger.addEventListener('click', () => document.body.insertAdjacentHTML('beforeend', '<div id="library-menu" role="menu"><button role="menuitem">数学（整个项目）</button><button role="menuitem">　普林斯顿微积分读本</button></div>'))
  trigger.click(); surface.sync(frame)
  expect(document.getElementById('library-menu')!.hasAttribute('data-mobile-binding-menu')).toBe(true)
  surface.dispose()
  expect(document.getElementById('library-menu')!.hasAttribute('data-mobile-binding-menu')).toBe(false)
  document.body.insertAdjacentHTML('beforeend', '<div id="after-dispose" role="menu"></div>')
  surface.sync(frame)
  expect(document.getElementById('after-dispose')!.hasAttribute('data-mobile-binding-menu')).toBe(false)
})
