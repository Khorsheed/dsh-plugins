import { useEffect, useRef, useSyncExternalStore } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { MobileIcon } from './MobileIcon.tsx'
import type { MobilePanels } from './panels.ts'

export function MobilePanelNavigation({ panels, active, prepareNavigation, t, retry }: { retry?: { label: string; run(): void } | undefined; panels: MobilePanels; active: boolean; prepareNavigation: () => void } & PropsLocale<'mobile'>) {
  const state = useSyncExternalStore(panels.subscribe, panels.getSnapshot)
  const managed = active && state.managed
  const overlay = managed && state.expanded && !state.docked
  const navigation = useRef<HTMLElement>(null)
  const tabList = useRef<HTMLDivElement>(null)
  const prepare = useRef(prepareNavigation)
  prepare.current = prepareNavigation
  useEffect(() => {
    document.documentElement.toggleAttribute('data-mobile-panel-docked', active && state.docked)
    document.documentElement.toggleAttribute('data-mobile-panel-managed', managed)
    document.documentElement.toggleAttribute('data-mobile-panel-open', overlay)
    return () => {
      for (const name of ['docked', 'managed', 'open']) document.documentElement.removeAttribute('data-mobile-panel-' + name)
    }
  }, [active, managed, state.docked, overlay])
  useEffect(() => {
    if (!overlay) return
    const main = document.querySelector<HTMLElement>('[data-mobile-frame] > div:has(> [data-slot="main"], > div > [data-slot="main"])')
    const previous = main?.inert
    if (main) main.inert = true
    const nav = navigation.current
    nav?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true })
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open],[role=dialog],[role=menu]') || document.activeElement?.tagName === 'SELECT') return
      prepare.current(); panels.hide()
    }
    window.addEventListener('keydown', escape)
    return () => {
      if (main) main.inert = previous ?? false
      window.removeEventListener('keydown', escape)
      if (document.activeElement === document.body || (document.activeElement && nav?.contains(document.activeElement))) {
        document.querySelector<HTMLButtonElement>('[data-mobile-panel-entry]')?.focus({ preventScroll: true })
      }
    }
  }, [overlay, panels])
  useEffect(() => {
    if (!managed || !state.expanded) return
    navigation.current?.querySelector<HTMLElement>('[data-mobile-panel-tab][data-active=true]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [managed, state.expanded, state.activeId])
  useEffect(() => {
    const tabs = tabList.current
    if (!managed || !state.expanded || tabs === null) return
    const owner = tabs.ownerDocument
    const preventSelection = (event: Event): void => { event.preventDefault() }
    const clearTabSelection = (): void => {
      const selection = owner.getSelection()
      if (!selection || selection.isCollapsed) return
      if (tabs.contains(selection.anchorNode) || tabs.contains(selection.focusNode)) selection.removeAllRanges()
    }
    tabs.addEventListener('selectstart', preventSelection, true)
    owner.addEventListener('selectionchange', clearTabSelection)
    clearTabSelection()
    return () => {
      tabs.removeEventListener('selectstart', preventSelection, true)
      owner.removeEventListener('selectionchange', clearTabSelection)
    }
  }, [active, managed, state.docked, state.expanded])
  if (!managed || !state.expanded) return null
  return <nav ref={navigation} data-mobile-panel-navigation aria-label={t('panels')}>
    {overlay && <button type="button" aria-label={t('backToChat')} onClick={() => { prepareNavigation(); panels.hide() }}><MobileIcon name="back"/></button>}
    <div ref={tabList} role="tablist" aria-label={t('switchPanel')} data-mobile-panel-tabs onKeyDown={event => {
      const index = state.tabs.findIndex(tab => tab.id === state.activeId)
      const next = event.key === 'ArrowRight' ? (index + 1) % state.tabs.length
        : event.key === 'ArrowLeft' ? (index + state.tabs.length - 1) % state.tabs.length
          : event.key === 'Home' ? 0 : event.key === 'End' ? state.tabs.length - 1 : -1
      const target = state.tabs[next]
      if (!target) return
      event.preventDefault(); panels.select(target.id)
      event.currentTarget.querySelectorAll<HTMLButtonElement>('[role=tab]')[next]?.focus({ preventScroll: true })
    }}>
      {state.tabs.map(tab => <div key={tab.id} role="presentation" data-mobile-panel-tab data-active={tab.id === state.activeId}>
        <button type="button" role="tab" title={tab.title || tab.kind}
          aria-selected={tab.id === state.activeId} tabIndex={tab.id === state.activeId ? 0 : -1}
          onClick={() => panels.select(tab.id)}><span>{tab.title || tab.kind}</span></button>
        {tab.id === state.activeId && <button type="button" data-mobile-panel-tab-close aria-label={t('closePanel')}
          disabled={state.tabs.length === 1 && tab.kind === 'guide'} onClick={panels.close}><MobileIcon name="close" size={14}/></button>}
      </div>)}
    </div>
    {overlay && retry && <span role="status" data-mobile-panel-recovery>
      <button type="button" aria-label={retry.label + ' · ' + t('reconnect')} onClick={retry.run}>{retry.label}</button>
    </span>}
    <button type="button" aria-label={t('addPanel')} onClick={panels.add}><MobileIcon name="plus" size={20}/></button>
    {state.canResize && <button type="button" data-mobile-panel-resize aria-label={t(state.docked ? 'expandPanel' : 'dockPanel')}
      onClick={panels.toggleSize}><MobileIcon name={state.docked ? 'expand' : 'shrink'} size={20}/></button>}
    {state.failed && <span role="alert" data-mobile-panel-error>{t('panelError')}</span>}
  </nav>
}

export function MobilePanelEntry({ panels, beforeOpen, t }: { panels: MobilePanels; beforeOpen: () => void } & PropsLocale<'mobile'>) {
  const state = useSyncExternalStore(panels.subscribe, panels.getSnapshot)
  if (!state.available) return null
  return <button type="button" data-mobile-panel-entry aria-label={t('panels')} aria-expanded={state.expanded}
    onClick={() => { beforeOpen(); panels.toggle() }}><MobileIcon name="panel"/></button>
}
