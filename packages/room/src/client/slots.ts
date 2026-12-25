/**
 * Slot-facing types of the room client half: the injected action faces and
 * the composed props of its slot entries.
 */
import type { SubagentCardsFace } from './SubagentCards.tsx'
import type { HarnessModelPickerInput, LocalAgentUi } from '@khorsheed/dsh-local-agent/client'
import type { ReactNode } from 'react'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { SpeechWatch } from '@khorsheed/dsh-client-ui-voice-input/src/speech.ts'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
// Type-only: pulls ui-conversation's SlotMap merges ('conversation.composer',
// 'conversation.view', 'conversation.session.header.actions').
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
// Type-only: pulls ui-chat's SlotMap merge ('conversation.chat.node').
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
// Type-only: pulls this plugin's LocaleNamespaceMap merge.
import type {} from './locales.ts'
import type { RoomProviderList, RoomQuestionAnswer, RoomRemoval, RoomRunAttachment, RoomSettings } from '../types.ts'
import type { LocalAgentMemberToolsReload, LocalAgentMemberToolsReloadOptions, LocalAgentMemberToolsStatus, LocalAgentModelInfo, LocalAgentPromptResult } from '@khorsheed/dsh-local-agent/types'
import type { RoomChromeVisibility } from './preset-visibility.ts'
import type { RoomStore } from './room-store.ts'
import type { RoomModeNames } from './member-mode.ts'

/** A mutation outcome with a localized failure message. */
export type RoomMutationOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly message: string }

/** A removal's outcome: what it did (for the undo line), or the failure copy. */
export type RoomRemovalOutcome =
  | { readonly ok: true; readonly value: RoomRemoval }
  | { readonly ok: false; readonly message: string }

/** Injected action face of the session-header 邀请 agent action. */
export type InviteAgentInjected = RoomInviteInjected

/** Full props of the 'conversation.session.header.actions' entry. */
export type InviteAgentActionProps =
  PropsRuntime<'conversation.session.header.actions'>
  & InjectFace<InviteAgentInjected>
  & PropsLocale<'room'>

/** The room goal action (the task page's goal line). */
export interface RoomGoalInjected {
  /** The room store the views read. */
  readonly roomStore: RoomStore
  /** Set (or, with a blank text, clear) the room goal. */
  readonly setGoal: (text: string) => Promise<RoomMutationOutcome>
}

/**
 * The invite dialog's injected share (sessionId binds at inject time). The
 * three dialog hosts — the members tab, the session-header 邀请 agent action,
 * and the fresh-room dock's invite capsule — take exactly this face; none
 * inherits another's surface actions.
 */
export interface RoomWorkspace {
  readonly workspaceId: string
  readonly path: string
  readonly title: string
}

export interface RoomWorkspaceSnapshot {
  readonly items: readonly RoomWorkspace[]
}

export interface RoomWorkspaceSource {
  subscribe(listener: () => void): () => void
  getSnapshot(): RoomWorkspaceSnapshot
}

export interface RoomInviteInjected {
  readonly renderHarnessModelPicker?: ((
    name: string, props: HarnessModelPickerInput, directory?: import('@khorsheed/dsh-local-agent/types').LocalAgentModelDirectory
  ) => ReactNode) | undefined
  /** The room session's own cwd (the invite dialog's empty-cwd placeholder). */
  readonly roomCwd?: string | undefined
  /** Host Workspaces offered as searchable working-directory choices. */
  readonly workspaceList?: RoomWorkspaceSource | undefined
  /** Invite a CLI member. */
  readonly invite: (values: RoomInviteValues) => Promise<RoomInviteOutcome>
  /** List the invitable providers (undefined on transport failure); with a session, its mode rides along (`sessionPreset`). */
  readonly listProviders: (sessionId?: SessionId, machineId?: string) => Promise<RoomProviderList | undefined>
  /**
   * Pick a member-level working directory through `uiWorkspace.pickDirectory`.
   * Null means the operator cancelled; a rejection lets the dialog fall back
   * to listDirectory when the Host has no native picking capability.
   */
  readonly browseDirectory: () => Promise<string | null>
  /** List one Host directory level for the in-app fallback when native picking is unavailable. */
  readonly listDirectory?: ((path?: string, signal?: AbortSignal) => Promise<import('@deepseek-ai/dsh-api-remotes/client').DirectoryListing>) | undefined
  /**
   * The roster's current names, read from the store cache at call time (the
   * invite dialog's name dice never rolls one of these). Empty on a cache
   * miss — the host's duplicate check stays the backstop.
   */
  readonly listNames: () => readonly string[]
  /**
   * The pickable model surface of one harness (the localAgentGateway
   * `harnessModel` read), feeding the invite dialog's model row: choices for
   * the menu, the effective default the unset field displays. Undefined = no
   * surface (a composition without the local-agent family's client half, or a
   * brokerless harness): the field stays a plain text input, blank following
   * the harness default.
   */
  readonly modelSurface: (harness: string) => Promise<LocalAgentModelInfo | undefined>
  /**
   * The preset-composition visibility of room's session chrome (M3'
   * self-hide): the invite chip returns null when this says no, and the
   * members tab's registration toggle reads it. Every unreadable path fails
   * open, and an actual room always shows.
   */
  readonly roomChrome: RoomChromeVisibility
}

