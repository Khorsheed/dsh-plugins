import { editorMutation } from './localMutation.ts'
/** Optional public sidebar operations. Bodies and saved layouts stay with their owners. */
interface Feed<T> { getSnapshot(): T; subscribe(listener: () => void): () => void }
export interface MobilePanelTab { readonly id: string; readonly title: string; readonly kind: string }
export interface MobilePanelService {
  mounted: Feed<string | undefined>
  openTabs?: Feed<readonly unknown[]>
  toggleExpanded(): void
  isExpanded(): boolean
  isFullscreen?(): boolean
  enterFullscreen?(): void
  exitFullscreen?(): void
  active(): MobilePanelTab | undefined
  tabsIn?(sessionId: string): readonly MobilePanelTab[]
  focus?(tabId: string): void
  close?(tabId: string): void
  openTab?(kind: string): void
}
export interface MobilePanelSnapshot {
  readonly available: boolean
  readonly managed: boolean
  readonly expanded: boolean
  readonly docked: boolean
  readonly canResize: boolean
  readonly sessionId: string | undefined
  readonly activeId: string
  readonly tabs: readonly MobilePanelTab[]
  readonly failed: boolean
}
const EMPTY: MobilePanelSnapshot = { available: false, managed: false, docked: false, canResize: false, expanded: false, sessionId: undefined, activeId: '', tabs: [], failed: false }
const PANEL = '[data-sidebar-right-panel]'

function affectsPanel(record: MutationRecord): boolean {
  if (editorMutation(record)) return false
  const target = record.target instanceof Element ? record.target : record.target.parentElement
  if (target?.closest(PANEL)) return true
  if (record.type === 'attributes') return record.attributeName === 'data-sidebar-right-panel'
  if (target?.closest('[data-conversation-scroll] [data-slot="conversation.session"]')) return false
  return [...record.addedNodes, ...record.removedNodes].some(node =>
    node instanceof Element && (node.matches(PANEL) || !!node.querySelector(PANEL)))
}

/** Public services do actions; checked DOM anchors supply presentation-only change notifications. */
export class MobilePanels {
  private service: MobilePanelService | undefined
  private releases: (() => void)[] = []
  private listeners = new Set<() => void>()
  private snapshot = EMPTY
  private readonly observer: MutationObserver
  private active = false
  private observing = false
  private failed = false
  constructor(private readonly doc: Document) {
    this.observer = new MutationObserver(records => {
      if (records.some(affectsPanel)) this.sync()
    })
  }
  readonly getSnapshot = () => this.snapshot
  readonly subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  setActive(active: boolean): void {
    if (this.active === active) return
    this.active = active
    this.sync()
  }
  set(value: unknown): void {
    for (const release of this.releases) release()
    this.releases = []
    const service = value as Partial<MobilePanelService> | undefined
    this.service = service && typeof service.toggleExpanded === 'function' && typeof service.isExpanded === 'function'
      && typeof service.active === 'function' && typeof service.mounted?.subscribe === 'function'
      && typeof service.mounted.getSnapshot === 'function' ? service as MobilePanelService : undefined
    this.failed = false
    if (this.service) {
      this.releases.push(this.service.mounted.subscribe(this.sync))
      if (typeof this.service.openTabs?.subscribe === 'function') this.releases.push(this.service.openTabs.subscribe(this.sync))
    }
    this.sync()
  }
  private readonly sync = () => {
    const service = this.active ? this.service : undefined
    let sessionId: string | undefined
    let next = EMPTY
    try {
      sessionId = service?.mounted.getSnapshot()
      if (service && sessionId) {
        const panel = Array.from(this.doc.querySelectorAll<HTMLElement>(PANEL + '[data-sidebar-right-session]'))
          .find(element => element.dataset.sidebarRightSession === sessionId)
        const tabs = service.tabsIn?.(sessionId) ?? []
        const active = service.active()
        // Docking only changes where the touch strip lives. Keep the same tab bodies.
        const expanded = service.isExpanded()
        const wide = (this.doc.defaultView?.innerWidth ?? 0) >= 960
        const docked = expanded && !!panel && wide && service.isFullscreen?.() === false
        const canResize = wide && typeof service.isFullscreen === 'function'
          && typeof service.enterFullscreen === 'function' && typeof service.exitFullscreen === 'function'
        const managed = !!panel && !!panel.querySelector('[data-dockkit-host]') && tabs.length > 0
          && typeof service.focus === 'function' && typeof service.close === 'function' && typeof service.openTab === 'function'
          && !!active && tabs.some(tab => tab.id === active.id)
        next = { available: true, managed, sessionId, expanded, docked, canResize, activeId: active?.id ?? '',
          tabs: tabs.map(({ id, title, kind }) => ({ id, title, kind })), failed: this.failed }
      }
    } catch { /* A newer host can withdraw this optional face during scope teardown. */ }
    const shouldObserve = !!sessionId
    if (shouldObserve !== this.observing) {
      this.observing = shouldObserve
      if (shouldObserve) {
        this.doc.defaultView?.addEventListener('resize', this.sync)
        // The owner can mount or replace the anchor after publishing its session.
        this.observer.observe(this.doc.body, { subtree: true, childList: true, attributes: true,
          attributeFilter: ['data-sidebar-right-panel', 'data-sidebar-right-session', 'data-sidebar-right-open', 'data-dockkit-host', 'data-dockkit-pane-active', 'data-dockkit-float-active', 'aria-selected', 'hidden'] })
      } else {
        this.doc.defaultView?.removeEventListener('resize', this.sync)
        this.observer.disconnect()
      }
    }
    if (JSON.stringify(next) !== JSON.stringify(this.snapshot)) {
      this.snapshot = next
      for (const listener of this.listeners) listener()
    }
  }
  private run(action: (service: MobilePanelService) => void): void {
    if (!this.service || !this.snapshot.available) return
    try { action(this.service); this.failed = false } catch { this.failed = true }
    this.sync()
  }
  readonly toggle = () => this.run(service => service.toggleExpanded())
  readonly hide = () => this.run(service => { if (service.isExpanded()) service.toggleExpanded() })
  readonly toggleSize = () => this.run(service => {
    if (!this.snapshot.canResize || !this.snapshot.expanded) return
    if (this.snapshot.docked) service.enterFullscreen?.()
    else service.exitFullscreen?.()
  })
  readonly select = (id: string) => this.run(service => {
    if (this.snapshot.tabs.some(tab => tab.id === id)) service.focus?.(id)
  })
  readonly close = () => this.run(service => { if (this.snapshot.activeId) service.close?.(this.snapshot.activeId) })
  readonly add = () => this.run(service => service.openTab?.('guide'))
  dispose(): void {
    this.set(undefined)
    this.listeners.clear()
  }
}
