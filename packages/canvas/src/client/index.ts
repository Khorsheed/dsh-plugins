import { readDestinations } from '@khorsheed/dsh-client-ui-agent-nav/src/destination.ts'
import { IconListPenOutlineMedium } from './icons.tsx'
import { destination, offerWorkbench, projectRows } from '@khorsheed/dsh-client-ui-panel-kit/src/client/workbench.ts'
/**
 * Inspiration canvas, browser half (M3): the right-Sidebar seat in wide mode —
 * ONE tab type holding the whole surface. The main-panel space route is retired:
 * the host's RightbarRoot renders the right Sidebar for the conversation panel
 * only, so a custom main panel makes every right-Sidebar surface fail by
 * construction; the tab is the answer isomorphic with the host's layout.
 *
 * Stage ⑧ had registered a SECOND tab type (`canvasDetail`) so a card could open
 * beside the board. Round 3 item ⑥ took it back: the dock is one chrome layer
 * above the board those cards came from, its chip said 画布 for all of them and
 * its × could not be intercepted. The strip now lives INSIDE the page (see
 * `tab/CanvasTab.tsx`) and the store below is its state, so every verb that used
 * to travel through `ctx.sidebarRight.openResource` is a store write instead.
 *
 * It mounts the canvas Remote through the official `ctx.remote.$mount`
 * channel, registers the page type on the keyed `sidebar.right.pane.tab` seat,
 * mirrors the active inner tab onto that tab's dock chip
 * (`sidebar.right.pane.tab.title`) and reports the open canvas to the host
 * (`focusCanvas`, so the MAIN session's canvas tools target it). Every seat
 * is probed, never assumed: registrations ride `ctx.slots.inject`, and with no
 * `remote.canvas` mounted the tab still registers and reports the missing half
 * instead of throwing through boot.
 *
 * @module @khorsheed/dsh-canvas/client
 */
import type { Context } from '@deepseek-ai/cordis'
// Type-only: pulls the ctx.slots service merge.
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: pulls the ctx.locale service merge.
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: pulls the generated Remote API and ctx.remote merge.
import type {} from '@khorsheed/dsh-canvas/remote'
// Type-only: pulls the ctx.sidebarRight/ctx.sidebarRightTabs service merges
// and the right-Sidebar SlotMap seat ('sidebar.right.pane.tab').
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
// Type-only: pulls the ctx.sessions service merge (ISessions) — the tab
// type's preset-visibility criterion reads the current session.
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { fileAddressFor } from '@deepseek-ai/dsh-util-workspace-path'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { ClientRemote } from '@deepseek-ai/dsh-api-gateway/client'
import canvasRemote from '@khorsheed/dsh-canvas/remote'
import { followRemote, withSharedBoardFollow } from './remote-follow.ts'
import type { CanvasRemote, CanvasTabInjected, CanvasTalkInjected } from './contract.ts'
import { mergedDraft } from './quote.ts'
import { CANVAS_KIND, CANVAS_TAB_ID, canvasDefinition } from './definition.ts'
import { en, NS, zh } from './locales.ts'
import { CanvasImageSrcs } from './images.ts'
import {
  CanvasTabVisibility, RegistrationToggle, type CanvasPluginInventorySnapshot,
} from './preset-visibility.ts'
import { CanvasSelectionStore } from './space/selection.ts'
import { createCanvasInbox, type CanvasInboxService } from './inbox.ts'
import { categoryLabelOf } from './category-label.ts'
import { DeskOpenRow, type DeskOpenRowFace } from './open/DeskOpenRow.tsx'
import type { DeskWroteRowFace } from './open/DeskWroteRow.tsx'
import { DESK_OWNER, DESK_ROW_KIND, DESK_WROTE_KIND, deskDestinationsOf, deskRowDefinition, deskWroteDefinition, setDeskRowSeated } from './open/desk-row.ts'
import { DeskWroteNode } from './open/DeskWroteNode.tsx'
import { DeskAttachment } from './open/DeskAttachment.tsx'
import { CanvasTab } from './tab/CanvasTab.tsx'
import { SharedBoardTab } from './tab/SharedBoardTab.tsx'
import { CanvasTabTitle } from './tab/CanvasTabTitle.tsx'
import { CANVAS_CHILD_SLOTS, type CanvasNavParams, type CanvasNavService } from './slots.ts'
import { followerHostOf, registerDestinationCards, startNavFollower } from '@khorsheed/dsh-client-ui-agent-nav/src/client/index.ts'
import { CanvasBindChip, type CanvasBindInjected } from './bind/BindChip.tsx'
import { GenreBindingGate } from './bind/gate.ts'