/**
 * The main agent's durable per-session model selection (the host's
 * session-controller vocabulary, duck-typed so room never imports
 * ui-model-selection — the service is probed through `ctx.get`).
 */
export interface RoomModelSelection {
  readonly provider: string
  readonly model: string
  readonly reasoningEffort?: string
}

/** One adapter-owned reasoning effort of an exact model route. */
export interface RoomModelEffort {
  readonly id: string
  readonly name: string
}

/** One catalog model inside its provider group. */
export interface RoomCatalogModel {
  readonly id: string
  readonly name: string
  readonly reasoning?: {
    readonly efforts: readonly RoomModelEffort[]
    readonly defaultEffort?: string
  }
}

/** One provider and its successfully loaded model catalog. */
export interface RoomModelGroup {
  readonly id: string
  readonly name: string
  readonly models: readonly RoomCatalogModel[]
}

/** The directory snapshot the room's main-agent model picker renders from. */
export interface RoomModelDirectoryState {
  /** Effective selection: the durable next-request projection, then the host default. */
  readonly current: RoomModelSelection | null
  /** Successfully loaded provider groups (last good load). */
  readonly groups: readonly RoomModelGroup[]
  /** Lifecycle of the in-flight operation. */
  readonly status: 'idle' | 'loading' | 'ready' | 'selecting' | 'error'
  /** Whole-request or selection failure text; null when none. */
  readonly error: string | null
}

/**
 * The duck-typed slice of ui-model-selection's per-session ModelDirectory
 * (`ctx.modelDirectories.directoryFor(sessionId)`) the composer's main-agent
 * model picker consumes — the SAME directory the official composer seat
 * (`conversation.input.model`) renders, so a switch here is exactly the
 * official seat's switch: `select()` writes the durable per-session selection
 * through the session controller's selectModel remote and the shared store
 * notifies every reader. Absent service = no picker (degrade, never throw).
 */
export interface RoomModelDirectory {
  /** The shared snapshot store (useSyncExternalStore-safe). */
  readonly store: {
    readonly subscribe: (listener: () => void) => () => void
    readonly getSnapshot: () => RoomModelDirectoryState
  }
  /** Ensure the shared advisory catalog is loaded (errors land on the store). */
  readonly load: () => Promise<unknown>
  /**
   * Select the complete provider/model/reasoning selection; the settled
   * RemoteResult's `ok` reports the outcome (a rejection — the directory
   * gone unavailable — reads as a failure too).
   */
  readonly select: (selection: RoomModelSelection) => Promise<RemoteResult<void>>
}

/**
 * Injected face of the composer takeover entry: the dispatch submit plus the
 * task capsule's entry to the task page and the composer's task tag
 * (sessionId binds at inject time), because the takeover renders the dock
 * itself — the `conversation.input.dock` seat rides the hidden official
 * fallback. The takeover also inherits the official bar's
 * Stop duty: the fallback's Stop button hides with it, so `stop` re-homes the
 * main agent's turn cancel (the runtime session face's `cancel()`). The
 * invite share rides along for the fresh-room invite capsule.
 * `modelDirectory` is the official per-session model directory for the room's
 * own main agent (bare messages ARE its turns); undefined on a host without
 * ui-model-selection — the picker simply does not render.
 */
/** One unsent composer attachment (the official conversation service's draft). */
export type RoomDraftAttachment =
  | { readonly kind: 'image'; readonly id: string; readonly file: File; readonly previewUrl: string }
  | { readonly kind: 'file'; readonly id: string; readonly file: File }

/** A file draft's upload state (files upload on pick; images ride the send). */
export type RoomDraftUpload =
  | { readonly status: 'uploading'; readonly loaded: number; readonly total?: number }
  | { readonly status: 'ready' }
  | { readonly status: 'error'; readonly message: string }

