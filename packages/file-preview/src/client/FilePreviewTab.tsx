/**
 * The file-preview right-Sidebar tab body — **both host lines** (the plan-B
 * embedding into the official document tab landed and was vetoed the same
 * day, 2026-09-24): the session's touched files as a
 * full-height list, navigating IN-TAB to a detail view on row click. The
 * tab type claims `dsh-resource://file/**` at the extension band, which the
 * rc.1 tab registry kept outranking the official document tab's fallback
 * band — so file clicks (file tree, mentions, deliverables row, turn card)
 * land here with this package's full chrome, and only the declined suffixes
 * (pdf, archives, binaries) fall through to the official tab.
 *
 * The detail view is the SHARED content pane (@khorsheed/dsh-client-ui-content-preview)
 * with this plugin's adapter (preview.ts): the pane owns the title/path rows,
 * the copy-path / show-in-folder / open-in-IDE (split, app-listed) gestures,
 * the content⇄change-history switch, the sandboxed HTML tiers, content search
 * and the markdown/JSON/CSV renderings; this file supplies the read, the IDE
 * choices and the 改动记录 body (the shared DiffHistory). Being our own view it
 * works for outside-workspace files too (reveal/openExternal take absolute
 * paths, and the host `read` resolves them) — they are no longer list-only
 * rows. The mention wrap routes prose opens through the same claim, so a
 * mentioned file lands in this page too.
 *
 * Navigation params (`openTab('file-preview', { params: { path } })`, the
 * turn card's outside-workspace gesture) select the path on arrival — which
 * lands directly on the detail view. Explicit line navigation delegates only
 * an in-workspace source file whose selected official renderer supports lines.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { parseFileAddress, resolveWorkspacePath } from '@deepseek-ai/dsh-util-workspace-path'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import { FileTypeIcon } from '@deepseek-ai/dsh-client-ui-primitives'
import { IconGlobeOutlineMedium, IconRefreshOutlineMedium } from './icons.tsx'
import {
  ContentPane, type PreviewView, type SaveOutcome, type SaveRequest,
} from '@khorsheed/dsh-client-ui-content-preview/src/client/index.ts'
import { browserOnHost } from '@khorsheed/dsh-client-ui-panel-kit/src/client/index.ts'
import type { FilePreviewEntry, FilePreviewRead } from '../types.ts'
import type { SessionId } from '@deepseek-ai/dsh-api-remotes/client'
import type { FilePreviewTabProps, FilePreviewTabInjected } from './contract.ts'
import { DiffHistory } from './DiffHistory.tsx'
import { listIdes, pickFileManager } from './open-in-app.ts'
import { previewTranslator, structuredLabels, toPreviewRead } from './preview.ts'
import { basename, highlightMatch, isWithinWorkspace, matchesQuery, parentPath, relativeToCwd, sortByLatest } from './path-utils.ts'
import { supportsSourceLines } from './source-lines.ts'
import css from './FilePreviewTab.module.css'

function selectSessionDirectory(state: SessionListState, sessionId: SessionId): string | undefined {
  const row = state.byId[sessionId]
  const projected = state.projectionsBySession[sessionId]?.values?.workingDirectory ?? row?.projectionValues?.workingDirectory
  return typeof projected === 'string' ? projected : row?.cwd
}

function normalizedSourcePath(cwd: string, path: string): string {
  const resolved = resolveWorkspacePath(cwd, path).replaceAll('\\', '/')
  const prefix = resolved.startsWith('//') ? '//' : resolved.startsWith('/') ? '/'
    : /^[A-Za-z]:\//.test(resolved) ? resolved.slice(0, 3) : ''
  const parts: string[] = []
  for (const part of resolved.slice(prefix.length).split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      if (parts.length > 0) parts.pop()
      else if (prefix === '') parts.push(part)
    } else parts.push(part)
  }
  return `${prefix}${parts.join('/')}` || prefix || '.'
}

/** One detail view: header (back + breadcrumb + actions) over the preview pane. */
function DetailView(props: {
  readonly sessionId: SessionId
  readonly path: string
  readonly entry: FilePreviewEntry | undefined
  readonly cwd: string | undefined
  readonly apps: readonly string[] | null
  readonly readFile: FilePreviewTabInjected['readFile']
  readonly readFullFile: FilePreviewTabInjected['readFullFile']
  readonly writeFile: FilePreviewTabInjected['writeFile']
  readonly copyPath: FilePreviewTabInjected['copyPath']
  readonly revealFolder: FilePreviewTabInjected['revealFolder']
  readonly openInIde: FilePreviewTabInjected['openInIde']
  readonly onBack: () => void
  /** Open another file in this tab's detail view (a markdown link). */
  readonly onOpenFile: (path: string) => void
  readonly t: FilePreviewTabProps['t']
}): ReactNode {
  const { sessionId, path, entry, cwd, apps, readFile, readFullFile, writeFile, copyPath, revealFolder, openInIde, onBack, onOpenFile, t } = props
  const [read, setRead] = useState<FilePreviewRead | null>(null)
  const [error, setError] = useState<string | null>(null)
  // The content⇄change-history view is the caller's state (the kernel only
  // renders the switch); a new selection starts on the content.
  const [view, setView] = useState<PreviewView>('content')
  const fileManager = apps === null ? undefined : pickFileManager(apps)
  const ides = apps === null ? [] : listIdes(apps)
  const [ideChoice, setIdeChoice] = useState<string | undefined>(ides[0]?.id)
  const currentIde = ides.find(entry => entry.id === ideChoice) ?? ides[0]
  useEffect(() => { setView('content') }, [path])
  // The header shows the host-resolved absolute spelling (the same one the
  // copy/open gestures act on) as a segmented breadcrumb: directory segments
  // dimmed with ' / ' between them (the official files header's reading), the
  // file name solid. Long segments ellipsize individually; the name never
  // truncates.
  const displayPath = resolveWorkspacePath(cwd, path)
  const showTabs = entry !== undefined && entry.diffs.length > 0

  // Fetch the current content for the content tab; a stale answer (selection
  // moved) is dropped by the effect cleanup.
  useEffect(() => {
    let cancelled = false
    setRead(null)
    setError(null)
    void readFile(sessionId, path).then((result) => {
      if (cancelled) return
      if (result.ok) setRead(result.value)
      else setError(result.error.message)
    })
    return () => { cancelled = true }
  }, [sessionId, path, readFile])

  // The pane's reload gesture re-reads the same file. Unlike a fresh selection
  // the old read is NOT cleared first — the panel keeps showing it in flight,
  // and a failure keeps it in state, reported through the same error slot. An
  // answer landing after the selection moved is dropped.
  const pathRef = useRef(path)
  pathRef.current = path
  const fullRead = useRef(false)
  useEffect(() => { fullRead.current = false }, [path])
  const reload = (): Promise<void> => {
    const target = path
    const read = fullRead.current ? readFullFile : readFile
    return read(sessionId, target).then((result) => {
      if (pathRef.current !== target) return
      if (result.ok) { setRead(result.value); setError(null) }
      else setError(result.error.message)
    })
  }
  const loadFull = (): Promise<boolean> => {
    const target = path
    return readFullFile(sessionId, target).then((result) => {
      if (pathRef.current !== target) return false
      if (!result.ok) {
        setError(result.error.message)
        return false
      }
      setRead(result.value)
      setError(null)
      fullRead.current = result.value.kind === 'text' && result.value.truncated !== true
      return fullRead.current
    }, (error: unknown) => {
      if (pathRef.current === target) setError(error instanceof Error ? error.message : String(error))
      return false
    })
  }

  // The pane's save: write, then re-read so the pane leaves edit mode onto
  // what is on disk. Editing is a host-machine gesture for now — a phone
  // through the tunnel reads only (decided 2026-10-24).
  const save = (request: SaveRequest): Promise<SaveOutcome> =>
    writeFile(sessionId, path, request.content, request.base).then((result) => {
      if (!result.ok) return { ok: false, reason: 'error', message: result.error.message }
      if (!result.value.ok) return result.value
      return reload().then(() => ({ ok: true }))
    })

  // The markdown preview's local images: the same `read` answers an image
  // path with its host-served image address (the pane makes it absolute).
  const loadImage = (target: string): Promise<string | undefined> =>
    readFile(sessionId, target).then(result => (result.ok && result.value.kind === 'image' ? result.value.url : undefined))

  return (
    <div className={css.detail}>
      <ContentPane
        key={path}
        path={path}
        sessionId={sessionId}
        read={read === null ? null : toPreviewRead(read)}
        loading={read === null && error === null}
        error={error}
        displayPath={displayPath}
        onBack={onBack}
        onCopyPath={() => copyPath(path)}
        onReload={reload}
        onLoadFull={loadFull}
        resolveImage={loadImage}
        onOpenFile={(target) => { onOpenFile(target) }}
        {...(browserOnHost() ? { onSave: save } : {})}
        chrome={{
          ...(fileManager === undefined ? {} : { openFolder: () => { revealFolder(path) } }),
          ...(currentIde === undefined
            ? {}
            : {
              openIDE: () => { openInIde(path, currentIde.id) },
              ideChoices: ides.map(ide => ({ id: ide.id, label: ide.label })),
              onIdeChoice: (id: string) => { setIdeChoice(id); openInIde(path, id) },
            }),
        }}
        {...(showTabs ? { diffView: <DiffHistory entry={entry} t={t} />, view, onViewChange: setView } : {})}
        labels={structuredLabels(t)}
        t={previewTranslator(t)}
      />
    </div>
  )
}