export { CanvasDetailView } from './detail/CanvasDetailView.tsx'
export { CANVAS_KIND, CANVAS_TAB_ID } from './definition.ts'
export { CanvasSelectionStore } from './space/selection.ts'
export { BoardView } from './space/BoardView.tsx'
export { CardTextarea } from './space/CardTextarea.tsx'
export { CanvasTab } from './tab/CanvasTab.tsx'
export { CanvasSwitcher } from './tab/CanvasSwitcher.tsx'
export type {
  CanvasDetailInjected, CanvasDetailProps, CanvasRemote,
  CanvasTabInjected, CanvasTabProps, CanvasTalkInjected,
} from './contract.ts'
export * from './paste-table.ts'
export { CANVAS_CHILD_SLOTS, genreKey } from './slots.ts'
export type {
  CanvasCardOwnerProps, CanvasCardScope, CanvasChildSlot, CanvasGenreOwnerProps, CanvasManuscriptsOwnerProps, CanvasNavigate,
  CanvasNavParams, CanvasNavService, CanvasPageOwnerProps, CanvasScopesOwnerProps, CanvasTabLabelOwnerProps,
} from './slots.ts'

/**
 * The on-screen session across host lines: 0.1.6-alpha.2 dropped
 * `SessionListState.current` for per-row `retainedBy.mainView` counts (the
 * `mainView` reference source is declared by ui-session, outside this
 * package's type program — hence the duck shape), while 0.1.5 publishes only
 * `current`. One build reads both.
 * @param list - sessions list snapshot.
 * @returns the main-view session id, or undefined when nothing is on screen.
 */
type SessionListCurrent = SessionListState & {
  current?: SessionId
  byId: Record<SessionId, { id: SessionId; retainedBy?: Readonly<Record<string, number>> }>
}
function mainSessionId(list: SessionListState): SessionId | undefined {
  const view = list as SessionListCurrent
  return Object.values(view.byId).find(s => (s.retainedBy?.mainView ?? 0) > 0)?.id ?? view.current
}

/** The slice of ui-conversation's per-session input the quote gestures use (structural). */
interface ConversationInput {
  readonly state: { getSnapshot(): { draft: string } }
  setDraft(value: string): void
  focus?: () => void
}

/**
 * Required services: slots, the remote channel, the locale, the right-Sidebar
 * faces (the tab-type registry and the navigation service the tab's
 * activation and attachment previews go through), and the session list (the
 * tab type's preset-visibility criterion reads the current session).
 * `remote.canvas` is deliberately NOT an inject: this plugin both mounts the
 * namespace (through `$mount` below) and consumes it, and the Cordis
 * property proxy only resolves services declared in `inject` or provided by
 * an ancestor fiber — declaring it would deadlock the loader. The mount is
 * awaited and the namespace is then read back from the global store with
 * `ctx.get` (the file-preview precedent).
 */
export const inject = ['slots', 'remote', 'locale', 'sidebarRight', 'sidebarRightTabs', 'sessions']