/**
 * The official conversation service's draft-attachment face, re-used so the
 * room's attachments pick, upload, and serialize exactly like the official
 * composer's. Absent on a host without it: the composer offers no attachments.
 */
export interface RoomAttachmentsFace {
  /** Register picked/pasted/dropped files as drafts of this session (files start uploading). */
  readonly create: (sessionId: SessionId, files: readonly File[]) => readonly RoomDraftAttachment[]
  readonly resolve: (ids: readonly string[]) => readonly RoomDraftAttachment[]
  readonly release: (id: string) => void
  readonly retry: (sessionId: SessionId, id: string) => void
  readonly uploads: { subscribe(listener: () => void): () => void; getSnapshot(): Readonly<Record<string, RoomDraftUpload>> }
  /** The wire form postMessage takes (images encoded, files as their upload receipts). */
  readonly serialize: (ids: readonly string[]) => Promise<readonly import('../types.ts').RoomAttachmentInput[]>
}

/** Localized preset names shared by the member-facing surfaces. */
export interface RoomModeNamesInjected {
  readonly modeNames: RoomModeNames
}

export interface RoomComposerInjected extends RoomGoalInjected, RoomInviteInjected, RoomModeNamesInjected {
  readonly consent?: import('./RoomQuestionView.tsx').ConsentFeed
  /** The host's shared busy-Enter preference, absent only in direct component tests. */
  readonly hooks: {
    readonly busyEnter: {
      getSnapshot(): 'queue' | 'steer'
      subscribe(listener: () => void): () => void
    }
  }
  /** The host's optional speech Remote (watched): the composer's voice mode hides without it. */
  readonly voice?: SpeechWatch | undefined
  /**
   * Run one host command on the room's own agent (`/compact` while dsh
   * coordinates): the official command channel, as the official composer
   * would. Resolves null on success, the failure text otherwise. Absent on a
   * host without the commands Remote.
   */
  readonly runCommand?: ((sessionId: SessionId, line: string) => Promise<string | null>) | undefined
  /** Hand the coordinator role to another member (the composer's switch). */
  readonly setCoordinator?: ((memberId: string, expectedRevision: number) => Promise<RoomMutationOutcome>) | undefined
  /** Draft attachments; absent without the official conversation service. */
  readonly attachments?: RoomAttachmentsFace | undefined
  /** Open the task page (at one task); absent without the right sidebar. */
  readonly openTasks?: ((task?: string) => void) | undefined
  /** The composer's task tag store (see task-tag.ts). */
  readonly taskTags?: import('./task-tag.ts').RoomTaskTags | undefined
  /**
   * The banner's two actions on rounds a host restart cut off (Remotes
   * `continueInterrupted` / `stopInterrupted`): `goal` also continues or
   * stops a formal goal the restart paused. Absent: an older host — the
   * banner falls back to sending the continue message.
   */
  readonly restartRounds?: {
    readonly continue: (runIds: readonly string[], goal: boolean) => Promise<RoomMutationOutcome>
    readonly stop: (runIds: readonly string[], goal: boolean) => Promise<RoomMutationOutcome>
  } | undefined
  readonly openPlanSession?: ((sessionId: string) => void) | undefined
  /** Members' background activity (local-agent's read, polled); absent = no 后台 capsule. */
  readonly memberActivity?: import('./MemberActivity.tsx').MemberActivityFace | undefined
  readonly renderMemberInbox?: LocalAgentUi['renderMemberInbox'] | undefined
  /** Pause or resume a member's input queue (the 「队列已暂停 · 继续」 capsule); absent on an older core. */
  readonly controlMemberQueue?: LocalAgentUi['controlMemberQueue'] | undefined
  /** Take back a queued human delivery from its receipt; resolves to an error message, or undefined. */
  readonly withdrawDelivery?: ((dispatchSeq: number, memberId: string) => Promise<string | undefined>) | undefined
  /** Edit, remove, or steer one queued room delivery; resolves to an inline failure or undefined. */
  readonly updateDelivery?: ((dispatchSeq: number, memberId: string, action: import('./RoomQueueStrip.tsx').RoomQueueAction) => Promise<string | undefined>) | undefined
  /** Apply the same actions to the host's native inbox through its public conversation service. */
  readonly updateNativeQueue?: ((itemId: import('@deepseek-ai/dsh-llm/types').MessageId, action: import('./RoomQueueStrip.tsx').RoomQueueAction) => Promise<string | undefined>) | undefined
  readonly renderMemberConfiguration?: LocalAgentUi['renderMemberConfiguration'] | undefined
  /** A CLI member's occupancy ring and the tools registered beside it (the compaction reminder); renders nothing without them. */
  readonly renderMemberTools?: NonNullable<LocalAgentUi['renderMemberTools']> | undefined
  readonly stopMember?: ((name: string, expectedRunId?: string) => void) | undefined
  /**
   * Preview one draft chip through its owning trigger source (the official
   * editor's chip-click gesture; a quote chip opens its full-text card).
   * @returns whether a source accepted. Absent without the input-trigger service.
   */
  readonly openReference?: ((source: string, ref: string) => boolean) | undefined
  /**
   * Other sessions for the @ menu: the host's session-reference candidates
   * (the recent list merged with the query's own lookup), rooms flagged.
   * Absent without the session-reference service.
   */
  readonly listSessions?: ((query: string, signal: AbortSignal) => Promise<readonly import('./at-menu.ts').SessionCandidate[]>) | undefined
  /**
   * Insert the host's session chip for a picked session over a detect-coordinate span.
   * @returns whether the input machine took it (false: the composer falls back to text).
   */
  readonly insertSessionReference?: ((candidate: import('./at-menu.ts').SessionCandidate, span: { readonly start: number; readonly end: number; readonly draftRev: number }) => boolean) | undefined
  /**
   * Dispatch a message into the room and refresh the store on success. EVERY
   * send routes here, bare text included (the host routes bare text to the
   * current coordinator); the composer's useInput/inputActions kit carries
   * the DRAFT only, never the submission — the official machine's busy
   * admission must stay out of the dispatch path (it would serialize what
   * the dispatch engine runs in parallel). `targets` carries the
   * mention-menu picks (explicit addressing wherever the `@name` sits in
   * the sentence); the host unions them with the parsed leading tokens.
   * `task` is the composer's tag (`new` or a task root id): it files the
   * message under that task instead of letting dsh decide. `continues`
   * names the interrupted rounds a 「全部继续」 continues (M9). `delivery`
   * requests queue or best-effort steer; unsupported targets stay queued.
   */
  readonly submit: (sessionId: SessionId, text: string, targets?: readonly string[], task?: string, attachments?: readonly import('../types.ts').RoomAttachmentInput[], continues?: readonly string[], delivery?: 'queue' | 'steer') => Promise<RoomMutationOutcome>
  /** Change the room's settings (the restart banner's 「设置」: 重启后自动继续). */
  readonly setSettings?: ((patch: Partial<RoomSettings>) => Promise<RoomMutationOutcome>) | undefined
  /** Interrupt the room's own main-agent turn (the hidden official bar's Stop). */
  readonly stop: () => void
  /**
   * The official per-session model directory of the room's main agent (the
   * session's root agent). The picker writes the SESSION selection only — an
   * @-addressed member dispatch rides room's own submit remote and is never
   * touched by it. undefined = host without ui-model-selection: no picker.
   */
  readonly modelDirectory?: RoomModelDirectory | undefined
}

