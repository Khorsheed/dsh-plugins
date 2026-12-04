/**
 * Room chat-flow projections: the Definitions claiming the room session's
 * `room/*` journal events into chat nodes — `room-speech` (a member's
 * reply), `room-run` (a run's running edge, updated by its terminal edge:
 * done/cancelled hide in place, failed stays as a dim error row), `room-event`
 * (boundary lines: member joined/left), and `room-relay` (the member-to-
 * member notification gate row, folding resolved edges in place). The
 * auto-seated main agent's member-added is bookkeeping, not a boundary
 * event, and is not claimed. Of `room/dispatch`, member-to-member sends are
 * claimed (`room-dispatch`); restart continuations have their own row, including
 * a manual one with no separate user/message. Ordinary human @-messages land
 * as standard `user/message` events (see RoomService.postMessage).
 * @module @khorsheed/dsh-room/client/nodes
 */
import { roomDefinition } from './record-definition.ts'
import type { RoomAsk, RoomDecisionEvent, RoomHelp, RoomQuestionAnswer, RoomQuestionItem, RoomRoundContinues } from '../types.ts'
import { isAppendSurfaceEvent } from '@deepseek-ai/dsh-session/surface'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ChatConversationViewNode } from '@deepseek-ai/dsh-client-ui-chat/client'
import type {
  ConversationNodeContext, ConversationNodeDefinition,
} from '@deepseek-ai/dsh-client-ui-conversation/client'

/** Chat node data of one member speech row. */
export interface RoomSpeechData {
  /** Partial output from a stopped or failed run; never a completed answer. */
  readonly interrupted?: 'cancelled' | 'failed'
  /** The member this reply was also reported to. */
  readonly reportedTo?: string
  /** Seq of the room/speech event. */
  readonly seq: number
  /** Unix epoch ms from the event. */
  readonly time: number
  readonly member: string
  readonly text: string
  /** Questions the round asked, at their offsets in `text` (see RoomSpeechEvent.asks). */
  readonly asks?: readonly { readonly id: string; readonly at: number }[]
  /** The member's child session (jump target), when recorded. */
  readonly childSessionId?: SessionId
  /** Dispatch→settle milliseconds, when measured. */
  readonly durationMs?: number
  /** The run this speech closed: its execution metadata (tokens) is keyed by it. */
  readonly runId?: string
  /** The member's closing message in its own session. */
  readonly messageId?: string
  /** A round the member's CLI opened on its own for a background task's result (the small 「后台任务完成后继续」 line). */
  readonly continues?: RoomRoundContinues
  /** Original speech seq when this row is a presentation-only restore replay. */
  readonly restoredFrom?: number
}

/** Chat node data of one member run row. */
export interface RoomRunData {
  /** Seq the card anchors at: the running edge's event, or its latest move (`room/run-moved`). */
  readonly seq: number
  /** Unix epoch ms from the running edge's event. */
  readonly time: number
  readonly member: string
  readonly startedAt: number
  readonly state: 'running' | 'done' | 'cancelled' | 'failed'
  /** The run id of the edge that opened this card (absent on legacy journals). */
  readonly runId?: string
  /** `compact`: a compaction round (the card reads 「正在压缩」). */
  readonly operation?: 'compact'
  /** A round the member's CLI opened on its own (the card reads 「正在处理后台任务的结果」). */
  readonly continues?: RoomRoundContinues
  /** Settled run milliseconds (terminal edges only). */
  readonly elapsedMs?: number
  /** Why the run failed (failed terminal edges only). */
  readonly error?: string
  /** `restart`: a host restart cut the round off — the card stays, closed, 「被重启打断」. */
  readonly endedBy?: 'restart'
}

/** Chat node data of one boundary line (member join/leave). */
export interface RoomEventData {
  /** Seq of the source event. */
  readonly seq: number
  /** Unix epoch ms from the event. */
  readonly time: number
  readonly sub: 'member-added' | 'member-removed' | 'member-tools' | 'background-lost'
  /** The joining/leaving member (member-tools: the member the line is about). */
  readonly member?: string
  /** The joining member's provider (member-added, cli members). */
  readonly provider?: string
  /** Who invited the joining member (member-added). */
  readonly invitedBy?: 'human' | 'agent'
  /** background-lost: the lost task's description and why it lost contact (M6). */
  readonly lost?: { readonly label: string; readonly because: 'host-restart' | 'process-reclaimed' | 'process-exited' }
  /** member-tools: reloaded at round start, or still unavailable after a reload. */
  readonly tools?: { readonly kind: 'reloaded' | 'unavailable'; readonly preset: string; readonly during: 'round' | 'idle' }
}

