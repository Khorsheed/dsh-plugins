import { roomMembersTab } from './roomActions.ts'

const REQUEST_INSPECTOR_LABELS = new Set(['请求明细', 'Request inspector'])
const WORKTREE_STATUS_LABELS = new Set(['当前会话的仓库与 worktree 状态', 'Current session repository and worktree status'])
const WORKTREE_ACTION_LABELS = new Set(['打开改动详情', 'Open the worktrees tab'])

/** Checked presentation anchors. Original action owners stay mounted and keep their callbacks. */
export class MobileSurface {
  private marks = new Map<HTMLElement, Set<string>>()
  private preset = ''
  private listeners = new Set<() => void>()
  private bindingMenus = new Set<HTMLElement>()
  private knownMenus = new Set<HTMLElement>()
  private collectMenus = false
  private menuTimer: ReturnType<typeof setTimeout> | undefined
  constructor(private readonly doc: Document) { doc.addEventListener('click', this.click, true) }
  readonly getSnapshot = () => this.preset
  readonly subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  private publish(preset: string) {
    if (preset === this.preset) return
    this.preset = preset
    for (const listener of this.listeners) listener()
  }
  private mark(el: HTMLElement, name: string, value = '') {
    el.setAttribute(name, value)
    const names = this.marks.get(el) ?? new Set<string>(); names.add(name); this.marks.set(el, names)
  }
  private show(el: HTMLElement, name: string) {
    const hidden = el.closest<HTMLElement>('[data-mobile-header-hidden]')
    if (hidden) {
      hidden.removeAttribute('data-mobile-header-hidden')
      this.marks.get(hidden)?.delete('data-mobile-header-hidden')
    }
    this.mark(el, name)
  }
  private readonly click = (event: Event) => {
    if (!(event.target instanceof Element)) return
    const trigger = event.target.closest<HTMLButtonElement>('[data-mobile-session-context] [data-bound][aria-haspopup="menu"]')
    if (!trigger || trigger.disabled) return
    this.knownMenus = new Set(this.doc.querySelectorAll<HTMLElement>('[role="menu"], [data-context-menu]'))
    this.collectMenus = true
    clearTimeout(this.menuTimer)
    this.menuTimer = setTimeout(() => { this.collectMenus = this.bindingMenus.size > 0; this.knownMenus.clear() }, 1000)
  }
  sync(frame?: HTMLElement) {
    this.clearMarks()
    const root = frame?.querySelector<HTMLElement>('[data-slot="main.conversation"] > [data-phase]')
    const row = root?.querySelector<HTMLElement>('header [data-conversation-header-corner]')?.parentElement
    let preset = ''
    if (root?.dataset.phase === 'active' && row) {
      const label = row.querySelector<HTMLElement>('[data-slot="conversation.session.header.actions"] > span[title]:has(svg :is(mask[id^="mask0_agent_preset"],path[d^="M6.51867 12.3282"]))')
      if (label) preset = label.textContent?.trim() ?? ''
      for (const nav of row.querySelectorAll<HTMLElement>('nav')) this.mark(nav, 'data-mobile-header-hidden')
      for (const target of row.querySelectorAll<HTMLElement>('[data-open-target="directory"], [data-context-menu-trigger]')) this.mark(target, 'data-mobile-header-hidden')
      const slots = row.querySelectorAll<HTMLElement>('[data-slot="conversation.session.header.actions"], [data-slot="conversation.session.header.utilities"]')
      for (const slot of slots) for (const child of Array.from(slot.children)) this.mark(child as HTMLElement, 'data-mobile-header-hidden')
      let context = false
      for (const button of row.querySelectorAll<HTMLButtonElement>('[data-bound]')) {
        if (button.disabled) continue
        this.show(button, 'data-mobile-binding-chip')
        context = true
      }
      for (const status of row.querySelectorAll<HTMLElement>('[role="status"][aria-label]')) {
        const action = status.querySelector<HTMLButtonElement>('button[aria-label]')
        if (!WORKTREE_STATUS_LABELS.has(status.getAttribute('aria-label')?.trim() ?? '') || !WORKTREE_ACTION_LABELS.has(action?.getAttribute('aria-label')?.trim() ?? '')) continue
        this.show(status, 'data-mobile-worktree-status')
        context = true
      }
      for (const button of row.querySelectorAll<HTMLButtonElement>('button[aria-label]')) {
        if (button.disabled || !REQUEST_INSPECTOR_LABELS.has(button.getAttribute('aria-label')?.trim() ?? '')) continue
        this.show(button, 'data-mobile-request-details')
        context = true
      }
      for (const button of row.querySelectorAll<HTMLElement>('[data-sidebar-right-expand]')) {
        if (this.doc.querySelector('[data-mobile-panel-entry]')) this.mark(button, 'data-mobile-header-hidden')
        else context = true
      }
      this.mark(row, context ? 'data-mobile-session-context' : 'data-mobile-header-hidden')
    }
    if (root?.dataset.phase === 'active') {
      const tabs = root.querySelector<HTMLElement>('header [role="tablist"]')
      const views = tabs?.parentElement
      if (tabs && views && views !== row?.parentElement) {
        for (const button of views.querySelectorAll<HTMLButtonElement>('button')) {
          if (!button.closest('[role="tablist"]')) this.mark(button, 'data-mobile-header-hidden')
        }
        const chat = tabs.querySelector<HTMLElement>('[role="tab"]')
        if (chat?.getAttribute('aria-selected') === 'true') this.mark(chat, 'data-mobile-hidden-tab')
        // The host does not expose view IDs on tabs. Keep Room's registration
        // (including its people slot) and fold the duplicate only when the
        // mobile shortcut offers Room's independent editor.
        if (frame?.querySelector('[data-mobile-member-editor]')) {
          const members = roomMembersTab(tabs)
          if (members) this.mark(members, 'data-mobile-hidden-tab')
        }
        const trajectory = Array.from(tabs.querySelectorAll<HTMLElement>('[role="tab"]')).find(el => /^(轨迹|Trajectory)$/i.test(el.textContent?.trim() ?? ''))
        if (trajectory && trajectory.getAttribute('aria-selected') !== 'true') this.mark(trajectory, 'data-mobile-hidden-tab')
        const content = views.cloneNode(true) as HTMLElement
        content.querySelectorAll('[data-mobile-header-hidden], [data-mobile-hidden-tab], svg').forEach(el => el.remove())
        if (!content.textContent?.trim() && !content.querySelector('button, input, a, [role="button"]')) this.mark(views, 'data-mobile-hidden-tab')
      }
      const header = row?.parentElement
      if (header && Array.from(header.children).every(child => child.hasAttribute('data-mobile-header-hidden') || child.hasAttribute('data-mobile-hidden-tab'))) this.mark(header, 'data-mobile-header-hidden')
    } else {
      clearTimeout(this.menuTimer)
      this.collectMenus = false
      this.bindingMenus.clear()
      this.knownMenus.clear()
    }
    this.publish(preset)
    if (frame) {
      for (const form of this.doc.querySelectorAll('[data-room-dialog]')) {
        const dialog = form.closest<HTMLElement>('[role="dialog"][aria-modal="true"]')
        if (dialog) this.markRoomForm(dialog, true)
      }
      for (const dialog of frame.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')) {
        if (dialog.hasAttribute('data-mobile-room-form')) continue
        // Older Room builds lack a marker. Match their checked form inside the frame.
        if (!dialog.querySelector('[data-member]') || !dialog.querySelector('details input') || !dialog.querySelector('button[aria-label]:not([disabled])')) continue
        this.markRoomForm(dialog, false)
      }
    }
    this.syncBindingMenus()
  }
  private markRoomForm(dialog: HTMLElement, modern: boolean) {
    this.mark(dialog, 'data-mobile-room-form')
    const overlay = dialog.parentElement
    if (overlay?.getAttribute('role') !== 'presentation') return
    this.mark(overlay, 'data-mobile-room-overlay')
    if (modern) this.mark(overlay, 'data-mobile-room-owner')
  }
  private syncBindingMenus() {
    for (const menu of this.bindingMenus) {
      if (!menu.isConnected) this.bindingMenus.delete(menu)
      else this.mark(menu, 'data-mobile-binding-menu')
    }
    if (this.collectMenus || this.bindingMenus.size) {
      for (const menu of this.doc.querySelectorAll<HTMLElement>('[role="menu"], [data-context-menu]')) {
        if (this.knownMenus.has(menu) && !this.bindingMenus.has(menu)) continue
        this.knownMenus.add(menu)
        this.bindingMenus.add(menu)
        this.mark(menu, 'data-mobile-binding-menu')
      }
    }
    if (!this.bindingMenus.size) { this.collectMenus = false; this.knownMenus.clear() }
  }
  private clearMarks() { for (const [el, names] of this.marks) for (const name of names) el.removeAttribute(name); this.marks.clear() }
  dispose() {
    this.doc.removeEventListener('click', this.click, true)
    clearTimeout(this.menuTimer)
    this.collectMenus = false
    this.bindingMenus.clear()
    this.knownMenus.clear()
    this.clearMarks()
    this.publish('')
    this.listeners.clear()
  }
}