/** The composer takeover match: the session is a cached room. */
export interface RoomComposerMatch {
  readonly room: true
}

/** Full props of the 'conversation.composer' chain entry. */
export type RoomComposerProps =
  PropsRuntime<'conversation.composer'>
  & { matched: RoomComposerMatch }
  & InjectFace<RoomComposerInjected>
  & PropsLocale<'room'>

/** Full props of the 'conversation.view' members-tab entry. */
export type MembersViewProps =
  PropsRuntime<'conversation.view'>
  & InjectFace<RoomMembersInjected>
  & PropsLocale<'room'>
  & PropsRenderSlots<'room.members.people'>

/** The invite form's values (sessionId binds at inject time). */
export interface RoomInviteValues {
  readonly machineId?: string
  readonly provider: string
  readonly name: string
  /** Short public role (omitted = none). */
  readonly role?: string
  /** The member's mode: a host agent preset id (omitted = none). */
  readonly preset?: string
  readonly instructions?: string
  /** Member-level working directory (omitted = inherits the room session's cwd). */
  readonly cwd?: string
  readonly firstTask?: string
  /** The delegation's invite-time model (omitted = follow the harness default). */
  readonly model?: string
  /** The delegation's invite-time reasoning effort (omitted = follow the harness default). */
  readonly effort?: string
}

/** The invite outcome: the receipt's pendingFirstTask picks the success copy. */
export type RoomInviteOutcome =
  | { readonly ok: true; readonly pendingFirstTask: boolean }
  | { readonly ok: false; readonly message: string }