/** Chat node data of one member-to-member notification relay row. */
/** Chat node data of a member's tool approval (the 允许 / 拒绝 line). */
export interface RoomApprovalData {
  readonly seq: number
  readonly time: number
  readonly approvalId: string
  readonly member: string
  readonly tool: string
  readonly reason?: string
  readonly state: 'pending' | 'allowed-once' | 'rejected' | 'cancelled'
}

/** Chat node data of one decision the room made on its own (a timeline row). */
export interface RoomDecisionData {
  readonly seq: number
  readonly time: number
  readonly decision: RoomDecisionEvent
}

/** Chat node data of a cross-session help thread, in the asking room. */
export interface RoomHelpData {
  readonly seq: number
  readonly time: number
  readonly help: RoomHelp
}

/**
 * Chat node data of a help thread's answer reaching the asker (the report
 * dispatch that hands it over): where the member picks the work back up.
 */
export interface RoomHelpReplyData {
  readonly seq: number
  readonly time: number
  /** The help thread id. */
  readonly help: string
  /** The member it was handed to. */
  readonly member: string
}

/** Chat node data of a help request (or a follow-up on it), in the helper's own session. */
export interface RoomHelpRequestData {
  readonly remote?: boolean
  readonly seq: number
  readonly time: number
  readonly help: string
  /** The asking room's session and title. */
  readonly room: string
  readonly roomTitle: string
  /** The asking member. */
  readonly from: string
  readonly op: 'request' | 'message'
  /** The asker's own words. */
  readonly text: string
  /** Another room asked this room: the member it went to, and whether the paused room holds it. */
  readonly member?: string
  readonly held?: boolean
}

/** Chat node data of a member's question card (pick-to-answer). */
export interface RoomQuestionData {
  readonly seq: number
  readonly time: number
  readonly questionId: string
  readonly member: string
  readonly questions: readonly RoomQuestionItem[]
  readonly state: 'pending' | 'answered' | 'cancelled'
  readonly answers?: readonly RoomQuestionAnswer[]
  /** A consent gate: never answerable once it expired. */
  readonly consent?: true
  /** Answered after it expired (the answers went to the member as a message). */
  readonly late?: true
  /** The asker's round: the question renders inside that round (its card, then its reply), not as a row of its own. */
  readonly runId?: string
}

/**
 * The card data of a question from the room's ask log, for the inline
 * renderings (a round's live card and its reply).
 * @param ask - the logged question.
 * @returns the card data.
 */
export function askCardData(ask: RoomAsk): RoomQuestionData {
  return {
    seq: 0, time: ask.time, questionId: ask.id, member: ask.member, questions: ask.questions, state: ask.state,
    ...ask.answers === undefined ? {} : { answers: ask.answers },
    ...ask.consent === true ? { consent: true as const } : {},
    ...ask.late === true ? { late: true as const } : {},
    ...ask.runId === undefined ? {} : { runId: ask.runId },
  }
}

export interface RoomRelayData {
  /** Seq of the relay's latest journal event. */
  readonly seq: number
  /** Unix epoch ms from the relay event. */
  readonly time: number
  /** The relay id (confirm/dismiss key). */
  readonly relayId: string
  readonly from: string
  readonly to: string
  readonly content: string
  readonly state: 'pending' | 'confirmed' | 'dismissed' | 'sent'
  /** Why the message waits (absent on legacy relays). */
  readonly reason?: 'confirm' | 'hop-limit' | 'paused'
}

/** Chat node data of one message a member (or an external coordinator) sent another member. */
export interface RoomDispatchData {
  readonly seq: number
  readonly time: number
  /** The sender's member id (its name resolves through the roster, renames included). */
  readonly from: string
  readonly targets: readonly string[]
  readonly kind: 'task' | 'notify'
  readonly text: string
}

