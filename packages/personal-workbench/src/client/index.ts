import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { projectQuote } from './context.ts'
import { registerUtilities } from './utilities.ts'
import { Registry } from './registry.ts'
import { Navigation } from './navigation.ts'
import { NS, en, zh } from './locales.ts'
import { Panel, Mark, type Face } from './Panel.tsx'
import { Assignments, type RoomGateway } from './tasks.ts'
import { ProjectContent } from './ProjectView.tsx'
import { ChatContent } from './Chat.tsx'
import { findPersonal, PersonalSession, personalIds, type Assistant, type HostRow } from './assistant.ts'
import { PERSONAL, PERSON_NAME, taskPreset } from '../personal.ts'

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap { personalDesk: unknown }
}

interface Roster {
  list(): Promise<{ ok: boolean, value?: { presets: { id: string, name?: string, broken?: unknown }[] } }>
}
interface SessionList {
  list(request: object): Promise<{ ok: boolean, value?: { items: readonly HostRow[] } }>
}
interface Input {
  state: { subscribe(listener: () => void): () => void, getSnapshot(): { draft: string, phase: string, attachmentIds: readonly string[] } }
  setDraft(text: string): void
  insertQuote(text: string, summary: { label: string, title: string, body: string }): boolean
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    personalWorkbench: Pick<Registry, 'register'> & { title(): string; active(): boolean; open(): void; nativeInput(id: SessionId): boolean }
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
  const list = ctx.sessions.list
  const spaces = ctx.workspaces.list
  const personal = () => personalIds(list.getSnapshot(), spaces.getSnapshot().archivedSessionIds)
  const uniquePersonal = () => {
    const ids = personal()
    return ids.length === 1 ? ids[0]! : ''
  }
  ctx.provide('personalWorkbench', {
    register: entry => registry.register(entry),
    title: () => t('title'),
    active: inPicker,
    nativeInput: id => id === uniquePersonal(),
    open: () => ctx.layout.selectPanel(ID),
  })
  function ids() {
    const snapshot = list.getSnapshot()
    const archived = new Set(spaces.getSnapshot().archivedSessionIds)
    return snapshot.ids.filter(id => {
      const row = snapshot.byId[id]
      return row && !archived.has(id) && (!row.blank || !!row.title) && row.origin !== 'subagent' && row.origin !== 'side'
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
  const member = !!(globalThis as { __DSH_COLLABORATION_MEMBER__?: unknown }).__DSH_COLLABORATION_MEMBER__
  if (!member) registerUtilities(ctx, registry, t)
  const identity = new PersonalSession({
    async available() {
      const roster = ctx.get('remote.agentPresets' as never) as Roster | undefined
      const result = await roster?.list()
      return !!result?.ok && !!result.value?.presets.some(row => row.id === PERSONAL && row.name === PERSON_NAME && !row.broken)
    },
    async lookup() {
      const service = ctx.get('remote.session' as never) as SessionList | undefined
      const result = await service?.list({})
      const workspace = spaces.getSnapshot()
      if (!result?.ok || !result.value || workspace.phase !== 'ready' || workspace.state === 'error') {
        throw Error('unavailable')
      }
      return findPersonal(result.value.items, workspace.archivedSessionIds)
    },
    refresh: () => ctx.sessions.refresh(),
    ids: personal,
    create: () => ctx.sessions.create({ agentPreset: PERSONAL }),
    async rename(id) {
      await ctx.sessions.using(id, { source: 'workspaceOperation' }, ref => ref.binding.session.rename(PERSON_NAME))
    },
  })
  const automatic = new WeakMap<Input, string>()
  const assistant: Assistant | undefined = member ? undefined : {
    tasks: new Assignments({
      gateway: () => ctx.get('remote.room' as never) as RoomGateway | undefined,
      current: () => inPicker() ? uniquePersonal() : '',
      async modes() {
        const roster = ctx.get('remote.agentPresets' as never) as Roster | undefined
        const response = await roster?.list()
        if (!response?.ok || !response.value) throw Error('unavailable')
        return response.value.presets.filter(row => !row.broken && taskPreset(row.id))
          .map(row => ({ id: row.id, label: row.name || row.id }))
      },
      valid(id, link) {
        if (!inPicker()) return false
        if (!link) return ids().includes(id as SessionId)
        return id === uniquePersonal() && registry.snapshot().includes(link.provider)
          && ids().includes(link.project.sessionId as SessionId)
          && (list.getSnapshot().byId[link.project.sessionId as SessionId]?.displayTitle ?? '') === link.title
      },
      open(id) {
        navigation.cancel()
        ctx.uiWorkspace.openSession(id as SessionId)
        revealChat()
      },
    }),
    current: uniquePersonal,
    connect: identity.connect,
    retain: id => ctx.sessions.retain(id, { source: 'personalDesk', facets: { conversation: true } }),
    expand(id) {
      if (!inPicker() || uniquePersonal() !== id) return
      navigation.cancel()
      ctx.uiWorkspace.openSession(id)
      revealChat()
    },
    watchDraft(id, refresh) {
      const scope = ctx.sessions.scope(id)
      const service = scope?.get('conversation' as never) as { input?: { for(s: unknown): Input } } | undefined
      const input = service?.input?.for(scope)
      if (!input) return () => {}
      let sending = false
      return input.state.subscribe(() => {
        const { phase, draft } = input.state.getSnapshot()
        if (phase === 'sending') sending = true
        if (phase === 'plain' && sending) {
          sending = false
          if (!draft) refresh()
        }
      })
    },
    async quote(id, link, signal) {
      const valid = () => !signal.aborted && inPicker() && uniquePersonal() === id &&
        (typeof link === 'string' || registry.snapshot().includes(link.provider) && ids().includes(link.project.sessionId as SessionId))
      if (!valid()) return false
      try {
        const data = typeof link === 'string' ? JSON.stringify({ mode: link }) : await projectQuote(link, signal)
        const label = typeof link === 'string' ? link : link.label
        const text = '[Workbench] ' + data
        const scope = ctx.sessions.scope(id)
        const service = scope?.get('conversation' as never) as { input?: { for(s: unknown): Input } } | undefined
        const input = service?.input?.for(scope)
        if (!input || !valid()) return false
        const { draft, phase, attachmentIds } = input.state.getSnapshot()
        if (phase !== 'plain') return false
        if (draft.includes(text)) return true
        // Replace only our own untouched quote. A user edit or attachment stays with its draft.
        const replace = !attachmentIds.length && draft === automatic.get(input)
        if (draft.includes('[Workbench] ') && !replace) return false
        if (replace) input.setDraft('')
        const inserted = input.insertQuote(text, { label: t('projectLabel'), title: label, body: label })
        if (inserted && (!draft || replace)) automatic.set(input, '> ' + text + ' ')
        else automatic.delete(input)
        return inserted
      } catch { return false }
    },
  }
  let previous: string | undefined
  const trackMain = () => {
    const active = Object.values(list.getSnapshot().byId).find(row =>
      ((row.retainedBy as { mainView?: number } | undefined)?.mainView ?? 0) > 0)
    if (active) previous = active.id
  }
  trackMain()
  ctx.effect(() => list.subscribe(trackMain), 'workbench: remember the originating Web chat')
  const face: Face = {
    previous: () => previous,
    retain: id => ctx.sessions.retain(id, { source: 'personalDesk', facets: { conversation: true } }),
    background: {
      preset: id => (list.getSnapshot().byId[id as SessionId]?.projectionValues as { agentPreset?: string } | undefined)?.agentPreset,
      ids, refresh: () => ctx.sessions.refresh(),
      valid: entry => inPicker() && registry.snapshot().includes(entry) && !!entry.factory,
      async create(preset, project, signal) {
        const roster = ctx.get('remote.agentPresets' as never) as Roster | undefined
        const result = await roster?.list()
        if (!result?.ok || !result.value?.presets.some(row => row.id === preset && !row.broken)) throw Error('mode unavailable')
        signal.throwIfAborted()
        const workspaceId = spaces.getSnapshot().items.find(row => row.workspaceId === project.workspaceId)?.workspaceId
        if (project.workspaceId && !workspaceId) throw Error('workspace unavailable')
        const id = await ctx.sessions.create({ agentPreset: preset, ...(workspaceId && { workspaceId }) })
        // Complete the binding once allocation starts. No conversation turn or model call.
        await ctx.sessions.using(id, { source: 'workspaceOperation' }, async ref => {
          const name = await ref.binding.session.rename(project.title)
          if (!name.ok) throw Error('could not name session')
          await project.bind?.(id)
        })
        await ctx.sessions.refresh()
        return id
      },
    },
    registry, navigation, assistant,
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
    const remove = slots.register({
      name: 'main', key: ID, locale: NS, inject: () => face,
      children: {
        'personalWorkbench.chat': { kind: 'single', scope: 'session' },
        'personalWorkbench.project': { kind: 'single', scope: 'session' },
      },
    }, Panel)
    const chat = slots.inject('personalWorkbench.chat', () => slots.register({
      name: 'personalWorkbench.chat',
    }, ChatContent))
    const project = slots.inject('personalWorkbench.project', () => slots.register({
      name: 'personalWorkbench.project',
    }, ProjectContent))
    const unlink = slots.inject('sidebar.panellist', () => slots.register({
      name: 'sidebar.panellist', id: ID, order: 10, locale: NS, label: () => t('title'),
    }, Mark))
    return () => {
      navigation.cancel()
      if (inPicker()) ctx.layout.selectPanel(null)
      project()
      chat()
      unlink()
      remove()
    }
  }), 'workbench: global panel')
}
