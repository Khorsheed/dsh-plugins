import { destination, offerWorkbench, projectRows } from '@khorsheed/dsh-client-ui-panel-kit/src/client/workbench.ts'
/**
 * Worktrees plugin, browser half: a per-session branch/worktree capsule in
 * the session header (`conversation.session.header.utilities`, repo sessions
 * only), a right-Sidebar page tab (`sidebar.right.pane.tab`, registered
 * through the official two-stage path: the `worktrees` type into
 * `ctx.sidebarRightTabs`, the body into the keyed seat under the type's id)
 * with the worktree-pending / repository-commits / repository-files views
 * behind the badge's branch capsule, and a frame-wide local-files browser
 * (`shell.overlay`). The worktree-pending view lists the currently selected
 * worktree's full uncommitted set (the switcher repoints the session's
 * active worktree and refreshes, so the list follows it). The worktrees
 * Remote is mounted here through the official
 * `ctx.remote.$mount` channel, so the plugin distributes as an independent
 * package with no edits to core packages. Composing this plugin out of cordis.yml removes every
 * surface it adds.
 *
 * The badge deliberately stays in the utilities list slot: the 0.1.5 header
 * corner (`conversation.session.header.corner`) is a single slot the shipped
 * web composition already occupies with ui-sidebar-right's ExpandButton, and
 * single-slot semantics are shadowing (a different priority replaces the
 * occupant; the same priority throws at registration) — there is no
 * coexistence, so evicting the official way back into a collapsed sidebar
 * would be the only way in.
 *
 * The badge used to carry a second folder capsule opening a local-files
 * browser from the header; 2026-09-10 the workspace capsule left the header.
 * That browser surface is gone entirely as of 2026-09-23 — it had no opener
 * left, and file browsing is @khorsheed/dsh-local-files' job (proposal
 * preview-kernel).
 *
 * The external-open gestures (show in folder) ride the official open-in-app
 * host routes (0.1.5): a once-per-page probe of GET /open-in-app/apps decides
 * visibility, and the gesture POSTs /open-in-app/open with a directory path.
 * @module @khorsheed/dsh-worktrees/client
 */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-api-remotes/client'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
