export interface MobileSessionAction {
  readonly button: HTMLButtonElement
  readonly label: string
  readonly disabled: boolean
  readonly menu: boolean
}

const EMPTY_ACTIONS: readonly MobileSessionAction[] = []

/** Checked presentation anchors. Original action owners stay mounted and keep their callbacks. */
export class MobileSurface {
  private marks = new Map<HTMLElement, Set<string>>()
  private preset = ''
  private actions: readonly MobileSessionAction[] = EMPTY_ACTIONS
  private listeners = new Set<() => void>()
  private actionMenus = new Set<HTMLElement>()
  private knownMenus = new Set<HTMLElement>()
  private collectMenus = false
  private menuTimer: ReturnType<typeof setTimeout> | undefined
  private actionMenuTitle = ''
  constructor(private readonly doc: Document) {}
  readonly getSnapshot = () => this.preset
  readonly getActions = () => this.actions
  readonly subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  private publish(preset: string, actions: readonly MobileSessionAction[]) {
    const same = actions.length === this.actions.length && actions.every((action, index) => {
      const previous = this.actions[index]
      return previous?.button === action.button && previous.label === action.label && previous.disabled === action.disabled && previous.menu === action.menu
    })
    if (preset === this.preset && same) return
    this.preset = preset
    this.actions = same ? this.actions : actions
    for (const listener of this.listeners) listener()
  }
  private mark(el: HTMLElement, name: string, value = '') {
    el.setAttribute(name, value)
    const names = this.marks.get(el) ?? new Set<string>(); names.add(name); this.marks.set(el, names)
  }
  private collectAction(actions: MobileSessionAction[], button: HTMLButtonElement) {
    if (button.hasAttribute('data-mobile-session-actions-open') || button.closest('[data-mobile-session-actions]')) return
    if (button.closest('[data-mobile-header-hidden], [data-mobile-original-rename]')) return
    if (button.matches('[data-bound]') || button.closest('[role="status"]')) return
    const label = button.getAttribute('aria-label')?.trim() || button.textContent?.trim() || ''
    if (!label) return
    actions.push({ button, label, disabled: button.disabled, menu: button.getAttribute('aria-haspopup') === 'menu' })
    this.mark(button, 'data-mobile-header-hidden')
  }
  readonly invoke = (action: MobileSessionAction) => {
    if (!action.button.isConnected || action.button.disabled) return
    if (action.menu) {
      this.actionMenuTitle = action.label
      this.knownMenus = new Set(this.doc.querySelectorAll<HTMLElement>('[role="menu"], [data-context-menu]'))
      this.collectMenus = true
      clearTimeout(this.menuTimer)
      this.menuTimer = setTimeout(() => { this.collectMenus = this.actionMenus.size > 0; this.knownMenus.clear() }, 1000)
    }
    action.button.click()
  }
  sync(frame?: HTMLElement) {
    this.clearMarks()
    const root = frame?.querySelector<HTMLElement>('[data-slot="main.conversation"] > [data-phase]')
    const row = root?.querySelector<HTMLElement>('header [data-conversation-header-corner]')?.parentElement
    const ordinary = row?.querySelector('nav > span:only-child > :is(button:disabled,span:not([data-slot])) + [data-slot="conversation.session.header.lineage"]:empty')
    const actions: MobileSessionAction[] = []
    let preset = ''
    if (row) {
      for (const button of row.querySelectorAll<HTMLElement>('[data-slot="conversation.session.header.actions"] button[aria-label]')) {
        if (/^(重命名会话|Rename session)$/.test(button.getAttribute('aria-label') ?? '')) this.mark(button, 'data-mobile-original-rename')
      }
    }
    if (root?.dataset.phase === 'active' && row) {
      // The ordinary current title duplicates the mobile title. Compact only the
      // checked count dropdown; preserve ancestor links and subagent switchers.
      for (const title of row.querySelectorAll<HTMLElement>('nav > span > :is(button:disabled,span:not([data-slot]))')) {
        const slot = title.nextElementSibling
        if (slot?.getAttribute('data-slot') !== 'conversation.session.header.lineage') continue
        const count = slot.querySelector<HTMLElement>(':scope > div:only-child > button[aria-haspopup="tree"]')
        const separator = count?.previousElementSibling
        if (!count || separator?.tagName !== 'SPAN' || separator.textContent !== '/') continue
        this.mark(title, 'data-mobile-header-hidden')
        this.mark(separator as HTMLElement, 'data-mobile-header-hidden')
        this.mark(count, 'data-mobile-lineage-count')
      }
      const label = row.querySelector<HTMLElement>('[data-slot="conversation.session.header.actions"] > span[title]:has(svg :is(mask[id^="mask0_agent_preset"],path[d^="M6.51867 12.3282"]))')
      if (label) { preset = label.textContent?.trim() ?? ''; this.mark(label, 'data-mobile-header-hidden') }
      for (const target of row.querySelectorAll<HTMLElement>('[data-slot="conversation.session.header.utilities"] [data-open-target="directory"]')) this.mark(target, 'data-mobile-header-hidden')
      if (this.doc.querySelector('[data-mobile-panel-entry]')) {
        for (const button of row.querySelectorAll<HTMLElement>('[data-sidebar-right-expand]')) this.mark(button, 'data-mobile-header-hidden')
      }
      if (this.doc.querySelector('[data-mobile-members-open]:not([disabled])')) {
        for (const button of row.querySelectorAll<HTMLElement>('[data-slot="conversation.session.header.actions"] button')) {
          if (/^(＋|\+)?\s*(邀请 agent|Invite agent)$/i.test(button.textContent?.trim() ?? '')) this.mark(button, 'data-mobile-header-hidden')
        }
      }
      for (const target of row.querySelectorAll<HTMLElement>('[data-slot="conversation.session.header.utilities"] [data-context-menu-trigger]')) this.mark(target, 'data-mobile-header-hidden')
      for (const button of row.querySelectorAll<HTMLButtonElement>('[data-slot="conversation.session.header.actions"] button, [data-slot="conversation.session.header.utilities"] button')) this.collectAction(actions, button)
      // Only session context remains in the second row. Unnamed unknown content
      // stays visible rather than risking an inaccessible plugin contribution.
      const content = row.cloneNode(true) as HTMLElement
      content.querySelectorAll('[data-mobile-header-hidden], [data-mobile-original-rename], svg').forEach(el => el.remove())
      if (ordinary) content.querySelector('nav')?.remove()
      if (!content.textContent?.trim() && !content.querySelector('button, input, a, img, canvas, video, iframe, [role="button"]')) this.mark(row, 'data-mobile-header-hidden')
      else this.mark(row, 'data-mobile-session-context')
    }
    if (root?.dataset.phase === 'active') {
      const tabs = root.querySelector<HTMLElement>('header [role="tablist"]')
      const views = tabs?.parentElement
      if (tabs && views && views !== row?.parentElement) {
        for (const button of views.querySelectorAll<HTMLButtonElement>('button[aria-label]')) {
          if (!button.closest('[role="tablist"]')) this.collectAction(actions, button)
        }
        const chat = tabs.querySelector<HTMLElement>('[role="tab"]')
        if (chat?.getAttribute('aria-selected') === 'true') this.mark(chat, 'data-mobile-hidden-tab')
        const trajectory = Array.from(tabs.querySelectorAll<HTMLElement>('[role="tab"]')).find(el => /^(轨迹|Trajectory)$/i.test(el.textContent?.trim() ?? ''))
        if (trajectory && trajectory.getAttribute('aria-selected') !== 'true') this.mark(trajectory, 'data-mobile-hidden-tab')
        const content = views.cloneNode(true) as HTMLElement
        content.querySelectorAll('[data-mobile-header-hidden], [data-mobile-hidden-tab], svg').forEach(el => el.remove())
        if (!content.textContent?.trim() && !content.querySelector('button, input, a, [role="button"]')) this.mark(views, 'data-mobile-hidden-tab')
      }
      // Members remains the authoritative settings/removal view, also reachable
      // if the mobile shortcut cannot recognize a future Room action layout.
      const header = row?.parentElement
      if (header && Array.from(header.children).every(child => child.hasAttribute('data-mobile-header-hidden') || child.hasAttribute('data-mobile-hidden-tab'))) this.mark(header, 'data-mobile-header-hidden')
    }
    this.publish(preset, actions)
    if (frame) for (const dialog of frame.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')) {
      // Room invite/edit signature: preview member, name dice, advanced cwd.
      // Never style arbitrary host/plugin dialogs based on title text alone.
      if (!dialog.querySelector('[data-member]') || !dialog.querySelector('details input') || !dialog.querySelector('button[aria-label]:not([disabled])')) continue
      this.mark(dialog, 'data-mobile-room-form')
      const overlay = dialog.parentElement
      if (overlay?.getAttribute('role') === 'presentation') this.mark(overlay, 'data-mobile-room-overlay')
    }
    this.syncActionMenus()
  }
  private syncActionMenus() {
    for (const menu of this.actionMenus) {
      if (!menu.isConnected) this.actionMenus.delete(menu)
      else {
        this.mark(menu, 'data-mobile-session-action-popup')
        this.mark(menu, 'data-mobile-session-action-title', this.actionMenuTitle)
      }
    }
    if (this.collectMenus || this.actionMenus.size) {
      for (const menu of this.doc.querySelectorAll<HTMLElement>('[role="menu"], [data-context-menu]')) {
        if (this.knownMenus.has(menu) && !this.actionMenus.has(menu)) continue
        this.knownMenus.add(menu)
        this.actionMenus.add(menu)
        this.mark(menu, 'data-mobile-session-action-popup')
        this.mark(menu, 'data-mobile-session-action-title', this.actionMenuTitle)
      }
    }
    if (!this.actionMenus.size) { this.collectMenus = false; this.knownMenus.clear() }
  }
  private clearMarks() { for (const [el, names] of this.marks) for (const name of names) el.removeAttribute(name); this.marks.clear() }
  dispose() {
    clearTimeout(this.menuTimer)
    this.collectMenus = false
    this.actionMenus.clear()
    this.knownMenus.clear()
    this.clearMarks()
    this.publish('', EMPTY_ACTIONS)
    this.listeners.clear()
  }
}
