import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { Registry } from './registry.ts'
import { Navigation } from './navigation.ts'
import { NS, en, zh } from './locales.ts'
import { Panel, Mark, type Face } from './Panel.tsx'

declare module '@deepseek-ai/cordis' {
  interface Context {
    personalWorkbench: Pick<Registry, 'register'> & { title(): string; active(): boolean; open(): void }
  }
}

export const inject = ['slots', 'locale', 'sessions', 'workspaces', 'layout', 'uiWorkspace', 'sidebarRight', 'sidebarRightTabs']
const ID = 'personal-workbench' as MainPanelId

export function apply(ctx: Context) {
  const registry = new Registry(message => ctx.logger.warn(message))
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'workbench: dictionaries')
  const t = ctx.locale.bind(NS)
  const panel = ctx.sidebarRight
  const inPicker = () => ctx.layout.panelInfo.getSnapshot().activePanelId === ID
  ctx.provide('personalWorkbench', {
    register: entry => registry.register(entry),
    title: () => t('title'),
    active: inPicker,
    open: () => ctx.layout.selectPanel(ID),
  })
  const list = ctx.sessions.list
  const spaces = ctx.workspaces.list
  function ids() {
    const snapshot = list.getSnapshot()
    const archived = new Set(spaces.getSnapshot().archivedSessionIds)
    return snapshot.ids.filter(id => {
      const row = snapshot.byId[id]
      return row && !archived.has(id) && !row.blank && row.origin !== 'subagent' && row.origin !== 'side'
    })
  }
  let failed = false
  function revealChat(keepDock = false) {
    const selected = panel.mounted.getSnapshot()
    if (!selected) return
    // The host selects synchronously but the destination's panel mounts in React.
    // A later navigation, including a switch away and back, owns its own layout.
    const leaving = ctx.layout.beginNavigation()
    requestAnimationFrame(() => {
      if (leaving.aborted || panel.mounted.getSnapshot() !== selected) return
      if (!keepDock && panel.isExpanded()) panel.toggleExpanded()
      else if (panel.isFullscreen()) panel.exitFullscreen()
    })
  }
  const navigation = new Navigation(registry, {
    visible: id => ids().includes(id as SessionId),
    inPicker,
    beginNavigation: () => ctx.layout.beginNavigation(),
    openSession: id => ctx.uiWorkspace.openSession(id as SessionId),
    mounted: () => panel.mounted.getSnapshot(),
    registered: kind => Boolean(ctx.sidebarRightTabs.get(kind)),
    active: () => panel.active()?.kind,
    fullscreen: () => panel.enterFullscreen(),
    revealChat,
    returnToPicker() { failed = true; ctx.layout.selectPanel(ID) },
    nextFrame: () => new Promise(resolve => requestAnimationFrame(() => resolve())),
  })
  const face: Face = {
    registry, navigation,
    failure: () => failed,
    dismiss() { failed = false },
    subscribe: listener => {
      const sessions = list.subscribe(listener)
      const workspaces = spaces.subscribe(listener)
      return () => { sessions(); workspaces() }
    },
    // Ignore streaming changes to running/title. Only a new catalog invalidates the list.
    catalog: () => list.getSnapshot().phase === 'pending' ? '' : JSON.stringify(ids()),
    sessionTitle: id => list.getSnapshot().byId[id as SessionId]?.displayTitle ?? '',
    back() {
      navigation.cancel()
      ctx.layout.selectPanel(null)
      revealChat(true)
    },
  }
  // Register both halves together so a missing main seat never leaves a dead link.
  const slots = ctx.slots as unknown as {
    inject(name: string, install: () => () => void): () => void
    register(options: Record<string, unknown>, component: unknown): () => void
  }
  ctx.effect(() => slots.inject('main', () => {
    const remove = slots.register({ name: 'main', key: ID, locale: NS, inject: () => face }, Panel)
    const unlink = slots.inject('sidebar.panellist', () => slots.register({
      name: 'sidebar.panellist', id: ID, order: 10, locale: NS, label: () => t('title'),
    }, Mark))
    return () => {
      navigation.cancel()
      if (inPicker()) ctx.layout.selectPanel(null)
      unlink()
      remove()
    }
  }), 'workbench: global panel')
}