/** A restart continuation's own chat row; manual marks the direct-dispatch form without a user bubble. */
export interface RoomAutoContinueData {
  readonly seq: number
  readonly time: number
  /** The members it continued. */
  readonly targets: readonly string[]
  /** The continue message, as each member got it. */
  readonly text: string
  /** The human pressed 「全部继续」: this dispatch is its visible message, not an automatic action. */
  readonly manual?: true
}

/** Chat node data of one member compaction (the room's copy of its compaction event). */
export interface RoomCompactionData {
  readonly seq: number
  readonly time: number
  readonly member: string
  /** The compaction run: its core fact (sizes, spend) is read through the run's reading (batch 5 S6). */
  readonly runId?: string
  readonly outcome: 'completed' | 'failed' | 'cancelled'
  /** Legacy copies (rows from before batch 5 S6). */
  readonly beforeTokens?: number
  readonly afterTokens?: number
  readonly usage?: { readonly inputTokens: number; readonly outputTokens: number; readonly cacheReadTokens?: number; readonly cacheWriteTokens?: number }
  readonly summary?: string
  readonly error?: string
  /** The member does not report compaction data (no record this round). */
  readonly unreported?: true
}

/** Chat node data of the held-reports line for one member. */
export interface RoomInboxData {
  /** Seq of the latest hold (the line sits there). */
  readonly seq: number
  readonly time: number
  readonly member: string
  /** Held dispatch seqs not yet released. */
  readonly held: readonly number[]
  /** The model's yes-probability on the latest hold, when it answered. */
  readonly probability?: number
}

declare module '@deepseek-ai/dsh-client-ui-chat/client' {
  interface ChatNodeDataMap {
    /** room: a member's reply (identity row + unframed markdown + actions). */
    'room-speech': RoomSpeechData
    /** room: a member run's live row (running; failed stays dim). */
    'room-run': RoomRunData
    /** room: a boundary line (join/leave). */
    'room-event': RoomEventData
    /** room: a member-to-member notification relay (gate row). */
    'room-relay': RoomRelayData
    /** room: a member's mode tool waiting for the human's approval. */
    'room-approval': RoomApprovalData
    /** room: a decision the room made on its own (rule or decision model). */
    'room-decision': RoomDecisionData
    /** room: a member's questions for the human (pick-to-answer card). */
    'room-question': RoomQuestionData
    /** room: a help thread this room opened with another session. */
    'room-help': RoomHelpData
    /** room: a help thread's answer handed back to the asking member. */
    'room-help-reply': RoomHelpReplyData
    /** room: a help request another session's room sent this session. */
    'room-help-request': RoomHelpRequestData
    /** room: reports the gate holds in a member's inbox. */
    'room-inbox': RoomInboxData
    /** room: a message one member sent another (派活 / 告知). */
    'room-dispatch': RoomDispatchData
    /** room: the room continued members a restart interrupted (重启后自动继续). */
    'room-auto-continue': RoomAutoContinueData
    /** room: a member compacted its context. */
    'room-compaction': RoomCompactionData
  }
}

/** The shared final-node materialization (single shape across the three kinds). */
function viewNode<State extends { readonly seq: number }>(
  context: ConversationNodeContext<State>,
  kind: string,
  visibility: 'visible' | 'hidden' = 'visible',
): ChatConversationViewNode | null {
  if (context.state === undefined) return null
  return {
    key: context.key,
    kind,
    id: context.id,
    target: 'chat',
    anchorSeq: context.state.seq,
    location: context.start?.location ?? { kind: 'unresolved' },
    visibility,
    data: context.state,
  } as ChatConversationViewNode
}

/**
 * The member-speech Definition: one single-event Context per room/speech
 * event (a CLI member's reply mirrored onto the blackboard).
 */
