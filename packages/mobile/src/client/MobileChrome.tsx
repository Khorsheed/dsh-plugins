import { PAIRING_SETTINGS_EVENT } from './pairing.ts'
import { fitsLibrary } from './layout.ts'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import { installNavigationGestures } from './gestures.ts'
import { MobileRoomNavigation } from './MobileRooms.tsx'
import type { MobileRooms } from './rooms.ts'
import { SessionRename } from './SessionRename.tsx'
import { MobileIcon } from './MobileIcon.tsx'
import { MobilePanelEntry, MobilePanelNavigation } from './MobilePanelNavigation.tsx'
import type { MobilePanels } from './panels.ts'
import { MobileLibrary } from './MobileLibrary.tsx'
import type { MobileNavigation, NavigationCapabilities, WorkbenchLink, OptionalCapability } from './navigation.ts'
import { mainSessionId } from './navigation.ts'
import type { MobilePresentation, DisplayMode } from './presentation.ts'
import type { MobilePresetNames } from './presetNames.ts'
import type { MobileSurface } from './surface.ts'
import { hasNativeAction, reportPairingSettings, supportsPairingSettings, reportChrome, requestNativeAction } from './native.ts'

export interface MobileChromeInjected {
  workbench?: OptionalCapability<WorkbenchLink>
  pairingSettings?: OptionalCapability<boolean>
  panels?: MobilePanels
  rooms?: MobileRooms
  navigation: MobileNavigation
  presentation: MobilePresentation
  presetNames: MobilePresetNames
  toggleSidebar: () => void
  connection: ConnectionHandle
}

const emptySubscribe = () => () => {}
const noLink = () => undefined
const emptyPreset = () => ''
const EMPTY_PRESET_NAMES: Readonly<Record<string, string>> = {}
const emptyPresetNames = () => EMPTY_PRESET_NAMES
function ConversationTitle({ navigation, fallback, prepareNavigation, surface, presetNames, t }: { navigation: NavigationCapabilities; fallback: string; prepareNavigation: () => void; surface?: MobileSurface; presetNames?: MobilePresetNames } & PropsLocale<'mobile'>) {
  const feed = navigation.sessions.list
  const sessions = useSyncExternalStore(useCallback(listener => feed.subscribe(listener), [feed]), useCallback(() => feed.getSnapshot(), [feed]))
  const current = mainSessionId(sessions)
  useLayoutEffect(() => prepareNavigation(), [current, prepareNavigation])
  const row = current ? sessions.byId[current] : undefined
  const presetLabel = useSyncExternalStore(surface?.subscribe ?? emptySubscribe, surface?.getSnapshot ?? emptyPreset)
  const names = useSyncExternalStore(presetNames?.subscribe ?? emptySubscribe, presetNames?.getSnapshot ?? emptyPresetNames)
  const [renaming, setRenaming] = useState(false)
  useLayoutEffect(() => setRenaming(false), [current])
  const cwd = row?.cwd?.split(/[\\/]/).filter(Boolean).at(-1)
  const projectedPreset = (row?.projectionValues as { agentPreset?: unknown } | undefined)?.agentPreset
  const preset = presetLabel || (typeof projectedPreset === 'string' ? names[projectedPreset] ?? projectedPreset : '')
  return <><span data-mobile-title-line><strong data-mobile-session-title={row && !row.blank ? '' : undefined}>{row && !row.blank ? row.title || row.displayTitle : fallback}</strong>{row && !row.blank && <button data-mobile-rename aria-label={t('renameSession')} onClick={() => { prepareNavigation(); setRenaming(true) }}><MobileIcon name="edit" size={16}/></button>}</span>{row && !row.blank && (cwd || preset) && <span data-mobile-subtitle><span title={row.cwd}>{cwd}</span>{cwd && preset && <span aria-hidden>·</span>}{preset && <span>{preset}</span>}</span>}{renaming && row && !row.blank && <SessionRename key={row.id} navigation={navigation} sessionId={row.id} title={row.title || row.displayTitle} close={() => { prepareNavigation(); setRenaming(false) }} t={t}/>}</>
}