/** Injected face of the members tab. */
export interface RoomMembersInjected extends RoomInviteInjected, RoomModeNamesInjected {
  readonly renderMemberConfiguration?: ((childSessionId: string) => ReactNode) | undefined
  /** The edit dialog's member-control face (local-agent); absent on an older core. */
  readonly renderMemberModelPicker?: LocalAgentUi['renderMemberModelPicker'] | undefined
  readonly readMemberSelection?: LocalAgentUi['readMemberSelection'] | undefined
  readonly saveMemberSelection?: LocalAgentUi['saveMemberSelection'] | undefined
  /** The client-side room state store (roster + runs). */
  readonly roomStore: RoomStore
  /** Open a session (the member's child-session trajectory jump). */
  readonly openSession: (sessionId: SessionId) => void
  /** Remove the named member from the roster. */
  readonly setCoordinator?: ((memberId: string, expectedRevision: number) => Promise<RoomMutationOutcome>) | undefined
  readonly removeMember: (member: string) => Promise<RoomRemovalOutcome>
  /** Undo a removal: the member rejoins on its own session. */
  readonly restoreMember: (member: string) => Promise<RoomMutationOutcome>
  /** Open the team page in the right sidebar, optionally revealing one member. Absent without a sidebar. */
  readonly openTeam?: ((member?: string) => void) | undefined
  /** Take an outside session off the member list (its own session is untouched). */
  readonly unlinkSession?: ((target: string) => void) | undefined
  /** Change the room's collaboration settings. */
  readonly setSettings: (patch: Partial<RoomSettings>) => Promise<RoomMutationOutcome>
  /**
   * Edit the named member: rename, cwd override (null clears back to
   * inheriting the room cwd), role instructions (null clears them), intended
   * model (null clears it back to the harness default). Only the present
   * fields change.
   */
  readonly updateMember: (member: string, patch: RoomMemberPatch) => Promise<RoomMutationOutcome>
  /**
   * A CLI member's model surface (the localAgentGateway `memberModel` read,
   * duck-typed): null = no broker (no model hint, pre-broker behavior),
   * undefined = gateway absent or RPC failure. Absent = no model hints at all.
   */
  readonly memberModel?: ((childSessionId: string) => Promise<LocalAgentModelInfo | null | undefined>) | undefined
  /**
   * Switch (undefined = clear the override → follow settings) a live member's
   * session-level model (the localAgentGateway `setMemberModel` write): the
   * edit dialog's immediate-effect half; its structured refusal (a round in
   * flight) rides the dialog's error line. undefined = RPC failure (the
   * journaled persist still proceeds).
   */
  readonly setMemberModel?: ((childSessionId: string, model?: string) => Promise<LocalAgentPromptResult | undefined>) | undefined
  /**
   * What a CLI member's current process holds of its mode's tools (the
   * localAgentGateway `memberTools` read, duck-typed): null = no mode,
   * undefined = gateway absent or RPC failure. Absent = no 模式工具 line.
   */
  readonly memberTools?: ((childSessionId: string) => Promise<LocalAgentMemberToolsStatus | null | undefined>) | undefined
  /** Members' background activity (local-agent's read, polled): the members page's read-only line. Absent = no line. */
  readonly memberActivity?: import('./MemberActivity.tsx').MemberActivityFace | undefined
  /**
   * Reload a member's process so it lists its mode tools again (the
   * localAgentGateway `reloadMemberTools` write). Without
   * `confirmBackgroundTasks` a process running background tasks answers
   * `background-tasks` and is left alone; the line confirms first.
   */
  readonly reloadMemberTools?: ((childSessionId: string, options?: LocalAgentMemberToolsReloadOptions) => Promise<LocalAgentMemberToolsReload | undefined>) | undefined
  /**
   * How many background tasks a CLI member's live process runs right now
   * (local-agent's `memberBackgroundTasks`, read fresh): saving a model change
   * replaces that process, so the edit dialog confirms first. 0 = none or unknown.
   */
  readonly runningBackgroundTasks?: ((childSessionId: string) => Promise<number>) | undefined
  /**
   * What the edit dialog's recovery block needs about a CLI member (the
   * localAgentGateway `memberConfiguration` and `memberInbox` reads,
   * duck-typed): a failed start, rounds a restart interrupted. undefined =
   * gateway absent or RPC failure (no block).
   */
  readonly memberRecovery?: ((childSessionId: string) => Promise<import('./member-recovery-view.ts').MemberRecoveryRead | undefined>) | undefined
  /** 对账并重试: the member-configuration retry (the localAgentGateway `retryMemberConfiguration` write). */
  readonly retryMemberStart?: ((childSessionId: string, revision: number) => Promise<RoomMutationOutcome>) | undefined
  /**
   * The room session's official model directory (the same instance
   * RoomModelPicker renders): the main-agent card's model hint. undefined =
   * host without ui-model-selection.
   */
  readonly modelDirectory?: RoomModelDirectory | undefined
}

