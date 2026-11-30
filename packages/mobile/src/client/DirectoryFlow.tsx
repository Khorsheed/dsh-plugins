import { Fragment, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import type { DirectoryFlowOwnerProps } from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { MobileDirectoryListing } from '../protocol.ts'
import type { MobileDirectory } from './directory.ts'
import type { MobileNavigation } from './navigation.ts'
import { MobileIcon } from './MobileIcon.tsx'

export interface DirectoryInjected { directory: MobileDirectory; navigation: MobileNavigation }
const emptySubscribe = () => () => {}
const emptyWorkspaces: readonly { path: string; title: string }[] = []

function directoryCrumbs({ path, parent }: MobileDirectoryListing, home: string | undefined, homeLabel: string) {
  // The host normalizes paths. Keep Windows drive and UNC share roots intact.
  const root = /^(?:\/|[a-z]:\\|\\\\[^\\]+\\[^\\]+(?:\\|$))/i.exec(path)?.[0]
  if (!root) return [...(parent ? [{ path: parent, label: parent }] : []), { path, label: path }]

  const separator = root === '/' ? '/' : '\\'
  const crumbs = [{ path: root, label: root }]
  let full = root
  for (const segment of path.slice(root.length).split(separator).filter(Boolean)) {
    full += (full.endsWith(separator) ? '' : separator) + segment
    crumbs.push({ path: full, label: full === home ? homeLabel : segment })
  }
  const homeIndex = crumbs.findIndex(crumb => crumb.path === home)
  return crumbs.slice(Math.max(0, crumbs.length - 3, path === home ? 0 : homeIndex))
}

/** Both workspace adoption and a pure member path pick use the same read-only browser. */
export function DirectoryFlow({ open, busy, onPicked, onCancel, directory, navigation, preferSaved = false, t }: DirectoryFlowOwnerProps & DirectoryInjected & PropsLocale<'mobile'> & { preferSaved?: boolean }) {
  const id = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const more = useRef<HTMLButtonElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const home = useRef<string>(undefined)
  const controller = useRef<AbortController>(undefined)
  const [listing, setListing] = useState<MobileDirectoryListing>()
  const [requestedPath, setRequestedPath] = useState<string>()
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const [browsing, setBrowsing] = useState(!preferSaved)
  const [hidden, setHidden] = useState(false)
  const [options, setOptions] = useState(false)
  // null keeps the input out of the normal browsing and focus order.
  const [draft, setDraft] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [savedQuery, setSavedQuery] = useState('')
  const available = useSyncExternalStore(navigation.subscribe, navigation.getSnapshot)
  const feed = available?.workspaces.list
  const saved = useSyncExternalStore(feed ? listener => feed.subscribe(listener) : emptySubscribe, () => feed?.getSnapshot().items ?? emptyWorkspaces)

  const browse = async (target?: string, submittedDraft?: string) => {
    controller.current?.abort()
    const request = new AbortController()
    controller.current = request
    setLoading(true)
    setFailed(false)
    setListing(undefined)
    setRequestedPath(target)
    setBrowsing(true)
    setQuery('')
    if (scroll.current) scroll.current.scrollTop = 0
    try {
      const next = await directory.list(target, request.signal)
      if (request.signal.aborted) return
      if (target === undefined) home.current = next.path
      setListing(next)
      if (submittedDraft !== undefined) setDraft(current => current === submittedDraft ? null : current)
    } catch {
      if (!request.signal.aborted) setFailed(true)
    } finally {
      if (!request.signal.aborted) setLoading(false)
    }
  }

  useEffect(() => {
    if (open) {
      dialog.current?.showModal()
      heading.current?.focus({ preventScroll: true })
      if (!preferSaved) void browse()
    } else {
      dialog.current?.close()
      setBrowsing(!preferSaved)
      setListing(undefined)
      setRequestedPath(undefined)
      setFailed(false)
      setLoading(false)
      setSavedQuery('')
      setOptions(false)
      setDraft(null)
    }
    return () => { controller.current?.abort() }
  }, [open])

  const canGoBack = browsing && (preferSaved || saved.length > 0)
  const title = t(preferSaved ? 'directoryTitle' : browsing ? 'directoryAdd' : 'directoryWorkspaces')
  const selection = !busy && !loading && browsing && listing && (draft === null || draft === listing.path) ? listing.path : undefined
  const pathTarget = draft?.trim()
  const canGo = !busy && !!pathTarget && (!loading || pathTarget !== requestedPath)
  const searchLabel = t(browsing ? 'directorySearch' : 'directoryWorkspaceSearch')
  const filter = query.trim().toLocaleLowerCase()
  const visibleEntries = listing?.entries.filter(entry => (hidden || !entry.hidden) && entry.name.toLocaleLowerCase().includes(filter))
  const savedFilter = savedQuery.trim().toLocaleLowerCase()
  const visibleSaved = saved.filter(({ title, path }) => (title + '\n' + path).toLocaleLowerCase().includes(savedFilter))
  const closeManual = () => { setDraft(null); more.current?.focus() }
  const showSaved = () => {
    setOptions(false)
    setDraft(null)
    setBrowsing(false)
    if (scroll.current) scroll.current.scrollTop = 0
  }

  return createPortal(<dialog ref={dialog} data-mobile-dialog data-mobile-directory aria-labelledby={id}
    onClick={event => {
      if (options && event.target instanceof Element && !event.target.closest('[data-directory-options]')) setOptions(false)
    }}
    onKeyDown={event => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      if (options || draft !== null) {
        event.preventDefault()
        if (options) { setOptions(false); more.current?.focus() }
        else closeManual()
      }
    }}
    onCancel={event => { event.preventDefault(); if (!busy) onCancel() }}>
    <header>
      <button type="button" aria-label={t(canGoBack ? 'directoryBack' : 'cancel')} disabled={busy} onClick={canGoBack ? showSaved : onCancel}>
        <MobileIcon name={canGoBack ? 'back' : 'close'}/>
      </button>
      <h2 ref={heading} id={id} tabIndex={-1}>{title}</h2>
      {browsing && <div data-directory-options>
        <button ref={more} type="button" aria-label={t('directoryOptions')} disabled={busy} aria-expanded={options}
          aria-controls={id + '-options'} onClick={() => setOptions(!options)}><MobileIcon name="more"/></button>
        <div id={id + '-options'} data-directory-popover hidden={!options}>
          <label>
            <span>{t('directoryHidden')}</span>
            <input type="checkbox" role="switch" checked={hidden} disabled={busy} onChange={event => setHidden(event.target.checked)}/>
          </label>
          <button type="button" disabled={busy} onClick={() => { setDraft(draft ?? (failed ? requestedPath ?? '' : '')); setOptions(false) }}>{t('directoryManual')}</button>
        </div>
      </div>}
    </header>

    {browsing && listing && <nav data-directory-crumbs aria-label={t('directoryLocation')}>
      {directoryCrumbs(listing, home.current, t('directoryHome')).map((crumb, index) => (
        <Fragment key={crumb.path}>
          {index > 0 && <MobileIcon name="right" size={14}/>}
          {crumb.path === listing.path
            ? <span aria-current="location" title={crumb.path}>{crumb.label}</span>
            : <button type="button" title={crumb.path} disabled={busy} onClick={() => { setDraft(null); void browse(crumb.path) }}>{crumb.label}</button>}
        </Fragment>
      ))}
    </nav>}
    {(browsing ? listing !== undefined : saved.length > 0) && <label data-directory-search>
      <MobileIcon name="search" size={18}/>
      <input type="search" aria-label={searchLabel} placeholder={searchLabel}
        disabled={busy} value={browsing ? query : savedQuery} onChange={event => (browsing ? setQuery : setSavedQuery)(event.target.value)}/>
    </label>}
    {browsing && draft !== null && <form data-directory-manual onSubmit={event => {
      event.preventDefault()
      if (!canGo) return
      event.currentTarget.querySelector('input')?.blur()
      void browse(pathTarget, draft)
    }}>
      <input aria-label={t('hostPath')} value={draft} onChange={event => setDraft(event.target.value)} onFocus={event => event.currentTarget.select()}
        autoFocus autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder={t('directoryPathPlaceholder')} disabled={busy}/>
      <button type="submit" disabled={!canGo}>{t('directoryGo')}</button>
      <button type="button" disabled={busy} aria-label={t('cancel')} onClick={closeManual}><MobileIcon name="close" size={18}/></button>
    </form>}

    <div ref={scroll} data-directory-scroll>
      {!browsing ? <>
        {visibleSaved.map(item => <button data-directory-row type="button" key={item.path} disabled={busy} onClick={() => { void browse(item.path) }}>
          <MobileIcon name="folder"/><span><strong>{item.title || item.path.split(/[\\/]/).filter(Boolean).at(-1) || item.path}</strong><small>{item.path}</small></span><MobileIcon name="right" size={16}/>
        </button>)}
        {!visibleSaved.length && <p>{t(saved.length ? 'noMatches' : 'directoryNoSaved')}</p>}
      </> : <>
        {loading && <p role="status">{t('directoryLoading')}</p>}
        {failed && <p role="alert">{t('directoryError')} <button type="button" disabled={busy} onClick={() => {
          void browse(requestedPath, pathTarget === requestedPath ? draft ?? undefined : undefined)
        }}>{t('directoryRetry')}</button></p>}
        {visibleEntries?.map(entry => <button data-directory-row type="button" key={entry.path} disabled={busy} onClick={() => {
          setDraft(null)
          void browse(entry.path)
        }}><MobileIcon name="folder"/><span>{entry.name}</span><MobileIcon name="right" size={16}/></button>)}
        {visibleEntries?.length === 0 && <p>{t(filter ? 'noMatches' : 'directoryEmpty')}</p>}
        {listing?.truncated && <p>{t('directoryTruncated')}</p>}
      </>}
    </div>
    <footer>{browsing
      ? <button type="button" data-directory-confirm disabled={selection === undefined} onClick={() => { if (selection !== undefined) onPicked(selection) }}>
        {t(preferSaved ? 'directorySelect' : 'directoryAddCurrent')}
      </button>
      : <button type="button" data-directory-browse disabled={busy} onClick={() => { if (listing || loading) setBrowsing(true); else void browse() }}>
        {!preferSaved && <MobileIcon name="plus" size={19}/>}
        {t(preferSaved ? 'directoryComputer' : 'directoryAdd')}
      </button>}
    </footer>
  </dialog>, document.body)
}

export function MobileDirectoryOverlay({ directory, navigation, t }: DirectoryInjected & PropsLocale<'mobile'>) {
  const open = useSyncExternalStore(directory.subscribe, directory.getSnapshot)
  return <DirectoryFlow preferSaved open={open} busy={false} onPicked={directory.finish} onCancel={() => directory.finish(null)} onError={() => {}} directory={directory} navigation={navigation} t={t}/>
}
