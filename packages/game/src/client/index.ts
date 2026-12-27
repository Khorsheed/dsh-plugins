/**
 * Game mode, browser half: mounts the `game` Remote, registers the `game`
 * right-Sidebar tab type (self-hidden where the session cannot reach the game
 * tools) and its body in the keyed pane seat. Turn-boundary pushes
 * (`api-session/status` / `api-session/activity`, the two the official
 * allowlist forwards) refresh the tab, which is how a version deployed at the
 * end of a turn reaches the play area.
 * @module @khorsheed/dsh-game/client
 */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-api-remotes/client'
import type { RemoteResult, TypertRemoteNamespaceMap } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@khorsheed/dsh-game/remote'
import gameRemote from '@khorsheed/dsh-game/remote'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import { GAME_CHAT_KIND, GameChatRow, gameMessageDefinition } from './chat-node.tsx'
import type { GameApi, GameNavParams, GameTabInjected } from './contract.ts'
import { turnSummaryOf } from './turn-summary.ts'
import {
  followerHostOf, registerDestinationCards, registerTurnSummary, startNavFollower, subscribeWrites, type CardFace, type TurnSummaryConnection,
} from '@khorsheed/dsh-client-ui-agent-nav/src/client/index.ts'
import { encodeGameRef, GAME_REF_SOURCE, gameRefCodec } from './refs.ts'
import { GAME_KIND, GAME_TAB_ID, gameDefinition } from './definition.tsx'
import { WorkspacePlay } from './WorkspacePlay.tsx'
import { contribute, rememberView } from './workbench.ts'
import { GameTab } from './GameTab.tsx'
import { DeskAttachment } from './DeskAttachment.tsx'
import { DeskOpenRow, type DeskOpenRowFace } from './DeskOpenRow.tsx'
import { DESK_OWNER, DESK_ROW_KIND, DESK_WROTE_KIND, deskDestinationsOf, deskRowDefinition, deskWroteDefinition, setDeskRowSeated } from './desk-row.ts'
import { DeskWroteRow } from './DeskWroteRow.tsx'
import { en, NS, zh } from './locales.ts'
import { GameTabVisibility, RegistrationToggle, type GamePluginInventorySnapshot } from './preset-visibility.ts'
import { GameBindChip, type GameBindInjected } from './bind/BindChip.tsx'

export { GameTab, GAME_KIND, GAME_TAB_ID }

/** The generated Remote face. */
type GameRemote = TypertRemoteNamespaceMap['game']

/** The on-screen session across host lines (the worktrees precedent). */
type SessionListCurrent = SessionListState & {
  current?: SessionId
  byId: Record<SessionId, { id: SessionId; retainedBy?: Readonly<Record<string, number>> }>
}
function mainSessionId(list: SessionListState): SessionId | undefined {
  const view = list as SessionListCurrent
  return Object.values(view.byId).find(s => (s.retainedBy?.mainView ?? 0) > 0)?.id ?? view.current
}

/** The slow fallback look while the page is visible (writes in the conversation re-read at once). */
const FALLBACK_MS = 30_000

/** `remote.game` is mounted here and read back through ctx.get (never injected — that would deadlock the loader). */
export const inject = ['slots', 'remote', 'locale', 'sessions', 'sidebarRight', 'sidebarRightTabs']