/** One visible navigation bar, with native connection sheets when supported. */
export function MobileChrome({ presentation, presetNames, toggleSidebar, connection, navigation, rooms, panels, workbench, pairingSettings, renderFactorySlot, t }: MobileChromeInjected & PropsLocale<'mobile'> & {
  renderFactorySlot?: (name: 'settings.section.view', props: { id: string; close: () => void }) => import('react').ReactNode
}) {
  const state = useSyncExternalStore(presentation.subscribe, presentation.getSnapshot)
  const link = useSyncExternalStore(workbench?.subscribe ?? emptySubscribe, workbench?.getSnapshot ?? noLink)
  useLayoutEffect(() => {
    document.documentElement.toggleAttribute('data-mobile-workbench-open', !!link?.active && state.active)
    return () => document.documentElement.removeAttribute('data-mobile-workbench-open')
  }, [link?.active, state.active])
  const wire = useSyncExternalStore(connection.state.subscribe, connection.state.getSnapshot)
  const available = useSyncExternalStore(navigation.subscribe, navigation.getSnapshot)
  const [library, setLibrary] = useState(false), [settings, setSettings] = useState(false)
  const pairingAllowed = useSyncExternalStore(pairingSettings?.subscribe ?? emptySubscribe, pairingSettings?.getSnapshot ?? noLink)
  const canViewRequests = !!(pairingAllowed && renderFactorySlot)
  const [requests, setRequests] = useState(false)
  const remoteDialog = useRef<HTMLDialogElement>(null)
  const viewRequests = useCallback(() => {
    setSettings(false)
    setRequests(true)
  }, [])
  useEffect(() => {
    if (!canViewRequests) { setRequests(false); return }
    const open = (event: Event) => { event.preventDefault(); viewRequests() }
    window.addEventListener(PAIRING_SETTINGS_EVENT, open)
    reportPairingSettings(true)
    return () => {
      window.removeEventListener(PAIRING_SETTINGS_EVENT, open)
      reportPairingSettings(false)
    }
  }, [canViewRequests, viewRequests])
  useEffect(() => {
    if (requests && canViewRequests) remoteDialog.current?.showModal()
    else remoteDialog.current?.close()
  }, [requests, canViewRequests])
  const [wide, setWide] = useState(fitsLibrary(window))
  useEffect(() => { const resize = () => setWide(fitsLibrary(window)); window.addEventListener('resize', resize); return () => window.removeEventListener('resize', resize) }, [])
  const [connectionExpanded, setConnectionExpanded] = useState(false)
  useEffect(() => {
    setConnectionExpanded(false)
    if (wire === 'connected') return
    const timer = window.setTimeout(() => setConnectionExpanded(true), 4000)
    return () => window.clearTimeout(timer)
  }, [wire])
  const activated = useRef(false), dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (!state.active) { activated.current = false; setLibrary(false); return }
    if (available && !activated.current) { activated.current = true; setLibrary(true) }
  }, [state.active, available])
  // With the mobile library available, the official sidebar drawer opens only
  // on request (settings → workspaces). Anything else that expands it — the
  // host restoring its desktop layout after a reconnect, a fallback drawer
  // left open while navigation was missing — is closed again, so the desktop
  // sidebar and its shade never reappear over the mobile chrome or a panel.
  const drawerWanted = useRef(false)
  useEffect(() => {
    if (!state.drawer) { drawerWanted.current = false; return }
    if (state.active && available && !drawerWanted.current) toggleSidebar()
  }, [state.active, state.drawer, available, toggleSidebar])
  useEffect(() => { reportChrome(state.active); return () => reportChrome(false) }, [state.active])
  useEffect(() => {
    if (!state.active || !library || !available || wide) return
    const main = document.querySelector<HTMLElement>('[data-mobile-frame] > div:has(> [data-slot="main"], > div > [data-slot="main"])')
    if (!main) return
    const previous = main.inert; main.inert = true
    return () => { main.inert = previous }
  }, [state.active, library, available, wide])
  useEffect(() => {
    document.documentElement.toggleAttribute('data-mobile-library-open', state.active && library && !!available)
    return () => document.documentElement.removeAttribute('data-mobile-library-open')
  }, [state.active, library, available])
  useEffect(() => {
    if (!state.active || settings) return
    return installNavigationGestures(document, open => { if (available) setLibrary(open); else if (open !== state.drawer) toggleSidebar() }, toggleSidebar)
  }, [state.active, available, settings, state.drawer, toggleSidebar])
  const openLibrary = () => {
    if (window.innerWidth < 1180 || !panels?.getSnapshot().docked) panels?.hide()
    if (!available) { toggleSidebar(); return }
    if (state.drawer) toggleSidebar()
    setLibrary(current => wide ? !current : true)
  }
  const startSession = () => {
    panels?.hide()
    presentation.prepareNavigation()
    available?.workspace.startSession()
    if (state.drawer) toggleSidebar()
    setSettings(false); if (!wide) setLibrary(false)
  }
  const openSettings = () => {
    if (hasNativeAction('settings') && (!canViewRequests || supportsPairingSettings())) requestNativeAction('settings')
    else setSettings(true)
  }
  useEffect(() => { if (settings) dialog.current?.showModal(); else dialog.current?.close() }, [settings])
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || settings || requests) return
      if (library) setLibrary(false)
      else if (state.drawer) toggleSidebar()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [state.drawer, settings, requests, library, toggleSidebar])
  if (!state.active && !requests && !settings && state.mode !== 'desktop') return null
  return <>
    {!state.active && state.mode === 'desktop' && <button data-mobile-restore onClick={() => presentation.setMode('mobile')}>{t('restoreMobile')}</button>}
    {state.active && <>
      {available && <aside data-mobile-library-pane hidden={!library}>
        <nav data-mobile-library-toolbar aria-label={t('menu')}>
          <button aria-label={t('settings')} onClick={openSettings}><MobileIcon name="settings"/></button>
          {link && <button type="button" data-mobile-workbench onClick={() => {
            presentation.prepareNavigation()
            setLibrary(false)
            link.open()
          }}>{link.title()}</button>}
          <button aria-label={t('newSession')} onClick={startSession}><MobileIcon name="compose"/></button>
        </nav>
        <MobileLibrary {...(rooms ? { rooms } : {})} navigation={available} visible={library} syncing={wire !== 'connected'} t={t} onBeforeOpen={presentation.prepareNavigation} onOpen={() => { if (!wide) setLibrary(false) }} /></aside>}
      {library && available && !wide && <button type="button" data-mobile-peek-close aria-label={t('returnToConversation')} onClick={() => { presentation.prepareNavigation(); setLibrary(false) }} />}
      {state.drawer && <button data-mobile-shade aria-label={t('close')} onClick={toggleSidebar} />}
      {!link?.active && <nav data-mobile-toolbar data-library={false} aria-label={t('menu')}>
        <button aria-label={t('menu')} aria-expanded={available ? library : state.drawer} onClick={openLibrary}>
          <MobileIcon name="back"/>
        </button>
        <div data-mobile-nav-title>{(available ? <ConversationTitle navigation={available} prepareNavigation={presentation.prepareNavigation} surface={presentation.surface} presetNames={presetNames} fallback={t('newSession')} t={t} /> : <strong>{t('brand')}</strong>)}{wire !== 'connected' && !connectionExpanded && <small role="status">{t(wire ?? 'connecting')}</small>}</div>
        <div data-mobile-header-actions>
          {panels && <MobilePanelEntry panels={panels} t={t} beforeOpen={() => { presentation.prepareNavigation(); if (window.innerWidth < 1180) setLibrary(false); if (state.drawer) toggleSidebar() }}/>}
          <button data-mobile-new={!!available} aria-label={available ? t('newSession') : t('settings')} onClick={available ? startSession : openSettings}><MobileIcon name={available ? "plus" : "settings"}/></button>
        </div>
        {available && rooms && <MobileRoomNavigation rooms={rooms} navigation={available} prepareNavigation={presentation.prepareNavigation} t={t}/>}
      </nav>}
      {panels && <MobilePanelNavigation panels={panels} active={state.active}
        retry={connectionExpanded && wire !== 'connected' ? { label: t(wire === 'disconnected' ? 'disconnected' : 'sessionReconnecting'), run: () => connection.reconnect() } : undefined} prepareNavigation={presentation.prepareNavigation} t={t}/>}
      {wire !== 'connected' && connectionExpanded && <div data-mobile-connection-status role="status"><span>{t(wire ?? 'connecting')}</span><button onClick={() => connection.reconnect()}>{t('reconnect')}</button></div>}
    </>}
    {canViewRequests && <dialog ref={remoteDialog} data-mobile-remote onClose={() => setRequests(false)} aria-label={t('pairingRequests')}>
      <header><button type="button" onClick={() => setRequests(false)}>{t('done')}</button></header>
      {requests && renderFactorySlot?.('settings.section.view', { id: 'remote-connection', close: () => setRequests(false) })}
    </dialog>}
    <dialog ref={dialog} data-mobile-dialog onClose={() => setSettings(false)} aria-label={t('settings')}>
      <h2>{t('settings')}</h2>
      {available && <button data-mobile-option onClick={startSession}>{t('newSession')}</button>}
      <button data-mobile-option onClick={() => { setSettings(false); setLibrary(false); if (!state.drawer) { drawerWanted.current = true; toggleSidebar() } }}>{t('workspaces')}</button>
      {canViewRequests && <button data-mobile-option onClick={viewRequests}>{t('pairingRequests')}</button>}
      {hasNativeAction('settings') ? <button data-mobile-option onClick={() => { setSettings(false); requestNativeAction('settings') }}>{t('connectionSettings')}</button> : <><h3>{t('connection')}</h3><p>{window.location.host}</p><p>{t(wire ?? 'connecting')}</p><button onClick={() => connection.reconnect()}>{t('reconnect')}</button></>}
      <h3>{t('display')}</h3><div role="group" aria-label={t('display')}>
        {(['auto', 'mobile', 'desktop'] as const).map((mode: DisplayMode) => <button key={mode} aria-pressed={state.mode === mode} onClick={() => presentation.setMode(mode)}>{t(mode === 'auto' ? 'automatic' : mode)}</button>)}
      </div><p>{t('appearance')}</p>
      <button data-mobile-done onClick={() => setSettings(false)}>{t('done')}</button>
    </dialog>
  </>
}