export const roomSpeechDefinition: ConversationNodeDefinition<RoomSpeechData> = roomDefinition({
  kind: 'room-speech',
  target: 'chat',
  match: event => event.type === 'room/speech'
    ? { id: String(event.seq), role: 'start' }
    : null,
  start: (_context, match) => {
    const event = match.event
    if (event.type !== 'room/speech') throw new Error('room-speech start requires a room/speech event')
    return {
      seq: event.seq,
      time: event.time,
      member: event.data.member,
      text: event.data.text,
      ...event.data.asks === undefined ? {} : { asks: event.data.asks },
      ...event.data.interrupted === undefined ? {} : { interrupted: event.data.interrupted },
      ...event.data.reportedTo === undefined ? {} : { reportedTo: event.data.reportedTo },
      ...event.data.childSessionId === undefined ? {} : { childSessionId: event.data.childSessionId },
      ...event.data.durationMs === undefined ? {} : { durationMs: event.data.durationMs },
      ...event.data.runId === undefined ? {} : { runId: event.data.runId },
      ...event.data.messageId === undefined ? {} : { messageId: event.data.messageId },
      ...event.data.continues === undefined ? {} : { continues: event.data.continues },
      ...event.data.restoredFrom === undefined ? {} : { restoredFrom: event.data.restoredFrom },
    }
  },
  update: context => context.state,
  buildViewNode: context => viewNode(context, 'room-speech'),
})

/**
 * The member-run Definition: one Context per run (matched on
 * member+startedAt), started by the running edge and updated by its terminal
 * edge. A `room/run-moved` edge re-anchors a running card (its seq, which the
 * view orders by) below a reply or human message that landed after it. A running run renders the live row; a failed run stays as a dim
 * error row; a round a restart cut off (`endedBy: 'restart'`) stays as its
 * closed card; done/cancelled hide the row IN PLACE — the assembler's live
 * incremental flush forbids withdrawing a materialized node with null (the
 * withdrawal contract is the same key with `visibility: 'hidden'`; a null
 * there throws and freezes the session's whole chat pipeline), while the
 * speech row or the cancel's own affordances carry the outcome.
 */
export const roomRunDefinition: ConversationNodeDefinition<RoomRunData> = roomDefinition({
  kind: 'room-run',
  target: 'chat',
  match: event => event.type === 'room/run-state'
    ? {
      id: `${event.data.member}:${event.data.startedAt}`,
      role: event.data.state === 'running' ? 'start' : 'update',
    }
    : event.type === 'room/run-moved'
      ? { id: `${event.data.member}:${event.data.startedAt}`, role: 'update' }
      : null,
  start: (_context, match) => {
    const event = match.event
    if (event.type !== 'room/run-state') throw new Error('room-run start requires a room/run-state event')
    return {
      seq: event.seq,
      time: event.time,
      member: event.data.member,
      startedAt: event.data.startedAt,
      state: event.data.state,
      ...event.data.runId === undefined ? {} : { runId: event.data.runId },
      ...event.data.operation === undefined ? {} : { operation: event.data.operation },
      ...event.data.continues === undefined ? {} : { continues: event.data.continues },
    }
  },
  update: (context, match) => {
    const event = match.event
    // A move re-anchors a running card below what landed after it (the view orders by seq).
    if (event.type === 'room/run-moved') return context.state.state === 'running' ? { ...context.state, seq: event.seq } : context.state
    if (event.type !== 'room/run-state') return context.state
    const { error: _error, elapsedMs: _elapsed, endedBy: _endedBy, ...previous } = context.state
    return {
      ...previous,
      state: event.data.state,
      ...event.data.elapsedMs === undefined ? {} : { elapsedMs: event.data.elapsedMs },
      ...event.data.error === undefined ? {} : { error: event.data.error },
      ...event.data.endedBy === undefined ? {} : { endedBy: event.data.endedBy },
    }
  },
  // A round a restart cut off keeps its (closed) card: the one place it says so.
  buildViewNode: context => viewNode(context, 'room-run',
    context.state !== undefined && (context.state.state === 'done' || (context.state.state === 'cancelled' && context.state.endedBy !== 'restart'))
      ? 'hidden'
      : 'visible'),
})

/**
 * The boundary Definition: one single-event Context per member-added (cli
 * members only — the auto-seated main agent is skipped), member-removed or
 * member-tools (a member's mode tools reloaded or still missing) event. The human's `room/dispatch` stays unclaimed: the @-message renders
 * through the official user node (it is also appended as `user/message`).
 */