/**
 * Client plugin body: mount the Remote, register the dictionaries, then the
 * tab type and its body.
 * @param ctx - client root context.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  const disposers: Array<() => Promise<void>> = []
  try {
    disposers.push(await ctx.remote.$mount(canvasRemote))
  } catch (error) {
    // A Remote already mounted by another composition fails loud at boot; the
    // rest of the plugin still registers.
    /* v8 ignore next -- double-mount is a composition error, not a runtime path */
    ctx.logger.error(error)
  }
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'canvas: dictionaries')
  const t = ctx.locale.bind(NS)

  // One selection store per session; board freshness fans out to all of them.
  const selections = new Map<string, CanvasSelectionStore>()
  const selectionFor = (sessionId: SessionId | undefined): CanvasSelectionStore => {
    const key = String(sessionId ?? '')
    const existing = selections.get(key)
    if (existing !== undefined) return existing
    const created = new CanvasSelectionStore(sessionId)
    selections.set(key, created)
    return created
  }
  const currentSelection = (): CanvasSelectionStore => selectionFor(mainSessionId(ctx.sessions.list.getSnapshot()))
  const touchBoards = (): void => {
    for (const selection of selections.values()) selection.touch()
  }

  /**
   * Put one session's strip at an address: the most specific field wins. Every
   * outside entry lands here, with the session made explicit at the boundary.
   */
  const goTo = (selection: CanvasSelectionStore, params: CanvasNavParams): void => {
    const { canvasId, heading = '' } = params
    if (params.card !== undefined) selection.openCardTab(canvasId, params.card, heading)
    else if (params.manuscript !== undefined) selection.openManuscriptTab(canvasId, params.manuscript, heading)
    else if (params.type !== undefined) selection.openTypeTab(canvasId, params.type as Parameters<CanvasSelectionStore['openTypeTab']>[1], heading)
    else if (params.page !== undefined) selection.openPageTab(canvasId, params.page, heading, params.param)
    else if (params.face !== undefined) selection.openBoardFace(canvasId, params.face, params.scope ?? null, params.item, params.focus, params.cards)
    else selection.openCanvas(canvasId)
  }
  /** Open the canvas tab, then put this session's strip at the address. */
  const go = (params: CanvasNavParams, sessionId: SessionId | undefined = mainSessionId(ctx.sessions.list.getSnapshot())): void => {
    try {
      ctx.sidebarRight.openTab(CANVAS_KIND)
    } catch (error) {
      // A session whose preset hides the canvas has no tab type to open; the
      // strip write below still lands for the next time it shows.
      ctx.logger.warn('canvas: openTab failed (tab type not registered?)', error)
    }
    goTo(selectionFor(sessionId), params)
  }

  // The follower (proposal 2026-10-30-agent-sidebar-navigation): a canvas or
  // genre tool's answer names its destination; watched live, the tab goes
  // there; otherwise the canvas gets its strip dot and the card waits.
  const followerHost = followerHostOf(name => (ctx.get.bind(ctx) as (key: string) => unknown)(name))
  if (followerHost !== undefined) {
    ctx.effect(() => startNavFollower(followerHost, {
      kinds: [CANVAS_KIND],
      open: destination => { go(destination.params as unknown as CanvasNavParams) },
      events: event => deskDestinationsOf(CANVAS_KIND, event),
      badge: destination => {
        const canvasId = (destination.params as { canvasId?: unknown }).canvasId
        if (typeof canvasId === 'string') currentSelection().addCanvas(canvasId)
      },
    }), 'canvas: destination follower')
  }
  // Read lazily and through `ctx.get`: a composition without the host half
  // yields undefined, and the view reports that instead of the plugin
  // pending forever on an inject it cannot satisfy.
  const requireRemote = (): CanvasRemote => {
    const mounted = ctx.get('remote:canvas') as CanvasRemote | undefined
    if (mounted === undefined) throw new Error('canvas: the host half is not installed')
    return mounted
  }

  // The image read leg (§10.3): ONE cache for every seat, so a pointer read
  // for one render is already paid for by the next. The reader calls
  // `requireRemote` when it reads, never at construction: a composition
  // without the host half throws inside one read, and the cache records that
  // pointer as unreadable instead of failing the tab.
  const images = new CanvasImageSrcs(ref => requireRemote().imageBytes({ ref }))

  /**
   * Every mutating wrapper in the face lands here: a landed board mutation
   * touches every session store, so every reader re-reads. (The mutating view
   * already has the fresh board from the response; its own rev-triggered
   * re-read is the one idempotent extra fetch this consistency costs.)
   */
  const touchOnSuccess = <T extends { ok: boolean }>(result: T): T => {
    if (result.ok) touchBoards()
    return result
  }
  /** Local bindings wake the header chip immediately; Agent writes still use nav signals. */
  const bindingRev = createSnapshotStore(0)
  const bindRemote = async (sessionId: SessionId, request: Parameters<CanvasRemote['bindCanvas']>[1]) => {
    const result = touchOnSuccess(await requireRemote().bindCanvas(sessionId, request))
    if (result.ok && result.value.ok) bindingRev.set(bindingRev.getSnapshot() + 1)
    return result
  }

  /**
   * The session's conversation input, when the composition has one. The input
   * is ui-conversation's per-session facade, reached structurally the way the
   * reader package reaches it (never imported: a composition may omit it).
   * `focus` is probed per call, because older host lines lack it.
   */
  const inputFor = (sessionId: SessionId): ConversationInput | undefined => {
    try {
      const scope = ctx.get('sessions')?.scope(sessionId)
      const input = (scope?.get('conversation') as { input?: { for(actx: unknown): unknown } } | undefined)
        ?.input?.for(scope)
      const face = input as Partial<ConversationInput> | undefined
      return typeof face?.setDraft === 'function' && typeof face.state?.getSnapshot === 'function'
        ? face as ConversationInput
        : undefined
    } catch {
      return undefined
    }
  }

  const talkFace: CanvasTalkInjected = {
    talkAvailable: sessionId => inputFor(sessionId) !== undefined,
    quoteToConversation: (sessionId, block) => {
      const input = inputFor(sessionId)
      if (input === undefined) return false
      input.setDraft(mergedDraft(input.state.getSnapshot().draft, block))
      if (typeof input.focus === 'function') input.focus()
      return true
    },
    refreshBoards: touchBoards,
  }

  const tabFaceFor = (selection: CanvasSelectionStore): CanvasTabInjected => ({
    ...talkFace,
    goTo: params => { goTo(selection, params) },
    listCanvases: () => requireRemote().listCanvases(),
    readBoard: request => requireRemote().readBoard(request),
    openFile: (sessionId, cwd, path) => {
      try {
        ctx.sidebarRight.openResource(fileAddressFor(sessionId, cwd, path))
      } catch (error) {
        ctx.logger.warn('canvas: openResource failed (no mounted session?)', error)
      }
    },
    // The mutating calls hand the TAB's session to the host (the tab is
    // session scope; the fence resolves that session's mode).
    createCanvas: async (sessionId, request) => touchOnSuccess(await requireRemote().createCanvas(sessionId, request)),
    bindCanvas: bindRemote,
    putCard: async (sessionId, request) => touchOnSuccess(await requireRemote().putCard(sessionId, request)),
    patchCard: async (sessionId, request) => touchOnSuccess(await requireRemote().patchCard(sessionId, request)),
    markSeen: async (sessionId, request) => touchOnSuccess(await requireRemote().markSeen(sessionId, request)),
    addComment: async (sessionId, request) => touchOnSuccess(await requireRemote().addComment(sessionId, request)),
    archiveCanvas: async (sessionId, request) => touchOnSuccess(await requireRemote().archiveCanvas(sessionId, request)),
    setWorkspace: async (sessionId, request) => touchOnSuccess(await requireRemote().setWorkspace(sessionId, request)),
    // A delete reaches the strip too: a row naming a canvas that no longer
    // exists, or standing on a deleted card, would open onto 「找不到」.
    deleteCanvas: async (sessionId, request) => {
      const result = touchOnSuccess(await requireRemote().deleteCanvas(sessionId, request))
      if (result.ok && result.value.ok) selection.forget(request.canvasId)
      return result
    },
    deleteCard: async (sessionId, request) => {
      const result = touchOnSuccess(await requireRemote().deleteCard(sessionId, request))
      if (result.ok && result.value.ok) selection.forget(request.canvasId, request.cardId)
      return result
    },
    // Manuscripts (成稿): a body write bumps the board's version too (the
    // metadata rides the board), so every reader re-reads the list.
    readManuscript: request => requireRemote().readManuscript(request),
    writeManuscript: async (sessionId, request) => touchOnSuccess(await requireRemote().writeManuscript(sessionId, request)),
    patchManuscript: async (sessionId, request) => touchOnSuccess(await requireRemote().patchManuscript(sessionId, request)),
    deleteManuscript: async (sessionId, request) => {
      const result = touchOnSuccess(await requireRemote().deleteManuscript(sessionId, request))
      if (result.ok && result.value.ok) selection.forget(request.canvasId, undefined, request.manuscriptId)
      return result
    },
    exportManuscript: async (sessionId, request) => touchOnSuccess(await requireRemote().exportManuscript(sessionId, request)),
    openManuscript: (canvasId, manuscriptId, heading) => { selection.openManuscriptTab(canvasId, manuscriptId, heading) },
    // Card types (P1a): the type rides its category row, so both writes move
    // the board's version and every reader re-reads.
    setTypeBrief: async (sessionId, request) => touchOnSuccess(await requireRemote().setTypeBrief(sessionId, request)),
    decideType: async (sessionId, request) => touchOnSuccess(await requireRemote().decideType(sessionId, request)),
    openTypePage: (canvasId, kind, heading) => { selection.openTypeTab(canvasId, kind, heading) },
    openCategoriesPage: (canvasId, heading) => { selection.openCategoriesTab(canvasId, heading) },
    // Genres (创作体裁): the pick seeds role categories, so it moves the board.
    listGenres: () => requireRemote().listGenres(),
    selectGenre: async (sessionId, request) => touchOnSuccess(await requireRemote().selectGenre(sessionId, request)),
    openPage: (canvasId, page, heading, param) => { selection.openPageTab(canvasId, page, heading, param) },
    // The category catalog (stage ⑤): one write for rename / add / retire, so a
    // retired row and the cards under it can never disagree between two calls.
    setCategories: async (sessionId, request) => touchOnSuccess(await requireRemote().setCategories(sessionId, request)),
    // The layout (stage ⑥): one write for the places, lanes and lines a gesture
    // moved, so a lane drag cannot strand the cards that were inside it.
    setLayout: async (sessionId, request) => touchOnSuccess(await requireRemote().setLayout(sessionId, request)),
    // The image arm (§10.3): the write leg names no session, because there is
    // no board file to fence — the store is content-addressed outside every
    // workspace, and the card that cites the pointer is written by the normal
    // (fenced) patch verb afterwards.
    attachImage: request => requireRemote().attachImage(request),
    images,
    // The strip is the surface's own state (round 3 item ⑥): a card open is a
    // store write, not a dock navigation. A row is one canvas and a card open
    // moves where that row stands (scheme B); the ids are derived from the
    // canvas (`selection.ts`), so "open it twice, you get one row" needs no
    // cooperation from the caller.
    openCardDetail: (canvasId, cardId, heading) => { selection.openCardTab(canvasId, cardId, heading) },
    // Probed per click, never injected: ui-workspace's `openSession` is the
    // session-navigation entry on both host lines, and a composition without
    // it leaves the link inert.
    openSession: (sessionId) => {
      try {
        (ctx.get('uiWorkspace') as { openSession?: (id: SessionId) => void } | undefined)?.openSession?.(sessionId)
      } catch {
        // An unknown target throws on some host lines; the link can be retried.
      }
    },
    openCardDraft: (canvasId, kind, heading, contentKind) => { selection.openDraftTab(canvasId, kind, heading, contentKind) },
    activateTab: id => { selection.activate(id) },
    closeTab: id => { selection.close(id) },
    openCanvas: canvasId => { selection.openCanvas(canvasId) },
    backToBoard: canvasId => { selection.backToBoard(canvasId) },
    boundCanvas: sessionId => requireRemote().boundCanvas(sessionId),
    // Focus reports the tool target and does not mutate the board or binding.
    focusCanvas: (sessionId, request) => requireRemote().focusCanvas(sessionId, request),
    hooks: { selection: selection.source, imageRev: images.source },
  })
  const tabFace = (sessionId: SessionId | undefined): CanvasTabInjected => tabFaceFor(selectionFor(sessionId))

  // Stage one of the right-Sidebar registration: the page type itself (guide
  // entry, no address claims). The default band is 'extension', correct for a
  // type shipped from outside the product. The type registers exactly while
  // the current session can reach the canvas tools — root-mounted agent row
  // (the community default) OR the session's preset composition naming it
  // (the writing-mode recipe); every unreadable path fails open. Hidden means
  // NOT registered: the guide enumerates the registry, opened tabs are stored
  // per session, and an unregistered kind renders the host's tab.unavailable
  // fallback.
  const pluginInventory = ctx.get('remote:pluginInventory') as {
    list: () => Promise<RemoteResult<CanvasPluginInventorySnapshot>>
  } | undefined
  const tabVisibility = new CanvasTabVisibility(ctx, pluginInventory)
  ctx.effect(() => {
    const toggle = new RegistrationToggle(
      () => ctx.sidebarRightTabs.register(canvasDefinition(t)),
      () => tabVisibility.show(mainSessionId(ctx.sessions.list.getSnapshot())),
    )
    toggle.setReady(true)
    const unsubscribe = tabVisibility.subscribe(() => { toggle.sync() })
    return () => { unsubscribe(); toggle.setReady(false) }
  }, 'canvas: tab type visibility')

  const memberView = !!(globalThis as { __DSH_COLLABORATION_MEMBER__?: unknown }).__DSH_COLLABORATION_MEMBER__
  const sharedRemote = ctx.get('remote:canvas') as CanvasRemote | undefined
  const sharedApi = sharedRemote === undefined ? undefined : withSharedBoardFollow(
    sharedRemote,
    (sessionId: SessionId, signal: AbortSignal) => followRemote(
      ctx.remote as ClientRemote,
      'canvas shared board',
      current => sharedRemote.followSharedBoard(sessionId, current),
      signal,
    ),
  )

  // Stage two: the tab body and its chip, both under this package's id in the
  // keyed seats. The chip registers because the surface now holds more than the
  // board: with a card showing, a chip that still says 画布 leaves the reader
  // without a clue which of the dock's tabs they are in.
  // One owner for the genre slots. Both surfaces use this exact canvas including novel extensions.
  const factory = 'canvas.project'
  const slots = ctx.slots as unknown as {
    registerFactory?(options: object, component: unknown): () => void
    inject(name: string, run: () => () => void): () => void
    register(options: object, component: unknown): () => void
  }
  if (!memberView && slots.registerFactory) {
    ctx.effect(() => slots.registerFactory!({
      name: factory, scope: 'session', locale: NS, children: CANVAS_CHILD_SLOTS, inject: tabFace,
    }, CanvasTab), 'canvas: shared project body')
    ctx.effect(() => slots.inject('sidebar.right.pane.tab', () => slots.register({
      name: 'sidebar.right.pane.tab', key: CANVAS_TAB_ID,
    }, ({ renderFactorySlot, useTabInfo }: { renderFactorySlot(name: string, props: object): unknown, useTabInfo: unknown }) =>
      renderFactorySlot(factory, { useTabInfo }))), 'canvas: sidebar project')
    if (sharedRemote) offerWorkbench(ctx, {
      id: 'writing', icon: IconListPenOutlineMedium, owner: CANVAS_TAB_ID, kind: CANVAS_KIND, factory, preset: 'dsh-writing',
      title: () => t('desk.title'),
      async list(ids, signal) {
        const sessionIds = ids.filter(id => tabVisibility.show(id as SessionId))
        const [boards, links] = await Promise.all([
          sharedRemote.listCanvases(), sharedRemote.projectBindings({ sessionIds }),
        ])
        if (!boards.ok || !links.ok) throw Error('canvas: unavailable')
        if (signal.aborted) return []
        return boards.value.items.filter(board => !board.archivedAt).flatMap(board => {
          const canvasId = board.id
          const linked = links.value.filter(row => row.canvasId === canvasId).map(row => row.sessionId)
          return projectRows(canvasId, linked, {
            title: board.title,
            result(tool, content) {
              if (!tool.startsWith('canvas_')) return
              const hit = readDestinations(content).findLast(d => d.kind === CANVAS_KIND && d.params.canvasId === canvasId)
              if (hit) return destination(hit.label, hit.params)
            },
            async bind(id) {
              const result = await sharedRemote.bindCanvas(id as SessionId, { canvasId })
              if (!result.ok || !result.value.ok || result.value.canvasId !== canvasId) throw Error('canvas: unavailable')
            },
            actions: [
              destination(t('desk.open'), { canvasId }),
              destination(t(board.genre === 'novel' ? 'desk.chapters' : 'desk.manuscripts'), { canvasId, face: 'manuscripts' }),
              destination(t(board.genre === 'novel' ? 'desk.settings' : 'desk.board'), { canvasId, face: 'board' }),
            ],
          })
        })
      },
    })
  } else {
    ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
      name: 'sidebar.right.pane.tab',
      key: CANVAS_TAB_ID,
      locale: NS,
      // The genre seats (slots.ts): a genre plugin fills them, the tab renders them.
      children: CANVAS_CHILD_SLOTS,
      inject: sessionId => memberView ? { ...tabFace(sessionId), sharedApi } : tabFace(sessionId),
    }, memberView ? SharedBoardTab : CanvasTab)), 'canvas: tab body')
  }

  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab.title',
    key: CANVAS_TAB_ID,
    inject: (sessionId: SessionId | undefined) => ({ hooks: { selection: selectionFor(sessionId).source } }),
  }, CanvasTabTitle)), 'canvas: tab chip title')

  // The canvas_propose_type row in the conversation: 去类型页看看 → opens the
  // canvas tab and puts its row on the proposed kind's type page. The slot is
  // declared by @deepseek-ai/dsh-client-ui-tool, which this package does not
  // depend on — its SlotMap entry is not in this type graph, so the one
  // registration goes through a structural view of the registry (the eval
  // draft card's precedent). Without that package the inject never fires and
  // the call keeps the host's generic row.
  const toolSlots = ctx.slots as unknown as {
    inject: (key: string, callback: () => () => void) => () => void
    register: (options: Record<string, unknown>, component: unknown) => () => void
  }
  // A genre's conversation card (the novel plan card, say) opens one of its
  // pages the same way: the tab first, then the row on the page. The cordis
  // fiber owns the provide's lifetime (the quote `ctx.quoteActions` precedent).
  const canvasNav: CanvasNavService = {
    openPage: (canvasId, page, heading, param) => { go({ canvasId, page, heading, ...(param === undefined ? {} : { param }) }) },
    openFace: (canvasId, face, scope) => { go({ canvasId, face, scope }) },
    go,
  }
  ctx.provide('canvasNav', canvasNav)

  // The inbox (inbox.ts): another plugin's way to put a kept card on a canvas
  // the user chose — the reader's 「同步到画布」. Provided, never pushed: the
  // consumer probes it and hides its gesture without it.
  const openCanvasTab = (): void => {
    try {
      ctx.sidebarRight.openTab(CANVAS_KIND)
    } catch (error) {
      ctx.logger.warn('canvas: openTab failed (tab type not registered?)', error)
    }
  }
  const inbox: CanvasInboxService = createCanvasInbox(
    () => ({
      listCanvases: () => requireRemote().listCanvases(),
      readBoard: request => requireRemote().readBoard(request),
      putCard: async (sessionId, request) => touchOnSuccess(await requireRemote().putCard(sessionId, request)),
    }),
    category => categoryLabelOf(category, t),
    () => currentSelection().source.getSnapshot().canvasId,
    (canvasId, cardId) => { go({ canvasId, card: cardId }) },
  )
  ctx.provide('canvasInbox', inbox)

  // 「存为画布卡片」 in the quote plugin's selection menu (its `ctx.quoteActions`
  // registry, probed — without quote the row does not exist). It shares the
  // tab's grant criterion: a session without canvas tools cannot offer a card
  // destination whose tab is unavailable. The card goes to the canvas the tab
  // shows (or the only canvas there is); with none to pick, the tab opens so
  // the user can choose one.
  const quoteActions = ctx.get('quoteActions') as {
    registerAction(action: {
      id: string
      label: () => string
      available?: (target: { sessionId: SessionId | undefined }) => boolean
      run: (target: { text: string; label: string; sessionId: SessionId | undefined }) => void
    }): () => void
  } | undefined
  if (quoteActions !== undefined && typeof quoteActions.registerAction === 'function') {
    ctx.effect(() => quoteActions.registerAction({
      id: 'canvas.card',
      label: () => t('inbox.saveCard'),
      available: target => target.sessionId !== undefined && tabVisibility.show(target.sessionId),
      run: target => {
        const sessionId = target.sessionId
        if (sessionId === undefined) return
        void (async () => {
          let canvasId = inbox.current()
          if (canvasId === null) {
            const canvases = await inbox.listCanvases()
            if (canvases.length === 1) canvasId = canvases[0]!.id
          }
          if (canvasId === null) { openCanvasTab(); return }
          const outcome = await inbox.addCard(sessionId, {
            canvasId,
            text: target.text,
            source: { type: 'paste', ref: target.label },
          })
          if (outcome.ok) inbox.openCard(canvasId, outcome.cardId)
          else { openCanvasTab(); selectionFor(sessionId).openCanvas(canvasId) }
        })()
      },
    }), 'canvas: quote action')
  }
  // The conversation cards (proposal 2026-10-30-agent-sidebar-navigation):
  // the one shell under each write tool and in the Turn tail, its door the
  // answer's destination. Canvas cards are the compact line.
  registerDestinationCards(
    (body, label) => { ctx.effect(body, label) },
    toolSlots,
    () => (ctx.get.bind(ctx) as (name: string) => unknown)('uiConversation') as { events?: { register?: (definition: unknown) => () => void } } | undefined,
    {
      owner: '@khorsheed/dsh-canvas',
      tools: ['canvas_open', 'canvas_write', 'canvas_propose_type'],
      locale: NS,
      face: () => ({
        copy: () => ({ kind: t('openrow.kind'), running: t('card.running'), failed: t('card.failed'), open: t('card.open') }),
        go: () => destination => { go(destination.params as unknown as CanvasNavParams) },
      }),
    },
  )

  // In a room, a member's canvas_open writes a room/desk-opened event into
  // the ROOM (desk.ts): its row tells the room who opened what, and follows —
  // the coordinator's into the sidebar, a member's onto the strip beside the
  // canvas being read (open/desk-row.ts). ui-chat declares the node seat and
  // composes ui-conversation, so `uiConversation` is read only once it can
  // exist (the canvas-novel turn-tail precedent); without them the room just
  // has no row, and the member's own session keeps its canvas_open row.
  const deskFace: DeskOpenRowFace & DeskWroteRowFace = {
    openCanvas: canvasId => { go({ canvasId }) },
    addCanvas: canvasId => { currentSelection().addCanvas(canvasId) },
    go,
  }
  ctx.effect(() => toolSlots.inject('conversation.chat.node', () => {
    const conversation = (ctx.get.bind(ctx) as (name: string) => unknown)('uiConversation') as {
      events?: { register?: (definition: unknown) => () => void }
    } | undefined
    const register = conversation?.events?.register
    if (register === undefined) return () => undefined
    const disposeDefinition = register.call(conversation?.events, deskRowDefinition)
    const disposeWroteDefinition = register.call(conversation?.events, deskWroteDefinition)
    const disposeEntry = toolSlots.register({
      name: 'conversation.chat.node',
      key: DESK_ROW_KIND,
      locale: NS,
      inject: () => deskFace,
    }, DeskOpenRow)
    const disposeWroteEntry = toolSlots.register({
      name: 'conversation.chat.node',
      key: DESK_WROTE_KIND,
      locale: NS,
      inject: () => deskFace,
    }, DeskWroteNode)
    return () => {
      disposeWroteEntry()
      disposeEntry()
      disposeWroteDefinition()
      disposeDefinition()
    }
  }), 'canvas: room desk row')
  // The same row at the end of the member's card, where the room seats it
  // (room's `room.member.attachment` on the reply, `room.run.attachment` on
  // the running card): the row's own node then steps aside for every event
  // that names a run.
  for (const seat of ['room.member.attachment', 'room.run.attachment'] as const) {
    ctx.effect(() => toolSlots.inject(seat, () => {
      const dispose = toolSlots.register({
        name: seat,
        key: DESK_OWNER,
        locale: NS,
        inject: () => deskFace,
      }, DeskAttachment)
      // The reply's seat decides: the row's own node steps aside once a run's card can hold it.
      if (seat === 'room.member.attachment') setDeskRowSeated(true)
      return () => {
        if (seat === 'room.member.attachment') setDeskRowSeated(false)
        dispose()
      }
    }), `canvas: room card desk row (${seat})`)
  }

  // The binding chip in the session header: which canvas this writing session
  // works on. Offered where the session reaches the canvas row or a genre row
  // (bind/gate.ts); ordinary canvases need no genre. The header seat is declared
  // by ui-conversation, which this package does not depend on — the same
  // structural registration as the tool row above; without that package the
  // inject never fires.
  const bindGate = new GenreBindingGate(async () => requireRemote().listGenres(), tabVisibility)
  const bindFace = (sessionId: SessionId): CanvasBindInjected => ({
    sessionId,
    offered: () => bindGate.offered(sessionId),
    subscribe: listener => {
      const offGate = bindGate.subscribe(listener)
      const offRev = bindingRev.subscribe(listener)
      return () => { offGate(); offRev() }
    },
    boundCanvas: () => requireRemote().boundCanvas(sessionId),
    bindCanvas: (canvasId) => bindRemote(sessionId, { canvasId }),
    listCanvases: () => requireRemote().listCanvases(),
    openCanvas: canvasId => { go({ canvasId }, sessionId) },
  })
  if (!memberView) ctx.effect(() => toolSlots.inject('conversation.session.header.actions', () => toolSlots.register({
    name: 'conversation.session.header.actions',
    id: 'canvas-bind',
    // After the static context (the preset label) and room's invite (30).
    order: 40,
    locale: NS,
    inject: bindFace,
  }, CanvasBindChip)), 'canvas: session binding chip')

  return async () => {
    await Promise.all(disposers.map(dispose => dispose()))
  }
}
