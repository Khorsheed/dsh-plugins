import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { GROUPING_KEY, SESSION_PAGE_SIZE, groupSessions, mainSessionId, pageSessionGroups, recentSessions } from './navigation.ts'
import type { LibraryGrouping, NavigationCapabilities } from './navigation.ts'
import type { MobileRooms } from './rooms.ts'
import { CatalogReads } from './catalogReads.ts'
import { MobileIcon } from './MobileIcon.tsx'
import { hasNativeAction, requestNativeAction } from './native.ts'
import { MOBILE_STARTUP_MARK, afterMobilePaint, markMobileStartup } from './performance.ts'

type Props = PropsLocale<'mobile'> & { rooms?: MobileRooms; navigation: NavigationCapabilities; onOpen: () => void; onBeforeOpen?: () => void; visible?: boolean; syncing?: boolean }

/** Browse official metadata; the official workspace service remains the only navigation writer. */
export function MobileLibrary({ rooms, navigation, onOpen, onBeforeOpen, visible = true, syncing = false, t }: Props) {
  const reads = useMemo(() => new CatalogReads(), [navigation.sessions])
  const sessionFeed = navigation.sessions.list, workspaceFeed = navigation.workspaces.list
  // Official feeds may expose prototype methods. Keep their receiver and stable subscriptions.
  const sessions = useSyncExternalStore(useCallback(listener => sessionFeed.subscribe(listener), [sessionFeed]), useCallback(() => sessionFeed.getSnapshot(), [sessionFeed]))
  const workspaces = useSyncExternalStore(useCallback(listener => workspaceFeed.subscribe(listener), [workspaceFeed]), useCallback(() => workspaceFeed.getSnapshot(), [workspaceFeed]))
  const [query, setQuery] = useState(''), [searching, setSearching] = useState(false), [error, setError] = useState(false)
  const [grouping, setGrouping] = useState<LibraryGrouping>(() => {
    try { return localStorage.getItem(GROUPING_KEY) === 'workspace' ? 'workspace' : 'time' } catch { return 'time' }
  })
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())
  const [limit, setLimit] = useState(SESSION_PAGE_SIZE), [metadataReady, setMetadataReady] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const sessionsReadyMarked = useRef(false), libraryPaintMarked = useRef(false)
  useEffect(() => {
    if (!visible || sessions.phase !== 'ready' || sessionsReadyMarked.current) return
    sessionsReadyMarked.current = true
    markMobileStartup(MOBILE_STARTUP_MARK.sessionsReady)
  }, [visible, sessions.phase])
  useEffect(() => {
    if (!visible || sessions.phase !== 'ready' || libraryPaintMarked.current) return
    return afterMobilePaint(() => {
      libraryPaintMarked.current = true
      setMetadataReady(true)
      markMobileStartup(MOBILE_STARTUP_MARK.libraryPaint)
    })
  }, [visible, sessions.phase])
  const pending = sessions.phase !== 'ready'
  const [recent, setRecent] = useState<{ id: typeof sessions.ids[number]; title: string }[]>([])
  const [slow, setSlow] = useState(false)
  const [retrying, setRetrying] = useState(false)
  const refresh = useCallback(() => navigation.sessions.refresh().catch(() => {}), [navigation.sessions])
  useEffect(() => {
    setRecent([])
    setSlow(false)
    if (!pending || !visible) return
    const controller = new AbortController()
    // A failed initial read stays pending until another pull succeeds.
    // The official service shares an existing pull within the same generation.
    const timer = window.setTimeout(() => {
      setSlow(true)
      if (document.visibilityState === 'visible' && navigator.onLine !== false) void refresh()
    }, 12_000)
    if (window.__DSH_MOBILE_SHELL__?.bridgeVersion === 1 && typeof window.fetch === 'function') {
      void window.fetch('/dsh-mobile/recent', { cache: 'no-store', signal: controller.signal })
        .then(async response => response.ok ? response.json() : [])
        .then(items => {
          if (controller.signal.aborted || !Array.isArray(items)) return
          setRecent(items.slice(0, 16).filter(item => typeof item?.id === 'string' && typeof item?.title === 'string'))
        }).catch(() => { /* Legacy hosts and viewers wait for the regular feed. */ })
    }
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [sessionFeed, pending, visible, refresh])
  const rows = useMemo(() => recentSessions(sessions, workspaces.archivedSessionIds, query), [sessions, workspaces.archivedSessionIds, query])
  const preview = pending && !rows.length && !sessions.ids.length
    ? recent.filter(row => !workspaces.archivedSessionIds.includes(row.id)
      && row.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())) : []
  const current = useMemo(() => mainSessionId(sessions), [sessions])
  const groups = useMemo(() => groupSessions(rows, grouping, { today: t('today'), yesterday: t('yesterday'), earlier: t('earlier'), workspace: t('unassignedWorkspace') }), [rows, grouping, t])
  const pageGroups = useMemo(() => pageSessionGroups(groups, limit), [groups, limit])
  const openSession = (id: typeof sessions.ids[number]) => {
    try { onBeforeOpen?.(); navigation.workspace.openSession(id); setError(false); onOpen() }
    catch { setError(true) }
  }
  const chooseGrouping = (value: LibraryGrouping) => {
    setLimit(SESSION_PAGE_SIZE)
    setGrouping(value)
    try { localStorage.setItem(GROUPING_KEY, value) } catch { /* Restricted storage keeps this preference in memory. */ }
  }
  const updateQuery = (value: string) => { setLimit(SESSION_PAGE_SIZE); setQuery(value) }
  return <section data-mobile-library aria-label={t('menu')}>
    <header data-mobile-library-header>
      <h1>{t('menu')}</h1>
      <div data-mobile-grouping role="group" aria-label={t('grouping')}>
        {(['time', 'workspace'] as const).map(value => <button key={value} aria-pressed={grouping === value} onClick={() => chooseGrouping(value)}>{t(value === 'time' ? 'byTime' : 'byWorkspace')}</button>)}
      </div>
    </header>
    <div data-mobile-recents>
      {error && <p role="alert">{t('navigationError')}</p>}
      {pending && !rows.length ? <section data-mobile-session-group>
        <h2 role="status">{t(preview.length ? 'recentSync' : 'loadingSessions')}</h2>
        {slow && <button type="button" data-mobile-load-more disabled={retrying} onClick={() => {
          setRetrying(true)
          void refresh().finally(() => setRetrying(false))
        }}>{t('retryList')}</button>}
        {preview.length > 0 && <ul>{preview.map(row => <li key={row.id}>
          <button type="button" data-mobile-session data-mobile-session-id={row.id} onClick={() => openSession(row.id)}><span data-mobile-session-copy><strong>{row.title}</strong></span></button>
        </li>)}</ul>}
      </section> : rows.length === 0 ? <p data-mobile-empty role="status">{query ? t('noMatches') : t('noSessions')}</p> : pageGroups.map(group => {
        const open = grouping === 'time' || !!query.trim() || !collapsed.has(group.key)
        return <section key={group.key} data-mobile-session-group>
          {grouping === 'workspace' ? <button data-mobile-workspace-group aria-expanded={open} onClick={() => setCollapsed(previous => {
            const next = new Set(previous); next.has(group.key) ? next.delete(group.key) : next.add(group.key); return next
          })}><MobileIcon name="folder" size={18}/><strong>{group.label}</strong><small>{group.total}</small><MobileIcon name={open ? "down" : "right"} size={18}/></button> : <h2>{group.label}</h2>}
          {open && <ul>{group.rows.map(row => <li key={row.id}>
            <button data-mobile-session data-mobile-session-id={row.id} aria-current={current === row.id ? 'page' : undefined} onClick={() => openSession(row.id)}>
              <span data-mobile-session-copy><strong>{row.title || (row.blank ? t('newSession') : row.displayTitle)}</strong><SessionMetadata row={row} sessions={navigation.sessions} reads={reads} visible={visible && metadataReady} {...(rooms ? { rooms } : {})} t={t}/></span>
              {row.running ? <span data-mobile-activity role="status">{t(syncing ? 'syncing' : 'running')}</span> : <time dateTime={new Date(row.updatedAt).toISOString()}>{new Date(row.updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</time>}
            </button>
          </li>)}</ul>}
        </section>
      })}
      {rows.length > limit && <button type="button" data-mobile-load-more onClick={() => setLimit(value => value + SESSION_PAGE_SIZE)}>{t('loadMore')}</button>}
    </div>
    <footer data-mobile-search-dock>
      <label data-mobile-search><MobileIcon name="search" size={20}/><input ref={input} type="search" enterKeyHint="search" autoComplete="off" value={query} onFocus={() => setSearching(true)} onChange={e => updateQuery(e.target.value)} placeholder={t('searchTitles')} aria-label={t('searchTitles')}/></label>
      {searching ? <button data-mobile-search-cancel aria-label={t('cancel')} onClick={() => { updateQuery(''); setSearching(false); input.current?.blur() }}><MobileIcon name="close"/></button> : hasNativeAction('scan') && <button data-mobile-scan aria-label={t('scan')} onClick={() => requestNativeAction('scan')}><MobileIcon name="scan"/></button>}
    </footer>
  </section>
}

const emptyRoomSubscribe = () => () => {}
const emptyRoomSnapshot = () => 0
function SessionMetadata({ row, sessions, reads, visible, rooms, t }: { row: ReturnType<typeof recentSessions>[number]; sessions: NavigationCapabilities['sessions']; reads: CatalogReads; visible: boolean; rooms?: MobileRooms } & PropsLocale<'mobile'>) {
  const ref = useRef<HTMLElement>(null)
  useSyncExternalStore(rooms?.subscribe ?? emptyRoomSubscribe, rooms?.getSnapshot ?? emptyRoomSnapshot)
  useEffect(() => {
    if (!visible || !ref.current) return
    let cancel: (() => void) | undefined
    const enter = () => {
      if (cancel) return
      // Cold list hints may omit titles. Read the official projection store without
      // retaining/opening a Session; queued title reads take priority over Room scans.
      const cancelTitle = !row.title && !row.blank && typeof sessions.refreshProjections === 'function'
        ? reads.add(async () => { await sessions.refreshProjections(row.id) }, 0)
        : undefined
      const cancelRoom = rooms?.available()
        ? reads.add(async () => { await rooms.refresh(row.id) })
        : undefined
      cancel = () => { cancelTitle?.(); cancelRoom?.() }
    }
    const leave = () => { cancel?.(); cancel = undefined }
    if (typeof IntersectionObserver === 'undefined') { enter(); return leave }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) enter()
      else leave()
    }, { root: ref.current.closest('[data-mobile-recents]') })
    observer.observe(ref.current)
    return () => { observer.disconnect(); leave() }
  }, [rooms, row.id, row.title, row.blank, sessions, reads, visible])
  const state = rooms?.get(row.id), count = state ? state.members.length : state === null || !rooms?.available() ? 1 : '…'
  return <small ref={ref}>{(row.cwd ?? '').split(/[\\/]/).filter(Boolean).at(-1) || t('unassignedWorkspace')} · {count} {t('memberUnit')}</small>
}