export const roomEventDefinition: ConversationNodeDefinition<RoomEventData> = roomDefinition({
  kind: 'room-event',
  target: 'chat',
  match: (event) => {
    switch (event.type) {
      case 'room/member-added':
        return event.data.kind === 'main-agent' ? null : { id: String(event.seq), role: 'start' as const }
      case 'room/member-removed':
      case 'room/member-tools':
      case 'room/background-task':
        return { id: String(event.seq), role: 'start' as const }
      default:
        return null
    }
  },
  start: (_context, match) => {
    const event = match.event
    switch (event.type) {
      case 'room/member-added':
        return {
          seq: event.seq,
          time: event.time,
          sub: 'member-added',
          member: event.data.name,
          invitedBy: event.data.invitedBy,
          ...event.data.provider === undefined ? {} : { provider: event.data.provider },
        }
      case 'room/member-removed':
        return { seq: event.seq, time: event.time, sub: 'member-removed', member: event.data.name }
      case 'room/member-tools':
        return {
          seq: event.seq,
          time: event.time,
          sub: 'member-tools',
          member: event.data.member,
          tools: { kind: event.data.kind, preset: event.data.preset, during: event.data.during },
        }
      case 'room/background-task':
        return { seq: event.seq, time: event.time, sub: 'background-lost', member: event.data.member, lost: { label: event.data.label, because: event.data.because } }
      default:
        throw new Error('room-event start requires a room boundary event')
    }
  },
  update: context => context.state,
  buildViewNode: context => viewNode(context, 'room-event'),
})

/** A room decision: one single-event Context per `room/decision`. */
export const roomDecisionDefinition: ConversationNodeDefinition<RoomDecisionData> = roomDefinition({
  kind: 'room-decision',
  target: 'chat',
  match: event => event.type === 'room/decision' ? { id: event.data.id, role: 'start' } : null,
  start: (_context, match) => {
    const event = match.event
    if (event.type !== 'room/decision') throw new Error('room-decision start requires a room/decision event')
    return { seq: event.seq, time: event.time, decision: event.data }
  },
  update: context => context.state,
  buildViewNode: context => viewNode(context, 'room-decision'),
})

/**
 * A member's tool approval: one Context per approval, started by
 * `room/approval` and settled in place by `room/approval-resolved`.
 */
export const roomApprovalDefinition: ConversationNodeDefinition<RoomApprovalData> = roomDefinition({
  kind: 'room-approval',
  target: 'chat',
  match: (event) => {
    switch (event.type) {
      case 'room/approval':
        return { id: event.data.id, role: 'start' as const }
      case 'room/approval-resolved':
        return { id: event.data.id, role: 'update' as const }
      default:
        return null
    }
  },
  start: (_context, match) => {
    const event = match.event
    if (event.type !== 'room/approval') throw new Error('room-approval start requires a room/approval event')
    return {
      seq: event.seq, time: event.time, approvalId: event.data.id, member: event.data.member, tool: event.data.tool,
      ...event.data.reason === undefined ? {} : { reason: event.data.reason },
      state: 'pending',
    }
  },
  update: (context, match) => {
    const event = match.event
    if (event.type !== 'room/approval-resolved') return context.state
    return { ...context.state, state: event.data.outcome }
  },
  buildViewNode: context => viewNode(context, 'room-approval'),
})

/**
 * A member's question card: one Context per card, started by `room/question`
 * and settled in place (with the answers) by `room/question-resolved`.
 */
export const roomQuestionDefinition: ConversationNodeDefinition<RoomQuestionData> = roomDefinition({
  kind: 'room-question',
  target: 'chat',
  match: (event) => {
    switch (event.type) {
      case 'room/question':
        return { id: event.data.id, role: 'start' as const }
      case 'room/question-resolved':
        return { id: event.data.id, role: 'update' as const }
      default:
        return null
    }
  },
  start: (_context, match) => {
    const event = match.event
    if (event.type !== 'room/question') throw new Error('room-question start requires a room/question event')
    return { seq: event.seq, time: event.time, questionId: event.data.id, member: event.data.member, questions: event.data.questions, state: 'pending', ...event.data.consent === true ? { consent: true as const } : {}, ...event.data.runId === undefined ? {} : { runId: event.data.runId } }
  },
  update: (context, match) => {
    const event = match.event
    if (event.type !== 'room/question-resolved') return context.state
    return { ...context.state, state: event.data.outcome, ...event.data.answers === undefined ? {} : { answers: event.data.answers }, ...event.data.late === true ? { late: true as const } : {} }
  },
  // A question placed in a round is that round's card up to the question
  // (RoomSegmentView, E1); it renders nothing when the landed reply carries
  // its questions itself (an offset not found).
  buildViewNode: context => viewNode(context, 'room-question'),
})

