/**
 * The canvas tab: the surface itself — the strip of open tabs, and the one row
 * the strip is showing.
 *
 * Two rounds of the same complaint landed here. Stage ⑧ had moved a card's
 * detail OUT of this page and into a tab of the HOST dock, which fixed the
 * drill-down (the board kept its scroll and filters while you edited) but put
 * the tabs one chrome layer away from the board they belonged to: the dock said
 * 画布 for all of them and its × could not be intercepted. Round 3's item ⑥
 * asked for the tabs INSIDE the surface, and that is what `TabStrip` is: a row
 * is a canvas's board, one of its cards, or one card's unsaved draft, and the
 * body below is whichever row is showing.
 *
 * So this component is now a router over one store field (`selection.active`)
 * plus the board page it always was. The card body is the SAME reader stage ⑧
 * shipped (`CanvasDetailView`, told which card to show), just mounted here
 * instead of in a dock tab of its own — and it is keyed by row id, because an
 * editor whose text came from the card you looked at last is a corruption, not
 * a saving.
 *
 * State model: the strip and open canvas ride this session's selection store
 * (`useSelection`), so each session restores its own strip after a reload.
 * Board freshness touches every session store; gestures write only their own.
 * A draft's words are the one thing NOT in the store
 * — they live here, keyed by row id, so turning to another tab and back keeps
 * them and closing the row is what drops them (after the question). The tab
 * reports the open canvas to the host (`focusCanvas`) so the MAIN session's
 * canvas tools target the canvas you are actually looking at, and the wide-mode
 * suggestion fires once per session.
 *
 * @module @khorsheed/dsh-canvas/client
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type UIEvent } from 'react'
import { Button, Modal, Toast } from '@deepseek-ai/dsh-client-ui-primitives'
import { PanelRoot, UnderlineTabs, type UnderlineTab } from '@khorsheed/dsh-client-ui-panel-kit/src/client/index.ts'
import {
  IconArchiveOutlineMedium, IconCheckOutlineMedium, IconFolderOpenOutlineMedium, IconTrashOutlineMedium,
} from '../icons.tsx'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { CanvasTabProps } from '../contract.ts'
import {
  summarizeBoard,
  type BoardCardStatus,
  type BoardLink, type BoardMutationResult, type CanvasBoard, type CanvasError, type CanvasStroke,
  type CanvasGenreSummary, type CanvasSummary, type CardCategoryId,
} from '../../types.ts'
import { withoutDrawLines } from '../../blocks.ts'
import { cardNameOf } from '../../card-format.ts'
import { categoryLabelMap, categoryLabelOf } from '../category-label.ts'
import { canvasErrorText } from '../error-text.ts'
import { BoardView, shownCardsOf, type BoardActions } from '../space/BoardView.tsx'
import type { NewCardSlot } from '../space/DraftTile.tsx'
import { LinkView, type LayoutPatch } from '../space/LinkView.tsx'
import { cardTabId, draftTabId } from '../space/selection.ts'
import { CanvasDetailView } from '../detail/CanvasDetailView.tsx'
import { DetailCrumbs } from '../detail/DetailCrumbs.tsx'
import detailCss from '../detail/CanvasDetailView.module.css'
import {
  boardGraphOf, boardManuscriptsOf, boardScopesOf, boardStripsOf, boardTabBadgeOf, boardTabLabelOf, boardExtraOf, boardGenreBoardOf, boardLeadOf, boardViewOf, cardDeleteNoteOf,
  genrePageOf, GenreSeatsContext, manuscriptsOwned, type GenreSeats,
} from '../genre-seats.tsx'
import type { CanvasCardScope, CanvasNavParams } from '../slots.ts'
import { interactionHandlers, subscribeWrites } from '@khorsheed/dsh-client-ui-agent-nav/src/client/index.ts'
import { CANVAS_KIND } from '../definition.ts'
import { ManuscriptList, ManuscriptView } from '../manuscript/ManuscriptView.tsx'
import { TypeView } from '../type/TypeView.tsx'
import { CategoriesView } from '../type/CategoriesView.tsx'
import { CanvasSwitcher } from './CanvasSwitcher.tsx'
import { TabStrip, type StripTab } from './TabStrip.tsx'
import { basenameOf, messageOf } from '../text.ts'
import { cardsQuoteOf, commentQuoteOf } from '../quote.ts'
import { MoreMenu } from '../more-menu.tsx'
import { ConfirmDelete, type DeleteAsk } from '../confirm-delete.tsx'
import css from './CanvasTab.module.css'

/** Fallback for the workspaces hook a minimal composition may not provide. */
const useNoWorkspaces = ((selector: (snapshot: { items: readonly [] }) => unknown) =>
  selector({ items: [] })) as unknown as CanvasTabProps['useWorkspaces']

/**
 * The slow fallback re-read of an in-view tab. A write the conversation makes
 * re-reads at once (`subscribeWrites`); this only catches what the session on
 * screen does not show (another tab or device, a host restart).
 */
const BOARD_FALLBACK_MS = 30_000

/** One open draft's content, held by the row that owns it. */
interface DraftContent {
  readonly text: string
  readonly drawings: Readonly<Record<string, readonly CanvasStroke[]>>
}

/** How many strokes a draft's drawings hold, all told. */
function strokesOf(draft: DraftContent | undefined): number {
  return Object.values(draft?.drawings ?? {}).reduce((sum, ink) => sum + ink.length, 0)
}

/** Whether a draft holds anything worth asking about. */
function dirtyOf(draft: DraftContent | undefined): boolean {
  return draft !== undefined && (withoutDrawLines(draft.text).length > 0 || strokesOf(draft) > 0)
}

/**
 * The faces of one board: 卡板, 连线, and 成稿 — plus, on a genre canvas with
 * faces (`CanvasGenreDefinition.faces`), the genre's own view; there 连线 is
 * the 卡板 face's second layout rather than a face of its own.
 */
type BoardFace = 'board' | 'link' | 'manuscripts' | 'view' | 'lead' | 'extra'

/** One canvas's board view, as it was when the user last left it. */
interface BoardViewMemory {
  readonly filter: 'all' | CardCategoryId
  readonly picked: ReadonlySet<string>
  /** Which face of the board (stage ⑥): edit, group, or the manuscripts written from it. */
  readonly face: BoardFace
  readonly showArchived: boolean
  /** The wire picked on the 连线 face. */
  readonly wire: BoardLink | null
  readonly zoom: number
  /** The user picked a face this visit; until then a genre canvas opens where its work is. */
  readonly faceChosen: boolean
  /** The genre's manuscripts face reported nothing written yet (so it opens on 卡板). */
  readonly empty: boolean
  /** The genre scope chip pressed on 卡板 (已进入故事, say), if any. */
  readonly scope: string | null
}

/** A canvas nobody has looked at yet: every card, the edit face, nothing picked. */
const FRESH_VIEW: BoardViewMemory = {
  filter: 'all', picked: new Set(), face: 'board', showArchived: false, wire: null, zoom: 1,
  faceChosen: false, empty: false, scope: null,
}

/** Leaving a draft that holds words: × closes the canvas row, ‹ goes back to its board. */
interface DiscardAsk {
  readonly rowId: string
  readonly canvasId: string
  readonly then: 'close' | 'back'
}

/** The temporary scope an outside ask narrows the board to (`CanvasNavParams.cards`). */
const TOUCHED_SCOPE = '__touched'
const NO_SCOPES: readonly CanvasCardScope[] = []