// Type-only: pulls the ctx.sessions service merge (ISessions) — the tab
// type's preset-visibility criterion reads the current session.
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type { ISessions, SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
// Type-only: pulls the ctx.workspaces service merge.
import type {} from '@deepseek-ai/dsh-api-workspace-controller/client'
// Type-only: pulls the ctx.slots service merge.
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: pulls the ctx.locale service merge.
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: pulls the generated Remote API and ctx.remote merge.
import type {} from '@khorsheed/dsh-worktrees/remote'
// Type-only: pulls ui-conversation's SlotMap merge
// ('conversation.session.header.utilities').
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
// Type-only: pulls the ui-layout frame's SlotMap merge ('shell.overlay').
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
// Type-only: pulls the ctx.sidebarRight/ctx.sidebarRightTabs service merges
// and the right-Sidebar SlotMap seats ('sidebar.right.pane.tab').
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import worktreesRemote from '@khorsheed/dsh-worktrees/remote'
import { writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives'
import type {
  FileDiffRequest, PluginInventorySnapshot,
  ReadFileAtCommitRequest, ReadFileRequest,
  ReadRepoImageRequest, WriteFileRequest,
} from '../types.ts'
import { WorktreesBadge } from './Badge.tsx'
import { WorktreesTab } from './WorktreesTab.tsx'
import type {
  WorktreesBadgeInjected, WorktreesTabInjected, WorktreesRemote,
} from './contract.ts'
import { BranchGlyph, WORKTREES_KIND, WORKTREES_TAB_ID, worktreesDefinition } from './definition.tsx'
import { en, NS, zh } from './locales.ts'
import { OpenInAppProbe } from '@khorsheed/dsh-client-ui-content-preview/src/client/index.ts'
import { WorktreesController } from './panel-service.ts'
import { RegistrationToggle, WorktreesTabVisibility } from './preset-visibility.ts'
import { createWorktreesStore, type DrawerMode } from './store.ts'

export { WorktreesBadge, WorktreesTab, WorktreesController }
export { WORKTREES_KIND, WORKTREES_TAB_ID }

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

/** Required services: slots, sessions, the remote channel, the locale, and
 * the right-Sidebar faces (tab-type registry + the navigation service the
 * badge opens pages through).
 * `remote.worktrees` is deliberately NOT an inject: this plugin both mounts
 * the namespace (through `$mount` below) and consumes it, and the Cordis
 * property proxy only resolves services declared in `inject` or provided by
 * an ancestor fiber — declaring it would deadlock the loader. The mount is
 * awaited and the namespace is then read back from the global store with
 * `ctx.get` (the file-preview precedent). */
export const inject = ['slots', 'remote', 'locale', 'sessions', 'sidebarRight', 'sidebarRightTabs']

/**
 * Client plugin body: mount the Remote, register the dictionaries, the tab
 * type and its body, plus the session-header badge.
 * @param ctx - client root context.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  const disposers: Array<() => Promise<void>> = []
  try {
    disposers.push(await ctx.remote.$mount(worktreesRemote))
  } catch (error) {
    // A Remote already mounted by another composition fails loud at boot; the
    // rest of the plugin still registers (the badge renders an unmounted
    // namespace's typed RPC error, and the tab surfaces it).
    /* v8 ignore next -- double-mount is a composition error, not a runtime path */
    ctx.logger.error(error)
  }
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'worktrees: dictionaries')
  const t = ctx.locale.bind(NS)
  const remote = ctx.get('remote.worktrees') as WorktreesRemote
  const forgeAvailability = {
    subscribe: (listener: () => void) => ctx.sidebarRightTabs.subscribe(listener),
    getSnapshot: () => ctx.sidebarRightTabs.get('forge-panel') !== undefined,
  }
  // The OFFICIAL pluginInventory namespace, probed the taskpilot way: through
  // ctx.get, not the ctx.remote proxy — declaring 'remote.pluginInventory' in
  // inject would pend the whole client on a host without it, and the badge's
  // composition criterion must degrade to fail-open there instead. Undefined
  // on such hosts (and on every pre-0.1.5 line); the badge skips the fetch
  // and keeps its visiblePresets/fail-open semantics.
  const pluginInventory = ctx.get('remote.pluginInventory') as {
    list: () => Promise<RemoteResult<PluginInventorySnapshot>>
  } | undefined
  // The once-per-page open-in-app probe; kicks off at apply and publishes
  // through a snapshot store the surfaces bind as a hook.
  const openInApp = new OpenInAppProbe()
  void openInApp.load()
  // The badge's branch capsule opens the page through the official navigation
  // face; a throw (no mounted session surface) degrades to nothing rather
  // than breaking the header.
  const controller = new WorktreesController((mode: DrawerMode) => {
    try {
      ctx.sidebarRight.openTab(WORKTREES_KIND, { params: { mode } })
    } catch (error) {
      ctx.logger.warn('worktrees: openTab failed', error)
    }
  })

  // Host→client invalidation, the one push this plugin needs. The official
  // `api/remotes` allowlist forwards exactly two events that mean "this
  // session's state moved": `api-session/status` on an agent running flip (a
  // turn boundary, i.e. the model's tools — including a worktree switch — have
  // just run) and `api-session/activity` on a user message. A plugin-declared
  // event is NOT forwardable (the allowlist is the official package's static
  // array), so these are the signals; see the seam registry entry for the
  // plugin-owned-event gap.
  const sessionEventListeners = new Set<(sessionId: string) => void>()
  const subscribeSessionEvents = (listener: (sessionId: string) => void): (() => void) => {
    sessionEventListeners.add(listener)
    return () => { sessionEventListeners.delete(listener) }
  }
  const emitSessionEvent = (sessionId: string): void => {
    for (const listener of sessionEventListeners) listener(sessionId)
  }
  // Probed, never assumed: a carrier that predates the Remote Event feature has
  // no `$on`, and the badge must still work through its other channels
  // (version bumps and focus/visibility).
  const carrier = ctx.remote as {
    $on?: (event: 'api-session/status' | 'api-session/activity', listener: (sessionId: string) => void) => () => void
  }
  if (typeof carrier.$on === 'function') {
    for (const forwarded of ['api-session/status', 'api-session/activity'] as const) {
      const off = carrier.$on(forwarded, (sessionId: string) => { emitSessionEvent(sessionId) })
      disposers.push(async () => { off() })
    }
  }

  const openOnHost = (appId: string, path: string): void => {
    void openInApp.open(appId, path).catch(() => {
      // Host/OS open failures stay silent in the surface; the native app
      // surfaces its own error dialog when the path is unusable.
    })
  }


  // Stage one of the right-Sidebar registration: the page type itself (guide
  // entry, no address claims). The default band is 'extension', correct for a
  // type shipped from outside the product. The type registers exactly while
  // the current session's preset composition grants the companion tool row —
  // the registration-level sibling of the badge's gate (the guide enumerates
  // registrations, so hidden means NOT registered; an opened tab is stored
  // per session and a kind with no registrant renders the host's designed
  // tab.unavailable fallback).
  const tabVisibility = new WorktreesTabVisibility(ctx, pluginInventory, () => remote.badgeConfig())
  ctx.effect(() => {
    const toggle = new RegistrationToggle(
      () => ctx.sidebarRightTabs.register(worktreesDefinition(t)),
      () => tabVisibility.show(mainSessionId((ctx.sessions as unknown as ISessions).list.getSnapshot())),
    )
    toggle.setReady(true)
    const unsubscribe = tabVisibility.subscribe(() => { toggle.sync() })
    return () => { unsubscribe(); toggle.setReady(false) }
  }, 'worktrees: tab type visibility')

  // Stage two: the body under the type's id in the keyed pane seat.
  const pane = (): WorktreesTabInjected => ({
      fetchSummary: (sid: SessionId) => remote.summary(sid),
      fetchChanges: (sid: SessionId) => remote.changes(sid),
      fetchRepoFiles: (sid: SessionId) => remote.repoFiles(sid),
      fetchCommitLog: (sid: SessionId) => remote.commitLog(sid),
      fetchCommitFiles: (sid: SessionId, sha: string) => remote.commitFiles(sid, { sha }),
      fetchWorktrees: (sid: SessionId) => remote.listWorktrees(sid),
      switchWorktree: (sid: SessionId, path: string) => remote.switchWorktree(sid, { path }),
      bumpVersion: () => { controller.bumpVersion() },
      directAgent: (sid: SessionId, path: string, branch: string | null) => remote.directAgent(sid, { path, branch }),
      fetchFileDiff: (sid: SessionId, request: FileDiffRequest) => remote.fileDiff(sid, request),
      fetchReadFile: (sid: SessionId, request: ReadFileRequest) => remote.readFile(sid, request),
      fetchReadFileAtCommit: (sid: SessionId, request: ReadFileAtCommitRequest) => remote.readFileAtCommit(sid, request),
      writeFile: (sid: SessionId, request: WriteFileRequest) => remote.writeFile(sid, request),
      fetchReadRepoImage: (sid: SessionId, request: ReadRepoImageRequest) => remote.readRepoImage(sid, request),
      hooks: { openInApp: openInApp.apps, forge: forgeAvailability },
      openExternal: openOnHost,
      openForge: () => {
        try { ctx.sidebarRight.openTab('forge-panel') } catch (error) { ctx.logger.warn('worktrees: open Forge failed', error) }
      },
      copyBranch: (branch: string) => writeClipboard(branch),
      copyText: (text: string) => writeClipboard(text),
    })
  if (remote) offerWorkbench(ctx, {
    id: 'dev', icon: BranchGlyph, owner: WORKTREES_TAB_ID, kind: WORKTREES_KIND, preset: 'dsh-dev', title: () => t('desk.dev'),
    async list(ids) {
      const registry = ctx.get('workspaces' as never) as { list: { getSnapshot(): { items: readonly {
        workspaceId: string, title: string, path: string, sessionIds: readonly string[]
      }[] } } } | undefined
      const spaces = registry?.list.getSnapshot().items ?? []
      const rows = (ctx.sessions as unknown as ISessions).list.getSnapshot().byId
      const bySession = new Map(spaces.flatMap(space => space.sessionIds.map(sid => [sid, space] as const)))
      const actions = [destination(t('desk.changes'), { mode: 'worktree' }), destination(t('desk.commits'), { mode: 'commits' }),
        destination(t('desk.repo'), { mode: 'repo' })]
      const active = ids.flatMap(id => {
        const row = rows[id as SessionId]
        if ((row?.projectionValues as { agentPreset?: string } | undefined)?.agentPreset !== 'dsh-dev' ||
          !tabVisibility.show(id as SessionId)) return []
        const space = bySession.get(id)
        const path = space?.path || row?.cwd
        if (!path) return []
        return projectRows(space?.workspaceId || path, [id], {
          title: space?.title || path.split(/[\\/]/u).filter(Boolean).at(-1) || path, actions,
        })
      })
      const seen = new Set(active.map(item => item.objectId))
      return [...active, ...spaces.filter(space => !seen.has(space.workspaceId) && !space.sessionIds.length).flatMap(space =>
        projectRows(space.workspaceId, [], { workspaceId: space.workspaceId, title: space.title, actions }))]
    },
  }, { options: { locale: NS, store: createWorktreesStore, inject: pane }, component: WorktreesTab })
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab',
    key: WORKTREES_TAB_ID,
    locale: NS,
    store: createWorktreesStore,
    inject: pane,
  }, WorktreesTab)), 'worktrees: tab body')

  ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
    name: 'conversation.session.header.utilities',
    id: 'worktrees-badge',
    // Leftmost utility: list slots sort by priority asc, then order asc, then
    // registration sequence (ui-slots src/index.ts). Neighbors: the official
    // open-in-app split button at order -10, the official session-log-export
    // "…" menu at order 0 (its registration is upstream and NOT movable from
    // here), other optional utilities at 100.
    order: -20,
    locale: NS,
    inject: (): WorktreesBadgeInjected => ({
      summary: (sid: SessionId) => remote.summary(sid),
      visibility: tabVisibility,
      open: (mode) => { controller.open(mode) },
      subscribeVersion: (listener) => controller.subscribeVersion(listener),
      subscribeSessionEvents,
    }),
  }, WorktreesBadge))

  return async () => {
    await Promise.all(disposers.map(dispose => dispose()))
  }
}