/**
 * The relay Definition: one Context per relay (matched on the relay id),
 * started by the `room/relay` event (pending) and updated by each
 * `room/relay-resolved` edge — the gate row's state folds in place.
 */
export const roomRelayDefinition: ConversationNodeDefinition<RoomRelayData> = roomDefinition({
  kind: 'room-relay',
  target: 'chat',
  match: (event) => {
    switch (event.type) {
      case 'room/relay':
        return { id: event.data.id, role: 'start' as const }
      case 'room/relay-resolved':
        return { id: event.data.id, role: 'update' as const }
      default:
        return null
    }
  },
  start: (_context, match) => {
    const event = match.event
    if (event.type !== 'room/relay') throw new Error('room-relay start requires a room/relay event')
    return {
      seq: event.seq,
      time: event.time,
      relayId: event.data.id,
      from: event.data.from,
      to: event.data.to,
      content: event.data.content,
      ...event.data.reason === undefined ? {} : { reason: event.data.reason },
      state: 'pending',
    }
  },
  update: (context, match) => {
    const event = match.event
    if (event.type !== 'room/relay-resolved') return context.state
    return { ...context.state, seq: event.seq, state: event.data.state }
  },
  buildViewNode: context => viewNode(context, 'room-relay'),
})

/**
 * The member-to-member message row: one single-event Context per
 * `room/dispatch` a member or an external coordinator sent
 * (`↪ 游戏策划大师 派活给 人物建模师：…`), so the room reads who asked whom
 * for what. Not claimed: the human's own messages (official user node),
 * reports (the reply's 「已汇报给」 line and the gate row carry them), help
 * and legacy relays (their own rows), and the native main agent's sends —
 * its tool call already sits in the chat. The main agent joins with no id
 * and is addressed by its `legacy:<seq>` join identity, which is how its
 * sends are told apart. Delivery state (排队中…) is read from the room
 * state at render time, so no update edge is claimed.
 */
export const roomDispatchDefinition: ConversationNodeDefinition<RoomDispatchData> = roomDefinition({
  kind: 'room-dispatch',
  target: 'chat',
  match: (event) => {
    if (event.type !== 'room/dispatch') return null
    const { origin, from } = event.data
    if (origin !== 'coordinator' && origin !== 'member') return null
    if (from === undefined || from.startsWith('legacy:')) return null
    return { id: String(event.seq), role: 'start' as const }
  },
  start: (_context, match) => {
    const event = match.event
    if (event.type !== 'room/dispatch' || event.data.from === undefined) throw new Error('room-dispatch start requires a member room/dispatch event')
    return {
      seq: event.seq, time: event.time, from: event.data.from, targets: event.data.targets,
      kind: event.data.kind ?? 'task', text: event.data.text,
    }
  },
  update: context => context.state,
  buildViewNode: context => viewNode(context, 'room-dispatch'),
})

/**
 * The room's automatic continuation and a manual continuation that was
 * journaled directly, without a user/message (the restart-recovery path).
 * Ordinary human messages keep their official bubble. The established kind
 * and engine-owned key cover both forms; `manual` distinguishes the label.
 */
export const roomAutoContinueDefinition: ConversationNodeDefinition<RoomAutoContinueData> = roomDefinition({
  kind: 'room-auto-continue',
  target: 'chat',
  match: event => event.type === 'room/dispatch' && event.data.origin === 'human'
    && (event.data.via === 'auto-continue' || (event.data.messageId === undefined && event.data.continues !== undefined))
    ? { id: String(event.seq), role: 'start' } : null,
  start: (_context, match) => {
    const event = match.event
    if (event.type !== 'room/dispatch') throw new Error('room-auto-continue start requires a room/dispatch event')
    return { seq: event.seq, time: event.time, targets: event.data.targets, text: event.data.text,
      ...event.data.via === undefined ? { manual: true as const } : {} }
  },
  update: context => context.state,
  buildViewNode: context => viewNode(context, 'room-auto-continue'),
})