/** One member edit (every field optional; null clears the field). */
export interface RoomMemberPatch {
  /** New @-addressing name (unique, no whitespace, no "@"). */
  readonly rename?: string
  /** New role instructions; null clears them. */
  readonly instructions?: string | null
  /** New public role; null clears it. */
  readonly role?: string | null
  /** New cwd override; null clears back to inheriting the room cwd. */
  readonly cwd?: string | null
  /** New intended model; null clears back to the harness default. */
  readonly model?: string | null
  /** New intended reasoning effort; null clears back to the harness default. */
  readonly effort?: string | null
}

/** Injected face of the member-speech chat node. */
export interface RoomSpeechInjected {
  /** The client-side room state store (provider/kind lookup for the identity row). */
  readonly roomStore: RoomStore
  /** Open a session (the speech's child-session jump). */
  readonly openSession: (sessionId: SessionId) => void
  /**
   * Open Context Lens at the member's round (its session + closing message);
   * absent when the composition has no Context Lens.
   */
  readonly openDetail?: ((sessionId: SessionId, messageId: string) => void) | undefined
  /** Open a file path a member named in its text (sidebar file viewer); absent without the sidebar. */
  readonly openPath?: ((sessionId: SessionId, path: string) => void) | undefined
  /** Answer a question asked in this round (an expired one answers late). */
  readonly answerQuestion: RoomQuestionInjected['answerQuestion']
}

/** Full props of the 'room-speech' chat-node renderer. */
export type RoomSpeechViewProps =
  PropsRuntime<'conversation.chat.node', 'room-speech'>
  & InjectFace<RoomSpeechInjected>
  & PropsLocale<'room'>
  & PropsRenderSlots<'room.member.attachment'>

/** Injected face of the member-run chat node. */
export interface RoomRunInjected {
  readonly renderMemberOutput?: LocalAgentUi['renderMemberOutput'] | undefined
  /** Open a file path the member named while it works (sidebar file viewer). */
  readonly openPath?: ((sessionId: SessionId, path: string) => void) | undefined
  /** The client-side room state store (the roster carries the jump target). */
  readonly roomStore: RoomStore
  /** Open a session (the whole-row jump into the member's child session). */
  readonly openSession: (sessionId: SessionId) => void
  /** Cancel the named member's in-flight run through the Remote. */
  readonly cancelMember: (member: string) => Promise<void>
  /** Answer the question the round is waiting on, right in its live card. */
  readonly answerQuestion: RoomQuestionInjected['answerQuestion']
  /** The member's CLI subagents (「正在等子智能体」); absent without local-agent's read. */
  readonly memberSubagents?: SubagentCardsFace | undefined
}

/** Full props of the 'room-run' chat-node renderer. */
export type RoomRunViewProps =
  PropsRuntime<'conversation.chat.node', 'room-run'>
  & InjectFace<RoomRunInjected>
  & PropsLocale<'room'>
  & PropsRenderSlots<'room.run.attachment'>

/** Full props of the 'room-event' chat-node renderer. */
/** Injected face of the boundary line (the mode-tools notice's mode name and 编辑成员). */
export interface RoomEventInjected {
  /** The room's mode display names by preset id; absent = the notice says "mode tools". */
  readonly modeNames?: ((sessionId: SessionId) => Promise<ReadonlyMap<string, string>>) | undefined
  /** The members face the notice's 「编辑成员」 opens the edit dialog with; absent = no link. */
  readonly members?: RoomMembersInjected | undefined
}

export type RoomEventViewProps =
  PropsRuntime<'conversation.chat.node', 'room-event'>
  & InjectFace<RoomEventInjected>
  & PropsLocale<'room'>

/** Injected face of the relay (member notification) chat node. */
export interface RoomRelayInjected {
  /** The client-side room state store (member colors come from the roster order). */
  readonly roomStore: RoomStore
  /** Confirm a pending relay (dispatches the notification to the recipient). */
  readonly confirmRelay: (relayId: string) => Promise<void>
  /** Dismiss a pending relay (the notification never reaches anyone). */
  readonly dismissRelay: (relayId: string) => Promise<void>
}

/** Full props of the 'room-relay' chat-node renderer. */
export type RoomRelayViewProps =
  PropsRuntime<'conversation.chat.node', 'room-relay'>
  & InjectFace<RoomRelayInjected>
  & PropsLocale<'room'>

