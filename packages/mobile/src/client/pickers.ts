/** Adapt checked official hero and composer menus.
 * Choices, disabled state, selection, refusal and dismissal remain with their owners. */
export class MobilePickers {
  private pending: { trigger: HTMLButtonElement; kind: 'workspace' | 'preset'; before: Set<Element>; until: number } | undefined
  private menu: HTMLElement | undefined
  private chrome: HTMLElement | undefined
  private shade: HTMLElement | undefined
  private hidden: HTMLElement[] = []
  private separators: HTMLElement[] = []
  private regions: { list: HTMLElement; footer: HTMLElement | undefined } | undefined
  private overflow: { list: HTMLElement; sync: () => void; observer: ResizeObserver | undefined } | undefined
  private coordinator: { menu: HTMLElement; trigger: HTMLButtonElement } | undefined
  constructor(private readonly doc: Document) { doc.addEventListener('click', this.click, true) }
  private readonly click = (event: Event) => {
    if (!this.doc.documentElement.hasAttribute('data-dsh-mobile')) return
    const trigger = (event.target as HTMLElement).closest<HTMLButtonElement>('button[aria-haspopup="menu"]')
    if (!trigger || trigger.getAttribute('aria-expanded') === 'true') return
    const preset = trigger.closest('[data-slot="conversation.hero.agentPreset"]')
    const workspace = trigger.closest('[data-phase="hero"]') && trigger.querySelector('svg') && trigger.parentElement?.querySelector(':scope > [data-slot="conversation.hero.workspace"]')
    if (!preset && !workspace) return
    this.pending = { trigger, kind: preset ? 'preset' : 'workspace', before: new Set(this.doc.querySelectorAll('[role=menu]')), until: Date.now() + 1000 }
  }
  private syncCoordinator() {
    if (this.coordinator && (!this.coordinator.menu.isConnected || !this.coordinator.menu.closest('[data-composer-seat]'))) this.clearCoordinator()
    if (!this.coordinator) {
      const menu = Array.from(this.doc.querySelectorAll<HTMLElement>('[data-composer-seat] [role="menu"]')).find(candidate => {
        if (candidate.parentElement?.closest('[role="menu"]')) return false
        const label = candidate.querySelector(':scope > [role="presentation"] > [role="presentation"]:first-child')
        return /^(?:Switch coordinator|切换协调者) ·/.test(label?.textContent?.trim() ?? '')
      })
      const trigger = menu?.parentElement?.querySelector<HTMLButtonElement>(':scope > button[aria-haspopup="menu"]')
      if (menu && trigger && /Coordinator|协调者/.test(trigger.textContent ?? '')) {
        menu.dataset.mobileCoordinatorMenu = ''
        this.coordinator = { menu, trigger }
      }
    }
    const current = this.coordinator
    if (current) {
      const containerLeft = current.menu.offsetParent?.getBoundingClientRect().left ?? 0
      const left = Math.max(0, Math.round(current.trigger.getBoundingClientRect().left - containerLeft))
      current.menu.style.setProperty('--mobile-coordinator-anchor-left', `${left}px`)
    }
  }
  private clearCoordinator() {
    this.coordinator?.menu.removeAttribute('data-mobile-coordinator-menu')
    this.coordinator?.menu.style.removeProperty('--mobile-coordinator-anchor-left')
    this.coordinator = undefined
  }
  sync(active: boolean) {
    if (!active) { this.clear(); return }
    this.syncCoordinator()
    if (this.menu && !this.menu.isConnected) this.clear()
    const pending = this.pending
    if (!pending) return
    if (Date.now() > pending.until || !pending.trigger.isConnected) { this.pending = undefined; return }
    const menu = Array.from(this.doc.querySelectorAll<HTMLElement>('[role=menu]')).find(el => !pending.before.has(el) && !el.parentElement?.closest('[role=menu]'))
    if (!menu) return
    this.pending = undefined; this.menu = menu
    menu.dataset.mobilePicker = pending.kind
    if (pending.kind === 'preset') for (const item of Array.from(menu.querySelectorAll<HTMLElement>('[role=menuitem]')).slice(1)) {
      if (!item.hasAttribute('data-mobile-picker-divider')) { item.setAttribute('data-mobile-picker-divider',''); this.separators.push(item) }
    }
    const zh = /^zh/i.test(this.doc.documentElement.lang || navigator.language)
    const header = this.doc.createElement('div'); header.dataset.mobilePickerChrome = ''
    const title = this.doc.createElement('strong'); title.textContent = pending.kind === 'workspace' ? (zh ? '选择工作区' : 'Choose workspace') : (zh ? '选择模式' : 'Choose mode')
    const close = this.doc.createElement('button'); close.textContent = zh ? '完成' : 'Done'; close.onclick = () => pending.trigger.click()
    header.append(title, close)
    if (pending.kind === 'workspace') {
      const input = this.doc.createElement('input'); input.type = 'search'; input.placeholder = zh ? '搜索工作区' : 'Search workspaces'; input.setAttribute('aria-label', input.placeholder)
      input.oninput = () => {
        for (const el of this.hidden) el.hidden = false
        this.hidden = []
        for (const item of menu.querySelectorAll<HTMLElement>('[role=menuitem]')) {
          // Keep the add-workspace action available when no existing directory matches.
          if (item.parentElement?.parentElement === menu.lastElementChild && menu.children.length > 2) continue
          if (!item.textContent?.toLocaleLowerCase().includes(input.value.toLocaleLowerCase()) && !item.hidden) { item.hidden = true; this.hidden.push(item) }
        }
        this.overflow?.sync()
      }
      header.append(input)
    }
    menu.prepend(header); this.chrome = header
    if (pending.kind === 'workspace') {
      const list = menu.querySelector<HTMLElement>(':scope > [role="presentation"]')
      const last = menu.lastElementChild
      const footer = last instanceof HTMLElement && last !== list && last.getAttribute('role') === 'presentation' ? last : undefined
      if (list) list.dataset.mobilePickerList = ''
      if (footer) footer.dataset.mobilePickerFooter = ''
      this.regions = list ? { list, footer } : undefined
      if (list) {
        const sync = (): void => {
          const more = list.scrollHeight > list.clientHeight + 1
          const atEnd = list.scrollTop + list.clientHeight >= list.scrollHeight - 1
          list.toggleAttribute('data-mobile-picker-list-overflow', more && !atEnd)
        }
        list.addEventListener('scroll', sync, { passive: true })
        const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(sync)
        observer?.observe(list)
        this.overflow = { list, sync, observer }
        sync()
      }
    }
    const shade = this.doc.createElement('div'); shade.dataset.mobilePickerShade = ''; shade.setAttribute('aria-hidden','true')
    // The official outside-pointer handler closes its menu, including focus restoration.
    menu.before(shade); this.shade = shade
  }
  private clear() {
    const overflow = this.overflow
    if (overflow) {
      overflow.list.removeEventListener('scroll', overflow.sync)
      overflow.observer?.disconnect()
      overflow.list.removeAttribute('data-mobile-picker-list-overflow')
    }
    this.menu?.removeAttribute('data-mobile-picker'); this.chrome?.remove(); this.shade?.remove()
    this.regions?.list.removeAttribute('data-mobile-picker-list')
    this.regions?.footer?.removeAttribute('data-mobile-picker-footer')
    for (const el of this.hidden) el.hidden = false
    for (const el of this.separators) el.removeAttribute('data-mobile-picker-divider')
    this.separators = []
    this.clearCoordinator()
    this.hidden = []; this.menu = undefined; this.chrome = undefined; this.shade = undefined; this.pending = undefined; this.regions = undefined; this.overflow = undefined
  }
  dispose() { this.doc.removeEventListener('click', this.click, true); this.clear() }
}