/** One row per member compaction (`room/member-compacted`). */
export const roomCompactionDefinition: ConversationNodeDefinition<RoomCompactionData> = roomDefinition({
  kind: 'room-compaction',
  target: 'chat',
  match: event => event.type === 'room/member-compacted' ? { id: String(event.seq), role: 'start' } : null,
  start: (_context, match) => {
    const event = match.event
    if (event.type !== 'room/member-compacted') throw new Error('room-compaction start requires a room/member-compacted event')
    const data = event.data
    return {
      seq: event.seq, time: event.time, member: data.member, outcome: data.outcome,
      ...data.runId === undefined ? {} : { runId: data.runId },
      ...data.beforeTokens === undefined ? {} : { beforeTokens: data.beforeTokens },
      ...data.afterTokens === undefined ? {} : { afterTokens: data.afterTokens },
      ...data.usage === undefined ? {} : { usage: data.usage },
      ...data.summary === undefined ? {} : { summary: data.summary },
      ...data.error === undefined ? {} : { error: data.error },
      ...data.unreported === true ? { unreported: true as const } : {},
    }
  },
  update: context => context.state,
  buildViewNode: context => viewNode(context, 'room-compaction'),
})

/**
 * The held-reports line: one Context per member (its gate verdicts), visible
 * while the gate holds reports for it — 「📥 dsh 的收件箱里有 2 条回报，先攒着」
 * with a 现在交给 button — and hidden once they are released. It moves to the
 * latest hold, so it always sits after the reply that was held.
 */
export const roomInboxDefinition: ConversationNodeDefinition<RoomInboxData> = roomDefinition({
  kind: 'room-inbox',
  target: 'chat',
  match: (event) => {
    if (event.type !== 'room/report-gate' || event.data.verdict === 'deliver') return null
    return { id: event.data.memberId, role: event.data.verdict === 'hold' ? 'start' as const : 'update' as const }
  },
  start: (context, match) => {
    const event = match.event
    if (event.type !== 'room/report-gate') throw new Error('room-inbox requires a room/report-gate event')
    const previous = context.state?.held ?? []
    return {
      seq: event.seq, time: event.time, member: event.data.member,
      held: [...previous.filter(seq => seq !== event.data.dispatchSeq), event.data.dispatchSeq],
      ...event.data.probability === undefined ? {} : { probability: event.data.probability },
    }
  },
  update: (context, match) => {
    const event = match.event
    if (event.type !== 'room/report-gate' || context.state === undefined) return context.state
    if (event.data.verdict === 'hold') {
      return { ...context.state, seq: event.seq, time: event.time, held: [...context.state.held.filter(seq => seq !== event.data.dispatchSeq), event.data.dispatchSeq],
        ...event.data.probability === undefined ? {} : { probability: event.data.probability } }
    }
    return { ...context.state, held: context.state.held.filter(seq => seq !== event.data.dispatchSeq) }
  },
  buildViewNode: context => viewNode(context, 'room-inbox', context.state !== undefined && context.state.held.length > 0 ? 'visible' : 'hidden'),
})

/**
 * A help thread in the asking room: one Context per thread, started by
 * `room/help` and folded in place by its `room/help-message` and
 * `room/help-state` events (one row whose state and messages update).
 */
export const roomHelpDefinition: ConversationNodeDefinition<RoomHelpData> = roomDefinition({
  kind: 'room-help',
  target: 'chat',
  match: (event) => {
    switch (event.type) {
      case 'room/help':
        return { id: event.data.id, role: 'start' as const }
      case 'room/help-message':
      case 'room/help-state':
        return { id: event.data.help, role: 'update' as const }
      default:
        return null
    }
  },
  start: (_context, match) => {
    const event = match.event
    if (event.type !== 'room/help') throw new Error('room-help start requires a room/help event')
    return { seq: event.seq, time: event.time, help: { ...event.data, state: 'queued', since: event.time, messages: [], time: event.time } }
  },
  update: (context, match) => {
    const event = match.event
    const help = context.state.help
    if (event.type === 'room/help-message') {
      return { ...context.state, help: { ...help, messages: [...help.messages, { ...event.data, time: event.time }] } }
    }
    if (event.type === 'room/help-state') {
      const { error: _previous, ...rest } = help
      return { ...context.state, help: { ...rest, state: event.data.state, since: help.state === event.data.state ? help.since : event.time, ...event.data.error === undefined ? {} : { error: event.data.error } } }
    }
    return context.state
  },
  buildViewNode: context => viewNode(context, 'room-help'),
})

