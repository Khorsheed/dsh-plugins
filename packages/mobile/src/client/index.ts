import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import { ConnectPhone } from './ConnectPhone.tsx'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import { BRIDGE_VERSION, MOBILE_VERSION } from '../protocol.ts'
import { MobilePresentation } from './presentation.ts'
import { MobilePresetNames } from './presetNames.ts'
import { DirectoryFlow, MobileDirectoryOverlay } from './DirectoryFlow.tsx'
import { injectMobileDirectoryFlow, type MobileDirectoryFlowSlot } from './directory-slots.ts'
import { MobileDirectory, installMobileDirectoryPicker } from './directory.ts'
import { MobileNavigation, mainSessionId } from './navigation.ts'
import { MobileWelcome } from './MobileSeats.tsx'
import { MobileSubmissionFocus } from './SubmissionFocus.tsx'
import { openMobileCommands } from './commands.ts'
import type { MobileCommandService } from './commands.ts'
import { MobileTools, type MobileToolsInjected } from './MobileTools.tsx'
import { MobileChrome } from './MobileChrome.tsx'
import { MobileSessionActions } from './MobileSessionActions.tsx'
import { MobilePanels } from './panels.ts'
import type { MobileChromeInjected } from './MobileChrome.tsx'
import { MobileQueue } from './MobileQueue.tsx'
import { MobileRooms, type RoomRemoteFace } from './rooms.ts'
import { MessageMenu } from './messageMenu.ts'
import { installSheetGestures } from './sheetGestures.ts'
import { installForegroundRecovery } from './foreground.ts'
import { createMobileSessionRecovery } from './sessionRecovery.ts'
import { installOriginRecovery, MobileOriginRecovery } from './originRecovery.ts'
import { NS, en, zh } from './locales.ts'
import { MOBILE_STARTUP_MARK, markMobileStartup } from './performance.ts'

declare global {
  interface Window {
    __DSH_MOBILE_SHELL__?: { bridgeVersion: number; capabilities?: readonly string[] }
    webkit?: { messageHandlers?: { dshMobile?: { postMessage(value: unknown): void } } }
  }
}

export const inject = ['slots', 'locale', 'layout', 'connection']

export const MOBILE_DIRECTORY_FLOW_SLOTS = [
  'conversation.hero.workspace.directoryFlow',
  'sidebar.workspaces.directoryFlow',
  'workspace.picker.directoryFlow',
] as const satisfies readonly MobileDirectoryFlowSlot[]

