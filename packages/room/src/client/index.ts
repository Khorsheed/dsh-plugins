/**
 * room client plugin, browser half. Mounts the room Remote through the
 * official `ctx.remote.$mount` channel, feeds the client-side RoomStore, and
 * registers the slot entries: the session-header「邀请 agent」action and the
 * 成员 `conversation.view` tab — both self-hiding by the current session's
 * preset composition (M3': visible exactly when the composition names the
 * `@khorsheed/dsh-room/tool` row, fail-open on every unreadable path, and
 * always visible inside an actual room) — plus the `conversation.composer`
 * chain takeover (claims the composer exactly when the current session is a
 * cached room, except a solo personal agent using native input — and renders the dock capsules plus the session stats row
 * itself, because both of their official homes ride the fallback tree the
 * takeover hides). Composing this
 * plugin out of cordis.yml removes every surface it adds.
 * @module @khorsheed/dsh-room/client
 */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
// Type-only: pulls the ctx.sessions service merge (ISessions).
import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client'
// Type-only: pulls the ctx.locale service merge.
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: pulls the generated Remote API merge for the room namespace.
import type {} from '@khorsheed/dsh-room/remote'
import { watchSpeechRemote } from '@khorsheed/dsh-client-ui-voice-input/src/speech.ts'
// Type-only: pulls ui-conversation's SlotMap merges ('conversation.composer',
// 'conversation.view', 'conversation.session.header.actions').
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-session-panel/client'
import { IconUsersOutlineRegular } from './icons.tsx'
// Type-only: pulls ui-chat's SlotMap merge ('conversation.chat.node').
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
// Type-only: pulls the ctx.slots service merge (SlotRegistry).
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import roomRemote from '@khorsheed/dsh-room/remote'
import { presetDisplayText } from '@deepseek-ai/dsh-agent-preset-registry/display'
import type { TypertRemoteNamespaceMap } from '@deepseek-ai/dsh-typert-protocol'
import type { LocalAgentUi } from '@khorsheed/dsh-local-agent/client'
import type { LocalAgentBackgroundTasks, LocalAgentMemberControlState, LocalAgentMemberInbox, LocalAgentMemberToolsStatus, LocalAgentModelInfo, LocalAgentPromptResult } from '@khorsheed/dsh-local-agent/types'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import { RoomRequestIds } from './request-ids.ts'
import { ActivityReveals, MemberActivityStore, setCoreBackgroundConfirm, type MemberActivityFace } from './MemberActivity.tsx'
import { runningBackground } from './member-activity-view.ts'
import { reloadThroughGateway } from './member-tools-view.ts'
import { activityCallsDefinition, MemberActivityTail, type MemberActivityTailInjected } from './MemberActivityTail.tsx'
import { fileAddressFor } from '@deepseek-ai/dsh-util-workspace-path'
import { en, zh } from './locales.ts'
import { createElement } from 'react'
import { InviteAgentAction, RoomInviteDialog } from './InviteAgentAction.tsx'
import { MemberEditDialog } from './MemberEditDialog.tsx'
import { MembersView } from './MembersView.tsx'
import { RoomComposer, roomInteractionKey, selectRoomComposer } from './RoomComposer.tsx'
import { ROOM_TASKS_KIND, ROOM_TASKS_TAB_ID, RoomTasksTab, type RoomTasksInjected } from './TasksTab.tsx'
import { RoomTaskTags } from './task-tag.ts'
import { RoomSpeechView } from './RoomSpeechView.tsx'
import { RoomRunView } from './RoomRunView.tsx'
import { RoomEventView } from './RoomEventView.tsx'
import { roomApprovalDefinition, roomDecisionDefinition, roomHelpDefinition, roomHelpInDefinition, roomHelpReplyDefinition, roomHelpRequestDefinition, roomQuestionDefinition, roomEventDefinition, roomRelayDefinition, roomInboxDefinition, roomDispatchDefinition, roomAutoContinueDefinition, roomCompactionDefinition, roomRunDefinition, roomSpeechDefinition } from './nodes.ts'
import { mainSessionId, RoomStore, type RoomClientContext } from './room-store.ts'
import { ROOM_ACTIVITY_ID, observeRoomActivity } from './session-panel-activity.ts'
import { RoomPresetVisibility, RegistrationToggle } from './preset-visibility.ts'
import { RoomRelayView } from './RoomRelayView.tsx'
import { RoomDispatchView } from './RoomDispatchView.tsx'
import { RoomReceiptView, type RoomReceiptInjected } from './RoomReceiptView.tsx'
import { roomReceiptDefinition } from './receipt.ts'
import { RoomAutoContinueView } from './RoomRestart.tsx'
import { RoomCompactionView } from './RoomCompactionView.tsx'
import { RoomInboxView } from './RoomInboxView.tsx'
import { RoomApprovalView } from './RoomApprovalView.tsx'
import { ConsentDock, type ConsentFeed, RoomQuestionView } from './RoomQuestionView.tsx'
import { RoomDecisionView } from './RoomDecisionView.tsx'
import { RoomHelpReplyView, RoomHelpRequestView, RoomHelpView } from './RoomHelpView.tsx'
import { sessionTitle, type RoomMenuMember, type SessionCandidate } from './at-menu.ts'
import type {
  InviteAgentInjected, RoomComposerInjected, RoomComposerMatch, RoomInviteInjected, RoomMembersInjected, RoomModelDirectory, RoomMutationOutcome,
  RoomEventInjected, RoomRelayInjected, RoomDispatchInjected, RoomAutoContinueInjected, RoomCompactionInjected, RoomInboxInjected, RoomRunInjected, RoomSpeechInjected, RoomGoalInjected, RoomApprovalInjected, RoomQuestionInjected, RoomDecisionInjected, RoomHelpInjected,
  RoomAttachmentsFace, RoomDraftAttachment, RoomModesService,
} from './slots.ts'
import { ROOM_RUN_CARD_SLOTS, ROOM_SPEECH_CARD_SLOTS } from './slots.ts'
import { SubagentCallsStore, SubagentToolView, type SubagentCardsFace } from './SubagentCards.tsx'
import { CODEX_SUBAGENT_TOOLS, SUBAGENT_TOOLS } from './subagent-card-view.ts'
import type { LocalAgentSubagentCalls } from '@khorsheed/dsh-local-agent/types'
import type { RoomAttachmentInput, RoomQuestionAnswer } from '../types.ts'
import type { RoomFailure, RoomSettings } from '../types.ts'

function sessionDirectory(sessions: ISessions, sessionId: SessionId): string | undefined {
  const session = sessions.binding(sessionId)?.session
  const live = session?.workingDirectory?.() ?? session?.projections.faceOf('workingDirectory').getSnapshot()
  if (typeof live === 'string') return live
  const state = sessions.list.getSnapshot()
  const row = state.byId[sessionId]
  const projected = state.projectionsBySession[sessionId]?.values?.workingDirectory ?? row?.projectionValues?.workingDirectory
  return typeof projected === 'string' ? projected : row?.cwd
}

/** The room Remote namespace, as mounted by this plugin. */
export type RoomRemote = TypertRemoteNamespaceMap['room']

/** Dictionary namespace owned by this plugin. */
const NS = 'room'

function RoomActivityIcon() {
  return createElement(IconUsersOutlineRegular, { size: 16 })
}

/** The input-trigger service's chip-preview route, mirrored (probed, never imported). */
interface InputTriggersMirror {
  sessionOf(scope: unknown): { openReference(source: string | undefined, reference: { readonly ref: string }): boolean }
}

/**
 * Required services: slots, sessions, the remote channel, and the locale
 * service. `remote.room` is deliberately NOT an inject: this plugin both
 * mounts the namespace (through `$mount` below) and consumes it, and the
 * Cordis property proxy only resolves services declared in `inject` or
 * provided by an ancestor fiber — declaring it would deadlock the loader.
 * The event-Definition registry (`uiConversation.events`) is likewise NOT a
 * static inject: the deferred ctx.inject arm keeps the registration
 * independent of ui-conversation's mount order. Directory picking and listing
 * (uiWorkspace) are probed at gesture time, never injected.
 */
export const inject = ['slots', 'sessions', 'remote', 'locale']

/**
 * Client plugin body: mount the Remote, start the store, register the
 * dictionaries, and inject the slot entries.
 * @param ctx - client root context.
 * @returns disposer unwinding the mounted Remote namespace.
 */