/**
 * The file-preview tab body.
 * @param props - composed props (runtime + store + injected + locale shares).
 */
export function FilePreviewTab(props: FilePreviewTabProps): ReactNode {
  const {
    useTabInfo, sessionId, useSessions, useStore, actions, listFiles, readFile, readFullFile, writeFile,
    copyPath, revealFolder, openInIde, loadOpenInApps, openSourceLine, t,
  } = props
  const { useOpenInApps, useDocumentPreviews } = props
  const { tab } = useTabInfo()
  const { signal, navigation } = tab
  const cwd = useSessions(s => selectSessionDirectory(s, sessionId))
  const apps = useOpenInApps(value => value)
  const previewDefinitions = useDocumentPreviews(value => value)
  const list = useStore(s => s.list)
  const listLoading = useStore(s => s.listLoading)
  const listError = useStore(s => s.listError)
  const listRequestRev = useStore(s => s.listRequestRev)
  const selectedPath = useStore(s => s.selected[tab.id] ?? null)
  // Component-private view state: the name-filter search term.
  const [search, setSearch] = useState('')

  // Fetch the list on mount and on refresh; the whole value replaces the
  // previous list. A stale answer (tab closed mid-flight) is dropped on the
  // occurrence's abort signal.
  useEffect(() => {
    let cancelled = false
    actions.setListLoading(true)
    actions.setListError(null)
    void listFiles(sessionId).then((result) => {
      if (cancelled || signal.aborted) return
      actions.setListLoading(false)
      if (result.ok) actions.setList(result.value)
      else actions.setListError(result.error.message)
    })
    return () => { cancelled = true }
  }, [sessionId, listRequestRev, actions, listFiles, signal])

  // The gestures' availability rides the once-per-page probe; start it with
  // the first mounted body.
  useEffect(() => { loadOpenInApps() }, [loadOpenInApps])

  // A navigation selects its path: `params.path` (the turn card's
  // outside-workspace gesture), or the claimed address's path (every
  // openResource route — the official card, the file tree, mentions). The
  // revision bumps on every navigation, so a repeat open re-applies it.
  const revision = navigation.revision
  // The params union also carries the official file resource params ({ line }),
  // so narrow on the key the way the official TextPreview does.
  const navPath = navigation.params !== undefined && 'path' in navigation.params ? navigation.params.path : undefined
  const navAddress = navigation.address
  const requestedLine = navigation.params !== undefined && 'line' in navigation.params ? navigation.params.line : undefined
  const navLine = typeof requestedLine === 'number' && Number.isInteger(requestedLine) && requestedLine > 0 ? requestedLine : undefined
  const sourcePath = (() => {
    const parsed = navAddress === undefined ? undefined : parseFileAddress(navAddress)
    return parsed?.scope === 'session' && parsed.sessionId === sessionId ? parsed.path : undefined
  })()
  const [declinedHandover, setDeclinedHandover] = useState<number | null>(null)
  const handOverSourceLine = navLine !== undefined && navAddress !== undefined && sourcePath !== undefined
    && cwd !== undefined && isWithinWorkspace(cwd, normalizedSourcePath(cwd, sourcePath)) && supportsSourceLines(previewDefinitions, sourcePath)
    && declinedHandover !== revision
  useEffect(() => {
    if (!handOverSourceLine || navAddress === undefined || navLine === undefined) return
    try {
      openSourceLine(navAddress, navLine)
      tab.actions.close()
    } catch {
      setDeclinedHandover(revision)
    }
  }, [handOverSourceLine, navAddress, navLine, revision, tab.actions, openSourceLine])
  // Applied once per navigation revision: the list arriving later must NOT
  // re-apply (a refresh would yank the user out of the list they backed into).
  const appliedRevision = useRef(0)
  useEffect(() => {
    if (handOverSourceLine || revision === 0 || appliedRevision.current === revision) return
    const path = navPath ?? (() => {
      const parsed = navAddress === undefined ? undefined : parseFileAddress(navAddress)
      return parsed?.scope === 'session' ? parsed.path : undefined
    })()
    if (path === undefined) return
    appliedRevision.current = revision
    // Select the fold's own spelling when the list knows the file (the store
    // keys entries by their recorded display path), else the address's.
    const known = list?.find(entry => resolveWorkspacePath(cwd, entry.path) === resolveWorkspacePath(cwd, path))
    actions.select(tab.id, known?.path ?? path)
  }, [handOverSourceLine, revision, navPath, navAddress, list, cwd, tab.id, actions])

  // Latest activity first: the fold keeps first-seen order. The list shows
  // the session's products only — written/edited files, matching the chat
  // area's 产物 vocabulary; reads never appear. A non-empty search narrows
  // to paths containing the term.
  const ordered = useMemo(() => {
    if (list === null) return null
    const products = sortByLatest(list).filter((entry: FilePreviewEntry) => entry.op !== 'read')
    const query = search.trim()
    return query.length === 0 ? products : products.filter(entry => matchesQuery(entry.path, query))
  }, [list, search])
  const searching = search.trim().length > 0

  if (handOverSourceLine) return null

  if (selectedPath !== null) {
    return (
      <div className={css.root}>
        <DetailView
          sessionId={sessionId}
          path={selectedPath}
          entry={list?.find(entry => entry.path === selectedPath)}
          cwd={cwd}
          apps={apps}
          readFile={readFile}
          readFullFile={readFullFile}
          writeFile={writeFile}
          copyPath={copyPath}
          revealFolder={revealFolder}
          openInIde={openInIde}
          onBack={() => { actions.deselect(tab.id) }}
          onOpenFile={(target) => {
            // The fold's own spelling when the list knows the file, so its change history shows.
            const known = list?.find(entry => resolveWorkspacePath(cwd, entry.path) === resolveWorkspacePath(cwd, target))
            actions.select(tab.id, known?.path ?? target)
          }}
          t={t}
        />
      </div>
    )
  }

  return (
    <div className={css.root}>
      <div className={css.filterRow}>
        <input
          type="search"
          className={css.search}
          placeholder={t('view.search.placeholder')}
          value={search}
          onChange={(event) => { setSearch(event.target.value) }}
          aria-label={t('view.search.placeholder')}
        />
        {/* Borderless icon-only reload, the ui-sidebar-files header tool shape. */}
        <button
          type="button"
          className={css.tool}
          aria-label={t('list.refresh')}
          title={t('list.refresh')}
          onClick={() => { actions.refreshList() }}
        >
          <IconRefreshOutlineMedium />
        </button>
      </div>
      <nav className={css.list} aria-label={t('open')}>
        {listLoading && list === null && <div className={css.empty}>{t('list.loading')}</div>}
        {!listLoading && listError !== null && list === null && (
          <div className={css.empty}>{t('list.error')}</div>
        )}
        {!listLoading && listError === null && list !== null && ordered !== null && ordered.length === 0 && (
          <div className={css.empty}>{searching ? t('view.search.noMatch') : t('list.empty')}</div>
        )}
        {ordered?.map((entry) => {
          const name = basename(entry.path)
          const parts = searching ? highlightMatch(name, search.trim()) : null
          const within = isWithinWorkspace(cwd, entry.path)
          return (
            <button
              key={entry.path}
              type="button"
              className={css.row}
              title={within ? entry.path : `${entry.path} — ${t('list.outsideWorkspace')}`}
              onClick={() => { actions.select(tab.id, entry.path) }}
            >
              <span className={css.rowName}>
                <FileTypeIcon path={entry.path} size={14} />
                {parts === null
                  ? name
                  : (
                    <>
                      {parts[0]}
                      <mark className={css.match}>{parts[1]}</mark>
                      {parts[2]}
                    </>
                  )}
                {!within && <IconGlobeOutlineMedium className={css.rowOutside} size={12} />}
              </span>
              <span className={css.rowDir}>{relativeToCwd(parentPath(entry.path), cwd)}</span>
              <span className={css.rowStep}>{t('history.step', { turn: entry.turn, step: entry.step })}</span>
            </button>
          )
        })}
      </nav>
    </div>
  )
}