/** The canvas tab: the strip plus the row it is showing. */
export function CanvasTab(props: CanvasTabProps): ReactNode {
  const {
    t, listCanvases, createCanvas, bindCanvas, readBoard, putCard, patchCard, markSeen, addComment,
    archiveCanvas, setWorkspace, deleteCanvas, deleteCard, setCategories: writeCategories, setLayout: writeLayout, openCanvas: showCanvas,
    openCardDetail, openCardDraft, openManuscript, openTypePage, openCategoriesPage, backToBoard, activateTab, closeTab, focusCanvas,
    talkAvailable, quoteToConversation, refreshBoards, suggestWideMode, images, useImageRev,
    useSelection, renderSlot, listGenres, selectGenre, openPage,
  } = props
  const sessionId = props.sessionId
  const useWorkspaces = props.useWorkspaces ?? useNoWorkspaces
  const selection = useSelection(current => current)
  const openId = selection.canvasId
  const selectionRev = selection.rev
  const activeRow = selection.tabs.find(row => row.id === selection.active)
  const workspaces = useWorkspaces(snapshot => snapshot.items)
  const sharedId = props.sharedText?.id
  const readonly = sessionId === undefined || sharedId !== undefined

  const [canvases, setCanvases] = useState<readonly CanvasSummary[] | null>(null)
  const [openBoard, setOpenBoard] = useState<{ board: CanvasBoard; version: string } | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  /**
   * Each canvas's board view, kept per canvas (scheme B): going into a card
   * and coming back — or turning to another canvas and back — returns the
   * filter, the picked cards, the face and the picked wire as they were.
   */
  const [views, setViews] = useState<Readonly<Record<string, BoardViewMemory>>>({})
  /** The one banner; `undo` makes it offer 撤销 (archiving is one click to take back). */
  const [toast, setToast] = useState<{ text: string; seq: number; undo?: () => void } | null>(null)
  const [fatal, setFatal] = useState<string | null>(null)
  /** Every open draft's content, by row id (turning tabs must not lose words). */
  const [drafts, setDrafts] = useState<Readonly<Record<string, DraftContent>>>({})
  /** The discard question: the canvas whose draft is waiting on an answer, and what leaving meant. */
  const [discardAsk, setDiscardAsk] = useState<DiscardAsk | null>(null)
  /** The delete question: the canvas or card waiting on an answer. */
  const [deleteAsk, setDeleteAsk] = useState<DeleteAsk | null>(null)
  /** The genre's card scopes for the open canvas, as its `canvas.board.scopes` entry last reported them. */
  const [scopes, setScopes] = useState<{ canvasId: string; rows: readonly CanvasCardScope[] } | null>(null)

  const toastSeqRef = useRef(0)
  const openIdRef = useRef(openId)
  openIdRef.current = openId

  /* ----------------------------------------------------------------- genres */

  /**
   * The installed genres, read once: a genre registers when its plugin boots,
   * which a reload picks up. Empty (none installed, or the host half too old to
   * answer) hides the menu entry, so a deployment without a genre sees the ⋯
   * menu it always had.
   */
  const [genres, setGenres] = useState<readonly CanvasGenreSummary[]>([])
  useEffect(() => {
    let live = true
    if (sharedId !== undefined) return
    void listGenres().then(result => {
      if (live && result.ok) setGenres(result.value)
    }, () => {})
    return () => { live = false }
  }, [listGenres, sharedId])

  /* ----------------------------------------------------- per-canvas views */

  const view_ = (openId === null ? undefined : views[openId]) ?? FRESH_VIEW
  const { filter, picked: selection_, face: storedFace, showArchived: showArchivedCards, wire, zoom, scope } = view_
  /** The open canvas's genre faces, when its genre has them (they need the board and the genre list). */
  const openGenre = openBoard !== null && openBoard.board.id === openId ? openBoard.board.genre : undefined
  const openFaces = openGenre === undefined ? undefined : genres.find(genre => genre.id === openGenre.id)?.faces
  // A genre canvas opens where its work is — 成稿 once something is written,
  // before that its lead face (规划) or else 卡板 — until the user picks; a
  // plain canvas has no genre face.
  const view: BoardFace = sharedId !== undefined ? 'board' : openFaces === undefined
    ? (storedFace === 'view' || storedFace === 'lead' || storedFace === 'extra' ? 'board' : storedFace)
    : view_.faceChosen
      ? ((storedFace === 'lead' && openFaces.lead === undefined) || (storedFace === 'extra' && openFaces.extra === undefined) ? 'board' : storedFace)
      : view_.empty ? (openFaces.lead === undefined ? 'board' : 'lead') : 'manuscripts'
  /** Change the open canvas's view memory, keeping what the patch leaves alone. */
  const patchView = useCallback((patch: (was: BoardViewMemory) => Partial<BoardViewMemory>) => {
    const id = openIdRef.current
    if (id === null) return
    setViews(all => {
      const was = all[id] ?? FRESH_VIEW
      return { ...all, [id]: { ...was, ...patch(was) } }
    })
  }, [])
  const setFilter = useCallback((next: 'all' | CardCategoryId) => { patchView(() => ({ filter: next })) }, [patchView])
  const setCardSelection = useCallback((
    next: ReadonlySet<string> | ((current: ReadonlySet<string>) => ReadonlySet<string>),
  ) => {
    patchView(was => ({ picked: typeof next === 'function' ? next(was.picked) : next }))
  }, [patchView])
  const setView = useCallback((face: BoardFace) => { patchView(() => ({ face, faceChosen: true })) }, [patchView])
  const setScope = useCallback((next: string | null) => { patchView(() => ({ scope: next })) }, [patchView])
  const markEmpty = useCallback(() => { patchView(was => (was.empty ? {} : { empty: true })) }, [patchView])
  // The tab's navigation (`sidebarRight.openTab('canvas', { params })`, from
  // a destination or any other package): applied once per revision, so a
  // repeat open of the same place still lands there.
  const navigation = (props as { useTabInfo?: () => { tab?: { navigation?: { params?: unknown; revision?: number } } } }).useTabInfo?.().tab?.navigation
  const navRevision = navigation?.revision ?? 0
  const navParams = navigation?.params as Partial<CanvasNavParams> | undefined
  const appliedNav = useRef(0)
  const goTo = props.goTo
  useEffect(() => {
    if (navRevision === 0 || appliedNav.current === navRevision) return
    appliedNav.current = navRevision
    if (typeof navParams?.canvasId === 'string') goTo?.(navParams as CanvasNavParams)
  }, [navRevision, navParams, goTo])
  // An ask from outside the tab (a genre's conversation card): once its
  // canvas is the open one, show the face and press the scope it names.
  const ask = selection.ask
  const answeredAsk = useRef(0)
  /**
   * The cards an outside ask narrowed the board to (a member's turn that
   * touched several): shown as one more scope chip, 「本轮改动」, until the
   * next such ask replaces it or the tab remounts.
   */
  const [touched, setTouched] = useState<{ canvasId: string; cardIds: readonly string[] } | null>(null)
  useEffect(() => {
    if (ask === undefined || ask.n <= answeredAsk.current || ask.canvasId !== openId) return
    answeredAsk.current = ask.n
    if (ask.cards !== undefined) setTouched({ canvasId: ask.canvasId, cardIds: ask.cards })
    const scope = ask.cards !== undefined ? TOUCHED_SCOPE : ask.scope
    setViews(all => ({ ...all, [ask.canvasId]: { ...(all[ask.canvasId] ?? FRESH_VIEW), face: ask.face, faceChosen: true, scope } }))
  }, [ask, openId])
  const toggleShowArchived = useCallback(() => { patchView(was => ({ showArchived: !was.showArchived })) }, [patchView])
  const setWire = useCallback((next: BoardLink | null) => { patchView(() => ({ wire: next })) }, [patchView])
  const setZoom = useCallback((next: number) => { patchView(() => ({ zoom: next })) }, [patchView])

  /**
   * Scroll memory, per canvas and face. Each scroller of the board marks itself
   * `data-canvas-scroll`; the root records its offsets as they move, and the
   * board puts them back whenever it shows again — after a card, after another
   * canvas, or after its board finished loading.
   */
  const scrollsRef = useRef(new Map<string, { top: number; left: number }>())
  const onScrollCapture = useCallback((event: UIEvent<HTMLDivElement>) => {
    const target = event.target
    if (!(target instanceof HTMLElement) || !target.hasAttribute('data-canvas-scroll')) return
    if (openIdRef.current === null) return
    scrollsRef.current.set(`${openIdRef.current}:${target.dataset.canvasScroll ?? ''}`, {
      top: target.scrollTop, left: target.scrollLeft,
    })
  }, [])
  const rootRef = useRef<HTMLDivElement | null>(null)
  const boardRef = useRef(openBoard)
  boardRef.current = openBoard
  /** The first-run auto-open is a convenience, so it happens at most once. */
  const autoOpenedRef = useRef(false)

  // One image subscription for the surface (§10.3): a read landing gives the
  // renderer a FRESH vocabulary object, which is what re-runs its memoized pass.
  const imageRev = useImageRev(current => current)
  const pathImages = useMemo(() => images.vocabulary(), [images, imageRev])

  // The host's Toast owns its own timer and reports back here (v2.2: the
  // package's hand-rolled banner div is gone — same job, host's tokens).
  const showToast = useCallback((text: string, undo?: () => void) => {
    toastSeqRef.current += 1
    setToast({ text, seq: toastSeqRef.current, ...(undo === undefined ? {} : { undo }) })
  }, [])

  /** Localized copy for one shared error code. */
  const errorText = useCallback((error: CanvasError): string => canvasErrorText(t, error), [t])

  /** Unwrap the transport envelope, reporting a failure instead of throwing. */
  const run = useCallback(async <T,>(call: () => Promise<RemoteResult<T>>): Promise<T | null> => {
    try {
      const result = await call()
      if (result.ok) return result.value
      setFatal(result.error.message)
      return null
    } catch (error) {
      setFatal(messageOf(error))
      return null
    }
  }, [])

  /** The scopes reporter's callback: kept stable, and quiet when nothing moved (it reports on every read). */
  const reportScopes = useCallback((rows: readonly CanvasCardScope[]) => {
    const canvasId = openIdRef.current
    if (canvasId === null) return
    setScopes(was => was !== null && was.canvasId === canvasId && JSON.stringify(was.rows) === JSON.stringify(rows)
      ? was
      : { canvasId, rows })
  }, [])
  const genreScopes = scopes !== null && scopes.canvasId === openId ? scopes.rows : NO_SCOPES
  const openScopes = useMemo((): readonly CanvasCardScope[] => touched === null || touched.canvasId !== openId
    ? genreScopes
    : [...genreScopes, { id: TOUCHED_SCOPE, label: t('board.scope.touched'), cardIds: touched.cardIds }], [genreScopes, touched, openId, t])
  const scopeRow = scope === null ? undefined : openScopes.find(candidate => candidate.id === scope)
  const scopeIds = useMemo(() => scopeRow === undefined ? undefined : new Set(scopeRow.cardIds), [scopeRow])
  /** The open board's live (unarchived) cards: the scope counts count these. */
  const liveCardIds = useMemo(
    () => new Set((openBoard?.board.cards ?? []).filter(card => card.status !== 'archived').map(card => card.id)),
    [openBoard],
  )

  /* ------------------------------------------------------------- the strip */

  /** Every row is a canvas now (scheme B), so every row reads as its title. */
  const stripRows = useMemo<readonly StripTab[]>(
    () => selection.tabs.map(row => ({
      id: row.id,
      label: canvases?.find(canvas => canvas.id === row.canvasId)?.title ?? '—',
      ...row.fresh === true ? { fresh: true } : {},
    })),
    [selection.tabs, canvases],
  )

  /** Forget one canvas's draft words (they were saved, or given up). */
  const dropDraft = useCallback((canvasId: string) => {
    setDrafts(current => {
      const id = draftTabId(canvasId)
      if (!(id in current)) return current
      const next = { ...current }
      delete next[id]
      return next
    })
  }, [])

  /** Carry out a leave the user already agreed to. */
  const leave = useCallback((ask: DiscardAsk) => {
    dropDraft(ask.canvasId)
    if (ask.then === 'close') closeTab(ask.rowId)
    else backToBoard(ask.canvasId)
  }, [dropDraft, closeTab, backToBoard])

  /**
   * Leave a canvas row's current place — its × takes the row off the strip,
   * the crumb's ‹ goes back to its board. Either asks once, and only when the
   * row stands on a draft that holds something: a board or a card costs one
   * click to come back to, an unsaved draft costs words.
   */
  const leaveRow = useCallback((rowId: string, then: DiscardAsk['then']) => {
    const row = selection.tabs.find(candidate => candidate.id === rowId)
    if (row === undefined) return
    const ask: DiscardAsk = { rowId, canvasId: row.canvasId, then }
    if (row.at.kind === 'draft' && dirtyOf(drafts[draftTabId(row.canvasId)])) {
      setDiscardAsk(ask)
      return
    }
    leave(ask)
  }, [selection.tabs, drafts, leave])
  const closeRow = useCallback((rowId: string) => { leaveRow(rowId, 'close') }, [leaveRow])

  /** Report one keystroke of a draft, keeping the half that did not change. */
  const setDraftText = useCallback((id: string, text: string) => {
    setDrafts(current => ({ ...current, [id]: { text, drawings: current[id]?.drawings ?? {} } }))
  }, [])

  const setDraftDrawings = useCallback((id: string, drawings: DraftContent['drawings']) => {
    setDrafts(current => ({ ...current, [id]: { text: current[id]?.text ?? '', drawings } }))
  }, [])

  /**
   * The first save. The card lands on its board and the writer goes back there
   * with it: the canvas row steps back to its board and shows what just
   * arrived. The toast lives at the tab's root, so it survives the page it
   * reports on.
   */
  const saveDraft = useCallback(async (
    canvasId: string, kind: CardCategoryId, text: string, drawings: DraftContent['drawings'],
  ): Promise<boolean> => {
    if (sessionId === undefined) return false
    const trimmed = text.trim()
    const inked = strokesOf({ text, drawings }) > 0
    if (trimmed.length === 0 && !inked) return false
    const result = await putCard(sessionId, {
      canvasId, kind, text: trimmed,
      ...(inked ? { drawings } : {}),
    })
    if (!result.ok) {
      showToast(result.error.message)
      return false
    }
    if (!result.value.ok) {
      showToast(canvasErrorText(t, result.value.error))
      return false
    }
    dropDraft(canvasId)
    showToast(t('toast.cardAdded'))
    backToBoard(canvasId)
    return true
  }, [sessionId, putCard, showToast, t, dropDraft, backToBoard])

  /** The board's new-card slot, bound to the open canvas: the ＋ tile opens the draft page. */
  const newCardSlot = useMemo<NewCardSlot | undefined>(() => {
    if (openId === null) return undefined
    return {
      onStart: kind => {
        const category = openBoard?.board.categories.find(c => c.id === kind)
        openCardDraft(openId, kind, category === undefined ? kind : categoryLabelOf(category, t))
      },
    }
  }, [openId, openBoard, openCardDraft, t])

  /* ---------------------------------------------------------------- wide mode */

  // The one-shot layout suggestion fires once per session (the face dedupes):
  // the user's own controls own the layout from then on.
  const wideFiredRef = useRef(false)
  useEffect(() => {
    if (sharedId !== undefined) return
    if (wideFiredRef.current || sessionId === undefined) return
    wideFiredRef.current = true
    suggestWideMode(sessionId)
  }, [sessionId, suggestWideMode, sharedId])

  /* ---------------------------------------------------------------- loading */

  const reloadList = useCallback(async () => {
    const value = await run(() => listCanvases())
    if (value !== null) setCanvases(value.items)
  }, [listCanvases, run])

  useEffect(() => { void reloadList() }, [reloadList])

  // A canvas write in the conversation re-reads the open board at once (the
  // destination follower's write signal); a slow re-read while the page is in
  // view catches the rest (the read effect below keeps the board it has when
  // the version has not moved).
  useEffect(() => {
    if (openId === null) return
    if (sharedId !== undefined) return
    const stop = subscribeWrites(CANVAS_KIND, () => { refreshBoards() })
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') refreshBoards()
    }, BOARD_FALLBACK_MS)
    return () => { stop(); clearInterval(timer) }
  }, [openId, refreshBoards, sharedId])

  // A fresh session opens its bound work; without one it falls back to recent
  // activity. This happens once per mounted session, so closing every row by
  // hand does not re-open one on the next render.
  useEffect(() => {
    if (sharedId !== undefined) {
      if (openId !== sharedId || (activeRow?.at.kind !== 'board' && activeRow?.at.kind !== 'card')) backToBoard(sharedId)
      return
    }
    if (autoOpenedRef.current || canvases === null || canvases.length === 0) return
    autoOpenedRef.current = true
    if (selection.tabs.length > 0) return
    let cancelled = false
    void (async () => {
      const bound = sessionId === undefined || props.boundCanvas === undefined
        ? null
        : await props.boundCanvas(sessionId).then(result => result.ok ? result.value : null).catch(() => null)
      if (cancelled) return
      const first = (bound === null ? undefined : canvases.find(canvas => canvas.id === bound && canvas.archivedAt === null))
        ?? canvases.find(canvas => canvas.archivedAt === null) ?? canvases[0]
      if (first !== undefined) showCanvas(first.id)
    })()
    return () => { cancelled = true }
  }, [canvases, selection.tabs.length, showCanvas, sessionId, props.boundCanvas, sharedId, openId, activeRow?.at.kind, backToBoard])

  // Report the open canvas to the host (the main-session tools' target). The
  // store derives it from the SHOWING row, so a card tab points the tools at
  // the canvas that card belongs to.
  useEffect(() => {
    if (sharedId !== undefined || sessionId === undefined || openId === null) return
    void focusCanvas(sessionId, { canvasId: openId })
  }, [sessionId, openId, focusCanvas, sharedId])

  // Load the open canvas's board: on a switch, and again whenever the shared
  // rev says a board changed (this surface, or the agent through the turn
  // watch). The read row is folded back into the list, because a write from
  // another seat moves this canvas's card count without this tab knowing — and
  // the strip's board rows read that count too.
  useEffect(() => {
    if (openId === null) {
      setOpenBoard(null)
      return
    }
    const canvasId = openId
    let cancelled = false
    void (async () => {
      const value = await run(() => readBoard({ canvasId }))
      if (cancelled || value === null) return
      if (!value.ok) {
        setOpenBoard(null)
        setLoadError(errorText(value.error))
        return
      }
      setLoadError(null)
      // An unchanged version is the same board: keep the object, so a poll
      // that found nothing new re-renders nothing.
      setOpenBoard(current => current !== null && current.board.id === value.board.id && current.version === value.version
        ? current
        : { board: value.board, version: value.version })
      // A canvas the list has not seen (the agent just made it through
      // canvas_open) joins it at the top, so the strip can name it.
      const row = summarizeBoard(value.board)
      setCanvases(current => current === null
        ? current
        : current.some(canvas => canvas.id === row.id)
          ? current.map(canvas => canvas.id === row.id ? row : canvas)
          : [row, ...current])
    })()
    return () => { cancelled = true }
  }, [openId, selectionRev, readBoard, run, errorText])

  /* ------------------------------------------------------------- mutations */

  /**
   * Run one board mutation: the service answers the fresh board, so the tab
   * applies it in place when it IS the open canvas; the list reloads either
   * way (the switcher's counters move with it).
   */
  const mutate = useCallback(async (
    call: () => Promise<RemoteResult<BoardMutationResult>>,
    toastKey: Parameters<typeof t>[0],
    toastParams?: Record<string, string>,
    undo?: () => void,
  ): Promise<boolean> => {
    const value = await run(call)
    if (value === null) return false
    if (!value.ok) {
      showToast(errorText(value.error))
      return false
    }
    if (value.board.id === openIdRef.current) {
      setOpenBoard({ board: value.board, version: value.version })
    }
    void reloadList()
    showToast(t(toastKey, toastParams), undo)
    return true
  }, [run, reloadList, showToast, errorText, t])

  /** Take a batch archive back: one kept-write per card, in sequence (each
   *  write presents the token the last one returned). */
  const restoreCards = useCallback((canvasId: string, cardIds: readonly string[]) => {
    if (sessionId === undefined) return
    void (async () => {
      let restored = 0
      for (const cardId of cardIds) {
        const value = await run(() => patchCard(sessionId, { canvasId, cardId, status: 'kept' as BoardCardStatus }))
        if (value === null) return
        if (!value.ok) {
          showToast(errorText(value.error))
          break
        }
        if (value.board.id === openIdRef.current) setOpenBoard({ board: value.board, version: value.version })
        restored += 1
      }
      if (restored > 0) {
        showToast(t('toast.cardsRestored', { count: String(restored) }))
        void reloadList()
      }
    })()
  }, [sessionId, run, patchCard, showToast, errorText, t, reloadList])

  /** The board gestures the view can ask for (editing lives in the card body). */
  const actions: BoardActions = {
    setCardStatus: (cardId, status) => {
      if (sessionId === undefined || openId === null) return
      const card = boardRef.current?.board.cards.find(candidate => candidate.id === cardId)
      const toastKey: Parameters<typeof t>[0] = status === 'archived'
        ? (card?.status === 'proposed' ? 'toast.rejected' : 'toast.cardArchived')
        : (card?.status === 'proposed' ? 'toast.accepted' : 'toast.cardRestored')
      // Archiving a KEPT card offers 撤销; rejecting a proposal does not — its
      // undo would have to un-count the rejection the stats already took.
      const canvasId = openId
      const undo = status === 'archived' && card?.status === 'kept'
        ? () => { void mutate(() => patchCard(sessionId, { canvasId, cardId, status: 'kept' }), 'toast.cardRestored') }
        : undefined
      void mutate(() => patchCard(sessionId, { canvasId: openId, cardId, status }), toastKey, undefined, undo)
      if (status === 'archived') {
        setCardSelection(current => {
          if (!current.has(cardId)) return current
          const next = new Set(current)
          next.delete(cardId)
          return next
        })
      }
    },
    deleteCard: cardId => {
      if (sessionId === undefined || openId === null) return
      setDeleteAsk({ kind: 'card', canvasId: openId, cardId })
    },
    markAnswered: cardId => {
      if (sessionId === undefined || openId === null) return
      void mutate(() => patchCard(sessionId, { canvasId: openId, cardId, question: { state: 'answered' } }), 'toast.answered')
    },
    comment: (cardId, text) => {
      if (sessionId === undefined || openId === null) return
      void mutate(() => addComment(sessionId, { canvasId: openId, cardId, text }), 'toast.commented')
    },
    archiveSelected: () => {
      if (sessionId === undefined || openId === null || selection_.size === 0) return
      const ids = [...selection_]
      setCardSelection(new Set())
      void (async () => {
        let archived = 0
        for (const cardId of ids) {
          const value = await run(() => patchCard(sessionId, { canvasId: openId, cardId, status: 'archived' as BoardCardStatus }))
          if (value === null) return
          if (!value.ok) {
            showToast(errorText(value.error))
            break
          }
          setOpenBoard({ board: value.board, version: value.version })
          archived += 1
        }
        if (archived > 0) {
          const done = ids.slice(0, archived)
          showToast(t('toast.cardsArchived', { count: String(archived) }), () => { restoreCards(openId, done) })
          void reloadList()
        }
      })()
    },
    // The batch 「改分类」: one patchCard per card, in sequence — each write
    // presents the token the last one returned, so a parallel fan-out would
    // fail its own version guard on every call after the first.
    refileSelected: kind => {
      if (sessionId === undefined || openId === null || selection_.size === 0) return
      const ids = [...selection_]
      setCardSelection(new Set())
      void (async () => {
        let moved = 0
        for (const cardId of ids) {
          const value = await run(() => patchCard(sessionId, { canvasId: openId, cardId, kind }))
          if (value === null) return
          if (!value.ok) {
            showToast(errorText(value.error))
            break
          }
          setOpenBoard({ board: value.board, version: value.version })
          moved += 1
        }
        if (moved > 0) {
          const target = boardRef.current?.board.categories.find(row => row.id === kind)
          showToast(t('toast.cardsMoved', {
            count: String(moved),
            kind: target === undefined ? kind : categoryLabelOf(target, t),
          }))
          void reloadList()
        }
      })()
    },
    // The catalog write (stage ⑤): rename, add and retire are all one verb, and
    // the cards a retirement costs ride the SAME rewrite.
    setCategories: (categories, archiveCardIds) => {
      if (sessionId === undefined || openId === null) return
      if (archiveCardIds.length > 0) {
        const gone = new Set(archiveCardIds)
        setCardSelection(current => {
          const next = new Set([...current].filter(id => !gone.has(id)))
          return next.size === current.size ? current : next
        })
      }
      void mutate(
        () => writeCategories(sessionId, {
          canvasId: openId,
          categories,
          ...(archiveCardIds.length === 0 ? {} : { archiveCardIds }),
        }),
        'toast.catsSaved',
      )
      // A filter naming a category that is no longer on the strip would show
      // an empty board with no chip lit: fall back to 全部.
      if (filter !== 'all' && !categories.some(category => category.id === filter && category.enabled)) setFilter('all')
    },
    openType: (kind, heading) => {
      if (openId === null) return
      openTypePage(openId, kind, heading)
    },
    openCategories: () => {
      if (openId === null) return
      openCategoriesPage(openId, t('cat.title'))
    },
  }

  /* --------------------------------------------------------- canvas gestures */

  const submitCreate = useCallback(async (
    title: string,
    attachedWorkspaces: readonly string[],
    genreId: string | null,
  ): Promise<boolean> => {
    if (sessionId === undefined) return false
    const value = await run(() => createCanvas(sessionId, { title, attachedWorkspaces, genreId }))
    if (value === null) return false
    if (!value.ok) {
      showToast(errorText(value.error))
      return false
    }
    const bound = await run(() => bindCanvas(sessionId, { canvasId: value.board.id }))
    if (bound !== null && !bound.ok) {
      showToast(bound.error === 'no-genre' ? t('bind.failed') : errorText(bound.error))
    } else {
      showToast(t('toast.canvasCreated', { title: value.board.title }))
    }
    setCanvases(current => [summarizeBoard(value.board), ...(current ?? [])])
    showCanvas(value.board.id)
    setOpenBoard({ board: value.board, version: value.version })
    return true
  }, [sessionId, createCanvas, bindCanvas, run, showToast, errorText, t, showCanvas])

  const setCanvasArchived = useCallback(async (row: CanvasSummary, archived: boolean) => {
    if (sessionId === undefined) return
    await mutate(
      () => archiveCanvas(sessionId, { canvasId: row.id, archived }),
      archived ? 'toast.canvasArchived' : 'toast.canvasRestored',
      { title: row.title },
      archived
        ? () => { void mutate(() => archiveCanvas(sessionId, { canvasId: row.id, archived: false }), 'toast.canvasRestored', { title: row.title }) }
        : undefined,
    )
  }, [sessionId, archiveCanvas, mutate])

  /** Attach a workspace to the open canvas, or take it off (the ⋯ menu's 工作区 rows). */
  const toggleWorkspace = useCallback(async (board: CanvasBoard, path: string) => {
    if (sessionId === undefined) return
    const attached = !board.attachedWorkspaces.includes(path)
    await mutate(
      () => setWorkspace(sessionId, { canvasId: board.id, workspace: path, attached }),
      attached ? 'toast.workspaceAttached' : 'toast.workspaceDetached',
      { name: basenameOf(path) },
    )
  }, [sessionId, setWorkspace, mutate])

  /**
   * The confirmed delete. A card delete is an ordinary board mutation (the
   * fresh board comes back); a canvas delete leaves no board, so the page
   * clears what it held and the list reloads without it.
   */
  const confirmDelete = useCallback((ask: DeleteAsk) => {
    setDeleteAsk(null)
    if (sessionId === undefined) return
    // The manuscript page asks and deletes on its own; this surface never
    // raises that ask.
    if (ask.kind === 'manuscript') return
    if (ask.kind === 'card') {
      setCardSelection(current => {
        if (!current.has(ask.cardId)) return current
        const next = new Set(current)
        next.delete(ask.cardId)
        return next
      })
      void mutate(() => deleteCard(sessionId, { canvasId: ask.canvasId, cardId: ask.cardId }), 'toast.cardDeleted')
      return
    }
    void (async () => {
      const value = await run(() => deleteCanvas(sessionId, { canvasId: ask.canvasId }))
      if (value === null) return
      if (!value.ok) {
        showToast(errorText(value.error))
        return
      }
      if (boardRef.current?.board.id === ask.canvasId) setOpenBoard(null)
      setCanvases(current => current?.filter(row => row.id !== ask.canvasId) ?? current)
      showToast(t('toast.canvasDeleted', { title: ask.title }))
      void reloadList()
    })()
  }, [sessionId, mutate, deleteCard, deleteCanvas, run, showToast, errorText, t, reloadList])

  /**
   * One layout write (stage ⑥): the link view commits a gesture as ONE call,
   * because a lane drag moves a dozen cards and a fan-out of per-card patches
   * would both fail its own version guard and show a dozen rewrites. The note
   * is the view's own words, so this path takes text, not a dictionary key.
   */
  const layout = useCallback((patch: LayoutPatch): void => {
    if (sessionId === undefined || openId === null) return
    void (async () => {
      const value = await run(() => writeLayout(sessionId, { canvasId: openId, ...patch }))
      if (value === null) return
      if (!value.ok) {
        showToast(errorText(value.error))
        return
      }
      setOpenBoard({ board: value.board, version: value.version })
    })()
  }, [sessionId, openId, writeLayout, run, showToast, errorText])

  /* ------------------------------------------------------------- talk flow */

  // The Agent gestures quote into the session's own input (the 2026-09-27
  // review): the words land in front of the user, who adds a question and
  // sends — no side chat, no preset lens.
  const canTalk = sessionId !== undefined && talkAvailable(sessionId)

  const quote = useCallback((block: string) => {
    if (sessionId === undefined) return
    showToast(quoteToConversation(sessionId, block) ? t('talk.quoted') : t('talk.unavailable'))
  }, [sessionId, quoteToConversation, showToast, t])

  /** Quote cards in board order; `then` is appended after them (开始写作's instruction). */
  const talk = useCallback((cardIds: Iterable<string>, then?: string) => {
    if (openBoard === null) return
    const board = openBoard.board
    const wanted = new Set(cardIds)
    const labels = categoryLabelMap(board.categories, t)
    const cards = board.cards
      .filter(card => wanted.has(card.id))
      .map(card => ({ card, kindLabel: labels.get(card.kind) ?? card.kind }))
    if (cards.length === 0) return
    const block = cardsQuoteOf(t, cards, board.title)
    quote(then === undefined ? block : `${block}\n\n${then}`)
  }, [openBoard, quote, t])

  const followUp = useCallback((cardId: string, commentText: string) => {
    const card = openBoard?.board.cards.find(row => row.id === cardId)
    if (openBoard === null || card === undefined) return
    quote(commentQuoteOf(t, commentText, card, openBoard.board.title))
  }, [openBoard, quote, t])

  /* -------------------------------------------------------------- rendering */

  const onBoard = activeRow?.at.kind === 'board'
  const loadedId = openBoard?.board.id ?? null
  // Put the board's scrollers back where this canvas and face left them (0 for
  // a first visit: the scroller's DOM is shared across canvases).
  useLayoutEffect(() => {
    if (!onBoard || openId === null || loadedId !== openId) return
    for (const node of rootRef.current?.querySelectorAll<HTMLElement>('[data-canvas-scroll]') ?? []) {
      const at = scrollsRef.current.get(`${openId}:${node.dataset.canvasScroll ?? ''}`)
      node.scrollTop = at?.top ?? 0
      node.scrollLeft = at?.left ?? 0
    }
  }, [onBoard, openId, loadedId, view])

  /**
   * Clear the 「新」 mark: one card the user opened (quietly), or every card
   * (「全部标为已看」, with a toast). A lost write leaves the mark, nothing else.
   */
  const seeCards = useCallback((canvasId: string, cardIds?: readonly string[]) => {
    if (sessionId === undefined) return
    void (async () => {
      const value = await run(() => markSeen(sessionId, { canvasId, ...(cardIds === undefined ? {} : { cardIds }) }))
      if (value === null || !value.ok) return
      if (value.board.id === openIdRef.current) setOpenBoard({ board: value.board, version: value.version })
      if (cardIds === undefined) showToast(t('toast.allSeen'))
    })()
  }, [sessionId, run, markSeen, showToast, t])

  /** Open one card of the open canvas, named the same way the prompt names it; opening it is seeing it. */
  const openCard = useCallback((cardId: string) => {
    if (openId === null) return
    const card = boardRef.current?.board.cards.find(candidate => candidate.id === cardId)
    openCardDetail(openId, cardId, card === undefined ? cardId : cardNameOf(card))
    const writable = !readonly && boardRef.current?.board.archivedAt == null
    if (card?.unseen === true && writable) seeCards(openId, [cardId])
  }, [openId, openCardDetail, readonly, seeCards])

  const pickGenre = useCallback(async (board: CanvasBoard, genreId: string | null) => {
    if (sessionId === undefined || (board.genre?.id ?? null) === genreId) return
    const result = await selectGenre(sessionId, { canvasId: board.id, genreId })
    if (!result.ok) {
      showToast(messageOf(result.error))
      return
    }
    if (!result.value.ok) {
      showToast(canvasErrorText(t, result.value.error))
      return
    }
    const label = genres.find(genre => genre.id === genreId)?.label
    showToast(label === undefined ? t('genre.cleared') : t('genre.selected', { label }))
  }, [sessionId, selectGenre, showToast, t, genres])

  /** What the genre seats below are handed (genre-seats.tsx). */
  const seats = useMemo((): GenreSeats => ({
    renderSlot,
    rev: selectionRev,
    navigateFor: canvasId => ({
      openCard: (cardId, heading) => { openCardDetail(canvasId, cardId, heading) },
      openManuscript: (manuscriptId, heading) => { openManuscript(canvasId, manuscriptId, heading) },
      openPage: (page, heading, param) => { openPage(canvasId, page, heading, param) },
      backToBoard: () => { backToBoard(canvasId) },
      openManuscripts: (item, focus) => {
        if (item !== undefined && goTo !== undefined) {
          goTo({ canvasId, face: 'manuscripts', item, ...(focus === undefined ? {} : { focus }) })
          return
        }
        setViews(all => ({ ...all, [canvasId]: { ...(all[canvasId] ?? FRESH_VIEW), face: 'manuscripts', faceChosen: true } }))
        backToBoard(canvasId)
      },
      refresh: refreshBoards,
    }),
    sessionId,
    ownsManuscripts: genreId => genres.some(genre => genre.id === genreId && genre.ownsManuscripts === true),
    facesOf: genreId => genres.find(genre => genre.id === genreId)?.faces,
    ask: selection.ask,
  }), [renderSlot, selectionRev, openCardDetail, openManuscript, openPage, backToBoard, refreshBoards, sessionId, genres, selection.ask, goTo])

  const openTitle = activeRow === undefined
    ? ''
    : (canvases?.find(canvas => canvas.id === activeRow.canvasId)?.title ?? '—')
  // An archived canvas is read-only on this surface: its banner carries 恢复.
  const archivedRow = openBoard !== null && openBoard.board.archivedAt !== null
    ? summarizeBoard(openBoard.board)
    : null
  const boardReadonly = readonly || archivedRow !== null
  const openCount = activeRow === undefined || openBoard === null
    ? null
    : summarizeBoard(openBoard.board).cardCount
  // AGENT's new cards held at the front this visit: every card unseen when the
  // canvas opened, plus any that land while it stays open. Seeing one keeps it
  // in place, so neither the board nor the detail's ‹n/m› shifts under the
  // reader; the next visit (another canvas and back, a reload) lets it settle.
  const frontRef = useRef<{ canvasId: string; ids: ReadonlySet<string> } | null>(null)
  const front = useMemo(() => {
    if (openBoard === null) return undefined
    const was = frontRef.current?.canvasId === openBoard.board.id ? frontRef.current.ids : new Set<string>()
    const unseen = openBoard.board.cards.filter(card => card.unseen === true && !was.has(card.id))
    const ids = unseen.length === 0 ? was : new Set([...was, ...unseen.map(card => card.id)])
    frontRef.current = { canvasId: openBoard.board.id, ids }
    return ids
  }, [openBoard])

  /** The card a delete question is about, while the board it lives on is the open one. */
  const askedCard = deleteAsk?.kind === 'card' && openBoard?.board.id === deleteAsk.canvasId
    ? openBoard.board.cards.find(card => card.id === deleteAsk.cardId)
    : undefined

  /** The face tabs: the canvas's three, or a genre's 成稿 · 卡板 · view with the genre labelling them. */
  const faceTabsOf = (board: CanvasBoard): UnderlineTab<BoardFace>[] => {
    if (openFaces !== undefined) {
      const genreLabel = genres.find(genre => genre.id === board.genre?.id)?.label ?? ''
      const face = (id: BoardFace, key: string, label: string): UnderlineTab<BoardFace> => ({
        id,
        label: boardTabLabelOf(seats, board, key, label),
        badge: boardTabBadgeOf(seats, board, key, label),
      })
      return [
        ...(openFaces.lead === undefined ? [] : [face('lead', openFaces.lead, genreLabel)]),
        face('manuscripts', 'manuscripts', t('view.manuscripts')),
        face('board', 'board', t('view.board')),
        face('view', openFaces.view, genreLabel),
        ...(openFaces.extra === undefined ? [] : [face('extra', openFaces.extra, genreLabel)]),
      ]
    }
    const written = !manuscriptsOwned(seats, board) && board.manuscripts.length > 0
    return [
      { id: 'board', label: t('view.board') },
      { id: 'link', label: t('view.link') },
      {
        id: 'manuscripts',
        label: t('view.manuscripts'),
        badge: written ? <span className={css.viewCount}>{board.manuscripts.length}</span> : undefined,
      },
    ]
  }

  return (
    <GenreSeatsContext.Provider value={seats}>
    <PanelRoot className={css.panel}>
    <div className={css.root} data-shared-canvas={sharedId} ref={rootRef} onScrollCapture={onScrollCapture} {...interactionHandlers} data-mobile-gesture-owner>
      <TabStrip
        t={t}
        rows={sharedId === undefined ? stripRows : stripRows.filter(row => row.id === activeRow?.id && activeRow.canvasId === sharedId)}
        active={selection.active}
        onSelect={activateTab}
        onClose={sharedId === undefined ? closeRow : undefined}
        tail={sharedId === undefined && (
          <CanvasSwitcher
            t={t}
            readonly={readonly}
            canvases={canvases}
            openId={openId}
            workspaces={workspaces}
            onOpen={showCanvas}
            genres={genres}
            onCreate={submitCreate}
            onArchive={setCanvasArchived}
          />
        )}
      />

      {activeRow === undefined || (sharedId !== undefined && (activeRow.canvasId !== sharedId || !['board', 'card'].includes(activeRow.at.kind))) ? (
        // Three different silences. The list is not in yet; the account has no
        // canvas at all; or the user closed every row by hand and the ＋ that
        // ends the argument is right above. Telling only the third one from the
        // other two is how a loading screen claimed 还没有画布.
        <div className={css.notice}>
          {canvases === null ? t('state.loading')
            : canvases.length === 0 ? t('space.empty')
            : t('strip.none')}
        </div>
      ) : activeRow.at.kind === 'manuscript' ? (
        // A manuscript inside its canvas's row: the crumb goes back to the
        // board (its 成稿 face, where the user came from); there is no stepper.
        <ManuscriptView
          {...props}
          key={`${activeRow.canvasId}#manuscript:${activeRow.at.manuscriptId}`}
          sessionId={sessionId}
          canvasId={activeRow.canvasId}
          manuscriptId={activeRow.at.manuscriptId}
          pathImages={pathImages}
          crumbs={{
            canvasTitle: openTitle,
            heading: activeRow.at.heading,
            siblings: [],
            onBack: () => { leaveRow(activeRow.id, 'back') },
            onStep: openCard,
          }}
        />
      ) : activeRow.at.kind === 'type' ? (
        // A card type's page (card types, P1a): the crumb goes back to the
        // board, where its category row is; there is no stepper.
        <TypeView
          {...props}
          key={`${activeRow.canvasId}#type:${activeRow.at.catKind}`}
          sessionId={sessionId}
          canvasId={activeRow.canvasId}
          kind={activeRow.at.catKind}
          pathImages={pathImages}
          crumbs={{
            canvasTitle: openTitle,
            heading: activeRow.at.heading,
            siblings: [],
            onBack: () => { leaveRow(activeRow.id, 'back') },
            onStep: openCard,
          }}
        />
      ) : activeRow.at.kind === 'categories' ? (
        // The canvas's category page: drawn from the loaded board and writing
        // through the board's own catalog verb, so the toast, the selection
        // cleanup and the filter fallback are the board's too.
        openBoard !== null && openBoard.board.id === activeRow.canvasId ? (
          <CategoriesView
            key={`${activeRow.canvasId}#categories`}
            t={t}
            board={openBoard.board}
            readonly={boardReadonly}
            crumbs={{
              canvasTitle: openTitle,
              heading: t('cat.title'),
              siblings: [],
              onBack: () => { leaveRow(activeRow.id, 'back') },
              onStep: openCard,
            }}
            onWrite={actions.setCategories}
            onDesign={actions.openType}
          />
        ) : (
          <div className={css.notice}>{loadError ?? t('state.loading')}</div>
        )
      ) : activeRow.at.kind === 'page' ? (
        // A genre's page (创作体裁): the canvas draws the crumb (which already
        // names the page — a title line under it drew the name twice), the
        // genre's `canvas.page` entry draws the rest. A page whose genre is
        // gone (cleared, or its plugin uninstalled) says so instead of a blank.
        openBoard !== null && openBoard.board.id === activeRow.canvasId ? (
          <div className={detailCss.root} key={`${activeRow.canvasId}#page:${activeRow.at.page}:${activeRow.at.param ?? ''}`}>
            <div className={detailCss.header}>
              <DetailCrumbs
                t={t}
                crumbs={{
                  canvasTitle: openTitle,
                  heading: activeRow.at.heading,
                  siblings: [],
                  onBack: () => { leaveRow(activeRow.id, 'back') },
                  onStep: openCard,
                }}
                here={activeRow.at.heading}
                cardId={null}
              />
            </div>
            {genrePageOf(seats, openBoard.board, activeRow.at.page, activeRow.at.param,
              <div className={css.notice}>{t('genre.pageMissing')}</div>)}
          </div>
        ) : (
          <div className={css.notice}>{loadError ?? t('state.loading')}</div>
        )
      ) : activeRow.at.kind !== 'board' ? (
        // A card, or the canvas's draft, inside the canvas's own row. The crumb
        // row is the way back, and the stepper walks the board's current order
        // (its filter, archived cards aside) without going back first. Keyed
        // per card and per draft: two pages must never share an editor's DOM.
        <CanvasDetailView
          {...props}
          key={activeRow.at.kind === 'card'
            ? cardTabId(activeRow.canvasId, activeRow.at.cardId)
            : draftTabId(activeRow.canvasId)}
          sessionId={sessionId}
          canvasId={activeRow.canvasId}
          cardId={activeRow.at.kind === 'card' ? activeRow.at.cardId : null}
          pathImages={sharedId ? undefined : pathImages}
          crumbs={{
            canvasTitle: openTitle,
            heading: activeRow.at.heading,
            siblings: openBoard === null || openBoard.board.id !== activeRow.canvasId
              ? []
              : shownCardsOf(openBoard.board, filter, front, scopeIds).map(card => card.id),
            onBack: () => { leaveRow(activeRow.id, 'back') },
            onStep: openCard,
            archiveFirst: openScopes.filter(row => row.archiveFirst === true).flatMap(row => row.cardIds),
          }}
          create={activeRow.at.kind === 'draft' ? {
            kind: activeRow.at.catKind,
            text: drafts[draftTabId(activeRow.canvasId)]?.text ?? '',
            drawings: drafts[draftTabId(activeRow.canvasId)]?.drawings ?? {},
            onTextChange: text => { setDraftText(draftTabId(activeRow.canvasId), text) },
            onDrawingsChange: drawings => { setDraftDrawings(draftTabId(activeRow.canvasId), drawings) },
            onSave: (kind, text, drawings) => saveDraft(activeRow.canvasId, kind, text, drawings),
            onLeave: () => { leaveRow(activeRow.id, 'back') },
            onKind: (kind, label) => { openCardDraft(activeRow.canvasId, kind, label) },
          } : undefined}
        />
      ) : (
        <>
          {/* The board row's own header: its name and counts, what is attached to it, and which face of it to look at. The NAME
              is no longer a door — the strip above is where you move between
              canvases now — so it is text, not a pill. */}
          <header className={css.topbar}>
            <span className={css.boardTitle} title={openTitle}>{openTitle}</span>
            {openCount !== null && (
              <span className={css.boardCount}>{t('space.metaCards', { count: String(openCount) })}</span>
            )}
            {openBoard?.board.attachedWorkspaces.map(workspace => (
              <span key={workspace} className={css.attachChip} title={workspace}>
                <IconFolderOpenOutlineMedium size={12} />
                <b>{basenameOf(workspace)}</b>
              </span>
            ))}
            <span className={css.spacer} />
            {/* The board's faces (stage ⑥): 卡板 is where a card gets edited,
                连线 is where cards get grouped, 成稿 is what they were for. A
                genre with faces reads 成稿 · 卡板 · its own view instead, with
                连线 as 卡板's second layout (in the face's own tools row below,
                so it never reads as a fourth face). Underline tabs at every
                width: the segmented control read as desktop chrome on a phone. */}
            {openBoard !== null && loadError === null ? (
              <UnderlineTabs<BoardFace>
                className={css.faceTabs}
                label={t('view.faces')}
                tabs={sharedId === undefined ? faceTabsOf(openBoard.board) : [{ id: 'board', label: t('view.board') }]}
                value={openFaces !== undefined && view === 'link' ? 'board' : view}
                onChange={face => {
                  if (face === 'board' && (view === 'board' || view === 'link')) return
                  setView(face)
                }}
                // The hint and the ⋯ ride the tabs' own row (the kit's trailing
                // seat), so the row keeps ONE bottom rule and the ⋯ sits on the
                // tabs' baseline — set beside the tablist they drew a second
                // divider and sat low (2026-10-06 phone review).
                trailing={(
                  <>
                    {readonly && <span className={css.readonlyHint}>{t(props.sharedText?.canEdit ? 'shared.editor' : 'space.readonly')}</span>}
                    {/* The canvas's own ⋯: archive is the everyday way to put it away
                        (with 撤销); delete is the one door with no way back, so it is
                        last, marked, and behind a confirmation. An archived canvas
                        carries both of its gestures on its banner instead. */}
                    {!boardReadonly && (
                      <MoreMenu
                        label={t('canvas.more')}
                        className={css.moreButton}
                        items={[
                          // 创作体裁 only where a genre is installed: without one the
                          // menu is the one it always was. The choices sit inline under
                          // a heading, not in a submenu: the host's submenu always opens
                          // to the right, and this ⋯ hugs the window's right edge, so
                          // it opened off-screen (2026-10-05).
                          ...(genres.length === 0 ? [] : [
                            { type: 'label' as const, id: 'genre', text: t('genre.menu') },
                            ...[{ id: 'genre:', label: t('genre.none') }, ...genres.map(genre => ({ id: `genre:${genre.id}`, label: genre.label }))]
                              .map(item => item.id === `genre:${openBoard.board.genre?.id ?? ''}`
                                ? { ...item, icon: <IconCheckOutlineMedium size={13} /> }
                                : item),
                            { type: 'separator' as const, id: 'genre-sep' },
                          ]),
                          // 工作区: where this canvas writes (a novel's chapters, a
                          // manuscript's export). Inline like 创作体裁, ticked when attached;
                          // a path no longer registered still shows, so it can be taken off.
                          ...(() => {
                            const attached = openBoard.board.attachedWorkspaces
                            const rows = [
                              ...workspaces.map(workspace => ({ path: workspace.path, label: workspace.title })),
                              ...attached.filter(path => !workspaces.some(workspace => workspace.path === path)).map(path => ({ path, label: basenameOf(path) })),
                            ]
                            return rows.length === 0 ? [] : [
                              { type: 'label' as const, id: 'ws', text: t('workspace.menu') },
                              ...rows.map(row => ({
                                id: `ws:${row.path}`,
                                label: row.label,
                                ...(attached.includes(row.path) ? { icon: <IconCheckOutlineMedium size={13} /> } : {}),
                              })),
                              { type: 'separator' as const, id: 'ws-sep' },
                            ]
                          })(),
                          { id: 'archive', label: t('action.archiveCanvas'), icon: <IconArchiveOutlineMedium size={13} /> },
                          { id: 'delete', label: t('action.deleteCanvas'), icon: <IconTrashOutlineMedium size={13} />, danger: true },
                        ]}
                        onSelect={id => {
                          const row = summarizeBoard(openBoard.board)
                          if (id.startsWith('genre:')) void pickGenre(openBoard.board, id === 'genre:' ? null : id.slice('genre:'.length))
                          else if (id.startsWith('ws:')) void toggleWorkspace(openBoard.board, id.slice('ws:'.length))
                          else if (id === 'archive') void setCanvasArchived(row, true)
                          else if (id === 'delete') setDeleteAsk({ kind: 'canvas', canvasId: row.id, title: row.title })
                        }}
                      />
                    )}
                  </>
                )}
              />
            ) : readonly && <span className={css.readonlyHint}>{t('space.readonly')}</span>}
          </header>
          {archivedRow !== null && (
            <div className={css.archivedBanner} role="status">
              <IconArchiveOutlineMedium size={13} />
              <span>{t('space.archivedBanner')}</span>
              <span className={css.spacer} />
              {!readonly && (
                <>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => { setDeleteAsk({ kind: 'canvas', canvasId: archivedRow.id, title: archivedRow.title }) }}
                  >
                    {t('action.deleteForever')}
                  </Button>
                  <Button size="sm" onClick={() => { void setCanvasArchived(archivedRow, false) }}>
                    {t('action.restore')}
                  </Button>
                </>
              )}
            </div>
          )}

          {openBoard !== null && loadError === null && boardStripsOf(seats, openBoard.board)}
          {openBoard !== null && loadError === null && openFaces?.board === undefined && boardScopesOf(seats, openBoard.board, reportScopes)}

          {/* A genre face's own tools, a level below the faces: which cards
              (the genre's scopes) and how they lie (网格 / 连线), as small
              segmented controls rather than more tabs or more chips. The
              graph ignores the scope, so 连线 shows the layout alone. */}
          {openBoard !== null && loadError === null && openFaces !== undefined && openFaces.board === undefined && (view === 'board' || view === 'link') && (
            <div className={css.faceTools}>
              {view === 'board' && openScopes.length > 0 && (
                <span className={css.segmented} role="group" aria-label={t('view.scope')}>
                  {[{ id: null, label: t('board.filter.all'), count: liveCardIds.size }, ...openScopes.map(row => ({
                    id: row.id as string | null,
                    label: row.label,
                    count: row.cardIds.filter(id => liveCardIds.has(id)).length,
                  }))].map(option => (
                    <button key={option.id ?? ''} type="button" aria-pressed={(scopeIds === undefined ? null : scope) === option.id} onClick={() => { setScope(option.id) }}>
                      {option.label}<span className={css.segCount}>{option.count}</span>
                    </button>
                  ))}
                </span>
              )}
              <span className={css.segmented} data-layout="true" role="group" aria-label={t('view.layout')}>
                <button type="button" aria-pressed={view === 'board'} onClick={() => { setView('board') }}>
                  {t('view.layoutGrid')}
                </button>
                <button type="button" aria-pressed={view === 'link'} onClick={() => { setView('link') }}>
                  {t('view.layoutLink')}
                </button>
              </span>
            </div>
          )}

          {openBoard !== null && loadError === null ? (
            view === 'view' ? (
              boardViewOf(seats, openBoard.board, <div className={css.notice}>{t('genre.pageMissing')}</div>)
            ) : view === 'lead' ? (
              boardLeadOf(seats, openBoard.board, <div className={css.notice}>{t('genre.pageMissing')}</div>)
            ) : view === 'extra' ? (
              boardExtraOf(seats, openBoard.board, <div className={css.notice}>{t('genre.pageMissing')}</div>)
            ) : view === 'board' && openFaces?.board !== undefined ? (
              boardGenreBoardOf(seats, openBoard.board, <div className={css.notice}>{t('genre.pageMissing')}</div>)
            ) : view === 'manuscripts' ? (
              boardManuscriptsOf(seats, openBoard.board, (
                <ManuscriptList
                  t={t}
                  board={openBoard.board}
                  onOpen={manuscript => { openManuscript(openBoard.board.id, manuscript.id, manuscript.title) }}
                />
              ), markEmpty)
            ) : view === 'link' ? boardGraphOf(seats, openBoard.board, (
              <LinkView
                t={t}
                readonly={boardReadonly}
                board={openBoard.board}
                labels={categoryLabelMap(openBoard.board.categories, t)}
                selection={selection_}
                onToggleSelect={cardId => {
                  setCardSelection(current => {
                    const next = new Set(current)
                    if (next.has(cardId)) next.delete(cardId)
                    else next.add(cardId)
                    return next
                  })
                }}
                onAddSelection={cardIds => {
                  setCardSelection(current => {
                    const next = new Set(current)
                    for (const cardId of cardIds) next.add(cardId)
                    return next.size === current.size ? current : next
                  })
                }}
                onClearSelection={() => { setCardSelection(new Set()) }}
                onOpenDetail={openCard}
                wire={wire}
                onWire={setWire}
                zoom={zoom}
                onZoom={setZoom}
                talkAvailable={canTalk}
                onTalk={cardIds => { talk(cardIds) }}
                onWrite={manuscriptsOwned(seats, openBoard.board) ? undefined : cardIds => { talk(cardIds, t('talk.writeText')) }}
                onLayout={layout}
                onToast={showToast}
              />
            )) : (
              <BoardView
                t={t}
                readonly={boardReadonly}
                board={openBoard.board}
                filter={filter}
                onFilter={setFilter}
                selection={selection_}
                onToggleSelect={cardId => {
                  setCardSelection(current => {
                    const next = new Set(current)
                    if (next.has(cardId)) next.delete(cardId)
                    else next.add(cardId)
                    return next
                  })
                }}
                onClearSelection={() => { setCardSelection(new Set()) }}
                onOpenDetail={openCard}
                talkAvailable={canTalk}
                onTalk={() => { talk(selection_) }}
                onWrite={manuscriptsOwned(seats, openBoard.board) ? undefined : () => { talk(selection_, t('talk.writeText')) }}
                onFollowUp={followUp}
                actions={actions}
                showArchived={showArchivedCards}
                onToggleArchived={toggleShowArchived}
                newCard={boardReadonly ? undefined : newCardSlot}
                front={front}
                scopeIds={scopeIds}
                scopeNotes={scopeRow?.notes}
                onMarkAllSeen={boardReadonly ? undefined : () => { seeCards(openBoard.board.id) }}
              />
            )
          ) : (
            <div className={css.notice}>
              {/* A row is on the strip, so a canvas IS designated — the only
                  question left is whether its board has come back. The
                  "还没有画布" claim is answered one branch up, where an empty
                  account has no row to open at all. */}
              {loadError ?? t('state.loading')}
            </div>
          )}
        </>
      )}

      {toast !== null && (
        <Toast
          key={toast.seq}
          text={toast.text}
          // Long enough to reach for the undo; a plain notice keeps the default.
          {...(toast.undo === undefined ? {} : {
            holdMs: 6000,
            actions: [{
              label: t('toast.undo'),
              onClick: () => { const undo = toast.undo; setToast(null); undo?.() },
            }],
          })}
          onDone={() => { setToast(null) }}
        />
      )}
      {fatal !== null && (
        <div className={css.fatal} onClick={() => { setFatal(null) }}>{fatal}</div>
      )}
      <ConfirmDelete
        t={t}
        ask={deleteAsk}
        onCancel={() => { setDeleteAsk(null) }}
        onConfirm={confirmDelete}
        note={askedCard === undefined || openBoard === null ? null : cardDeleteNoteOf(seats, openBoard.board, askedCard)}
        onArchive={askedCard === undefined || askedCard.status === 'archived'
          || !openScopes.some(row => row.archiveFirst === true && row.cardIds.includes(askedCard.id))
          ? undefined
          : () => { setDeleteAsk(null); actions.setCardStatus(askedCard.id, 'archived') }}
      />
      <Modal
        open={discardAsk !== null}
        onClose={() => { setDiscardAsk(null) }}
        title={t('confirm.discardTitle')}
        closeLabel={t('confirm.close')}
        description={discardBodyOf(discardAsk === null ? undefined : drafts[draftTabId(discardAsk.canvasId)], t)}
        footer={
          <>
            <Button size="sm" onClick={() => { setDiscardAsk(null) }}>
              {t('confirm.keepEditing')}
            </Button>
            <Button
              size="sm"
              variant="primary"
              onClick={() => {
                if (discardAsk !== null) leave(discardAsk)
                setDiscardAsk(null)
              }}
            >
              {t('confirm.discard')}
            </Button>
          </>
        }
      />
    </div>
    </PanelRoot>
    </GenreSeatsContext.Provider>
  )
}

/** The discard question names what is actually in danger: words, ink, or both. */
function discardBodyOf(draft: DraftContent | undefined, t: CanvasTabProps['t']): string {
  const words = withoutDrawLines(draft?.text ?? '').length
  const strokes = String(strokesOf(draft))
  return words === 0
    ? t('confirm.discardBodyInk', { strokes })
    : strokesOf(draft) > 0
      ? t('confirm.discardBodyBoth', { count: String(words), strokes })
      : t('confirm.discardBody', { count: String(words) })
}