/** Injected face of a member's tool approval line. */
export interface RoomApprovalInjected {
  /** Answer the approval (allow once / reject); resolves with an error message when it already ended. */
  readonly answerApproval: (approvalId: string, outcome: 'allowed-once' | 'rejected') => Promise<string | undefined>
}

/** Injected face of a room decision row. */
export interface RoomDecisionInjected {
  /** Open Context Lens at this decision's model request; absent without Context Lens. */
  readonly openDecision?: ((decisionId: string) => void) | undefined
}

/** Full props of the 'room-decision' chat-node renderer. */
export type RoomDecisionViewProps =
  PropsRuntime<'conversation.chat.node', 'room-decision'>
  & InjectFace<RoomDecisionInjected>
  & PropsLocale<'room'>

/** Injected face of a member's question card. */
export interface RoomQuestionInjected {
  /** Submit the answers; resolves with an error message when the card already ended. */
  readonly answerQuestion: (questionId: string, answers: readonly RoomQuestionAnswer[]) => Promise<string | undefined>
  /**
   * A question asked in a member's round renders as that round's card up to
   * the question (room-timeline-order E1): these read the round and its live
   * output. Absent (a bare question face) = the plain question card.
   */
  readonly segment?: {
    readonly roomStore: RoomStore
    readonly renderMemberOutput?: LocalAgentUi['renderMemberOutput'] | undefined
    readonly openSession: (sessionId: SessionId) => void
    readonly openPath?: ((sessionId: SessionId, path: string) => void) | undefined
    readonly cancelMember: (member: string) => Promise<void>
  } | undefined
}

/** Full props of the 'room-question' chat-node renderer. */
export type RoomQuestionViewProps =
  PropsRuntime<'conversation.chat.node', 'room-question'>
  & InjectFace<RoomQuestionInjected>
  & PropsLocale<'room'>

/** Injected face of the help rows (the asking room's thread row, the helper's request card). */
export interface RoomHelpInjected {
  /** Open another session (the helper's, or the asking room). */
  readonly openSession: (sessionId: SessionId) => void
  /** Keep an outside session on the member list (the third ask's hint). */
  readonly linkSession?: ((target: string, title: string) => void) | undefined
  /** Dismiss that hint for good. */
  readonly dismissNudge?: ((target: string) => void) | undefined
  /** The client-side room state store (the reminder setting). */
  readonly roomStore?: RoomStore | undefined
}

/** Full props of the 'room-help' chat-node renderer. */
export type RoomHelpViewProps =
  PropsRuntime<'conversation.chat.node', 'room-help'>
  & InjectFace<RoomHelpInjected>
  & PropsLocale<'room'>

/** Full props of the 'room-help-reply' chat-node renderer. */
export type RoomHelpReplyViewProps =
  PropsRuntime<'conversation.chat.node', 'room-help-reply'>
  & InjectFace<RoomHelpInjected>
  & PropsLocale<'room'>

/** Full props of the 'room-help-request' chat-node renderer. */
export type RoomHelpRequestViewProps =
  PropsRuntime<'conversation.chat.node', 'room-help-request'>
  & InjectFace<RoomHelpInjected>
  & PropsLocale<'room'>

/** Full props of the 'room-approval' chat-node renderer. */
export type RoomApprovalViewProps =
  PropsRuntime<'conversation.chat.node', 'room-approval'>
  & InjectFace<RoomApprovalInjected>
  & PropsLocale<'room'>

/** Injected face of the held-reports line. */
export interface RoomInboxInjected {
  /** Hand the named member its held reports now. */
  readonly releaseReports: (member: string) => Promise<void>
}

/** Injected face of a member-to-member message row. */
export interface RoomDispatchInjected {
  /** The client-side room state store: sender names and delivery state. */
  readonly roomStore: RoomStore
}

/** Full props of the 'room-dispatch' chat-node renderer. */
export type RoomDispatchViewProps =
  PropsRuntime<'conversation.chat.node', 'room-dispatch'>
  & InjectFace<RoomDispatchInjected>
  & PropsLocale<'room'>

/** Injected face of the room's auto-continue row (M9). */
export interface RoomAutoContinueInjected {
  /** The client-side room state store: the current settings. */
  readonly roomStore: RoomStore
  /** Change a room's settings (the row's 「设置」); absent = no link. */
  readonly setSettings?: ((sessionId: SessionId, patch: Partial<RoomSettings>) => Promise<RoomMutationOutcome>) | undefined
}