/** A message source's help fields, when it is a room help source. */
function helpSourceOf(source: unknown): Omit<RoomHelpRequestData, 'seq' | 'time'> | undefined {
  const value = source as Record<string, unknown> | null
  if (value?.kind !== 'room-help' || typeof value.help !== 'string' || typeof value.room !== 'string') return undefined
  const text = (key: string): string => typeof value[key] === 'string' ? value[key] : ''
  return { help: value.help, room: value.room, roomTitle: text('roomTitle'), from: text('from'), op: value.op === 'message' ? 'message' : 'request', text: text('text') }
}

/**
 * A help request in the helper's session: the `user/message` the room queued
 * there (its `room-help` source) renders as a card naming the asking room
 * instead of a plain injected-context row.
 */
export const roomHelpRequestDefinition: ConversationNodeDefinition<RoomHelpRequestData> = roomDefinition({
  kind: 'room-help-request',
  target: 'chat',
  match: (event) => {
    if (event.type !== 'user/message' || !isAppendSurfaceEvent(event) || helpSourceOf(event.data.source) === undefined) return null
    return { id: String(event.seq), role: 'start' }
  },
  start: (_context, match) => {
    const event = match.event
    const source = event.type === 'user/message' ? helpSourceOf(event.data.source) : undefined
    if (source === undefined) throw new Error('room-help-request start requires a room-help message')
    return { seq: event.seq, time: event.time, ...source }
  },
  update: context => context.state,
  buildViewNode: context => viewNode(context, 'room-help-request'),
})

/**
 * The helper's answer reaching the asker: one row per report dispatch that
 * carries a help message back (`reportFor: help:<id>`), at the point the
 * member resumes — so the thread's 「已回信」 up at the request is not the
 * only sign, and the member's next reply does not seem to come from nowhere.
 * The message itself is read from the room's help state at render.
 */
export const roomHelpReplyDefinition: ConversationNodeDefinition<RoomHelpReplyData> = roomDefinition({
  kind: 'room-help-reply',
  target: 'chat',
  match: (event) => {
    if (event.type !== 'room/dispatch' || event.data.origin !== 'report' || event.data.reportFor?.startsWith('help:') !== true) return null
    return { id: String(event.seq), role: 'start' as const }
  },
  start: (_context, match) => {
    const event = match.event
    if (event.type !== 'room/dispatch' || event.data.reportFor === undefined) throw new Error('room-help-reply start requires a help report dispatch')
    return { seq: event.seq, time: event.time, help: event.data.reportFor.slice('help:'.length), member: event.data.targets[0] ?? '' }
  },
  update: context => context.state,
  buildViewNode: context => viewNode(context, 'room-help-reply'),
})

/**
 * Another room asked this room for help (`room/help-in`): the same request
 * card, naming the member it went to (and that it waits while this room is
 * paused), with a jump back to the asking room.
 */
export const roomHelpInDefinition: ConversationNodeDefinition<RoomHelpRequestData> = roomDefinition({
  kind: 'room-help-in',
  target: 'chat',
  match: event => event.type === 'room/help-in' ? { id: String(event.seq), role: 'start' } : null,
  start: (_context, match) => {
    const event = match.event
    if (event.type !== 'room/help-in') throw new Error('room-help-in start requires a room/help-in event')
    const data = event.data
    return {
      seq: event.seq, time: event.time, help: data.id, room: data.room, roomTitle: data.roomTitle, from: data.from,
      op: data.op, text: data.text, member: data.member, ...data.remoteRequest ? { remote: true } : {}, ...data.held === true ? { held: true } : {},
    }
  },
  update: context => context.state,
  buildViewNode: context => viewNode(context, 'room-help-request'),
})