export async function apply(ctx: RoomClientContext): Promise<() => Promise<void>> {
  const disposers: Array<() => Promise<void>> = []
  try {
    disposers.push(await ctx.remote.$mount(roomRemote))
  } catch (error) {
    // A Remote already mounted by another composition fails loud at boot; the
    // rest of the plugin still registers (the action would answer an
    // unmounted namespace with a typed RPC error).
    ctx.logger.error(error)
  }
  const remote = ctx.get('remote:room') as RoomRemote | undefined

  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'room: dictionaries')
  const t = ctx.locale.bind(NS)
  const busyEnter = createSnapshotStore<'queue' | 'steer'>('queue')
  ctx.inject(['configForms'], (formsCtx) => {
    const form = formsCtx.configForms.get<{ readonly busyEnter?: 'queue' | 'steer' }>('ui-conversation')
    const adopt = (): void => { busyEnter.set(form.getSnapshot().value?.busyEnter === 'steer' ? 'steer' : 'queue') }
    adopt()
    return form.subscribe(adopt)
  })
  // The host's agent-preset dictionary (ui-agent-preset) carries the shipped
  // modes' names; an unregistered key reads back as itself — fall back to the id.
  const hostPresetCopy = (ctx.locale.bind as (ns: string) => (key: string) => string)('settings.agentPreset')
  const presetCopy = (key: string): string => {
    const text = hostPresetCopy(key)
    return text === key ? '' : text
  }

  const roomStore = new RoomStore(ctx, remote)
  ctx.effect(() => roomStore.start(), 'room: store')
  // The one 「会让 N 项后台工作失去联系」 confirmation is the core's (C①):
  // read when a confirmation shows; a core without it keeps the room's copy.
  ctx.effect(() => setCoreBackgroundConfirm(() => (ctx.get('localAgentUi') as LocalAgentUi | undefined)?.renderBackgroundConfirm), 'room: background confirm')
  // Members' background activity (member-self-started-rounds M2): local-agent's
  // memberBackgroundTasks read, probed per call like every other family read —
  // a composition without the family, or a core without the read, answers
  // undefined and no surface renders. Polled only while a surface shows it.
  const memberActivity: MemberActivityFace = {
    store: new MemberActivityStore(async (childSessionId) => {
      const gateway = ctx.get('remote:localAgentGateway') as Record<string, unknown> | undefined
      if (gateway === undefined || typeof gateway['memberBackgroundTasks'] !== 'function') return undefined
      const carried = await (gateway['memberBackgroundTasks'] as
        (child: string) => Promise<{ readonly ok: true; readonly value: LocalAgentBackgroundTasks | null } | { readonly ok: false }>)(childSessionId)
      return carried.ok ? carried.value : undefined
    }),
    reveals: new ActivityReveals(),
  }

  // A member CLI's own subagents (member-cli-subagents M5): local-agent's
  // memberSubagentCalls read, probed per call — a composition without the
  // family (or a core without the read) answers undefined and every
  // Agent/AgentSwarm/Task row stays a plain tool row.
  const memberSubagents: SubagentCardsFace = {
    store: new SubagentCallsStore(async (childSessionId) => {
      const gateway = ctx.get('remote:localAgentGateway') as Record<string, unknown> | undefined
      if (gateway === undefined || typeof gateway['memberSubagentCalls'] !== 'function') return undefined
      const carried = await (gateway['memberSubagentCalls'] as
        (child: string) => Promise<{ readonly ok: true; readonly value: LocalAgentSubagentCalls | null } | { readonly ok: false }>)(childSessionId)
      return carried.ok ? carried.value : undefined
    }),
    reveals: memberActivity.reveals,
    // The host's subagent chat in the right sidebar (ui-subagent's
    // openChildAside address); the whole page on a phone, or without it.
    open: (grandchild, member) => {
      const narrow = typeof window !== 'undefined' && window.matchMedia?.('(max-width: 560px)').matches === true
      const sidebar = ctx.get('sidebarRight') as { openResource?: (address: string, options: Record<string, unknown>) => void } | undefined
      if (!narrow && typeof sidebar?.openResource === 'function') {
        const query = new URLSearchParams({ parent: member, mode: 'one-shot' })
        try {
          sidebar.openResource(`dsh-resource://subagentchat/session/${encodeURIComponent(grandchild)}?${query}`, { kind: 'subagentchat', preferNewPane: true })
          return
        } catch {
          // A host without the sidebar chat resource keeps the page route.
        }
      }
      openSession(grandchild as SessionId)
    },
  }

  // The modes at work in each room, for the other plugins' sidebar entries:
  // the room's sidebar shows what any member's mode reaches (slots.ts).
  const roomModes: RoomModesService = {
    presetsOf: (sessionId) => {
      const state = roomStore.getCached(sessionId as SessionId)
      if (state === undefined) return undefined
      return [...new Set(state.members.flatMap(member => member.preset === undefined ? [] : [member.preset]))]
    },
    subscribe: roomStore.subscribe,
  }
  ctx.provide('roomModes', roomModes)

  // The M3' self-hide criterion for room's session chrome (the invite chip
  // and the members tab): the official preset-composition data, with the
  // RoomStore's cached verdict as the actual-room escape.
  const roomChrome = new RoomPresetVisibility(ctx, sessionId => roomStore.isRoomCached(sessionId) === true)

  const requestIds = new RoomRequestIds()
  /** Answer a member's question card (the row of its own, or inline in its round). */
  const answerFor = (sessionId: SessionId) => async (questionId: string, answers: readonly RoomQuestionAnswer[]): Promise<string | undefined> => {
    if (remote === undefined) return t('composer.error.generic')
    const carried = await remote.answerQuestion({ sessionId, id: questionId, answers })
    void roomStore.refresh(sessionId)
    if (!carried.ok) return t('composer.error.generic')
    return carried.value.ok ? undefined : t('question.expired')
  }
  /**
   * Open a path a member named in the sidebar's file viewer — the same file
   * address the main conversation's file links open (a relative path resolves
   * against the room session's workspace).
   */
  const openPath = ctx.get('sidebarRight') === undefined ? undefined : (sessionId: SessionId, path: string): void => {
    const cwd = sessionDirectory(ctx.sessions, sessionId)
    try {
      (ctx.get('sidebarRight') as { openResource(url: string): void }).openResource(fileAddressFor(sessionId, cwd, path))
    } catch { /* no viewer claims file addresses: the link stays inert */ }
  }
  // The official conversation service's draft attachments (pick, upload,
  // serialize): the room composer re-uses them so its attachments behave
  // exactly like the official composer's. A host without them: no attachments.
  // Read per inject, never once at apply: the conversation service may come up after this plugin.
  const attachmentsFor = (): RoomAttachmentsFace | undefined => {
    const conversation = (ctx.get as (name: string) => unknown)('conversation') as {
      createDrafts?: (sessionId: SessionId, files: readonly File[]) => readonly RoomDraftAttachment[]
      resolveDraftAttachments?: (ids: readonly string[]) => readonly RoomDraftAttachment[]
      releaseDraftAttachment?: (id: string) => void
      retryFileUpload?: (sessionId: SessionId, id: string) => void
      fileUploads?: RoomAttachmentsFace['uploads']
      serializeDraftAttachments?: (ids: readonly string[]) => Promise<{ readonly attachments: readonly RoomAttachmentInput[] }>
    } | undefined
    const attachmentsFace: RoomAttachmentsFace | undefined = conversation?.createDrafts === undefined || conversation.resolveDraftAttachments === undefined
      || conversation.releaseDraftAttachment === undefined || conversation.retryFileUpload === undefined
      || conversation.fileUploads === undefined || conversation.serializeDraftAttachments === undefined
      ? undefined
      : {
        create: (sessionId, files) => conversation.createDrafts!.call(conversation, sessionId, files),
        resolve: ids => conversation.resolveDraftAttachments!.call(conversation, ids),
        release: (id) => { conversation.releaseDraftAttachment!.call(conversation, id) },
        retry: (sessionId, id) => { conversation.retryFileUpload!.call(conversation, sessionId, id) },
        uploads: conversation.fileUploads,
        serialize: async ids => (await conversation.serializeDraftAttachments!.call(conversation, ids)).attachments,
      }

    return attachmentsFace
  }
  const submit = async (sessionId: SessionId, text: string, targets?: readonly string[], task?: string, attachments?: readonly RoomAttachmentInput[], continues?: readonly string[], delivery?: 'queue' | 'steer'): Promise<RoomMutationOutcome> => {
    if (remote === undefined) return { ok: false, message: t('composer.error.generic') }
    const requestId = requestIds.forInput(sessionId, text, targets)
    const carried = await remote.postMessage({
      sessionId, text, requestId, ...targets === undefined || targets.length === 0 ? {} : { targets },
      ...task === undefined ? {} : { task },
      ...continues === undefined || continues.length === 0 ? {} : { continues },
      ...attachments === undefined || attachments.length === 0 ? {} : { attachments },
      ...delivery === undefined ? {} : { delivery },
    })
    if (!carried.ok) return { ok: false, message: t('composer.error.generic') }
    const result = carried.value
    if (!result.ok) {
      return result.error.code === 'unknown-targets'
        ? { ok: false, message: t('composer.error.unknownTargets', { names: result.error.names.join(' ') }) }
        : result.error.code === 'attachment-invalid'
          ? { ok: false, message: t('composer.error.attachment', { reason: result.error.message }) }
          : { ok: false, message: t('composer.error.generic') }
    }
    requestIds.complete(sessionId, requestId)
    void roomStore.refresh(sessionId)
    return { ok: true }
  }
  const updateDeliveryFor = (sessionId: SessionId) => async (dispatchSeq: number, memberId: string, action: import('./RoomQueueStrip.tsx').RoomQueueAction): Promise<string | undefined> => {
    if (remote === undefined) return t('composer.error.generic')
    const carried = await remote.updateDelivery({ sessionId, dispatchSeq, memberId, action }).catch(() => undefined)
    void roomStore.refresh(sessionId)
    if (carried === undefined || !carried.ok) return t('composer.error.generic')
    if (!carried.value.ok) return carried.value.error.code === 'not-queued' ? t('receipt.notQueued') : t('composer.error.generic')
    return undefined
  }
  const updateNativeQueueFor = (sessionId: SessionId) => async (itemId: import('@deepseek-ai/dsh-llm/types').MessageId, action: import('./RoomQueueStrip.tsx').RoomQueueAction): Promise<string | undefined> => {
    const conversation = ctx.sessions.scope(sessionId)?.get('conversation') as {
      updateQueue?: (id: typeof itemId, action: import('@deepseek-ai/dsh-api-session-controller/types').QueueAction) => Promise<void>
    } | undefined
    if (conversation?.updateQueue === undefined) return t('composer.error.generic')
    try {
      await conversation.updateQueue(itemId, action.kind === 'edit' ? { kind: 'edit', content: [{ type: 'text', text: action.text }] } : action)
      return undefined
    } catch {
      return action.kind === 'edit' ? t('queue.editFailed') : action.kind === 'remove' ? t('queue.removeFailed') : t('queue.steerFailed')
    }
  }

  // uiWorkspace.openSession is the navigation entry; it
  // throws synchronously on a target the runtime cannot retain — a torn-down
  // member session degrades to staying on the current view. Probed at
  // gesture time like browseDirectory, never injected.
  const openSession = (sessionId: SessionId): void => {
    const uiWorkspace = ctx.get('uiWorkspace') as { openSession?: (target: SessionId) => void } | undefined
    try {
      uiWorkspace?.openSession?.(sessionId)
    } catch {
      // An unopenable target leaves the current view in place.
    }
  }
  // The official per-session model directories (ui-model-selection's public
  // client service, augmented onto Context by that plugin): the composer's
  // main-agent model picker resolves the SAME directory the official model
  // seat renders, so its select() writes exactly the official seat's durable
  // per-session selection. Probed once — a host without the plugin gets no
  // picker (duck-type guard, never an inject: absence must not fail the boot).
  const modelDirectories = (() => {
    const candidate = ctx.get('modelDirectories') as { directoryFor?: unknown } | undefined
    return candidate !== undefined && typeof candidate.directoryFor === 'function'
      ? candidate as { directoryFor: (sessionId: SessionId) => RoomModelDirectory }
      : undefined
  })()
  /** The room session's own directory; undefined degrades to no picker. */
  const modelDirectoryFor = (sessionId: SessionId): RoomModelDirectory | undefined => {
    if (modelDirectories === undefined) return undefined
    // directoryFor fails loud on an unknown session — a resolving race must
    // never break the composer inject.
    try {
      return modelDirectories.directoryFor(sessionId)
    } catch {
      return undefined
    }
  }
  const cancelMember = async (sessionId: SessionId, member: string): Promise<boolean> => {
    if (remote === undefined) return false
    try {
      const carried = await remote.cancel({ sessionId, name: member })
      if (!carried.ok) return false
      await roomStore.refresh(sessionId)
      return true
    } catch {
      return false
    }
  }
  ctx.inject(['sessionPanelActivities'], (scope) => {
    const activity = {
      id: ROOM_ACTIVITY_ID,
      group: { id: 'background-jobs', title: () => t('activity.tasks'), order: 300 },
      order: 240,
      title: () => t('activity.tasks'),
      observe: (sessionId: SessionId) => observeRoomActivity(sessionId, {
        store: roomStore,
        locale: ctx.locale,
        visible: id => roomChrome.show(id),
        openHandler: id => () => { openSession(id) },
        stopHandler: member => () => cancelMember(sessionId, member),
        t,
      }),
    }
    scope.effect(() => scope.sessionPanelActivities.register(activity), 'room: session activity')
  })
  ctx.slots.inject('conversation.session.panel.activity.icon', () => ctx.slots.register({
    name: 'conversation.session.panel.activity.icon', key: ROOM_ACTIVITY_ID,
  }, RoomActivityIcon))
  /** The relay gate actions (sessionId binds per entry inject). */
  const relayFace = (sessionId: SessionId): RoomRelayInjected => ({
    roomStore,
    confirmRelay: async (relayId) => {
      if (remote === undefined) return
      const carried = await remote.confirmRelay({ sessionId, relayId })
      if (carried.ok) void roomStore.refresh(sessionId)
    },
    dismissRelay: async (relayId) => {
      if (remote === undefined) return
      const carried = await remote.dismissRelay({ sessionId, relayId })
      if (carried.ok) void roomStore.refresh(sessionId)
    },
  })

  /** The goal action (sessionId binds per entry inject). */
  const goalFace = (sessionId: SessionId): RoomGoalInjected => ({
    roomStore,
    setGoal: async (text) => {
      if (remote === undefined) return { ok: false, message: t('invite.error.generic') }
      const carried = await remote.setGoal({ sessionId, text })
      if (!carried.ok || !carried.value.ok) return { ok: false, message: t('invite.error.generic') }
      void roomStore.refresh(sessionId)
      return { ok: true }
    },
  })
  const taskTags = new RoomTaskTags()

  /** Map a structured RoomFailure to the dialog's localized copy. */
  /** Take back a queued human delivery (the receipt's and the queue row's 撤回): undefined, or why not. */
  const withdrawFor = (sessionId: SessionId) => async (dispatchSeq: number, memberId: string): Promise<string | undefined> => {
    if (remote === undefined) return t('composer.error.generic')
    const carried = await remote.withdrawDelivery({ sessionId, dispatchSeq, memberId }).catch(() => undefined)
    if (carried === undefined || !carried.ok) return t('composer.error.generic')
    if (!carried.value.ok) return carried.value.error.code === 'not-queued' ? t('receipt.notQueued') : t('composer.error.generic')
    return undefined
  }
  const failureText = (error: RoomFailure): string => {
    switch (error.code) {
      case 'coordinator-busy': return t('coordinator.busy')
      case 'machine-unavailable':
      case 'coordinator-not-ready': return error.message
      case 'coordinator-conflict': return t('coordinator.conflict')
      case 'active-coordinator': return t('coordinator.active')
      case 'member-cwd-bound': return t('coordinator.cwdBound')
      case 'main-member': return t('coordinator.nativeRequired')
      case 'configuration-owned-by-core': return t('coordinator.configuration')
      case 'duplicate-name': return t('invite.error.duplicate')
      case 'invalid-name': return t('invite.error.invalid')
      case 'role-too-long': return t('invite.error.roleTooLong')
      case 'local-agent-unavailable': return t('invite.error.unavailable')
      case 'unknown-provider':
        return t('invite.error.unknownProvider', {
          provider: error.provider,
          available: error.available.join(', ') || '—',
        })
      default: return t('invite.error.generic')
    }
  }
  const directoryService = () => ctx.get('uiWorkspace') as {
    pickDirectory?: () => Promise<string | null>
    listDirectory?: (path?: string, signal?: AbortSignal) => Promise<import('@deepseek-ai/dsh-api-remotes/client').DirectoryListing>
  } | undefined

  /** The invite dialog's share; sessionId binds separately for every entry. */
  const inviteFace = (sessionId: SessionId): RoomInviteInjected => ({
    renderHarnessModelPicker: (name, props, directory) => {
      const ui = ctx.get('localAgentUi') as LocalAgentUi | undefined
      return directory ? ui?.renderDirectoryFields?.(directory, props) : ui?.renderHarnessModelPicker(name, props)
    },
    // The room session's own cwd: the invite dialog's cwd field placeholder
    // (empty = inherit). Read at inject time; a later cwd change refreshes
    // with the next view mount.
    roomCwd: sessionDirectory(ctx.sessions, sessionId),
    workspaceList: (ctx.get('workspaces') as { readonly list?: RoomInviteInjected['workspaceList'] } | undefined)?.list,
    invite: async (values) => {
      if (remote === undefined) return { ok: false, message: t('invite.error.generic') }
      const carried = await remote.invite({ sessionId, ...values })
      if (!carried.ok) return { ok: false, message: t('invite.error.generic') }
      if (!carried.value.ok) return { ok: false, message: failureText(carried.value.error) }
      void roomStore.refresh(sessionId)
      return { ok: true, pendingFirstTask: carried.value.value.pendingFirstTask }
    },
    listProviders: async (sessionId, machineId) => {
      if (remote === undefined) return undefined
      const carried = await remote.listProviders({ ...(sessionId === undefined ? {} : { sessionId }), ...(machineId ? { machineId } : {}) })
      if (!carried.ok) return undefined
      // Mode names as the host's own mode selector shows them: shipped modes
      // (标准模式, PTC 模式 …) from the host's dictionary, others as declared.
      const value = carried.value
      return value.presets === undefined ? value : {
        ...value,
        presets: value.presets.map((row) => {
          const shown = presetDisplayText(row, presetCopy)
          return { ...row, name: shown.name || row.name || row.id, ...shown.description ? { description: shown.description } : {} }
        }),
      }
    },
    browseDirectory: () => {
      const service = directoryService()
      if (service?.pickDirectory === undefined) return Promise.reject(new Error('native directory picker unavailable'))
      return service.pickDirectory()
    },
    listDirectory: directoryService()?.listDirectory === undefined ? undefined : (path, signal) => {
      const service = directoryService()
      if (service?.listDirectory === undefined) return Promise.reject(new Error('directory browsing unavailable'))
      return service.listDirectory(path, signal)
    },
    listNames: () => roomStore.getCached(sessionId)?.members.map(member => member.name) ?? [],
    modelSurface: async (harness) => {
      // The localAgentGateway namespace belongs to the local-agent family's
      // client half: a composition without it (or a brokerless harness)
      // answers undefined and the invite dialog keeps a plain text input.
      const gateway = ctx.get('remote:localAgentGateway') as Record<string, unknown> | undefined
      if (gateway === undefined || typeof gateway['harnessModel'] !== 'function') return undefined
      const harnessModel = gateway['harnessModel'] as
        (name: string) => Promise<{ readonly ok: true; readonly value: LocalAgentModelInfo | null } | { readonly ok: false }>
      try {
        const carried = await harnessModel(harness)
        return carried.ok && carried.value !== null ? carried.value : undefined
      } catch {
        return undefined
      }
    },
    roomChrome,
  })
  // The team page lives in the right sidebar; without it the members tab
  // simply shows no 团队 entry.
  const teamSidebar = ctx.get('sidebarRightTabs') === undefined ? undefined : ctx.get('sidebarRight')
  // Outside sessions on the member list (「加入房间成员」) and the third ask's hint.
  const linkFace = (sessionId: SessionId) => ({
    linkSession: (target: string, title: string) => { void remote?.linkSession({ sessionId, target, title }).then(() => roomStore.refresh(sessionId)) },
    unlinkSession: (target: string) => { void remote?.unlinkSession({ sessionId, target }).then(() => roomStore.refresh(sessionId)) },
    dismissNudge: (target: string) => { void remote?.dismissHelpNudge({ sessionId, target }).then(() => roomStore.refresh(sessionId)) },
  })
  /** Change a room's settings (the members tab, and the restart banner's and row's 「设置」). */
  const setSettingsFor = async (sessionId: SessionId, patch: Partial<RoomSettings>): Promise<RoomMutationOutcome> => {
    if (remote === undefined) return { ok: false, message: t('invite.error.generic') }
    const carried = await remote.setSettings({ sessionId, ...patch })
    if (!carried.ok) return { ok: false, message: t('invite.error.generic') }
    if (!carried.value.ok) return { ok: false, message: failureText(carried.value.error) }
    void roomStore.refresh(sessionId)
    return { ok: true }
  }
  /** Hand the coordinator role over (the members tab's 设为协调者 and the composer's switch). */
  const setCoordinatorFor = (sessionId: SessionId) => async (memberId: string, expectedRevision: number): Promise<RoomMutationOutcome> => {
    if (remote === undefined) return { ok: false, message: t('invite.error.generic') }
    const carried = await remote.setCoordinator({ sessionId, memberId, expectedRevision })
    if (!carried.ok) return { ok: false, message: t('invite.error.generic') }
    if (!carried.value.ok) return { ok: false, message: failureText(carried.value.error) }
    await roomStore.refresh(sessionId)
    return { ok: true }
  }
  // Mode display names for the member cards, composer and mode-tools notice,
  // one providers read per room. Preset copy is static for the page's lifetime;
  // the main agent's current preset id comes from the reactive session list.
  const modeNameCache = new Map<SessionId, Promise<ReadonlyMap<string, string>>>()
  const modeNames = (sessionId: SessionId): Promise<ReadonlyMap<string, string>> => {
    let names = modeNameCache.get(sessionId)
    if (names === undefined) {
      names = inviteFace(sessionId).listProviders(sessionId)
        .then(list => new Map((list?.presets ?? []).map(row => [row.id, row.name ?? row.id] as const)))
      names.catch(() => { modeNameCache.delete(sessionId) })
      modeNameCache.set(sessionId, names)
    }
    return names
  }
  const membersFace = (sessionId: SessionId): RoomMembersInjected => ({
    roomStore,
    modeNames,
    memberActivity,
    runningBackgroundTasks: async childSessionId => runningBackground(await memberActivity.store.readNow(childSessionId)),
    unlinkSession: linkFace(sessionId).unlinkSession,
    // 团队 is the collaboration page's second view (one sidebar page, two switches).
    ...teamSidebar === undefined ? {} : { openTeam: (member?: string) => { teamSidebar.openTab(ROOM_TASKS_KIND, { params: { view: 'team', ...member === undefined ? {} : { member } } }) } },
    setCoordinator: setCoordinatorFor(sessionId),
    renderMemberConfiguration: (ctx.get('localAgentUi') as LocalAgentUi | undefined)?.renderMemberConfiguration,
    // Probed per call site: an older core lacks them and the dialog keeps the live control.
    renderMemberModelPicker: (ctx.get('localAgentUi') as LocalAgentUi | undefined)?.renderMemberModelPicker,
    readMemberSelection: (ctx.get('localAgentUi') as LocalAgentUi | undefined)?.readMemberSelection,
    saveMemberSelection: (ctx.get('localAgentUi') as LocalAgentUi | undefined)?.saveMemberSelection,
    ...inviteFace(sessionId),
    // The localAgentGateway member model surface (the family client half's
    // namespace, probed lazily like the invite dialog's harnessModel read):
    // the member cards' model hints and the edit dialog's model field. A
    // composition without it answers undefined — no hints, no broker call.
    memberModel: async (childSessionId) => {
      const gateway = ctx.get('remote:localAgentGateway') as Record<string, unknown> | undefined
      if (gateway === undefined || typeof gateway['memberModel'] !== 'function') return undefined
      try {
        const carried = await (gateway['memberModel'] as
          (child: string) => Promise<{ readonly ok: true; readonly value: LocalAgentModelInfo | null } | { readonly ok: false }>)(childSessionId)
        return carried.ok ? carried.value : undefined
      } catch {
        return undefined
      }
    },
    // The 模式工具 line (same lazy probe): a composition without the family,
    // or an older core without the read, shows no line.
    memberTools: async (childSessionId) => {
      const gateway = ctx.get('remote:localAgentGateway') as Record<string, unknown> | undefined
      if (gateway === undefined || typeof gateway['memberTools'] !== 'function') return undefined
      try {
        const carried = await (gateway['memberTools'] as
          (child: string) => Promise<{ readonly ok: true; readonly value: LocalAgentMemberToolsStatus | null } | { readonly ok: false }>)(childSessionId)
        return carried.ok ? carried.value : undefined
      } catch {
        return undefined
      }
    },
    reloadMemberTools: (childSessionId, options) =>
      reloadThroughGateway(ctx.get('remote:localAgentGateway') as Record<string, unknown> | undefined, childSessionId, options),
    // The edit dialog's recovery block (same lazy probe): each read answers
    // undefined on its own when the family or the method is absent.
    memberRecovery: async (childSessionId) => {
      const gateway = ctx.get('remote:localAgentGateway') as Record<string, unknown> | undefined
      if (gateway === undefined) return undefined
      const call = async <V,>(method: string): Promise<V | undefined> => {
        if (typeof gateway[method] !== 'function') return undefined
        try {
          const carried = await (gateway[method] as (child: string) => Promise<{ readonly ok: true; readonly value: V } | { readonly ok: false }>)(childSessionId)
          return carried.ok ? carried.value : undefined
        } catch {
          return undefined
        }
      }
      const [configuration, inbox] = await Promise.all([
        call<LocalAgentMemberControlState>('memberConfiguration'),
        call<LocalAgentMemberInbox>('memberInbox'),
      ])
      return configuration === undefined && inbox === undefined ? undefined : { configuration, inbox }
    },
    retryMemberStart: async (childSessionId, revision) => {
      const gateway = ctx.get('remote:localAgentGateway') as Record<string, unknown> | undefined
      if (gateway === undefined || typeof gateway['retryMemberConfiguration'] !== 'function') return { ok: false, message: t('recovery.member.error') }
      try {
        const carried = await (gateway['retryMemberConfiguration'] as
          (child: string, expected: number) => Promise<{ readonly ok: true } | { readonly ok: false }>)(childSessionId, revision)
        return carried.ok ? { ok: true } : { ok: false, message: t('recovery.member.error') }
      } catch {
        return { ok: false, message: t('recovery.member.error') }
      }
    },
    setMemberModel: async (childSessionId, model) => {
      const gateway = ctx.get('remote:localAgentGateway') as Record<string, unknown> | undefined
      if (gateway === undefined || typeof gateway['setMemberModel'] !== 'function') return undefined
      try {
        const carried = await (gateway['setMemberModel'] as
          (child: string, value?: string) => Promise<{ readonly ok: true; readonly value: LocalAgentPromptResult } | { readonly ok: false }>)(childSessionId, model)
        return carried.ok ? carried.value : undefined
      } catch {
        return undefined
      }
    },
    modelDirectory: modelDirectoryFor(sessionId),
    openSession,
    removeMember: async (member) => {
      if (remote === undefined) return { ok: false, message: t('invite.error.generic') }
      const carried = await remote.removeMember({ sessionId, name: member })
      if (!carried.ok) return { ok: false, message: t('invite.error.generic') }
      if (!carried.value.ok) return { ok: false, message: failureText(carried.value.error) }
      void roomStore.refresh(sessionId)
      return { ok: true, value: carried.value.value }
    },
    setSettings: patch => setSettingsFor(sessionId, patch),
    restoreMember: async (member) => {
      if (remote === undefined) return { ok: false, message: t('invite.error.generic') }
      const carried = await remote.restoreMember({ sessionId, name: member })
      if (!carried.ok) return { ok: false, message: t('invite.error.generic') }
      if (!carried.value.ok) return { ok: false, message: failureText(carried.value.error) }
      void roomStore.refresh(sessionId)
      return { ok: true }
    },
    updateMember: async (member, patch) => {
      if (remote === undefined) return { ok: false, message: t('invite.error.generic') }
      const carried = await remote.updateMember({
        sessionId,
        name: member,
        ...patch.rename === undefined ? {} : { rename: patch.rename },
        ...patch.instructions === undefined ? {} : { instructions: patch.instructions },
        ...patch.role === undefined ? {} : { role: patch.role },
        ...patch.cwd === undefined ? {} : { cwd: patch.cwd },
        ...patch.model === undefined ? {} : { model: patch.model },
        ...patch.effort === undefined ? {} : { effort: patch.effort },
      })
      if (!carried.ok) return { ok: false, message: t('invite.error.generic') }
      if (!carried.value.ok) return { ok: false, message: failureText(carried.value.error) }
      void roomStore.refresh(sessionId)
      return { ok: true }
    },
  })

  // The journal projections: claim the room/* events into chat nodes through
  // the event-Definition registry on `uiConversation.events`; the deferred
  // arm never fires in a composition without the service, losing only the
  // room chat rows, never the boot.
  // Share the session list's existing pending-card probe. Only a mounted conversation reads its own question.
  const pending = createSnapshotStore<readonly { sessionId: string; id: string }[]>([])
  const consentFor = (sessionId: SessionId): ConsentFeed => ({
    subscribe: pending.subscribe,
    current: () => pending.getSnapshot().filter(row => row.sessionId === sessionId).map(row => row.id).join(','),
    async read() {
      const result = await remote?.getState({ sessionId })
      if (!result?.ok) throw Error('Room unavailable')
      if (!result.value.ok) return []
      return result.value.value.askLog ?? []
    },
    answer: answerFor(sessionId),
  })
  ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
    name: 'conversation.input.dock', id: 'room-help-consent', order: 5, locale: NS,
    inject: (sessionId: SessionId) => ({ consent: consentFor(sessionId) }),
  }, ConsentDock))
  // The session list's 等你处理: a room's waiting question/approval cards are
  // published as the host's pending interactions (lowest precedence, so an
  // official approval in the same session still wins). The host tracks the
  // cards of every live room; a light poll keeps the list current.
  ctx.inject(['uiSession'], (sctx) => {
    if (remote === undefined) return
    const uiSession = (sctx as unknown as { uiSession: { registerPendingInteraction?: <T extends { readonly key: string; readonly kind: string; readonly sessionId: SessionId }>(precedence: (interaction: T) => number) => (interaction: T, delegate: () => Promise<void>) => () => void } }).uiSession
    const publish = uiSession.registerPendingInteraction?.(() => -1)
    let syncing = false
    let disposed = false
    const shown = new Map<string, () => void>()
    const sync = async (): Promise<void> => {
      if (syncing || disposed) return
      syncing = true
      const carried = await remote.pendingCards({}).catch(() => undefined)
      syncing = false
      if (disposed || carried === undefined || !carried.ok) return
      pending.set(carried.value.filter(card => card.kind === 'question'))
      if (!publish) return
      const keys = new Set(carried.value.map(card => roomInteractionKey(card.kind, card.id)))
      for (const [key, remove] of shown) {
        if (keys.has(key)) continue
        remove()
        shown.delete(key)
      }
      for (const card of carried.value) {
        const key = roomInteractionKey(card.kind, card.id)
        if (!shown.has(key)) shown.set(key, publish({ key, kind: card.kind, sessionId: card.sessionId as SessionId }, async () => {}))
      }
    }
    void sync()
    const timer = setInterval(() => { void sync() }, 4_000)
    sctx.effect(() => () => {
      disposed = true
      clearInterval(timer)
      pending.set([])
      for (const remove of shown.values()) remove()
      shown.clear()
    }, 'room: pending cards')
  })
  ctx.inject(['uiConversation'], (lctx) => {
    lctx.uiConversation.events.register(roomSpeechDefinition)
    lctx.uiConversation.events.register(roomRunDefinition)
    lctx.uiConversation.events.register(roomEventDefinition)
    lctx.uiConversation.events.register(roomRelayDefinition)
    lctx.uiConversation.events.register(roomDispatchDefinition)
    lctx.uiConversation.events.register(roomAutoContinueDefinition)
    lctx.uiConversation.events.register(roomCompactionDefinition)
    lctx.uiConversation.events.register(roomInboxDefinition)
    lctx.uiConversation.events.register(roomApprovalDefinition)
    lctx.uiConversation.events.register(roomQuestionDefinition)
    lctx.uiConversation.events.register(roomDecisionDefinition)
    lctx.uiConversation.events.register(roomHelpDefinition)
    lctx.uiConversation.events.register(roomHelpReplyDefinition)
    lctx.uiConversation.events.register(roomHelpRequestDefinition)
    lctx.uiConversation.events.register(roomHelpInDefinition)
    lctx.uiConversation.events.register(roomReceiptDefinition)
    // Each turn's Bash call ids: the member session's background command cards read them.
    lctx.uiConversation.events.register(activityCallsDefinition as never)
  })
  // A member session's background command cards, in the tail of the turn that
  // started each command. Declared by ui-chat; a composition without it has no tail.
  ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
    name: 'conversation.chat.turnTail',
    id: 'room-member-activity',
    order: 30,
    locale: NS,
    inject: (): MemberActivityTailInjected => ({
      memberActivity,
      memberRoom: childSessionId => roomStore.memberRoom(childSessionId),
      subscribeRooms: roomStore.subscribe,
    }),
  }, MemberActivityTail as never))

  // The member session's Agent / AgentSwarm / Task rows as subagent cards
  // (and Codex's spawn, which reads 「暂不支持查看过程」).
  // Declared by ui-tool; a composition without it keeps the host's rows.
  // The slot is ui-tool's (no type dependency on it here): structurally typed.
  const toolSlots = ctx.slots as unknown as { inject: (key: string, body: () => () => void) => () => void; register: (options: unknown, component: unknown) => () => void }
  for (const tool of [...SUBAGENT_TOOLS, ...CODEX_SUBAGENT_TOOLS]) {
    toolSlots.inject('tool.call.toolview', () => toolSlots.register({
      name: 'tool.call.toolview',
      key: tool,
      locale: NS,
      inject: () => ({ subagents: memberSubagents }),
    }, SubagentToolView))
  }

  // The slots are declared by ui-conversation, whose apply order
  // relative to this plugin is unconstrained: register through slots.inject so
  // each entry waits for the declaration instead of crashing the loader entry
  // at boot.
  // The 邀请 agent entry: every session's header carries it (inviting a plain
  // session promotes it into a room host-side). Ordered after the lineage and
  // jobs entries.
  ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register(
    {
      name: 'conversation.session.header.actions',
      id: 'room-invite-agent',
      order: 30,
      locale: NS,
      inject: (sessionId: SessionId): InviteAgentInjected => inviteFace(sessionId),
    },
    InviteAgentAction,
  ))
  // The composer takeover: claim exactly the cached-room sessions, at the
  // ui-subagent precedence (-10). Pending interactions (the approval panel's
  // priority-1 entry) are yielded by the selector itself — election runs
  // ascending, so without the decline this entry would shadow them (the
  // member-channel rule, local-agent 84a2ed0). A cache miss declines — the
  // freshly opened room shows the official bar for the first pull's duration
  // (accepted, see room-store.ts). The injected face carries the capsule
  // actions, the invite share (the fresh-room dock's invite capsule), AND the
  // main-agent turn Stop: the takeover renders the dock
  // surfaces and the Stop button itself, because their seats hide with the
  // official fallback.
  /** The restart banner's 全部继续 / 停止 (Remotes continueInterrupted / stopInterrupted). */
  const restartFor = (sessionId: SessionId) => {
    const act = (call: 'continueInterrupted' | 'stopInterrupted') => async (runIds: readonly string[], goal: boolean): Promise<RoomMutationOutcome> => {
      const result = await remote?.[call]({ sessionId, runIds, goal })
      await roomStore.refresh(sessionId)
      return result?.ok && result.value.ok ? { ok: true } : { ok: false, message: t('composer.error.generic') }
    }
    return { continue: act('continueInterrupted'), stop: act('stopInterrupted') }
  }
  /** The task page's actions (sessionId binds per entry inject). */
  const tasksFace = (sessionId: SessionId): RoomTasksInjected => ({
    ...goalFace(sessionId),
    linkSession: linkFace(sessionId).linkSession,
    unlinkSession: linkFace(sessionId).unlinkSession,
    taskTags,
    stopJob: async (task) => {
      const carried = await remote?.stopJob({ sessionId, task })
      await roomStore.refresh(sessionId)
      return carried?.ok && carried.value.ok ? { ok: true } : { ok: false, message: t('composer.error.generic') }
    },
    stopDelivery: (member, deliveryId) => {
      void remote?.cancel({ sessionId, name: member, ...deliveryId === undefined ? {} : { expectedRunId: deliveryId } }).then(() => roomStore.refresh(sessionId))
    },
    confirmRelay: relayFace(sessionId).confirmRelay,
    dismissRelay: relayFace(sessionId).dismissRelay,
    planCommand: async command => {
      const result = await remote?.planCommand({ sessionId, command })
      await roomStore.refresh(sessionId)
      return result?.ok && result.value.ok ? { ok: true } : { ok: false, message: result?.ok && !result.value.ok ? result.value.message : t('composer.error.generic') }
    },
    openSession: id => openSession(id as SessionId),
  })
  const sidebar = ctx.get('sidebarRight')
  const sidebarTabs = ctx.get('sidebarRightTabs')
  // The @ menu's other sessions: the host's session-reference candidates
  // (the recent list merged with the query's own lookup), each flagged when
  // it is a room (probed once per session and remembered).
  const roomFlags = new Map<string, Promise<boolean>>()
  const roomFlag = (id: string): Promise<boolean> => {
    let flag = roomFlags.get(id)
    if (flag === undefined) {
      flag = (remote?.isRoom({ sessionId: id as SessionId }) ?? Promise.resolve(undefined))
        .then(carried => carried?.ok === true && carried.value === true)
        .catch(() => false)
      roomFlags.set(id, flag)
    }
    return flag
  }
  const memberLists = new Map<string, { readonly at: number; readonly members: Promise<readonly RoomMenuMember[]> }>()
  const roomMembers = (id: string): Promise<readonly RoomMenuMember[]> => {
    const cached = memberLists.get(id)
    if (cached !== undefined && Date.now() - cached.at < 30_000) return cached.members
    const members = (remote?.getState({ sessionId: id as SessionId }) ?? Promise.resolve(undefined))
      .then(carried => carried?.ok === true && carried.value.ok
        ? carried.value.value.members.map(member => ({ name: member.name, kind: member.kind, ...member.provider === undefined ? {} : { provider: member.provider } }))
        : [])
      .catch(() => [])
    memberLists.set(id, { at: Date.now(), members })
    return members
  }
  const listSessionsFor = async (sessionId: SessionId, query: string, signal: AbortSignal): Promise<readonly SessionCandidate[]> => {
    // A Remote call resolves to a RemoteResult ({ ok, value }), never the bare list.
    const resolver = ctx.get('remote:sessionReferenceResolver') as {
      candidates?(sessionId: SessionId, query: string, signal: AbortSignal): Promise<{ readonly ok: boolean; readonly value?: readonly SessionCandidate[] }>
    } | undefined
    if (resolver?.candidates === undefined) return []
    const lookup = (text: string): Promise<readonly SessionCandidate[]> => resolver.candidates!(sessionId, text, signal)
      .then(result => result.ok && Array.isArray(result.value) ? result.value : [])
    const [recent, matched] = await Promise.all([lookup(''), query === '' ? Promise.resolve([]) : lookup(query)])
    // Archived sessions cannot be opened or woken: never offer one.
    const workspaces = ctx.get('workspaces') as { list?: { getSnapshot?: () => { archivedSessionIds?: readonly string[] } } } | undefined
    const archived = new Set(workspaces?.list?.getSnapshot?.().archivedSessionIds ?? [])
    const merged = [...recent, ...matched].filter(candidate => !archived.has(candidate.sessionId))
    const flags = await Promise.all(merged.map(candidate => roomFlag(candidate.sessionId)))
    // A room carries its members (askable by name): one getState per room, kept 30s.
    return Promise.all(merged.map(async (candidate, index) => flags[index] === true
      ? { ...candidate, room: true, members: await roomMembers(candidate.sessionId) }
      : candidate))
  }
  const composerEntry = {
    name: 'conversation.composer',
    priority: -10,
    locale: NS,
    select: (owner: Parameters<typeof selectRoomComposer>[0]): RoomComposerMatch | null =>
      selectRoomComposer(owner, id => {
        if (roomStore.isRoomCached(id) !== true) return false
        // A personal conversation may use Room only to ask for background help.
        // Keep its native quote chips and direct request IDs until a member joins.
        const members = roomStore.getCached(id)?.members
        if (members?.length !== 1 || members[0]?.kind !== 'main-agent') return true
        const desk = ctx.get('personalWorkbench' as never) as { nativeInput?(id: SessionId): boolean } | undefined
        return desk?.nativeInput?.(id) !== true
      }),
    inject: (sessionId: SessionId): RoomComposerInjected => ({
      hooks: { busyEnter },
      consent: consentFor(sessionId),
      voice: watchSpeechRemote(ctx),
      ...goalFace(sessionId),
      ...inviteFace(sessionId),
      modeNames,
      ...remote === undefined ? {} : { restartRounds: restartFor(sessionId) },
      openPlanSession: id => openSession(id as SessionId),
      memberActivity,
      ...sidebar === undefined || sidebarTabs === undefined ? {} : {
        openTasks: (task?: string) => { sidebar.openTab(ROOM_TASKS_KIND, { params: { view: 'tasks', ...task === undefined ? {} : { task } } }) },
      },
      taskTags,
      submit,
      setSettings: patch => setSettingsFor(sessionId, patch),
      ...(() => { const face = attachmentsFor(); return face === undefined ? {} : { attachments: face } })(),
      renderMemberConfiguration: (ctx.get('localAgentUi') as LocalAgentUi | undefined)?.renderMemberConfiguration,
      // The room's own copy leaves out the room's queued rows (they read on their messages); an older core has only the plain one.
      renderMemberInbox: (ctx.get('localAgentUi') as LocalAgentUi | undefined)?.renderRoomMemberInbox ?? (ctx.get('localAgentUi') as LocalAgentUi | undefined)?.renderMemberInbox,
      controlMemberQueue: (ctx.get('localAgentUi') as LocalAgentUi | undefined)?.controlMemberQueue,
      ...remote === undefined ? {} : { withdrawDelivery: withdrawFor(sessionId), updateDelivery: updateDeliveryFor(sessionId) },
      updateNativeQueue: updateNativeQueueFor(sessionId),
      // Read at render: a local-agent core loading after this entry still lands.
      // A named member compacts through the room's own `/compact` dispatch —
      // the reminder button then runs exactly what the typed command runs
      // (「正在压缩」 card, compaction row, Context Lens request), never a
      // side-channel prompt the room's journal does not see.
      renderMemberTools: (id, placement, options) => (ctx.get('localAgentUi') as LocalAgentUi | undefined)?.renderMemberTools?.(id, placement, options?.memberName === undefined ? options : {
        ...options,
        compact: async () => {
          const outcome = await submit(sessionId, '/compact', [options.memberName!])
          if (!outcome.ok) throw new Error(outcome.message)
        },
      }) ?? null,
      stopMember: (name, expectedRunId) => { void remote?.cancel({ sessionId, name, ...expectedRunId === undefined ? {} : { expectedRunId } }).then(() => roomStore.refresh(sessionId)) },
      modelDirectory: modelDirectoryFor(sessionId),
      setCoordinator: setCoordinatorFor(sessionId),
      // The host command channel, probed at send time through ctx.get: it is
      // not in `inject`, and the ctx.remote.commands proxy throws on an
      // undeclared service — which crashed the whole composer entry.
      runCommand: async (id: SessionId, line: string): Promise<string | null> => {
        type Commands = { execute?: (id: SessionId, line: string, attachments: readonly unknown[]) => Promise<{ ok: boolean; value?: unknown; error?: { message: string; code: string } }> }
        const commands = ctx.get('remote:commands') as Commands | undefined
        if (commands?.execute === undefined) return t('composer.error.generic')
        const result = await commands.execute(id, line, [])
        if (!result.ok) return `${result.error?.message ?? 'command failed'} (${result.error?.code ?? 'error'})`
        return result.value === undefined ? `unknown command: ${line}` : null
      },
      // A draft chip's preview: the official editor's chip click routes
      // through the session's input-trigger controller to the chip's owning
      // source — probed at click time, so a composition without the service
      // (or a torn-down scope) just declines.
      ...ctx.get('remote:sessionReferenceResolver') === undefined ? {} : {
        listSessions: (query: string, signal: AbortSignal) => listSessionsFor(sessionId, query, signal),
        insertSessionReference: (candidate: SessionCandidate, span: { start: number; end: number; draftRev: number }) => {
          try {
            const scope = ctx.sessions.scope(sessionId) as { bail?: (thisArg: unknown, name: string, request: unknown) => unknown } | undefined
            if (scope?.bail === undefined) return false
            return scope.bail(scope, 'slash/input-insert-reference', {
              reference: { source: 'reference', ref: candidate.mention, label: sessionTitle(candidate), appearance: 'session', clipboardText: candidate.mention },
              span,
            }) === true
          } catch {
            return false
          }
        },
      },
      openReference: (source, ref) => {
        try {
          const scope = ctx.sessions.scope(sessionId)
          const triggers = ctx.get('inputTriggers') as InputTriggersMirror | undefined
          if (scope === undefined || triggers === undefined) return false
          return triggers.sessionOf(scope).openReference(source, { ref })
        } catch {
          return false
        }
      },
      // The hidden official bar's Stop: the runtime session face's cancel
      // (the same verb ui-conversation's own Stop injects). A torn-down
      // binding degrades to a no-op.
      stop: () => {
        void ctx.sessions.binding(sessionId)?.session.cancel().catch(() => {
          // Stop failure surfaces via snapshot.promptError; nothing to restore.
        })
      },
    }),
  } as const
  if (sidebar !== undefined && sidebarTabs !== undefined) {
    const tasksToggle = new RegistrationToggle(
      () => sidebarTabs.register({ id: ROOM_TASKS_TAB_ID, kind: ROOM_TASKS_KIND, title: () => t('collab.title') }),
      () => roomChrome.show(mainSessionId(ctx.sessions.list.getSnapshot())),
    )
    tasksToggle.setReady(true)
    const unsubscribe = roomChrome.subscribe(() => tasksToggle.sync())
    disposers.push(async () => { unsubscribe(); tasksToggle.setReady(false) })
    ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
      name: 'sidebar.right.pane.tab', key: ROOM_TASKS_TAB_ID, locale: NS,
      inject: (sessionId: SessionId): RoomTasksInjected => tasksFace(sessionId),
    }, RoomTasksTab))
    const factories = ctx.slots as unknown as { registerFactory?(options: object, component: unknown): () => void }
    if (factories.registerFactory) ctx.effect(() => factories.registerFactory!({
      name: 'room.tasks', scope: 'session', locale: NS, inject: tasksFace,
    }, RoomTasksTab), 'room: reusable team and task view')
  }
  let composerDispose: (() => void) | undefined
  ctx.slots.inject('conversation.composer', () => {
    composerDispose = ctx.slots.register(composerEntry, RoomComposer)
    return () => {
      composerDispose?.()
      composerDispose = undefined
    }
  })
  // An in-place promotion of an idle session produces no session frames after
  // the store's flip, and the chain elects at render time — re-registering
  // the entry bumps the slot version, re-rendering and re-electing the
  // outlet.
  roomStore.onPromoted = () => {
    if (composerDispose === undefined) return
    composerDispose()
    composerDispose = ctx.slots.register(composerEntry, RoomComposer)
  }
  // Registration-time text (the tab label) reads through the bound translate
  // as a thunk, so it follows the active locale without re-registration.
  // The members tab's REGISTRATION is the hide level (M3'): the tab strip's
  // buttons enumerate `conversation.view` registrations with no per-session
  // predicate, so a hidden tab means no registration — the toggle registers
  // exactly while the criterion passes for the current session and disposes
  // otherwise (the slot's own subscription re-renders the strip, the same
  // re-registration mechanism the composer promotion bump uses).
  const membersToggle = new RegistrationToggle(
    () => ctx.slots.register({
      name: 'conversation.view',
      id: 'room-members',
      children: { 'room.members.people': { kind: 'list', scope: 'session' } },
      order: 20,
      locale: NS,
      label: () => t('view.members'),
      inject: (sessionId: SessionId): RoomMembersInjected => membersFace(sessionId),
    }, MembersView),
    () => roomChrome.show(mainSessionId(ctx.sessions.list.getSnapshot())),
  )
  const canInvite = (sessionId: SessionId) => remote !== undefined && roomChrome.show(sessionId)
  ctx.provide('roomMembersUi', {
    canInvite,
    invite: (sessionId, onClose) => canInvite(sessionId)
      ? createElement(RoomInviteDialog, { sessionId, face: inviteFace(sessionId), onClose, t })
      : null,
    subscribe(listener) {
      const offVisibility = roomChrome.subscribe(listener)
      const offRoom = roomStore.subscribe(listener)
      return () => { offVisibility(); offRoom() }
    },
    async edit(sessionId, memberName, onClose) {
      if (!roomStore.getCached(sessionId)?.members.some(member => member.name === memberName)) {
        await roomStore.refresh(sessionId)
      }
      if (!roomStore.getCached(sessionId)?.members.some(member => member.name === memberName)) return null
      return createElement(MemberEditDialog, { sessionId, memberName, face: membersFace(sessionId), onClose, t })
    },
  })
  ctx.slots.inject('conversation.view', () => {
    membersToggle.setReady(true)
    return () => { membersToggle.setReady(false) }
  })
  ctx.effect(() => roomChrome.subscribe(() => { membersToggle.sync() }), 'room: members tab visibility')
  // The three chat-node renderers, keyed behind the definitions above.
  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register(
    {
      name: 'conversation.chat.node',
      key: 'room-speech',
      locale: NS,
      children: ROOM_SPEECH_CARD_SLOTS,
      inject: (sessionId: SessionId): RoomSpeechInjected => ({
        roomStore,
        openSession,
        answerQuestion: answerFor(sessionId),
        ...openPath === undefined ? {} : { openPath },
        // Context Lens is another plugin: reach it through the sidebar by its
        // tab kind, only when its namespace is mounted; a refused open is a no-op.
        ...ctx.get('remote:requestInspector') === undefined || ctx.get('sidebarRight') === undefined ? {} : {
          openDetail: (sessionId: SessionId, messageId: string) => {
            try {
              (ctx.get('sidebarRight') as { openTab(kind: string, options?: { params?: object }): void }).openTab('context-lens', { params: { sessionId, messageId } })
            } catch { /* the tab kind is hidden or absent */ }
          },
        },
      }),
    },
    RoomSpeechView,
  ))
  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register(
    {
      name: 'conversation.chat.node',
      key: 'room-run',
      locale: NS,
      children: ROOM_RUN_CARD_SLOTS,
      inject: (sessionId: SessionId): RoomRunInjected => ({
        renderMemberOutput: (ctx.get('localAgentUi') as LocalAgentUi | undefined)?.renderMemberOutput,
        roomStore,
        openSession,
        cancelMember: async member => { await cancelMember(sessionId, member) },
        answerQuestion: answerFor(sessionId),
        ...openPath === undefined ? {} : { openPath },
        memberSubagents,
      }),
    },
    RoomRunView,
  ))
  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register(
    {
      name: 'conversation.chat.node',
      key: 'room-event',
      locale: NS,
      inject: (sessionId: SessionId): RoomEventInjected => ({ modeNames, members: membersFace(sessionId) }),
    },
    RoomEventView,
  ))
  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register(
    {
      name: 'conversation.chat.node',
      key: 'room-relay',
      locale: NS,
      inject: (sessionId: SessionId): RoomRelayInjected => relayFace(sessionId),
    },
    RoomRelayView,
  ))
  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register(
    {
      name: 'conversation.chat.node',
      key: 'room-dispatch',
      locale: NS,
      inject: (): RoomDispatchInjected => ({ roomStore }),
    },
    RoomDispatchView,
  ))
  // The receipt line under a human message (排队中 · 撤回 …).
  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register(
    {
      name: 'conversation.chat.node',
      key: 'room-receipt',
      locale: NS,
      inject: (sessionId: SessionId): RoomReceiptInjected => {
        const ui = ctx.get('localAgentUi') as LocalAgentUi | undefined
        const control = ui?.controlMemberQueue
        return {
          roomStore,
          ...remote === undefined ? {} : { withdraw: withdrawFor(sessionId) },
          ...control === undefined ? {} : {
            resumeQueue: async (memberId: string) => {
              const child = roomStore.getCached(sessionId)?.members.find(member => member.id === memberId)?.childSessionId
              return child === undefined ? t('composer.error.generic') : control(String(child), 'resume')
            },
          },
        }
      },
    },
    RoomReceiptView,
  ))
  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register(
    {
      name: 'conversation.chat.node',
      key: 'room-auto-continue',
      locale: NS,
      inject: (): RoomAutoContinueInjected => ({ roomStore, setSettings: setSettingsFor }),
    },
    RoomAutoContinueView,
  ))
  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register(
    { name: 'conversation.chat.node', key: 'room-compaction', locale: NS, inject: (): RoomCompactionInjected => ({ roomStore }) },
    RoomCompactionView,
  ))
  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register(
    {
      name: 'conversation.chat.node',
      key: 'room-inbox',
      locale: NS,
      inject: (sessionId: SessionId): RoomInboxInjected => ({
        releaseReports: async (member) => {
          if (remote === undefined) return
          const carried = await remote.releaseReports({ sessionId, name: member })
          if (carried.ok) void roomStore.refresh(sessionId)
        },
      }),
    },
    RoomInboxView,
  ))
  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register(
    {
      name: 'conversation.chat.node',
      key: 'room-approval',
      locale: NS,
      inject: (sessionId: SessionId): RoomApprovalInjected => ({
        answerApproval: async (approvalId, outcome) => {
          if (remote === undefined) return t('composer.error.generic')
          const carried = await remote.answerApproval({ sessionId, id: approvalId, outcome })
          void roomStore.refresh(sessionId)
          if (!carried.ok) return t('composer.error.generic')
          return carried.value.ok ? undefined : t('approval.expired')
        },
      }),
    },
    RoomApprovalView,
  ))
  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register(
    {
      name: 'conversation.chat.node',
      key: 'room-question',
      locale: NS,
      inject: (sessionId: SessionId): RoomQuestionInjected => ({
        answerQuestion: answerFor(sessionId),
        // A question asked in a round is that round's card up to the question (E1).
        segment: {
          roomStore,
          renderMemberOutput: (ctx.get('localAgentUi') as LocalAgentUi | undefined)?.renderMemberOutput,
          openSession,
          cancelMember: async member => { await cancelMember(sessionId, member) },
          ...openPath === undefined ? {} : { openPath },
        },
      }),
    },
    RoomQuestionView,
  ))
  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register(
    {
      name: 'conversation.chat.node',
      key: 'room-decision',
      locale: NS,
      inject: (sessionId: SessionId): RoomDecisionInjected => ({
        // Context Lens is another plugin: opened by its tab kind, only when mounted.
        ...ctx.get('remote:requestInspector') === undefined || ctx.get('sidebarRight') === undefined ? {} : {
          openDecision: (decisionId: string) => {
            try {
              (ctx.get('sidebarRight') as { openTab(kind: string, options?: { params?: object }): void }).openTab('context-lens', { params: { sessionId, roomDecision: decisionId } })
            } catch { /* the tab kind is hidden or absent */ }
          },
        },
      }),
    },
    RoomDecisionView,
  ))
  // Cross-session help: the thread row in the asking room, the request card
  // in the helper's session (any session — the card is how it gets there).
  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register(
    { name: 'conversation.chat.node', key: 'room-help', locale: NS, inject: (sessionId: SessionId): RoomHelpInjected => ({ openSession, roomStore, linkSession: linkFace(sessionId).linkSession, dismissNudge: linkFace(sessionId).dismissNudge }) },
    RoomHelpView,
  ))
  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register(
    { name: 'conversation.chat.node', key: 'room-help-reply', locale: NS, inject: (): RoomHelpInjected => ({ openSession, roomStore }) },
    RoomHelpReplyView,
  ))
  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register(
    { name: 'conversation.chat.node', key: 'room-help-request', locale: NS, inject: (): RoomHelpInjected => ({ openSession }) },
    RoomHelpRequestView,
  ))
  return async () => {
    for (const dispose of disposers.reverse()) await dispose()
  }
}