/** Full props of the 'room-auto-continue' chat-node renderer. */
export type RoomAutoContinueViewProps =
  PropsRuntime<'conversation.chat.node', 'room-auto-continue'>
  & InjectFace<RoomAutoContinueInjected>
  & PropsLocale<'room'>

/** Full props of the 'room-compaction' chat-node renderer. */
export type RoomCompactionViewProps =
  PropsRuntime<'conversation.chat.node', 'room-compaction'>
  & InjectFace<RoomCompactionInjected>
  & PropsLocale<'room'>

/** Injected face of the compaction row: the room state carries the run's core reading. */
export interface RoomCompactionInjected {
  /** The client-side room state store; absent = the row shows its own stored fields only. */
  readonly roomStore?: RoomStore
}

/** Full props of the 'room-inbox' chat-node renderer. */
export type RoomInboxViewProps =
  PropsRuntime<'conversation.chat.node', 'room-inbox'>
  & InjectFace<RoomInboxInjected>
  & PropsLocale<'room'>

/**
 * The modes at work in a room (`ctx.roomModes`): the presets its members run,
 * for the other plugins' sidebar visibility (proposal 2026-10-29-room-desk) —
 * a room whose own mode is 开发 still shows the canvas when a member writes.
 * Consumers probe it with `ctx.get('roomModes')` and keep their own criterion
 * without it.
 */
export interface RoomModesService {
  /**
   * The members' presets of one room session, deduplicated.
   * @returns undefined while the session is not known to be a room on this page.
   */
  presetsOf: (sessionId: string) => readonly string[] | undefined
  /** Called whenever a room's roster may have changed. */
  subscribe: (listener: () => void) => () => void
}

/** A client surface can supply member navigation and open Room's forms. */
export interface RoomMembersUi {
  canInvite: (sessionId: SessionId) => boolean
  invite: (sessionId: SessionId, onClose: () => void) => ReactNode
  subscribe: (listener: () => void) => () => void
  edit: (sessionId: SessionId, member: string, onClose: () => void) => Promise<ReactNode>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The modes at work in a room, provided by @khorsheed/dsh-room's browser half. */
    roomModes: RoomModesService
    roomMembersUi: RoomMembersUi
  }
}

/**
 * What one desk attachment's renderer receives: the room, and one event
 * another plugin wrote into it during a member's run (proposal
 * 2026-10-29-room-desk). `live` is true in the running card — a renderer that
 * follows what it shows (the canvas opening in the sidebar) does so there.
 */
export interface RoomMemberAttachmentOwnerProps {
  readonly sessionId: SessionId
  /** The owner these belong to (the entry key). */
  readonly owner: string
  /** Everything this owner's events say the run did, in order: the owner may fold several writes into one line. */
  readonly attachments: readonly RoomRunAttachment[]
  readonly live: boolean
}

/** A run's attachments grouped by owner, owners in first-appearance order. */
export function attachmentsByOwner(attachments: readonly RoomRunAttachment[]): readonly (readonly [string, readonly RoomRunAttachment[]])[] {
  const groups = new Map<string, RoomRunAttachment[]>()
  for (const attachment of attachments) {
    const group = groups.get(attachment.owner)
    if (group === undefined) groups.set(attachment.owner, [attachment])
    else group.push(attachment)
  }
  return [...groups]
}

/**
 * The seats a member's cards offer other plugins, one per card: a child slot
 * is declared by exactly one registration, so the reply and the running card
 * each declare their own.
 */
export const ROOM_SPEECH_CARD_SLOTS = {
  'room.member.attachment': { kind: 'keyed', scope: 'session' },
} as const
export const ROOM_RUN_CARD_SLOTS = {
  'room.run.attachment': { kind: 'keyed', scope: 'session' },
} as const

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    /** Optional human membership supplied independently of the Agent roster. */
    'room.members.people': { kind: 'list'; scope: 'session'; owner: { sessionId: SessionId } }
    /**
     * The end of a member's card — its running card and its reply — keyed by
     * the owner of what the run put on the room's desk (a `room/desk-opened`
     * event's `owner`, e.g. `@khorsheed/dsh-canvas`): the owning plugin
     * renders its own row there. An owner nobody registered renders nothing.
     */
    'room.member.attachment': { kind: 'keyed'; scope: 'session'; owner: RoomMemberAttachmentOwnerProps }
    /** The same seat at the end of a member's RUNNING card (`live: true`): a plugin registers its row in both. */
    'room.run.attachment': { kind: 'keyed'; scope: 'session'; owner: RoomMemberAttachmentOwnerProps }
  }
}
