import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react'
import { Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { DirectoryListing } from '@deepseek-ai/dsh-api-remotes/client'
import type { MembersViewProps, RoomInviteInjected, RoomWorkspaceSource } from './slots.ts'
import css from './InviteDialog.module.css'

const EMPTY_WORKSPACES = { items: [] }

function workspaceName(title: string, path: string): string {
  return title || path.split(/[\\/]/).filter(Boolean).at(-1) || path
}

export function RoomDirectoryBrowser({ listDirectory, workspaces, onPicked, onClose, t }: {
  readonly listDirectory?: NonNullable<RoomInviteInjected['listDirectory']> | undefined
  readonly workspaces?: RoomWorkspaceSource | undefined
  readonly onPicked: (path: string) => void
  readonly onClose: () => void
  readonly t: MembersViewProps['t']
}): ReactNode {
  const request = useRef<AbortController | undefined>(undefined)
  const [listing, setListing] = useState<DirectoryListing | null>(null)
  const [path, setPath] = useState('')
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const [tab, setTab] = useState<'workspaces' | 'browse'>(workspaces === undefined ? 'browse' : 'workspaces')
  const [workspaceQuery, setWorkspaceQuery] = useState('')
  const [directoryQuery, setDirectoryQuery] = useState('')
  const [showHidden, setShowHidden] = useState(false)
  const subscribeWorkspaces = useCallback((listener: () => void) => workspaces?.subscribe(listener) ?? (() => {}), [workspaces])
  const workspaceSnapshot = useSyncExternalStore(
    subscribeWorkspaces,
    () => workspaces?.getSnapshot() ?? EMPTY_WORKSPACES,
  )

  const load = useCallback(async (target?: string): Promise<void> => {
    if (listDirectory === undefined) return
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setLoading(true)
    setFailed(false)
    setListing(null)
    setPath(target ?? '')
    setDirectoryQuery('')
    try {
      const next = await listDirectory(target, controller.signal)
      if (controller.signal.aborted) return
      setListing(next)
      setPath(next.path)
    } catch {
      if (!controller.signal.aborted) setFailed(true)
    } finally {
      if (request.current === controller) setLoading(false)
    }
  }, [listDirectory])

  useEffect(() => {
    if (tab === 'browse') void load()
    return () => { request.current?.abort() }
  }, [load])

  const openBrowse = (): void => {
    setTab('browse')
    if (listing === null && !loading && !failed) void load()
  }
  const submitPath = (event: FormEvent): void => {
    event.preventDefault()
    const target = path.trim()
    if (target !== '' && !loading) void load(target)
  }
  const title = t('directory.title')
  const workspaceNeedle = workspaceQuery.trim().toLocaleLowerCase()
  const visibleWorkspaces = workspaceSnapshot.items.filter(workspace =>
    workspaceNeedle === '' || `${workspace.title}\n${workspace.path}`.toLocaleLowerCase().includes(workspaceNeedle))
  const directoryNeedle = directoryQuery.trim().toLocaleLowerCase()
  const visibleEntries = (listing?.entries ?? []).filter(entry =>
    (showHidden || !entry.hidden || directoryNeedle.startsWith('.'))
    && (directoryNeedle === '' || entry.name.toLocaleLowerCase().includes(directoryNeedle)))

  return (
    <Modal open headless title={title} onClose={onClose} className={`${css.card ?? ''} ${css.cardEdit ?? ''}`}>
      <div className={css.sheet} data-room-dialog="directory">
        <div className={css.title}>{title}</div>
        {workspaces !== undefined && (
          <div className={css.directoryTabs} aria-label={t('directory.sources')}>
            <button type="button" className={css.directoryTab} aria-pressed={tab === 'workspaces'} onClick={() => { setTab('workspaces') }}>
              {t('directory.workspaces')}
            </button>
            {listDirectory !== undefined && (
              <button type="button" className={css.directoryTab} aria-pressed={tab === 'browse'} onClick={openBrowse}>
                {t('directory.browse')}
              </button>
            )}
          </div>
        )}
        {tab === 'workspaces' && workspaces !== undefined ? (
          <>
            <input
              type="search"
              className={css.input}
              value={workspaceQuery}
              aria-label={t('directory.workspaceSearch')}
              placeholder={t('directory.workspaceSearch')}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              data-modal-autofocus
              onChange={event => { setWorkspaceQuery(event.target.value) }}
            />
            <div className={css.directoryList}>
              {visibleWorkspaces.map(workspace => (
                <button key={workspace.workspaceId} type="button" className={css.workspaceEntry} onClick={() => { onPicked(workspace.path) }}>
                  <span className={css.workspaceTitle}>{workspaceName(workspace.title, workspace.path)}</span>
                  <span className={css.workspacePath}>{workspace.path}</span>
                </button>
              ))}
              {visibleWorkspaces.length === 0 && <span className={css.hint}>{t('directory.workspaceEmpty')}</span>}
            </div>
          </>
        ) : (
          <>
            <form className={css.directoryPath} onSubmit={submitPath}>
              <label className={css.field}>
                <span className={css.label}>{t('directory.path')}</span>
                <input
                  className={css.input}
                  value={path}
                  aria-label={t('directory.path')}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  data-modal-autofocus
                  onChange={event => { setPath(event.target.value) }}
                />
              </label>
              <button type="submit" className={css.browse} disabled={loading || path.trim() === ''}>{t('directory.go')}</button>
            </form>
            {listing !== null && listing.crumbs.length > 0 && (
              <nav className={css.directoryCrumbs} aria-label={t('directory.breadcrumbs')}>
                {listing.crumbs.map((crumb, index) => (
                  <span key={crumb.path} className={css.directoryCrumb}>
                    {index > 0 && <span aria-hidden>›</span>}
                    <button type="button" className={css.browse} disabled={loading} onClick={() => { void load(crumb.path) }}>
                      {crumb.name || crumb.path}
                    </button>
                  </span>
                ))}
              </nav>
            )}
            {listing !== null && !failed && (
              <div className={css.directoryTools}>
                <input
                  type="search"
                  className={`${css.input ?? ''} ${css.directorySearch ?? ''}`}
                  value={directoryQuery}
                  aria-label={t('directory.search')}
                  placeholder={t('directory.search')}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  onChange={event => { setDirectoryQuery(event.target.value) }}
                />
                <label className={css.hiddenToggle}>
                  <input type="checkbox" checked={showHidden} onChange={event => { setShowHidden(event.target.checked) }} />
                  {t('directory.hidden')}
                </label>
              </div>
            )}
            <div className={css.directoryList} aria-busy={loading}>
              {loading && <span className={css.hint} role="status">{t('directory.loading')}</span>}
              {failed && !loading && (
                <div className={css.directoryMessage}>
                  <span className={css.error} role="alert">{t('directory.failed')}</span>
                  <button type="button" className={css.browse} onClick={() => { void load(path.trim() || undefined) }}>{t('directory.retry')}</button>
                </div>
              )}
              {!loading && !failed && visibleEntries.map(entry => (
                <button key={entry.path} type="button" className={css.directoryEntry} onClick={() => { void load(entry.path) }}>
                  <span>{entry.name}</span><span aria-hidden>›</span>
                </button>
              ))}
              {!loading && !failed && listing !== null && visibleEntries.length === 0 && (
                <span className={css.hint}>{t(listing.entries.length === 0 ? 'directory.empty' : 'directory.noMatches')}</span>
              )}
            </div>
            {listing?.truncated === true && <span className={css.hint}>{t('directory.truncated')}</span>}
          </>
        )}
        <div className={css.buttons} data-room-dialog-footer>
          <button type="button" className={css.button} onClick={onClose}>{t('invite.cancel')}</button>
          {tab === 'browse' && (
            <button type="button" className={css.primary} disabled={loading || listing === null} onClick={() => { if (listing !== null) onPicked(listing.path) }}>
              {t('directory.select')}
            </button>
          )}
        </div>
      </div>
    </Modal>
  )
}