/**
 * Client plugin body.
 * @param ctx - client root context.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  const disposers: Array<() => Promise<void>> = []
  try {
    disposers.push(await ctx.remote.$mount(gameRemote))
  } catch (error) {
    /* v8 ignore next -- double-mount is a composition error, not a runtime path */
    ctx.logger.error(error)
  }
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'game: dictionaries')
  const t = ctx.locale.bind(NS)
  const remote = ctx.get('remote:game') as GameRemote
  const pluginInventory = ctx.get('remote:pluginInventory') as {
    list: () => Promise<RemoteResult<GamePluginInventorySnapshot>>
  } | undefined

  const listeners = new Set<(sessionId: string) => void>()
  const emit = (sessionId: string): void => { for (const listener of listeners) listener(sessionId) }
  const carrier = ctx.remote as {
    $on?: (event: 'api-session/status' | 'api-session/activity', listener: (sessionId: string) => void) => () => void
  }
  if (typeof carrier.$on === 'function') {
    for (const forwarded of ['api-session/status', 'api-session/activity'] as const) {
      const off = carrier.$on(forwarded, (sessionId: string) => { emit(sessionId) })
      disposers.push(async () => { off() })
    }
  }

  const tabVisibility = new GameTabVisibility(ctx, pluginInventory)
  ctx.effect(() => {
    const toggle = new RegistrationToggle(
      () => ctx.sidebarRightTabs.register(gameDefinition(t)),
      () => tabVisibility.show(mainSessionId(ctx.sessions.list.getSnapshot())),
    )
    toggle.setReady(true)
    const unsubscribe = tabVisibility.subscribe(() => { toggle.sync() })
    return () => { unsubscribe(); toggle.setReady(false) }
  }, 'game: tab type visibility')

  const api: GameApi = {
    state: sid => remote.state(sid),
    liveVersion: sid => remote.liveVersion(sid),
    projectCards: () => remote.projectCards(),
    turnReport: (sid, turn) => remote.turnReport(sid, { turn }),
    bind: (sid, projectId) => remote.bind(sid, { projectId }),
    deleteProject: (sid, projectId, mode) => remote.deleteProject(sid, { projectId, mode }),
    bundle: (projectId, which) => remote.bundle({ projectId, which }),
    versionBundle: (projectId, version) => remote.versionBundle({ projectId, version }),
    workingFile: (projectId, path) => remote.workingFile({ projectId, path }),
    confirm: (sid, projectId) => remote.confirm(sid, { projectId }),
    commit: (sid, projectId) => remote.commit(sid, { projectId }),
    changes: projectId => remote.changes({ projectId }),
    reject: (sid, projectId, reason) => remote.reject(sid, { projectId, reason }),
    rollback: (sid, projectId, version) => remote.rollback(sid, { projectId, version }),
    diff: (projectId, from, to) => remote.diff({ projectId, from, to }),
    checkShot: (projectId, version) => remote.checkShot({ projectId, ...(version === undefined ? {} : { version }) }),
    setAutoConfirm: (sid, projectId, on) => remote.setAutoConfirm(sid, { projectId, on }),
    logPlay: (sid, entry) => remote.logPlay(sid, entry),
    setParam: (sid, projectId, key, value) => remote.setParam(sid, { projectId, key, value }),
    finalizeParams: (sid, projectId) => remote.finalizeParams(sid, { projectId }),
    resetParams: (sid, projectId) => remote.resetParams(sid, { projectId }),
    editElement: (sid, projectId, elementId, patch) => remote.editElement(sid, { projectId, elementId, ...patch }),
    pickProposal: (sid, projectId, elementId, at, index) => remote.pickProposal(sid, { projectId, elementId, at, index }),
    writeChapter: (sid, projectId, chapterId, text) => remote.writeChapter(sid, { projectId, chapterId, text }),
    requestRestyle: (sid, projectId, styleId) => remote.requestRestyle(sid, { projectId, styleId }),
    setOnePager: (sid, projectId, patch) => remote.setOnePager(sid, { projectId, ...patch }),
    dropPending: (sid, projectId, key) => remote.dropPending(sid, { projectId, key }),
  }

  // Reference chips (the quote precedent): a headless trigger source carries
  // the codec the submit-time serializer resolves by source name; the chip
  // itself rides the scoped `slash/input-insert-reference` bail event. The
  // source registers on a deferred inject arm (mount order is unconstrained);
  // without the service, or when the host declines, the reference falls back
  // to plain draft text.
  let chipsReady = false
  ctx.inject(['inputTriggers'], (lctx) => {
    lctx.effect(() => {
      try {
        const service = lctx.get('inputTriggers') as { registerSource(source: unknown): () => void } | undefined
        if (service === undefined) return () => {}
        const dispose = service.registerSource({
          trigger: '@',
          name: GAME_REF_SOURCE,
          candidates: async (): Promise<readonly never[]> => [],
          onPick: (): undefined => undefined,
          codec: gameRefCodec,
          openReference: () => false,
        })
        chipsReady = true
        return () => { chipsReady = false; dispose() }
      } catch (error) {
        ctx.logger.error(error)
        return () => {}
      }
    }, 'game: reference chips')
  })

  /** The session's composer, structurally (the quote/canvas precedent; a composition may have none). */
  interface ConversationInput {
    readonly state: { getSnapshot(): { draft: string; draftRev?: number; occurrences?: readonly { readonly length: number }[] } }
    setDraft(value: string): void
    focus?: () => void
  }
  const inputFor = (sessionId: SessionId): ConversationInput | undefined => {
    try {
      const scope = (ctx.get('sessions') as { scope?: (id: SessionId) => { get(name: string): unknown } } | undefined)?.scope?.(sessionId)
      const input = (scope?.get('conversation') as { input?: { for(actx: unknown): unknown } } | undefined)?.input?.for(scope)
      const face = input as Partial<ConversationInput> | undefined
      return typeof face?.setDraft === 'function' && typeof face.state?.getSnapshot === 'function' ? face as ConversationInput : undefined
    } catch {
      return undefined
    }
  }
  /**
   * Open the game tab at one place (proposal 2026-10-30-agent-sidebar-navigation):
   * the host's own navigation, so the tab body applies the params once per
   * revision whether it was mounted already or mounts now.
   */
  const go = (params: GameNavParams): void => {
    try {
      ctx.sidebarRight.openTab(GAME_KIND, { params })
    } catch (error) {
      // A session whose preset hides the game has no tab type to open.
      ctx.logger.warn('game: openTab failed (tab type not registered?)', error)
    }
  }
  // The follower: a game tool's answer names its destination; watched live,
  // the tab goes there. No badge: the turn card already lists the change.
  const followerHost = followerHostOf(name => (ctx.get.bind(ctx) as (key: string) => unknown)(name))
  if (followerHost !== undefined) {
    ctx.effect(() => startNavFollower(followerHost, {
      kinds: [GAME_KIND],
      open: destination => { go(destination.params as unknown as GameNavParams) },
      events: event => deskDestinationsOf(GAME_KIND, event),
    }), 'game: destination follower')
  }
  const memberView = !!(globalThis as { __DSH_COLLABORATION_MEMBER__?: unknown }).__DSH_COLLABORATION_MEMBER__
  const face: GameTabInjected = {
    rememberView: (id, view) => {
      if (!memberView && ctx.get('personalWorkbench' as never)) rememberView(id, view)
    },
    go,
    api,
    insertDraft: (sessionId, text) => {
      const input = inputFor(sessionId)
      if (input === undefined) return false
      const kept = input.state.getSnapshot().draft.replace(/\s+$/, '')
      input.setDraft(kept.length === 0 ? text : `${kept}\n\n${text}`)
      if (typeof input.focus === 'function') input.focus()
      return true
    },
    insertRef: (sessionId, ref) => {
      const scope = (ctx.get('sessions') as { scope?: (id: SessionId) => unknown } | undefined)?.scope?.(sessionId) as
        { bail?: (self: unknown, event: string, payload: unknown) => unknown } | undefined
      const input = inputFor(sessionId)
      if (input === undefined) return false
      if (chipsReady && scope?.bail !== undefined) {
        for (let attempt = 0; attempt < 2; attempt += 1) {
          const snapshot = input.state.getSnapshot()
          if (typeof snapshot.draftRev !== 'number') break
          // The span speaks the detect projection: each existing chip folds to one character.
          const folded = (snapshot.occurrences ?? []).reduce((extra, o) => extra + o.length - 1, 0)
          const end = snapshot.draft.length - folded
          const applied = scope.bail(scope, 'slash/input-insert-reference', {
            reference: { source: GAME_REF_SOURCE, ref: encodeGameRef(ref), label: ref.label, clipboardText: ref.text },
            span: { start: end, end, draftRev: snapshot.draftRev },
          }) === true
          if (applied) { input.focus?.(); return true }
        }
      }
      const kept = input.state.getSnapshot().draft.replace(/\s+$/, '')
      input.setDraft(kept.length === 0 ? `${ref.text} ` : `${kept} ${ref.text} `)
      input.focus?.()
      return true
    },
    subscribeSessionEvents: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    touch: sessionId => { emit(sessionId) },
  }

  // The tab re-reads when the on-screen session's binding moves. A game write
  // in the conversation, or a room member's open or write on the room's
  // project (its desk event), arrives as the follower's write signal; the
  // turn-boundary pushes nudge it too; a slow look while the page is visible
  // catches the rest (another tab or device, a host restart). Refresh only:
  // where to go rides the destinations (the follower above).
  const lastBound = new Map<string, string | null>()
  let lastLook = 0
  const look = (): void => {
    const now = Date.now()
    if (now - lastLook < 3000) return
    lastLook = now
    const sid = mainSessionId(ctx.sessions.list.getSnapshot())
    if (sid === undefined) return
    void api.liveVersion(sid).then(r => {
      if (!r.ok) return
      const bound = r.value?.projectId ?? null
      const before = lastBound.get(sid)
      lastBound.set(sid, bound)
      if (before !== undefined && before !== bound) emit(sid)
    }).catch(() => {})
  }
  if (!memberView) listeners.add(() => { look() })
  ctx.effect(() => subscribeWrites(GAME_KIND, () => {
    const sid = mainSessionId(ctx.sessions.list.getSnapshot())
    if (sid !== undefined) emit(sid)
  }), 'game: write signal')
  const pollTimer = setInterval(() => { if (!memberView && document.visibilityState === 'visible') look() }, FALLBACK_MS)
  disposers.push(async () => { clearInterval(pollTimer) })

  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab',
    key: GAME_TAB_ID,
    locale: NS,
    inject: () => ({ ...face, workspaceApi: remote }),
  }, memberView ? WorkspacePlay : GameTab)), 'game: tab body')
  if (!memberView) contribute(ctx, remote, tabVisibility, t, {
    options: { locale: NS, inject: () => ({ ...face, workspaceApi: remote }) }, component: GameTab,
  })

  // The seats are typed by packages this one does not depend on (ui-tool,
  // ui-chat, room): registrations go through a structural view of the registry.
  const seats = ctx.slots as unknown as {
    inject: (key: string, callback: () => () => void) => () => void
    register: (options: Record<string, unknown>, component: unknown) => () => void
  }
  let useLightweightBinding = true
  const readBindingOverview = async (sessionId: SessionId): ReturnType<GameBindInjected['bindingOverview']> => {
    if (useLightweightBinding) {
      const current = await remote.bindingOverview(sessionId)
      if (current.ok) return current
      useLightweightBinding = false
    }
    const fallback = await remote.state(sessionId)
    if (!fallback.ok) throw new Error(fallback.error.message)
    return {
      ok: true as const,
      value: {
        bound: fallback.value.bound === null ? null : { id: fallback.value.bound.id, title: fallback.value.bound.title },
        projects: fallback.value.projects.map(project => ({ id: project.id, title: project.title })),
      },
    }
  }
  const bindFace = (sessionId: SessionId): GameBindInjected => ({
    sessionId,
    offered: () => tabVisibility.show(sessionId),
    subscribe: listener => {
      const offVisibility = tabVisibility.subscribe(listener)
      const offEvents = face.subscribeSessionEvents(changed => {
        if (changed === String(sessionId)) listener()
      })
      return () => { offVisibility(); offEvents() }
    },
    bindingOverview: () => readBindingOverview(sessionId),
    bindProject: async projectId => {
      const result = await remote.bind(sessionId, { projectId })
      if (result.ok && result.value.ok) emit(sessionId)
      return result
    },
    openProject: projectId => { go({ view: 'play', projectId }) },
  })
  if (!memberView) ctx.effect(() => seats.inject('conversation.session.header.actions', () => seats.register({
    name: 'conversation.session.header.actions',
    id: 'game-bind',
    order: 60,
    locale: NS,
    inject: bindFace,
  }, GameBindChip)), 'game: session binding chip')

  // The conversation cards (proposal 2026-10-30-agent-sidebar-navigation):
  // game_open / game_publish show the one shell's line under the call, its
  // door the answer's destination. The Turn tail is the turn summary below,
  // which already names every change of the turn — so the shell's own tail
  // is not seated twice.
  const cardFace: CardFace = {
    copy: () => ({ kind: t('desk.kind'), running: t('card.running'), failed: t('card.failed'), open: t('card.open') }),
    go: () => destination => { go(destination.params as unknown as GameNavParams) },
  }
  registerDestinationCards(
    (body, label) => { ctx.effect(body, label) },
    seats,
    () => undefined,
    { owner: '@khorsheed/dsh-game', tools: ['game_open', 'game_publish'], locale: NS, face: () => cardFace, turnTail: false },
  )

  // The turn summary: what each agent turn changed in the game, beneath the
  // turn's closing prose (outside the fold). The shell draws it; the game only
  // hands the lines (turn-summary.ts) — every line's door is the same `go`.
  registerTurnSummary(
    (body, label) => { ctx.effect(body, label) },
    seats,
    () => (ctx.get.bind(ctx) as (name: string) => unknown)('uiConversation') as { events?: { register?: (definition: unknown) => () => void } } | undefined,
    {
      owner: '@khorsheed/dsh-game',
      kind: GAME_KIND,
      locale: NS,
      order: 45,
      face: () => cardFace,
      connection: (ctx.get.bind(ctx) as (name: string) => unknown)('connection') as TurnSummaryConnection | undefined,
      load: async ({ sessionId, turn }) => {
        const result = await api.turnReport(sessionId as never, turn)
        return result.ok && result.value !== null ? turnSummaryOf(result.value, t) : null
      },
    },
  )

  // In a room, a member's game_open writes a plugin:room/desk-opened record into the
  // ROOM (../desk.ts): its row tells the room who opened which project. The
  // coordinator's, seen arriving, opens the game tab on it (the room session
  // is already bound host-side); a member's only offers 打开 →, which binds
  // the room to that project — the user's explicit choice — and opens the tab.
  // Without ui-conversation or the room's seats the room just has no row.
  const deskFace: DeskOpenRowFace = {
    openProject: (sessionId, projectId, place) => {
      void (async () => {
        const live = await api.liveVersion(sessionId as SessionId).catch(() => undefined)
        if (live?.ok !== true || live.value?.projectId !== projectId) {
          const bound = await remote.bind(sessionId as SessionId, { projectId, desk: true }).catch(() => undefined)
          if (bound?.ok !== true || !bound.value.ok) ctx.logger.warn('game: could not bind the room to the desk project', projectId)
        }
        emit(sessionId)
        go({ view: 'play', ...place, projectId } as GameNavParams)
      })()
    },
  }
  ctx.effect(() => seats.inject('conversation.chat.node', () => {
    const conversation = (ctx.get.bind(ctx) as (name: string) => unknown)('uiConversation') as {
      events?: { register?: (definition: unknown) => () => void }
    } | undefined
    const register = conversation?.events?.register
    if (register === undefined) return () => undefined
    const disposeDefinition = register.call(conversation?.events, deskRowDefinition)
    const disposeWroteDefinition = register.call(conversation?.events, deskWroteDefinition)
    const disposeEntry = seats.register({
      name: 'conversation.chat.node',
      key: DESK_ROW_KIND,
      locale: NS,
      inject: () => deskFace,
    }, DeskOpenRow)
    const disposeWroteEntry = seats.register({
      name: 'conversation.chat.node',
      key: DESK_WROTE_KIND,
      locale: NS,
      inject: () => deskFace,
    }, DeskWroteRow)
    return () => {
      disposeWroteEntry()
      disposeEntry()
      disposeWroteDefinition()
      disposeDefinition()
    }
  }), 'game: room desk row')
  // The same row at the end of the member's card, where the room seats it
  // (room's `room.member.attachment` on the reply, `room.run.attachment` on
  // the running card): the row's own node then steps aside for every event
  // that names a run.
  for (const seat of ['room.member.attachment', 'room.run.attachment'] as const) {
    ctx.effect(() => seats.inject(seat, () => {
      const dispose = seats.register({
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
    }), `game: room card desk row (${seat})`)
  }

  // The conversation rows for dsh-game messages (check findings, attached changes).
  ctx.inject(['uiConversation'], (lctx) => {
    lctx.effect(() => lctx.uiConversation.events.register(gameMessageDefinition), 'game: chat projection')
  })
  ctx.effect(() => ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
    name: 'conversation.chat.node',
    key: GAME_CHAT_KIND,
    locale: NS,
  }, GameChatRow)), 'game: chat row')

  return async () => {
    await Promise.all(disposers.map(dispose => dispose()))
  }
}