/** One browser-owned presentation; no Host preference or sibling plugin is changed. */
export function apply(ctx: Context): void {
  markMobileStartup(MOBILE_STARTUP_MARK.applyStart)
  ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'mobile: dictionaries')
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section', id: 'mobile-connect', order: 25, label: () => ctx.locale.bind(NS)('connectPhone'), locale: NS,
  }, ConnectPhone))
  const connection = ctx.get('connection') as ConnectionHandle
  const rooms = new MobileRooms(() => ctx.get('remote.room' as never) as unknown as RoomRemoteFace | undefined)
  ctx.effect(() => () => rooms.dispose(), 'mobile: room presentation')
  const messages = new MessageMenu(document)
  ctx.effect(() => () => messages.dispose(), 'mobile: message actions')
  const navigation = new MobileNavigation()
  const panels = new MobilePanels(document)
  ctx.effect(() => () => panels.dispose(), 'mobile: optional panels')
  ctx.inject(['sidebarRight' as never], scoped => {
    panels.set(scoped.get('sidebarRight' as never))
    scoped.effect(() => () => panels.set(undefined), 'mobile: sidebar capability')
  })
  const directory = new MobileDirectory()
  const presentation = new MobilePresentation(window, window.__DSH_MOBILE_SHELL__?.bridgeVersion === BRIDGE_VERSION)
  const presetNames = new MobilePresetNames(key => ctx.locale.bind('settings.agentPreset')(key))
  ctx.effect(() => {
    let active = true
    const remote = ctx.get('remote.agentPresets') as { list?: () => Promise<{ ok: boolean; value?: { presets: readonly { id: string; name?: string }[] } }> } | undefined
    const load = async () => {
      if (!remote?.list) return
      try {
        const result = await remote.list()
        if (active && result.ok && result.value) presetNames.setRows(result.value.presets)
      } catch { /* The official label or raw preset id remains available. */ }
    }
    void load()
    const off = ctx.locale.subscribe(presetNames.refresh)
    return () => { active = false; off() }
  }, 'mobile: preset display names')
  ctx.inject(['sessions', 'workspaces', 'uiWorkspace'], scoped => {
    navigation.set({ sessions: scoped.sessions, workspaces: scoped.workspaces, workspace: scoped.uiWorkspace })
    scoped.effect(() => installMobileDirectoryPicker(scoped.uiWorkspace, directory, () => presentation.getSnapshot().active), 'mobile: path picker')
    scoped.effect(() => () => { navigation.set(undefined) }, 'mobile: optional navigation')
  })

  const recoverSessions = createMobileSessionRecovery(() => navigation.getSnapshot()?.sessions)
  const requestSessionRecovery = () => {
    if (!presentation.getSnapshot().active || connection.generation.getSnapshot() === undefined) return
    void recoverSessions().catch(() => {})
  }
  ctx.effect(() => {
    requestSessionRecovery()
    const offGeneration = connection.generation.subscribe(requestSessionRecovery)
    const offNavigation = navigation.subscribe(requestSessionRecovery)
    const offPresentation = presentation.subscribe(requestSessionRecovery)
    return () => { offGeneration(); offNavigation(); offPresentation() }
  }, 'mobile: session recovery')
  ctx.effect(() => { const off = presentation.subscribe(() => { if (!presentation.getSnapshot().active) directory.finish(null) }); return () => { off(); directory.finish(null) } }, 'mobile: pending directory')
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({ name: 'shell.overlay', id: 'mobile-directory', locale: NS, inject: () => ({ directory, navigation }) }, MobileDirectoryOverlay))
  ctx.effect(() => installSheetGestures(document), 'mobile: sheet dismissal')
  ctx.effect(() => () => { presentation.dispose() }, 'mobile: presentation')
  const originRecovery = new MobileOriginRecovery()
  ctx.effect(() => {
    let remove: (() => void) | undefined
    const sync = () => {
      if (presentation.getSnapshot().active) remove ??= installOriginRecovery(window, originRecovery)
      else { remove?.(); remove = undefined }
    }
    sync()
    const unsubscribe = presentation.subscribe(sync)
    return () => { unsubscribe(); remove?.() }
  }, 'mobile: origin recovery')
  ctx.effect(() => {
    let remove: (() => void) | undefined
    const sync = () => {
      if (presentation.getSnapshot().active) remove ??= installForegroundRecovery(window, () => connection.reconnect(), () => connection.state.getSnapshot(), requestSessionRecovery)
      else { remove?.(); remove = undefined }
    }
    sync()
    const unsubscribe = presentation.subscribe(sync)
    return () => { unsubscribe(); remove?.() }
  }, 'mobile: foreground reconnect')
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'mobile-navigation', locale: NS,
    inject: (): MobileChromeInjected => ({ presentation, presetNames, connection, navigation, rooms, panels, originRecovery, toggleSidebar: () => { ctx.layout.toggleSidebar() } }),
  }, MobileChrome))
  ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
    name: 'conversation.session.header.utilities', id: 'mobile-session-actions', order: 1000, locale: NS,
    inject: () => ({ surface: presentation.surface }),
  }, MobileSessionActions))
  for (const name of ['conversation.input.dock', 'conversation.session.header.actions'] as const) {
    ctx.slots.inject(name, () => ctx.slots.register({ name, id: 'mobile-send-focus' }, MobileSubmissionFocus))
  }
  // Older Room versions need a first-fill election bump. Refresh only when
  // discovering a room, not on every roster/run change;
  // the original Room/approval/local-agent entries still decide the winner.
  ctx.slots.inject('conversation.composer', () => {
    let remove: (() => void) | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let lastRoom: string | undefined
    const refresh = () => {
      const list = navigation.getSnapshot()?.sessions.list.getSnapshot()
      const current = list === undefined ? undefined : mainSessionId(list)
      const room = current && rooms.get(current) ? current : undefined
      if (!presentation.getSnapshot().active || room === lastRoom) return
      lastRoom = room
      clearTimeout(timer)
      if (!room) return
      timer = setTimeout(() => {
        remove?.()
        remove = ctx.slots.register({ name: 'conversation.composer', priority: 10000, select: () => null }, () => null)
      }, 300)
    }
    const unsubscribe = rooms.subscribe(refresh)
    return () => { unsubscribe(); clearTimeout(timer); remove?.() }
  })
  ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
    name: 'conversation.session.header.actions', id: 'mobile-room-queue', locale: NS,
    inject: sessionId => {
      const conversation = ctx.get('sessions')?.scope(sessionId)?.get('conversation')
      return conversation ? { updateQueue: conversation.updateQueue.bind(conversation) } : {}
    },
  }, MobileQueue))
  // Contribute through existing seats; no foreign child-slot ownership is claimed.
  ctx.slots.inject('conversation.hero.brand.mark', () => {
    let remove: (() => void) | undefined
    const sync = () => {
      if (presentation.getSnapshot().active) remove ??= ctx.slots.register({ name: 'conversation.hero.brand.mark', priority: -100, locale: NS }, MobileWelcome)
      else { remove?.(); remove = undefined }
    }
    sync(); const unsubscribe = presentation.subscribe(sync)
    return () => { unsubscribe(); remove?.() }
  })
  ctx.slots.inject('conversation.input.left', () => {
    let remove: (() => void) | undefined
    const sync = () => {
      if (presentation.getSnapshot().active) remove ??= ctx.slots.register({ name: 'conversation.input.left', id: 'mobile-input-tools', order: -100, locale: NS, inject: (): MobileToolsInjected => ({ rooms, openCommands: (id, draft, span) => {
        const actx = ctx.get('sessions')?.scope(id)
        const service = ctx.get('inputTriggers' as never) as MobileCommandService | undefined
        return actx !== undefined && typeof service?.sessionOf === 'function' && openMobileCommands(service.sessionOf(actx), draft, span)
      } }) }, MobileTools)
      else { remove?.(); remove = undefined }
    }
    sync(); const unsubscribe = presentation.subscribe(sync)
    return () => { unsubscribe(); remove?.() }
  })
  // Shadow only these public flow slots while this client is in mobile mode.
  for (const name of MOBILE_DIRECTORY_FLOW_SLOTS) {
    ctx.effect(() => injectMobileDirectoryFlow(ctx, name, name => {
      let remove: (() => void) | undefined
      const sync = () => {
        if (presentation.getSnapshot().active) {
          remove ??= ctx.slots.register({ name, priority: -100, locale: NS, inject: () => ({ directory, navigation }) }, DirectoryFlow)
        } else { remove?.(); remove = undefined }
      }
      sync()
      const unsubscribe = presentation.subscribe(sync)
      return () => { unsubscribe(); remove?.() }
    }), `mobile: directory flow ${name}`)
  }
  const post = (type: 'ready' | 'unloaded') => {
    if (window.__DSH_MOBILE_SHELL__?.bridgeVersion !== BRIDGE_VERSION) return
    window.webkit?.messageHandlers?.dshMobile?.postMessage({ type, bridgeVersion: BRIDGE_VERSION, mobileVersion: MOBILE_VERSION, layout: presentation.getSnapshot(), navigation: !!navigation.getSnapshot(), anchors: { root: document.querySelectorAll('[data-slot="root"]').length, overlay: document.querySelectorAll('[data-shell-overlay]').length, main: document.querySelectorAll('[data-slot="main"]').length, sidebar: document.querySelectorAll('[data-slot="sidebar"]').length } })
  }
  post('ready')
  ctx.effect(() => presentation.subscribe(() => post('ready')), 'mobile: layout availability')
  ctx.effect(() => navigation.subscribe(() => post('ready')), 'mobile: navigation availability')
  ctx.effect(() => () => { post('unloaded') }, 'mobile: shell availability')
  markMobileStartup(MOBILE_STARTUP_MARK.applyEnd)
}
