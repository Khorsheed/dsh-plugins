/**
 * Dispatch engine: turns `room/dispatch` journal records and confirmed
 * notification relays into member runs. A CLI member's every round goes
 * through local-agent's single execution entry `run()` (batch 5 S5): room
 * passes the member's stable child session id, the round's cause, task, its
 * delivery id as the idempotency key and its run id, and assembles the prompt
 * only when the core reaches that execution. Since batch 5 S7 the core's
 * per-member ledger is a CLI member's only queue: room submits each delivery
 * at once and keeps no queue of its own for them, and after a restart it
 * resubmits by key and journals what the core says became of each round
 * (core-ledger.ts). The room's own agent keeps the room's in-process queue.
 * Different members run in parallel. Every lifecycle
 * edge lands in the journal (`room/run-state` running → done/cancelled/
 * failed, plus `room/speech` for a CLI member's reply), so a reload replays
 * the exact dispatch history — but speech/dispatch events are UI projection
 * and replay ONLY: no prompt ever consumes the room's running log.
 *
 * The prompt every member receives is uniform: the member's FIRST dispatch
 * opens with one room briefing (identity, public role, private instructions,
 * goal, roster of public roles, the tool-based collaboration contract);
 * every later dispatch carries only what changed since the member's previous
 * one — an instructions edit, one-line room changes ({@link roomChangesSince}),
 * a coordinator handoff — plus the member's confirmed-undelivered
 * notifications and this dispatch's text. The member's own session (resume
 * chain) holds its working memory; room never resends what it has seen, and
 * no member ever receives another member's private instructions.
 * @module @khorsheed/dsh-room/dispatch
 */
import { appendRoomEvent } from './append.ts'
import { roomEventOf, roomEvents as readRoomEvents } from './records.ts'
import { replayDeliveries } from './deliveries.ts'
import { BATCH_CARRIED_TEXT, DUPLICATE_RELEASE_TEXT, WITHDRAWN_TEXT } from './delivery-notes.ts'
import { releasePreview } from './release-preview.ts'
import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { SessionId, type Session } from '@deepseek-ai/dsh-session'
import type { SessionEvent } from '@deepseek-ai/dsh-session/types'
// Type-only: pulls the `agents` registry merge onto Context.
import { createUserMessage, type ContentBlock, type ContextFormed, type MessageSource } from '@deepseek-ai/dsh-llm'
import { probeLocalAgent, runOutputText, type LocalAgentFacade } from './adapter.ts'
import { COMPACT_COMMAND, coordinatorMember, memberId, previousCursor, replay } from './journal.ts'
import { envelopeLine, messageId, sendOrHold } from './messaging.ts'
import { gateState, judgeReport, outstandingFor, type GateVerdict } from './report-gate.ts'
import { decisionRecord } from './decisions.ts'
import { judgeQueueBatch, queueBatchPrompt, queueBatchSelection, type QueueBatchSelection } from './queue-batch.ts'
import { CoreLedgers, coreInterrupted, isCoreOutcome, type CoreRow } from './core-ledger.ts'
import { deliveryEnding, interruptedByRestart, MEMBER_WAITING_TEXT, OBSOLETE_RESTART_REPORT_TEXT, obsoleteRestartReport, RESTART_INTERRUPTED_TEXT } from './restart-interrupted.ts'
import { interruptedRounds } from './restart-continue.ts'
import { inspectCold } from './agent-setup.ts'
import type { LocalAgentCompactionEvent, LocalAgentExecutionAdmitted, LocalAgentExecutionCause, LocalAgentExecutionHandle, LocalAgentRunProgress, LocalAgentTaskRef } from '@khorsheed/dsh-local-agent/types'
import type { RoomDelivery, RoomHeldDispatch, RoomMember, RoomMemberRun, RoomRelay, RoomState, RoomUpdateDeliveryRequest } from './types.ts'

/**
 * The room producer's durable identity in its two historical forms: the
 * released V3 wrapper's `plugin` value (`@khorsheed/dsh-room` — the official
 * V3→V4 migration rewrites it to `kind: 'plugin:@khorsheed/dsh-room'`), and
 * the current producer-owned kind (`room`). {@link isRoomSource} accepts the
 * migrated and current forms; new writes always carry the producer kind.
 */
export const ROOM_PLUGIN = '@khorsheed/dsh-room'

/** The producer-owned source kind identifying every room-dispatch followup. */
export const ROOM_KIND = 'room'

declare module '@deepseek-ai/dsh-llm/types' {
  interface MessageSourceMap {
    /** room producer: the main-agent member turn's followup prompt. */
    room: { kind: 'room' } & ContextFormed
  }
}

/** The producer-owned source of a room main-agent followup. */
export function roomSource(): MessageSource {
  return Object.freeze({ kind: ROOM_KIND })
}

/**
 * A run-state edge's child-session identity: the main agent runs on the room
 * itself, external members on their child session. Optional — a fresh CLI
 * member's early running edge predates the child handle's publication (the
 * terminal edge and the journal backfill cover it).
 */
/**
 * Keep the running members' cards at the bottom of the room's conversation:
 * after a reply or a human message lands, each member still working gets a
 * `room/run-moved` edge — its card re-anchors below what just landed (a
 * typing-indicator seat), so a member that started first but is still going
 * never reads as if it answered before the later replies. Several running
 * members keep their start order.
 * @param room - the room session.
 * @param except - the member whose own reply just landed (its card ends there).
 */
/** How much of a round's text a question keeps to find its place in the reply later. */
export const BEFORE_TAIL = 160

/**
 * The text a member's current round has said so far in its own session: the
 * assistant text since the latest turn start, in order. Each assistant
 * message (one model call) is a segment, and segments are separated by a
 * blank line — the same rule a provider applies when its round output joins
 * the segments a member spoke between tool calls (local-agent-kimi's
 * `textSegmentSeparator`), so a question's recorded tail still finds itself
 * in the final reply when it spans two segments.
 * @param events - the member's child session log.
 * @returns the round's text so far.
 */
export function roundTextSoFar(events: readonly SessionEvent[]): string {
  let start = -1
  for (let index = events.length - 1; index >= 0; index -= 1) {
    if (events[index]!.type === 'turn/start') { start = index; break }
  }
  let text = ''
  for (const event of events.slice(start + 1)) {
    if (event.type !== 'assistant/message') continue
    const content = (event.data as { message?: { content?: readonly { type: string; text?: string }[] } }).message?.content ?? []
    let segment = ''
    for (const block of content) if (block.type === 'text' && typeof block.text === 'string') segment += block.text
    if (segment === '') continue
    text += segmentSeparator(text, segment) + segment
  }
  return text
}

/**
 * The blank line between two text segments of one round: none at the start,
 * fewer when the previous segment ends (or the next starts) with newlines.
 * @param before - the text so far.
 * @param next - the next segment.
 * @returns "", "\n" or "\n\n".
 */
function segmentSeparator(before: string, next: string): string {
  if (before === '') return ''
  const trailing = before.length - before.replace(/\n+$/, '').length
  const leading = next.length - next.replace(/^\n+/, '').length
  return '\n'.repeat(Math.max(0, 2 - trailing - leading))
}

/**
 * Where each question a round asked sits in its final reply: just after the
 * text the round had said when it asked (its recorded tail, shortened until
 * found). Asked before saying anything → 0; tail not found → -1 (shown
 * first, marked as asked mid-round). Offsets never go backwards.
 * @param events - the room log.
 * @param runId - the round.
 * @param text - the round's reply.
 * @returns the question ids with their offsets.
 */
export function askOffsets(events: readonly SessionEvent[], runId: string, text: string): { id: string; at: number }[] {
  const out: { id: string; at: number }[] = []
  let floor = 0
  for (const event of events) {
    if (event.type !== 'room/question' || event.data.runId !== runId) continue
    const tail = (event.data.before ?? '').trimEnd()
    // Nothing said before asking: the question opens the reply.
    let at = tail === '' ? 0 : -1
    for (const size of [80, 40, 20]) {
      if (tail === '') break
      const probe = tail.slice(-size)
      if (probe.length < Math.min(size, 8)) break
      const found = text.indexOf(probe, floor)
      if (found >= 0) { at = found + probe.length; break }
    }
    if (at > 0) floor = at
    out.push({ id: event.data.id, at })
  }
  return out
}

// The legacy restart texts live with their one reader (restart-interrupted.ts).
export { DELIVERY_UNKNOWN_TEXT, MEMBER_WAITING_TEXT, MERGED_BACKLOG_TEXT, MOVED_ON_TEXT, RESTART_INTERRUPTED_TEXT, RESTART_STOPPED_TEXT, RESTART_UNKNOWN_TEXT, SUPERSEDED_BACKLOG_TEXT } from './restart-interrupted.ts'
export { COMPACT_COMMAND }
/** A compaction's delivery outcome text (the report a sender would read). */
export const COMPACTED_TEXT = '已压缩上下文'
/** A `/compact` round whose member reported no compaction record (its provider does not report one). */
export const COMPACT_UNREPORTED_TEXT = '已发送压缩命令；该成员不报告压缩数据'
/**
 * A round the core refused because the member's input queue is paused by
 * the operator with typed input waiting in the member session.
 */
export const MEMBER_PAUSED_TEXT = '没有发出：该成员的输入队列暂停了。请在成员会话里继续或取消排队的输入，再重新发送这条消息'
/** `/compact` to a member that has never run: nothing to compact. */
export const NOTHING_TO_COMPACT_TEXT = '还没有可压缩的上下文'
export { ANSWERED_QUESTION_TEXT } from './delivery-notes.ts'
/** How a message standing in for an answer reads on the card and to the member. */
export const ANSWER_BY_MESSAGE_PREFIX = '没有选选项，直接回复了：'

/**
 * The interrupted rounds a member still has open (a restart cut them off,
 * nothing continued or stopped them), by member id, from a projected state:
 * message rounds only — a formal goal's attempt continues through the goal.
 * Everything queued for such a member waits until the round is continued
 * (the room's auto-continue, the human's 全部继续, any message that counts
 * as a continuation) or stopped.
 * @param view - the room state as `DispatchEngine.view` projects it.
 * @returns member id → the open rounds' run ids.
 */
export function openInterruptedRounds(view: RoomState): Map<string, string[]> {
  const open = new Map<string, string[]>()
  for (const round of interruptedRounds(view)) {
    if (round.goalAttempt === true || round.memberId === undefined || round.runId === undefined) continue
    open.set(round.memberId, [...open.get(round.memberId) ?? [], round.runId])
  }
  return open
}

/**
 * The opening of what a room round asks, for the member's queue row on the
 * members page: the dispatch's own words (not the assembled prompt with the
 * room's briefing), first 120 characters on one line.
 */
export function previewOf(events: readonly SessionEvent[], dispatchSeq: number | undefined, fallback: string): string {
  const source = dispatchSeq === undefined ? undefined : events.find(event => event.seq === dispatchSeq)
  // A release round's own text is only its trailer: preview what it carries.
  if (source?.type === 'room/dispatch' && source.data.releases !== undefined) {
    const state = replay(events)
    const release = state.deliveries?.find(row => row.dispatchSeq === source.seq)
    const carried = release === undefined ? undefined : releasePreview(state, release)
    if (carried !== undefined) return carried.replace(/\s+/g, ' ').trim().slice(0, 120)
  }
  const text = source?.type === 'room/dispatch' ? source.data.text : fallback
  return text.replace(/\s+/g, ' ').trim().slice(0, 120)
}

export function floatRunningCards(room: Session, except?: string): void {
  const running = replay(readRoomEvents(room)).runs
    .filter(run => run.state === 'running' && run.member !== except)
    .sort((left, right) => left.startedAt - right.startedAt)
  for (const run of running) appendRoomEvent(room, 'room/run-moved', { member: run.member, startedAt: run.startedAt })
}

export function runChildSessionId(roomId: SessionId, member: RoomMember | undefined): SessionId | undefined {
  if (member?.kind === 'main-agent') return roomId
  return member?.childSessionId
}

/**
 * The child session round a run reached: the last turn/start the child wrote.
 * Live sessions only — a reconcile path whose child is not in memory omits it.
 */
/**
 * The id of the last assistant message a session's log holds after `afterSeq`:
 * the message a member's round closed with, which per-message tools (Context
 * Lens) address in the member's own session.
 * @param session - the member's session.
 * @param afterSeq - only messages after this seq count.
 * @returns the message id, or undefined when the round produced none.
 */
export function lastAssistantMessageId(session: Session | undefined, afterSeq = -1): string | undefined {
  const event = readRoomEvents(session).findLast(entry => entry.type === 'assistant/message' && entry.seq > afterSeq)
  const id = (event?.data as { message?: { id?: unknown } } | undefined)?.message?.id
  return typeof id === 'string' ? id : undefined
}

export function runChildTurn(roomEvents: readonly SessionEvent[], runId: string | undefined, child: Session | undefined): number | undefined {
  const executionId = runExecutionId(roomEvents, runId)
  // A run the core recorded: its turns are the execution's own records (the
  // end record, or the turns after its start record while it is open). No
  // record in a loaded child → no turn, never a seq or time range guess.
  if (executionId !== undefined) return executionTurns(child, executionId)?.at(-1)
  const last = runChildEvents(roomEvents, runId, child).filter(event => event.type === 'turn/start').at(-1)
  return last?.type === 'turn/start' ? last.data.turn : undefined
}

/**
 * The local-agent execution a run is, from its running edge.
 * @param roomEvents - the room log.
 * @param runId - the run.
 * @returns the execution id, or undefined for a run from before S5 (or the room's own agent).
 */
export function runExecutionId(roomEvents: readonly SessionEvent[], runId: string | undefined): string | undefined {
  if (runId === undefined) return undefined
  for (const event of roomEvents) {
    if (event.type === 'room/run-state' && event.data.runId === runId && event.data.executionId !== undefined) return event.data.executionId
  }
  return undefined
}

/** A follow-up report's own dedupe key (`room/dispatch.reportFor`), see {@link DispatchEngine.reportFollowUp}. */
export interface FollowUpReport {
  readonly reportFor: string
}

/** The `reportFor` prefix of a lost background task's follow-up (`background-task:<memberId>:<taskId>`). */
export const BACKGROUND_TASK_REPORT = 'background-task:'

/** The follow-up key of a lost background task (one per member and task). */
export function backgroundTaskReportKey(memberIdValue: string, taskId: string): string {
  return `${BACKGROUND_TASK_REPORT}${memberIdValue}:${taskId}`
}

/** How deep a self-opened or restart-continuation chain is followed back to its delivery. */
const FOLLOW_UP_DEPTH = 8

/**
 * The room run that started a task, by the execution that started it (the
 * self cause's `startedBy`): the run whose running edge names it.
 * @param roomEvents - the room log.
 * @param executionId - the starting execution.
 * @returns the run id, or undefined when no room run is that execution.
 */
export function runOfExecution(roomEvents: readonly SessionEvent[], executionId: string | undefined): string | undefined {
  if (executionId === undefined) return undefined
  for (const event of roomEvents) {
    if (event.type === 'room/run-state' && event.data.executionId === executionId && event.data.runId !== undefined) return event.data.runId
  }
  return undefined
}

/**
 * The room delivery a follow-up reports on: the run itself when it is a
 * delivery; a round the CLI opened on its own (`execution:<id>`) follows
 * the task it continued back to the run that started it — a chain of such
 * rounds (a self round that started another background task) leads to the
 * same delivery. Any other run (the members page, the host `subagent`
 * tool) is not room work: undefined.
 * @param roomEvents - the room log.
 * @param runId - the run that started the task.
 * @returns the delivery id (`<seq>:<memberId>`), or undefined.
 */
export function followUpDelivery(roomEvents: readonly SessionEvent[], runId: string | undefined): string | undefined {
  const deliveries = new Set(replayDeliveries(roomEvents).map(row => row.id))
  let current = runId
  for (let depth = 0; current !== undefined && depth < FOLLOW_UP_DEPTH; depth++) {
    if (deliveries.has(current)) return current
    if (!current.startsWith('execution:')) return undefined
    const at = current
    const speech = roomEvents.find(event => event.type === 'room/speech' && event.data.runId === at && event.data.continues !== undefined)
    const edge = roomEvents.find(event => event.type === 'room/run-state' && event.data.runId === at && event.data.continues !== undefined)
    current = speech?.type === 'room/speech' ? speech.data.continues?.runId : edge?.type === 'room/run-state' ? edge.data.continues?.runId : undefined
  }
  return undefined
}

/**
 * Who hears the result of a round that continues this member's interrupted
 * delivery (its dispatch `continues` it): that delivery's report recipient.
 * @param roomEvents - the room log.
 * @param dispatchSeq - the continuing dispatch.
 * @param identity - the member.
 * @returns the recipient's name, or undefined.
 */
export function continuedRecipient(roomEvents: readonly SessionEvent[], dispatchSeq: number, identity: string): string | undefined {
  const source = roomEvents.find(event => event.seq === dispatchSeq)
  if (source?.type !== 'room/dispatch') return undefined
  for (const original of source.data.continues ?? []) {
    if (!original.endsWith(`:${identity}`)) continue
    const recipient = followUpRecipient(roomEvents, original)
    if (recipient !== undefined) return recipient
  }
  return undefined
}

/**
 * The reportable delivery behind a continuation chain, and who it reports to.
 * Intermediate continuations are human dispatches and cannot pass the report
 * gate themselves, so repeated restart recovery must reach the original
 * coordinator/member dispatch with `replyTo`.
 * @param roomEvents - the room log.
 * @param deliveryId - the latest continuation, or any earlier delivery.
 * @returns the source delivery and recipient, or undefined when nothing reports.
 */
function followUpReportSource(roomEvents: readonly SessionEvent[], deliveryId: string | undefined): { readonly deliveryId: string; readonly recipient: string } | undefined {
  if (deliveryId === undefined) return undefined
  const deliveries = replayDeliveries(roomEvents)
  const seen = new Set<string>()
  const visit = (id: string, depth: number): { readonly deliveryId: string; readonly recipient: string } | undefined => {
    if (depth >= FOLLOW_UP_DEPTH || seen.has(id)) return undefined
    seen.add(id)
    const row = deliveries.find(entry => entry.id === id)
    if (row === undefined) return undefined
    if ((row.origin === 'coordinator' || row.origin === 'member') && row.replyTo !== undefined) {
      const recipient = reportRecipient(roomEvents, row.dispatchSeq)?.name
      return recipient === undefined ? undefined : { deliveryId: id, recipient }
    }
    for (const original of row.continues ?? []) {
      if (!original.endsWith(`:${row.memberId}`)) continue
      const source = visit(original, depth + 1)
      if (source !== undefined) return source
    }
    return undefined
  }
  return visit(deliveryId, 0)
}

/** Who hears a follow-up on this delivery, through any continuation chain. */
export function followUpRecipient(roomEvents: readonly SessionEvent[], deliveryId: string | undefined): string | undefined {
  return followUpReportSource(roomEvents, deliveryId)?.recipient
}

/**
 * The turns one execution wrote, from its `local-agent/execution` records in
 * the member's events: the end record's turns once it ended; while it is
 * still open (a stop journals its terminal edge before the core ends the
 * execution), the `turn/start`s written after its own start record — the
 * same explicit range the end record will carry.
 * @param events - the member's normalized events.
 * @param executionId - the execution.
 * @returns the turns, or undefined when the log holds no record of the execution.
 */
function executionTurnsIn(events: readonly SessionEvent[], executionId: string): readonly number[] | undefined {
  const end = events.find(event => event.type === 'local-agent/execution' && event.data.phase === 'end' && event.data.executionId === executionId)
  if (end?.type === 'local-agent/execution' && end.data.phase === 'end') return end.data.turns
  const start = events.findIndex(event => event.type === 'local-agent/execution' && event.data.phase === 'start' && event.data.executionId === executionId)
  if (start < 0) return undefined
  const turns: number[] = []
  for (const event of events.slice(start + 1)) {
    if (event.type === 'local-agent/execution') break
    if (event.type === 'turn/start') turns.push(event.data.turn)
  }
  return turns
}

/** One live member execution's recorded turn range. */
export function executionTurns(child: Session | undefined, executionId: string): readonly number[] | undefined {
  return executionTurnsIn(readRoomEvents(child) ?? [], executionId)
}

/** One execution's mirrored reply and closing message, strictly inside its recorded turns. */
function executionReply(events: readonly SessionEvent[], executionId: string): { readonly text: string; readonly messageId?: string; readonly turns: readonly number[] } {
  const turns = executionTurnsIn(events, executionId) ?? []
  const owned = new Set(turns)
  let text = ''
  let messageId: string | undefined
  for (const event of events) {
    if (event.type !== 'assistant/message' || !owned.has(event.data.turn)) continue
    if (typeof event.data.message.id === 'string') messageId = event.data.message.id
    const segment = event.data.message.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('')
    if (segment === '') continue
    text += segmentSeparator(text, segment) + segment
  }
  return { text, ...messageId === undefined ? {} : { messageId }, turns }
}

/** What room tells the core about one member round: why it runs and the task it works for. */
export interface RoomExecutionFacts {
  readonly cause?: LocalAgentExecutionCause
  readonly task?: LocalAgentTaskRef
}

/**
 * The cause and task of one member round, from the room's own facts (the
 * design's room-origin → cause table). The core stores them verbatim.
 *
 * | dispatch | cause |
 * |---|---|
 * | `human` (and `/compact`) | `human` via `room`, with the message id and dispatch seq |
 * | `coordinator` / `member` / `relay` | `member`: the sender's id and the dispatch seq |
 * | `help` | `help`: the thread id and the asking room, plus `fromTask` when the request carried the asker's task |
 * | `report` of a delivery | `execution`: the source run's execution id; a source without one (the room's own agent, a pre-S5 run) → `member` from the reporting member |
 * | `report` of a help thread (`help:<id>`) | `help`: the thread and the helper session; the task is the thread's own (`room/help.task`) when the dispatch has none |
 * | release round, `restart` | `restart` |
 * | the room's auto-continue after a restart (`via: 'auto-continue'`, M9) | `restart` |
 * | release round, `manual` (the human's 现在交给) | `human` via `room` |
 * | release round, `timeout` or unrecorded | `decision`: the dispatch's `releaseDecision`; a journal from before it (batch 5 S9) → the latest report-timing decision that held reports for the recipient; none recorded → no cause |
 * | legacy confirmed relay (no dispatch) | `member`: the relay sender, the relay's own seq |
 *
 * The task is the dispatch's `task` (the task root's message id) in this room.
 * @param events - the room log.
 * @param roomId - the room session id.
 * @param dispatchSeq - the dispatch the round delivers, when journaled.
 * @param relayIds - the legacy relays a non-journaled round delivers.
 * @returns the cause and task (each absent when the room has no fact for it).
 */
export function executionFacts(events: readonly SessionEvent[], roomId: string, dispatchSeq: number | undefined, relayIds: readonly string[] = []): RoomExecutionFacts {
  const sessionId = String(roomId)
  if (dispatchSeq === undefined) {
    const relay = events.find(event => event.type === 'room/relay' && relayIds.includes(event.data.id))
    if (relay?.type !== 'room/relay') return {}
    const state = replay(events)
    const sender = state.members.find(member => member.name === relay.data.from)
    return { cause: { kind: 'member', sessionId, fromMemberId: sender === undefined ? relay.data.from : memberId(events, sender), dispatchSeq: relay.seq } }
  }
  const source = events.find(event => event.seq === dispatchSeq)
  if (source?.type !== 'room/dispatch') return {}
  const data = source.data
  const task: LocalAgentTaskRef | undefined = data.task === undefined ? undefined : { sessionId, id: data.task }
  const withTask = (cause: LocalAgentExecutionCause | undefined): RoomExecutionFacts => ({ ...cause === undefined ? {} : { cause }, ...task === undefined ? {} : { task } })
  const human = (): LocalAgentExecutionCause => ({ kind: 'human', sessionId, dispatchSeq, via: 'room', ...data.messageId === undefined ? {} : { messageId: data.messageId } })
  // The room's own 「全部继续」 after a restart (M9): the restart hand-off cause.
  if (data.via === 'auto-continue') return withTask({ kind: 'restart', sessionId })
  switch (data.origin ?? 'human') {
    case 'human': return withTask(human())
    case 'coordinator':
    case 'member':
    case 'relay': return withTask({ kind: 'member', sessionId, fromMemberId: data.from ?? '', dispatchSeq })
    case 'help': return withTask(data.help === undefined ? undefined : {
      kind: 'help', sessionId, helpId: data.help.id, fromRoom: data.help.room,
      ...data.help.task === undefined ? {} : { fromTask: { sessionId: data.help.room, id: data.help.task } },
    })
    case 'report': {
      if (data.releases !== undefined) {
        if (data.releaseReason === 'restart') return withTask({ kind: 'restart', sessionId })
        if (data.releaseReason === 'manual') return withTask(human())
        if (data.releaseDecision !== undefined) return withTask({ kind: 'decision', sessionId, decisionId: data.releaseDecision })
        // A release journaled before S9 names no decision: the older reading stays.
        const recipient = data.targets[0]
        const decision = events.findLast(event => event.seq < dispatchSeq && event.type === 'room/decision' && event.data.scenario === 'report-timing'
          && event.data.outcome === 'later' && event.data.about?.to === recipient)
        return withTask(decision?.type === 'room/decision' ? { kind: 'decision', sessionId, decisionId: decision.data.id } : undefined)
      }
      const reportFor = data.reportFor
      if (reportFor === undefined) return withTask(undefined)
      if (reportFor.startsWith('help:')) {
        const helpId = reportFor.slice('help:'.length)
        const help = events.find(event => event.type === 'room/help' && event.data.id === helpId)
        const threadTask = task === undefined && help?.type === 'room/help' && help.data.task !== undefined ? { task: { sessionId, id: help.data.task } } : {}
        return { ...threadTask, ...withTask({ kind: 'help', sessionId, helpId, fromRoom: help?.type === 'room/help' ? help.data.target.sessionId : '' }) }
      }
      // A follow-up (A④): the self-opened round's run is `execution:<id>`,
      // so its running edge names the execution like any delivery's.
      const executionId = runExecutionId(events, reportFor)
      if (executionId !== undefined) return withTask({ kind: 'execution', executionId })
      if (reportFor.startsWith('execution:')) return withTask({ kind: 'execution', executionId: reportFor.slice('execution:'.length) })
      // A lost task's follow-up (C②): no round ran; it follows up on the
      // original delivery's execution, else on its member.
      if (reportFor.startsWith(BACKGROUND_TASK_REPORT)) {
        const original = data.followUpOf === undefined ? undefined : runExecutionId(events, data.followUpOf)
        if (original !== undefined) return withTask({ kind: 'execution', executionId: original })
        const memberPart = reportFor.slice(BACKGROUND_TASK_REPORT.length)
        return withTask({ kind: 'member', sessionId, fromMemberId: memberPart.slice(0, Math.max(0, memberPart.lastIndexOf(':'))), dispatchSeq })
      }
      const separator = reportFor.indexOf(':')
      return withTask({ kind: 'member', sessionId, fromMemberId: separator < 0 ? '' : reportFor.slice(separator + 1), dispatchSeq })
    }
    default: return withTask(undefined)
  }
}

/**
 * Where a run's events start in its child session, recorded on the running
 * edge at admission (see RoomRunStateEvent.childFromSeq): 0 for a member
 * whose session does not exist yet, the child's next seq when it is loaded,
 * undefined when it is not (the range then falls back to event times).
 * @param childSessionId - the run's child session, when known.
 * @param child - that session, when loaded.
 * @returns the first seq that belongs to the run.
 */
export function childFromSeq(childSessionId: SessionId | undefined, child: Session | undefined): number | undefined {
  if (childSessionId === undefined) return 0
  if (child === undefined) return undefined
  return (readRoomEvents(child).at(-1)?.seq ?? -1) + 1
}

/**
 * Whether a compaction fact states it carries no numbers to show: its source
 * did not report the context sizes nor the call's spend (the core's own fact
 * for a provider that reports no compaction). Read from the fact's write-time
 * mark, never from absent fields.
 * @param data - the member's `local-agent/compaction` fact.
 * @returns whether the room row says the member does not report compaction data.
 */
export function compactionUnreported(data: Partial<LocalAgentCompactionEvent>): boolean {
  const unrecorded = data.unrecorded ?? []
  return unrecorded.includes('before-after') && unrecorded.includes('usage')
}

/**
 * The child session events one run wrote: from the seq its running edge
 * recorded (else from its start time), so a run never claims an earlier
 * run's round or compaction. A run with no running edge never got admitted
 * and owns nothing; a legacy run without an id reads the whole log.
 * @param roomEvents - the room log.
 * @param runId - the run.
 * @param child - the run's child session (the room itself for the main agent).
 * @returns the run's child events, in log order.
 */
export function runChildEvents(roomEvents: readonly SessionEvent[], runId: string | undefined, child: Session | undefined): readonly SessionEvent[] {
  if (child === undefined) return []
  const events = readRoomEvents(child)
  if (runId === undefined) return events
  const running = roomEvents.find(event => event.type === 'room/run-state' && event.data.runId === runId && event.data.state === 'running')
  if (running?.type !== 'room/run-state') return []
  const from = running.data.childFromSeq
  return from !== undefined ? events.filter(event => event.seq >= from) : events.filter(event => event.time >= running.data.startedAt)
}

/**
 * Whether a durable source belongs to the room producer, in every form the
 * log can hold: the current producer-owned kind (`room`) and the V3→V4
 * migrated kind (`plugin:@khorsheed/dsh-room`). A released V3 wrapper never
 * reaches here: every persistence read (live load, read handle) serves V3
 * files through the official migration first.
 * @param source - the persisted message source to test.
 * @returns true when the source names this producer.
 */
export function isRoomSource(source: unknown): boolean {
  if (typeof source !== 'object' || source === null) return false
  const record = source as { kind?: unknown }
  return record.kind === ROOM_KIND
    || record.kind === `plugin:${ROOM_PLUGIN}`
}

function closedGoal(state: RoomState, goalId: string | undefined): boolean {
  return goalId !== undefined && state.plan !== undefined
    && (state.plan.id !== goalId || ['completed', 'cancelled'].includes(state.plan.status))
}

/** Extra dispatch context beyond the text. */
export interface DispatchOptions {
  /**
   * The appended `room/dispatch` event's seq. Omitted for a dispatch that is
   * not itself journaled (a relay delivery): the instruction cursor then
   * reads against the whole log.
   */
  readonly dispatchSeq?: number
  readonly targetId?: string
  /** Requested delivery mode; absent = queue. */
  readonly delivery?: 'queue' | 'steer' | undefined
  /** Relays this dispatch DELIVERS (confirmRelay's own payloads). */
  readonly relayIds?: readonly string[]
  /**
   * The human's own message, delivered to the room's own agent as itself
   * (its turn's user message, not a room-sourced copy): the room's additions
   * ride that turn's first step (see {@link DispatchEngine.directExtras}).
   */
  readonly direct?: ReturnType<typeof createUserMessage>
}

import { assembleMemberPrompt, isCompactDispatch, withAttachmentPaths } from './member-prompt.ts'
export { isCompactDispatch } from './member-prompt.ts'

/**
 * Reports held for a member that it has not yet seen in a round: hold
 * verdicts without a later release.
 */
export function pendingHolds(events: readonly SessionEvent[], recipientId: string): readonly number[] {
  const open = new Map<number, number>()
  for (const event of events) {
    if (event.type !== 'room/report-gate' || event.data.memberId !== recipientId) continue
    if (event.data.verdict === 'hold') open.set(event.data.dispatchSeq, event.seq)
    else if (event.data.verdict === 'release') open.delete(event.data.dispatchSeq)
  }
  return [...open.keys()]
}

/**
 * The held reports a release round still on its way to the recipient
 * (queued, or running) hands over: a later release must not hand them over
 * again. Read from the journal, so it holds across restarts.
 * @param events - the room log.
 * @param recipientId - the member the reports were held for.
 * @returns the held dispatch seqs those releases carry.
 */
export function pendingReleaseSeqs(events: readonly SessionEvent[], recipientId: string): ReadonlySet<number> {
  return new Set(replayDeliveries(events).flatMap(row => row.memberId === recipientId && row.releases !== undefined
    && (row.status === 'queued' || row.status === 'running') ? row.releases : []))
}

/**
 * Queued release rounds of one recipient that would hand over nothing: every
 * report they name is already handed over — its hold closed, or named by an
 * earlier release still pending (a running one, or an earlier queued one
 * kept). Journals from before releases were deduplicated hold several
 * identical ones, one per room entry.
 * @param events - the room log.
 * @param recipientId - the member the reports were held for.
 * @returns the redundant release deliveries, oldest first.
 */
export function redundantReleases(events: readonly SessionEvent[], recipientId: string): readonly RoomDelivery[] {
  const releases = replayDeliveries(events).filter(row => row.memberId === recipientId && row.releases !== undefined)
  const open = new Set(pendingHolds(events, recipientId))
  const covered = new Set(releases.flatMap(row => row.status === 'running' ? row.releases! : []))
  const redundant: RoomDelivery[] = []
  for (const row of releases.filter(entry => entry.status === 'queued').sort((left, right) => left.dispatchSeq - right.dispatchSeq)) {
    if (row.releases!.some(seq => open.has(seq) && !covered.has(seq))) for (const seq of row.releases!) covered.add(seq)
    else redundant.push(row)
  }
  return redundant
}

/**
 * The report-timing decision that held one report: the `later` decision
 * recorded for the held dispatch's run (`room/decision.runId` = its
 * `reportFor`). A hold is only ever the decision model's `later`, and that
 * decision is always journaled before the hold, so every hold written since
 * batch 5 S9 has one; older journals record no run on the decision → none.
 * @param events - the room log.
 * @param heldSeq - the held report dispatch.
 * @returns the decision id, or undefined when none is recorded.
 */
export function holdDecision(events: readonly SessionEvent[], heldSeq: number): string | undefined {
  const held = events.find(event => event.seq === heldSeq)
  const runId = held?.type === 'room/dispatch' ? held.data.reportFor : undefined
  if (runId === undefined) return undefined
  const decision = events.findLast(event => event.seq < heldSeq && event.type === 'room/decision' && event.data.scenario === 'report-timing'
    && event.data.outcome === 'later' && event.data.runId === runId)
  return decision?.type === 'room/decision' ? decision.data.id : undefined
}

/**
 * The held reports of a member as one prompt section (their envelopes and
 * texts), or undefined when nothing is held — what a turn the room did not
 * start (a human waking the agent directly) must still carry.
 */
export function heldReportsText(events: readonly SessionEvent[], recipientId: string): { readonly text: string; readonly seqs: readonly number[] } | undefined {
  const held = (replay(events).deliveries ?? []).filter(row => row.memberId === recipientId && row.status === 'held')
  if (held.length === 0) return undefined
  return {
    text: held.map(row => `${envelopeLine(events, row.dispatchSeq) ?? ''}\n${row.text}`.trim()).join('\n\n'),
    seqs: held.map(row => row.dispatchSeq),
  }
}

/** The text of the last assistant message after `afterSeq` ('' when none). */
function lastAssistantText(events: readonly SessionEvent[], afterSeq: number): string {
  const reply = events.filter(event => event.seq > afterSeq && event.type === 'assistant/message').at(-1)
  return reply?.type === 'assistant/message'
    ? reply.data.message.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
    : ''
}

/** Who a delivery of this dispatch reports to (the coordinator for plan work), if anyone. */
function reportRecipient(events: readonly SessionEvent[], dispatchSeq: number): RoomMember | undefined {
  const source = events.find(event => event.seq === dispatchSeq)
  if (source?.type !== 'room/dispatch' || source.data.replyTo === undefined) return undefined
  const state = replay(events)
  return source.data.plan === undefined
    ? state.members.find(member => memberId(events, member) === source.data.replyTo)
    : coordinatorMember(state, events)
}

/** A delivery as the core's ledger settled it (its evidence or failure as the error). */
function coreDelivery(row: RoomDelivery, core: CoreRow): RoomDelivery {
  const { error: _error, ...rest } = row
  const said = core.error === undefined || core.error.trim() === '' ? undefined : core.error
  return { ...rest, status: core.status as RoomDelivery['status'], ...core.status === 'failed' ? { error: said ?? 'the member round failed' } : {} }
}

/** The human-readable reason a run failed (Error message, else String()). */
function faultMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export interface RunOutcome {
  readonly state: 'done' | 'cancelled' | 'failed'
  /** `restart`: a host restart cut the round off (a cancellation that is no one's decision). */
  readonly interrupted?: 'restart'
  readonly text?: string
  readonly error?: string
  /** The member execution's recorded turns (its settlement), when the core ran it. */
  readonly turns?: readonly number[]
}

/**
 * The member whose round requested the last host restart, as the restart
 * guard (ankh-guard's optional `selfRestartGuard` service) records it: the
 * member's child session id (`DSH_LOCAL_AGENT_MEMBER` at `schedule-exit`).
 * Probed duck-typed through `lastRestart()`; a guard without that read
 * (before M10), no guard, or a failing read all answer undefined — the room
 * then treats the restart as not self-triggered and relies on continuing
 * each round at most once.
 */
export function restartInitiatorMember(ctx: Context): string | undefined {
  try {
    const guard = (ctx.get as (name: string) => unknown)('selfRestartGuard') as { lastRestart?: () => { readonly initiatorMember?: unknown } | null | undefined } | undefined
    const member = guard?.lastRestart?.()?.initiatorMember
    return typeof member === 'string' && member !== '' ? member : undefined
  } catch {
    return undefined
  }
}

/**
 * When the host process before this one started, as the local-agent core
 * records it (`hostProcesses().previous`): a round that started earlier was
 * cut off by an earlier restart, whenever its interruption gets journaled.
 * Undefined without the core, without the read, or on the first boot with
 * the record — the room then keeps its journal-time rule alone.
 */
export function previousHostProcessStart(ctx: Context): number | undefined {
  try {
    const startedAt = probeLocalAgent(ctx)?.hostProcesses?.().previous?.startedAt
    return typeof startedAt === 'number' && Number.isFinite(startedAt) ? startedAt : undefined
  } catch {
    return undefined
  }
}

/**
 * This host's actual process start, when the core records it; unlike a
 * plugin-module load it also covers the old process's closing writes during
 * cutover.
 */
export function currentHostProcessStart(ctx: Context): number | undefined {
  try {
    const startedAt = probeLocalAgent(ctx)?.hostProcesses?.().current.startedAt
    return typeof startedAt === 'number' && Number.isFinite(startedAt) ? startedAt : undefined
  } catch {
    return undefined
  }
}

/** A room run that journals nothing: the core never reached it for this delivery, or another room run owns its execution. */
const DROPPED = Symbol('dropped')

/**
 * A CLI member's stable child identity: the roster's handle, else its room
 * id (the id the core creates a first round's child under).
 */
export function cliChildId(events: readonly SessionEvent[], member: RoomMember): string {
  return String(member.childSessionId ?? memberId(events, member))
}

/**
 * Executions a room run of this process is following. A second room run the
 * core's key dedup hands the same execution back to (one delivery submitted
 * twice, from any engine) journals nothing: the first one owns its edges.
 */
const claimed = new Set<string>()

export interface DispatchHooks {
  allows?(room: Session, dispatchSeq?: number): boolean
  admitted?(room: Session, dispatchSeq?: number): Promise<void>
  settled?(room: Session, dispatchSeq: number | undefined, outcome: RunOutcome): Promise<void>
}

/**
 * Read once when this module loads (the host process's start, as far as the
 * room can tell) — not per engine, so a test's stepped clock is not consumed.
 */
const ROOM_MODULE_LOADED_AT = Date.now()

/**
 * The per-room dispatch engine. Owned by the RoomService; all state lives in
 * the journal, the core's ledger (CLI members, batch 5 S7) and, for the
 * room's own agent only, an in-process FIFO queue (a restart simply has no
 * in-flight runs).
 */
export class DispatchEngine {
  /**
   * The room's additions to a direct human turn, by the human message's id:
   * taken (once) by the pre-step that enters that turn, so the human's words
   * are never re-sent and an empty addition adds no message at all.
   */
  readonly directExtras: Map<string, string> = new Map()
  /** Human messages delivered directly: their turn's own pre-steps must not file or re-carry them. */
  readonly directMessages: Set<string> = new Set()
  /**
   * The room's own agent only: memberKey → its queue tail, and the deliveries
   * this process queued or runs for it. A CLI member has no room queue
   * (batch 5 S7): its rounds queue in the core's ledger, a delivery submitted
   * twice is one execution (the core's key), and recovery reads the core.
   */
  private readonly agentQueues = new Map<string, Promise<void>>()
  private readonly agentScheduled = new Set<string>()
  /** Every room run this process started, by memberKey: drained by idle(), read by hasPending. Not a queue. */
  private readonly inFlight = new Map<Promise<void>, string>()
  /** Outside rounds (another caller's executions) the service follows: their edges are its to write. */
  private readonly followed = new Set<string>()
  /** CLI deliveries still waiting in the core's queue, by `<roomId>:<deliveryId>`: aborting one takes it out of the queue (a withdrawal). */
  private readonly queuedStops = new Map<string, AbortController>()
  /** One recovery pass per room at a time (recover runs on every live access). */
  private readonly recovering = new Map<string, Promise<void>>()
  /** room + recipient → the wake-anyway timer for its held reports. */
  private readonly holdTimers = new Map<string, ReturnType<typeof setTimeout>>()

  /**
   * Fallback boot time when the core has no process record: when this host
   * loaded the room module (before any room recovery). `view` prefers the core's
   * actual process start, which also covers the old process's closing writes
   * during cutover. Mutable for tests only (simulating rounds a past restart
   * cut off).
   */
  bootedAt: number = ROOM_MODULE_LOADED_AT

  /**
   * @param ctx - host context carrying the session store and agents registry.
   */
  constructor(private readonly ctx: Context, private readonly hooks: DispatchHooks = {}) {}

  /** Write a deferred human message beside the round that actually accepted it. */
  admitHumanMessage(room: Session, dispatchSeq: number | undefined, moveCards: boolean = true): void {
    if (dispatchSeq === undefined) return
    const source = readRoomEvents(room).find(event => event.type === 'room/dispatch' && event.seq === dispatchSeq)
    if (source?.type !== 'room/dispatch' || source.data.humanMessage === undefined) return
    const message = source.data.humanMessage
    const already = readRoomEvents(room).some(event => event.type === 'user/message' && String(event.data.id) === String(message.id))
    if (!already) {
      const edited = replayDeliveries(readRoomEvents(room)).find(row => row.dispatchSeq === dispatchSeq && row.edited === true)?.text
      const content = edited === undefined ? message.content : [
        ...message.content.filter(block => block.type !== 'text'),
        { type: 'text' as const, text: edited },
      ]
      appendRoomEvent(room, 'user/message', { ...message, content }, { surfaceOp: 'append' })
    }
    const decision = source.data.filingDecision
    if (decision !== undefined && !readRoomEvents(room).some(event => event.type === 'room/decision' && event.data.id === decision.id)) {
      appendRoomEvent(room, 'room/decision', decision)
    }
    const link = source.data.filingLink
    if (link !== undefined && !readRoomEvents(room).some(event => event.type === 'room/task-link' && event.data.message === link.message)) {
      appendRoomEvent(room, 'room/task-link', link)
    }
    if (!already && moveCards) floatRunningCards(room)
  }

  private admitBatchDecision(room: Session, dispatchSeq: number | undefined): void {
    if (dispatchSeq === undefined) return
    const decision = replayDeliveries(readRoomEvents(room)).find(row => row.dispatchSeq === dispatchSeq)?.batchDecision
    if (decision !== undefined && !readRoomEvents(room).some(event => event.type === 'room/decision' && event.data.id === decision.id)) {
      appendRoomEvent(room, 'room/decision', decision)
    }
  }

  private admitDelivery(room: Session, dispatchSeq: number | undefined): void {
    const head = replayDeliveries(readRoomEvents(room)).find(row => row.dispatchSeq === dispatchSeq)
    const hadBubble = head?.messageId !== undefined && readRoomEvents(room).some(event => event.type === 'user/message' && String(event.data.id) === head.messageId)
    this.admitHumanMessage(room, dispatchSeq, false)
    for (const seq of head?.batch ?? []) this.admitHumanMessage(room, seq, false)
    this.admitBatchDecision(room, dispatchSeq)
    if (head?.messageId !== undefined && !hadBubble) floatRunningCards(room)
  }

  private async prepareBatch(room: Session, memberName: string, deliveryId: string): Promise<QueueBatchSelection | undefined> {
    const selection = queueBatchSelection(readRoomEvents(room), deliveryId, memberName)
    if (selection === undefined) return undefined
    if (selection.restored) {
      if (selection.head.batchDecision === undefined && selection.decision !== undefined) {
        appendRoomEvent(room, 'room/delivery-state', {
          id: deliveryId, dispatchSeq: selection.head.dispatchSeq, memberId: selection.head.memberId,
          state: 'queued', batch: [], batchDecision: selection.decision,
        })
        await this.ctx.sessions.flush(room)
      }
      return selection
    }
    let decision = selection.decision ?? await judgeQueueBatch(this.ctx, selection, memberName)
    const expected = [selection.head, ...selection.candidates]
    const current = replayDeliveries(readRoomEvents(room))
    const unchanged = expected.every(row => current.find(entry => entry.id === row.id)?.status === 'queued' && current.find(entry => entry.id === row.id)?.text === row.text)
    if (!unchanged) {
      decision = decisionRecord('queue-batching', {
        outcome: 'separate', rule: 'changed', about: decision.about,
        ...decision.batch === undefined ? {} : { batch: decision.batch },
        ...decision.task === undefined ? {} : { task: decision.task }, ...decision.call === undefined ? {} : { call: decision.call },
      })
    }
    const merge = decision.outcome === 'merge'
    const carried = merge ? selection.candidates : []
    appendRoomEvent(room, 'room/delivery-state', {
      id: deliveryId, dispatchSeq: selection.head.dispatchSeq, memberId: selection.head.memberId,
      state: 'queued', batch: carried.map(row => row.dispatchSeq), batchDecision: decision,
    })
    if (merge) {
      for (const row of carried) appendRoomEvent(room, 'room/delivery-state', {
        id: row.id, dispatchSeq: row.dispatchSeq, memberId: row.memberId, state: 'done', text: BATCH_CARRIED_TEXT,
      })
    }
    await this.ctx.sessions.flush(room)
    for (const row of carried) this.withdraw(String(room.id), row.id)
    return { ...selection, candidates: carried, decision }
  }

  /**
   * Enqueue a dispatch for execution. Fire-and-forget: the outcome is
   * journaled as run-state/speech events, never returned to the caller.
   * @param room - the room session.
   * @param memberName - the dispatch target.
   * @param text - the dispatch text.
   * @param options - dispatch-event seq and/or the relays this run delivers.
   */
  hasPending(room: Session, memberName: string): boolean {
    const member = replay(readRoomEvents(room)).members.find(member => member.name === memberName)
    return member !== undefined && ([...this.inFlight.values()].includes(`${room.id} ${memberId(readRoomEvents(room), member)}`)
      || replayDeliveries(readRoomEvents(room)).some(delivery => delivery.memberId === member.id && ['queued', 'running'].includes(delivery.status)))
  }

  dispatch(room: Session, memberName: string, text: string, options: DispatchOptions = {}): void | Promise<void> {
    const events = readRoomEvents(room)
    const member = replay(events).members.find(entry => entry.name === memberName)
    if (member === undefined) return
    const targetId = options.targetId ?? memberId(events, member)
    const key = `${room.id} ${targetId}`
    const deliveryId = options.dispatchSeq === undefined ? undefined : `${options.dispatchSeq}:${targetId}`
    if (deliveryId !== undefined) {
      const last = events.findLast(event => event.type === 'room/delivery-state' && event.data.id === deliveryId)
      if (last?.type === 'room/delivery-state') return
      if (member.kind === 'main-agent') {
        const key = `${room.id}:${deliveryId}`
        if (this.agentScheduled.has(key)) return
        this.agentScheduled.add(key)
      }
    }
    if (member.kind !== 'main-agent') {
      // A CLI member: straight to the core (batch 5 S7). Its ledger orders the
      // member's rounds; submissions keep dispatch order (each reaches the
      // core's synchronous submit in this microtask order). A delivery
      // submitted twice gets its one execution back and the second room run
      // journals nothing.
      const next: Promise<void> = Promise.resolve()
        .then(async () => {
          if (options.delivery === 'steer') await this.steer(room, memberName, text, { ...options, targetId })
          else await this.run(room, memberName, text, { ...options, targetId })
        })
        .catch((error: unknown) => { this.ctx.logger.warn(`room: dispatch to "${memberName}" faulted: ${String(error)}`) })
        .finally(() => { this.inFlight.delete(next) })
      this.inFlight.set(next, key)
      return next
    }
    // A report to the room's own agent never waits behind that agent's
    // running round: it joins the round (runMainAgent steers it in) — queued,
    // it would wake a second turn once the first had already answered.
    const source = options.dispatchSeq === undefined ? undefined : events.find(event => event.seq === options.dispatchSeq)
    const joins = options.delivery === 'steer' || (source?.type === 'room/dispatch' && source.data.origin === 'report')
    const tail = joins ? Promise.resolve() : this.agentQueues.get(key) ?? Promise.resolve()
    const next: Promise<void> = tail.then(() => this.run(room, memberName, text, { ...options, targetId }))
      .catch((error: unknown) => { this.ctx.logger.warn(`room: dispatch to "${memberName}" faulted: ${String(error)}`) })
      .finally(() => {
        this.inFlight.delete(next)
        if (deliveryId !== undefined) this.agentScheduled.delete(`${room.id}:${deliveryId}`)
      })
    this.inFlight.set(next, key)
    if (joins) return
    this.agentQueues.set(key, next)
    void next.then(() => { if (this.agentQueues.get(key) === next) this.agentQueues.delete(key) })
  }

  /** Concurrent clicks on one queued delivery share one native steer attempt. */
  private readonly steeringDeliveries = new Map<string, Promise<'steered' | 'queued'>>()

  private async steer(room: Session, memberName: string, text: string, options: DispatchOptions): Promise<'steered' | 'queued'> {
    const deliveryId = options.dispatchSeq === undefined ? undefined : `${options.dispatchSeq}:${options.targetId ?? memberName}`
    const key = deliveryId === undefined ? undefined : `${room.id}:${deliveryId}`
    const current = key === undefined ? undefined : this.steeringDeliveries.get(key)
    if (current !== undefined) return await current
    const attempt = this.steerOnce(room, memberName, text, options)
    if (key !== undefined) this.steeringDeliveries.set(key, attempt)
    try { return await attempt } finally {
      if (key !== undefined && this.steeringDeliveries.get(key) === attempt) this.steeringDeliveries.delete(key)
    }
  }

  /** Join one dispatch into the target's active execution, or queue it when that is unavailable. */
  private async steerOnce(room: Session, memberName: string, text: string, options: DispatchOptions): Promise<'steered' | 'queued'> {
    const events = readRoomEvents(room)
    const member = replay(events).members.find(entry => entry.name === memberName)
    if (member === undefined) return 'queued'
    const targetId = options.targetId ?? memberId(events, member)
    const identity = targetId
    const deliveryId = options.dispatchSeq === undefined ? undefined : `${options.dispatchSeq}:${identity}`
    if (member.kind === 'main-agent') {
      const agent = this.ctx.agents.get(room.id)
      const accepted = agent?.status === 'running' && typeof agent.steer === 'function'
      this.dispatch(room, memberName, text, { ...options, targetId, delivery: 'steer' })
      return accepted ? 'steered' : 'queued'
    }
    const active = replay(events).executions?.filter(run => run.memberId === identity && run.state === 'running'
      && run.executionId !== undefined && run.childSessionId !== undefined).at(-1)
    const facade = probeLocalAgent(this.ctx)
    if (active?.executionId === undefined || active.childSessionId === undefined || facade?.steerExecution === undefined) {
      this.dispatch(room, memberName, text, { ...options, targetId, delivery: undefined })
      return 'queued'
    }
    const runId = deliveryId ?? randomUUID()
    const source = options.dispatchSeq === undefined ? undefined : events.find(event => event.seq === options.dispatchSeq)
    const authority = source?.type === 'room/dispatch' ? source.data.authority : undefined
    const { cause, task } = executionFacts(events, room.id, options.dispatchSeq, options.relayIds ?? [])
    const cursor = previousCursor(events, member.name, options.dispatchSeq ?? Number.MAX_SAFE_INTEGER)
    const assembled = assembleMemberPrompt(room, member, cursor, text, options.relayIds ?? [], options.dispatchSeq)
    const { carried, heldCarried } = assembled
    const head = deliveryId === undefined ? undefined : replayDeliveries(readRoomEvents(room)).find(row => row.id === deliveryId)
    const prompt = [assembled.prompt, ...(head?.batch ?? []).flatMap(seq => {
      const row = replayDeliveries(readRoomEvents(room)).find(entry => entry.dispatchSeq === seq && entry.memberId === identity)
      return row === undefined ? [] : [queueBatchPrompt(readRoomEvents(room), row)]
    })].join('\n\n')
    const result = await facade.steerExecution({
      parentSessionId: room.id,
      childSessionId: String(active.childSessionId),
      executionId: active.executionId,
      key: deliveryId ?? runId,
      input: [{ type: 'text', text: prompt }],
      caller: 'room', callerRef: runId,
      ...authority === undefined ? {} : { authority },
      ...cause === undefined ? {} : { cause },
      ...task === undefined ? {} : { task },
    })
    if (result.kind !== 'accepted') {
      this.dispatch(room, memberName, text, { ...options, targetId, delivery: undefined })
      return 'queued'
    }
    this.admitDelivery(room, options.dispatchSeq)
    appendRoomEvent(room, 'room/delivery-state', {
      id: deliveryId ?? runId, dispatchSeq: options.dispatchSeq ?? -1, memberId: identity, state: 'running',
      steerOf: { runId: active.id, executionId: active.executionId },
    })
    await this.markHeldReleased(room, member, heldCarried)
    await this.markSent(room, [
      ...carried,
      ...replay(readRoomEvents(room)).relays.filter(relay => (options.relayIds ?? []).includes(relay.id)),
    ])
    await this.ctx.sessions.flush(room)
    if (result.settled === undefined) throw new Error('the accepted steer has no original execution settlement')
    const follow = result.settled.then(async (settlement) => {
      const output = settlement.run === undefined ? '' : runOutputText((await settlement.run.result).output)
      if (deliveryId !== undefined) {
        appendRoomEvent(room, 'room/delivery-state', {
          id: deliveryId, dispatchSeq: options.dispatchSeq!, memberId: identity, state: settlement.outcome,
          ...output === '' ? {} : { text: output },
          ...settlement.error === undefined ? {} : { error: settlement.error },
        })
        await this.ctx.sessions.flush(room)
        await this.reportOutcome(room, options.dispatchSeq!, deliveryId, identity, settlement.outcome, output || settlement.error || '')
      }
    })
    this.inFlight.set(follow, `${room.id} ${identity}`)
    void follow.finally(() => { this.inFlight.delete(follow) })
    return 'steered'
  }

  /** Edit, remove, or steer one still-queued human delivery. */
  async updateDelivery(room: Session, request: RoomUpdateDeliveryRequest): Promise<'updated' | 'steered' | 'queued'> {
    const row = replayDeliveries(readRoomEvents(room)).find(delivery => delivery.id === `${request.dispatchSeq}:${request.memberId}`)
    if (row === undefined || row.origin !== 'human') throw new Error('member-not-found')
    if (request.action.kind === 'steer' && row.steerOf !== undefined) return 'steered'
    if (row.status !== 'queued') throw new Error('not-queued')
    if (request.action.kind === 'edit' && (row.batch?.length ?? 0) > 0) throw new Error('not-queued')
    if (request.action.kind === 'edit') {
      const text = request.action.text.trim()
      if (text === '') throw new Error('empty-text')
      appendRoomEvent(room, 'room/delivery-state', { id: row.id, dispatchSeq: row.dispatchSeq, memberId: row.memberId, state: 'queued', edit: text })
      await this.ctx.sessions.flush(room)
      return 'updated'
    }
    if (request.action.kind === 'remove') {
      const deliveries = replayDeliveries(readRoomEvents(room))
      const batch = (row.batch ?? []).flatMap(seq => deliveries.filter(entry => entry.dispatchSeq === seq && entry.memberId === row.memberId))
      appendRoomEvent(room, 'room/delivery-state', { id: row.id, dispatchSeq: row.dispatchSeq, memberId: row.memberId, state: 'cancelled', text: WITHDRAWN_TEXT })
      for (const entry of batch) appendRoomEvent(room, 'room/delivery-state', { id: entry.id, dispatchSeq: entry.dispatchSeq, memberId: entry.memberId, state: 'cancelled', text: WITHDRAWN_TEXT })
      await this.ctx.sessions.flush(room)
      this.withdraw(String(room.id), row.id)
      for (const entry of batch) this.withdraw(String(room.id), entry.id)
      return 'updated'
    }
    const member = replay(readRoomEvents(room)).members.find(entry => memberId(readRoomEvents(room), entry) === row.memberId)
    if (member === undefined) throw new Error('member-not-found')
    return await this.steer(room, member.name, row.text, { dispatchSeq: row.dispatchSeq, targetId: row.memberId, delivery: 'steer' })
  }

  /**
   * A run this process follows outside the dispatch path (a member round
   * another caller started): the service writes its edges, so recovery leaves
   * it alone while it is followed.
   */
  holdRun(roomId: string, runId: string): void { this.followed.add(`${roomId}:${runId}`) }

  /** The followed run ended (see {@link holdRun}). */
  releaseRun(roomId: string, runId: string): void { this.followed.delete(`${roomId}:${runId}`) }

  /**
   * Take a still-queued CLI delivery out of its member's core queue (the
   * receipt's 撤回): the caller has already journaled it cancelled, so the
   * round that waited for it records nothing more. Undefined-safe: a
   * delivery already admitted (or the room's own agent's, which waits in the
   * room's own chain and is dropped when its turn comes) has nothing to abort.
   * @returns whether a queued core row was told to leave.
   */
  withdraw(roomId: string, deliveryId: string): boolean {
    const stop = this.queuedStops.get(`${roomId}:${deliveryId}`)
    if (stop === undefined) return false
    this.queuedStops.delete(`${roomId}:${deliveryId}`)
    stop.abort(new Error('withdrawn by the human'))
    return true
  }

  /** Drain includes reports queued by the runs being drained. */
  async idle(): Promise<void> {
    while (this.inFlight.size > 0) await Promise.all([...this.inFlight.keys()])
  }

  /**
   * Read-only recovery projection: persisted running edges are not live
   * processes. A CLI member's rounds read the core's ledger (batch 5 S7): a
   * round the core still runs stays running; one a restart cut off reads
   * 「被重启打断」 — `cancelled` + `endedBy: 'restart'` (restart-recovery
   * consolidation) — whatever shape the journal or the core holds it in (a
   * legacy `uncertain` edge, a legacy restart-failed run, a core row closed
   * as interrupted or left `uncertain` by an older core). An outcome an
   * operator once reconciled reads as that outcome. Runs the core holds no
   * row for (the room's own agent, runs from before S7) keep the room's own
   * verdict: not live → interrupted.
   */
  view(sessionId: string, state: RoomState): RoomState {
    const ledgers = new CoreLedgers(probeLocalAgent(this.ctx))
    const cliChild = (member: RoomMember | undefined): string | undefined =>
      member === undefined || member.kind === 'main-agent' ? undefined : String(member.childSessionId ?? member.id ?? member.name)
    const memberActive = (id: string | undefined): boolean => [...this.inFlight.values()].includes(`${sessionId} ${id ?? ''}`)
    const executionOf = (runId: string | undefined): string | undefined => runId === undefined ? undefined
      : state.deliveries?.find(row => row.id === runId)?.steerOf?.executionId
        ?? state.executions?.find(row => row.id === runId)?.executionId
    const interrupted = (row: RoomDelivery): RoomDelivery => {
      const { error: _error, ...rest } = row
      return { ...rest, status: 'cancelled', endedBy: 'restart' }
    }
    const deliveries = state.deliveries?.map((row): RoomDelivery => {
      if (row.status === 'queued' && closedGoal(state, row.plan?.goalId)) return { ...row, status: 'cancelled' }
      const member = state.members.find(entry => entry.id === row.memberId)
      const child = cliChild(member)
      if (child === undefined) {
        // The room's own agent (or a removed member): the room's own verdict.
        if (row.status === 'running' && !this.agentScheduled.has(`${sessionId}:${row.id}`)) return interrupted(row)
        return row.status === 'uncertain' ? interrupted(row) : row
      }
      const core = ledgers.find(child, row.id, executionOf(row.id))
      // A round this process follows reads as the journal says.
      const followed = executionOf(row.id)
      if (row.status === 'running' && followed !== undefined && claimed.has(followed)) return row
      if (row.status === 'running' || row.status === 'uncertain') {
        // COMPAT(batch 5 S7): a delivery running since before this version has no ledger row the room can name.
        if (core === undefined) return interrupted(row)
        if (coreInterrupted(core)) return interrupted(row)
        if (isCoreOutcome(core.status)) return coreDelivery(row, core)
        return row.status === 'uncertain' ? interrupted(row) : row
      }
      // Already closed by an older version (「按没做完处理」, 「被取代」): the same reading.
      if (row.endedBy === undefined && interruptedByRestart(deliveryEnding(row))) return { ...row, endedBy: 'restart' }
      return row
    })
    const project = <T extends RoomMemberRun & { readonly executionId?: string; readonly memberId?: string }>(run: T): T => {
      const member = run.memberId === undefined ? state.members.find(entry => entry.name === run.member) : state.members.find(entry => entry.id === run.memberId)
      const closed = (): T => {
        const { error: _error, ...rest } = run
        return { ...rest, state: 'cancelled', endedBy: 'restart' } as T
      }
      // A legacy row the core refused while its member waited for 待对账: it
      // never ran. It follows its delivery: settled → that; still queued → as is.
      if (run.state === 'failed' && run.error === MEMBER_WAITING_TEXT) {
        const delivery = deliveries?.find(row => row.id === run.runId)
        if (delivery === undefined || delivery.status === 'queued') return run
        const { error: _error, ...rest } = run
        return delivery.status === 'done' || delivery.status === 'cancelled' ? { ...rest, state: delivery.status } as T : run
      }
      const executionId = run.executionId ?? executionOf(run.runId)
      const delivery = run.runId === undefined ? undefined : deliveries?.find(row => row.id === run.runId)
      const child = cliChild(member)
      if (executionId !== undefined && run.state === 'running' && claimed.has(executionId)) return run
      if (executionId !== undefined && child !== undefined && (run.state === 'running' || interruptedByRestart(run))) {
        const core = ledgers.find(child, undefined, executionId)
        if (core !== undefined) {
          if (coreInterrupted(core)) return closed()
          if (!isCoreOutcome(core.status)) return run
          const { error: _error, ...rest } = run
          return { ...rest, state: core.status, ...core.status === 'failed' && core.error !== undefined ? { error: core.error } : {} } as T
        }
        // A round another caller started that the service follows.
        if (run.runId !== undefined && this.followed.has(`${sessionId}:${run.runId}`)) return run
        // COMPAT(batch 5 S7): no ledger row to read.
        return closed()
      }
      if (run.state !== 'running') {
        // Every interrupted shape reads the same (its delivery's legacy 「按没做完处理」 too).
        if (run.endedBy === undefined && (interruptedByRestart(run) || (run.state === 'cancelled' && delivery?.endedBy === 'restart'))) return closed()
        return run
      }
      const active = member?.kind === 'main-agent' && run.runId !== undefined
        ? this.agentScheduled.has(`${sessionId}:${run.runId}`)
        : memberActive(member?.id) || (run.runId !== undefined && this.followed.has(`${sessionId}:${run.runId}`))
      return active ? run : closed()
    }
    // What the restart-continue rule needs beyond the journal (M9).
    const queuePaused = state.members.flatMap(member => member.id !== undefined && ledgers.paused(cliChild(member)) ? [member.id] : [])
    const restartInitiator = restartInitiatorMember(this.ctx)
    const previousProcessStartedAt = previousHostProcessStart(this.ctx)
    return {
      ...state,
      ...state.executions === undefined ? {} : { executions: state.executions.map(project) },
      ...deliveries === undefined ? {} : { deliveries },
      runs: state.runs.map(project),
      restartFacts: {
        ...queuePaused.length === 0 ? {} : { queuePaused },
        ...restartInitiator === undefined ? {} : { restartInitiator },
        ...previousProcessStartedAt === undefined ? {} : { previousProcessStartedAt },
        bootedAt: currentHostProcessStart(this.ctx) ?? this.bootedAt,
      },
    }
  }

  /**
   * Whether the room's journal is behind the core: a CLI round the journal
   * shows running (or, from an older version, `uncertain`) that the core has
   * since settled or closed as interrupted, or a legacy delivery the core once
   * refused (待对账) still queued — the core admits it now. The service then
   * runs a recovery pass so the room's records catch up.
   */
  behindCore(sessionId: string, state: RoomState): boolean {
    const ledgers = new CoreLedgers(probeLocalAgent(this.ctx))
    if (!ledgers.readable) return false
    const childOf = (id: string | undefined): string | undefined => {
      const member = state.members.find(entry => entry.id === id)
      return member === undefined || member.kind === 'main-agent' ? undefined : String(member.childSessionId ?? member.id ?? member.name)
    }
    const settled = (row: CoreRow | undefined): boolean => row !== undefined && !claimed.has(row.id) && (row.status === 'uncertain' || isCoreOutcome(row.status))
    for (const row of state.deliveries ?? []) {
      if (row.status === 'queued' && state.executions?.some(run => run.id === row.id && run.state === 'failed' && run.error === MEMBER_WAITING_TEXT) === true) return true
      if (row.status !== 'running' && row.status !== 'uncertain') continue
      const core = ledgers.find(childOf(row.memberId), row.id, row.steerOf?.executionId ?? state.executions?.find(run => run.id === row.id)?.executionId)
      if (row.status === 'running' ? settled(core) : core !== undefined && isCoreOutcome(core.status)) return true
    }
    return (state.executions ?? []).some(run => run.id.startsWith('execution:') && run.executionId !== undefined && run.state === 'running'
      && !this.followed.has(`${sessionId}:${run.id}`) && settled(ledgers.find(childOf(run.memberId), undefined, run.executionId)))
  }

  /**
   * The member's open interrupted message rounds a dispatch does not itself
   * continue: while any is left, the dispatch waits (queued) — a member's
   * queued work goes out after its continuation, or after the human stops
   * the round (design D-6).
   * @param room - the room.
   * @param targetId - the member.
   * @param dispatchSeq - the dispatch.
   * @returns whether the dispatch must wait.
   */
  waitsForContinuation(room: Session, targetId: string, dispatchSeq: number | undefined): boolean {
    const events = readRoomEvents(room)
    const open = openInterruptedRounds(this.view(room.id, replay(events))).get(targetId)
    if (open === undefined) return false
    const source = dispatchSeq === undefined ? undefined : events.find(event => event.seq === dispatchSeq)
    const continues = new Set(source?.type === 'room/dispatch' ? source.data.continues ?? [] : [])
    return open.some(runId => !continues.has(runId))
  }

  /** Restore accepted targets; a round a restart cut off closes and is never repeated. One pass per room at a time. */
  async recover(room: Session): Promise<void> {
    const previous = this.recovering.get(room.id) ?? Promise.resolve()
    const pass = previous.catch(() => {}).then(() => this.recoverOnce(room))
    this.recovering.set(room.id, pass)
    const clear = (): void => { if (this.recovering.get(room.id) === pass) this.recovering.delete(room.id) }
    void pass.then(clear, clear)
    return pass
  }

  /**
   * One recovery pass, in two halves: first every delivery's journal catches
   * up (a round a restart cut off closes as interrupted — never reported; an
   * outcome the core settled is journaled and reported; an obsolete restart
   * report is retired), then the deliveries still queued go out under their
   * keys — except those of a member whose interrupted round is still open
   * (they wait for its continuation or 停止).
   */
  private async recoverOnce(room: Session): Promise<void> {
    // Release rounds that would hand over nothing close before anything is resubmitted.
    for (const member of replay(readRoomEvents(room)).members) await this.dropRedundantReleases(room, memberId(readRoomEvents(room), member))
    const events = readRoomEvents(room)
    const state = replay(events)
    const ledgers = new CoreLedgers(probeLocalAgent(this.ctx))
    await this.recoverOutsideRuns(room, state, ledgers)
    const pending: { readonly seq: number; readonly text: string; readonly targetId: string; readonly target: RoomMember; readonly cli: boolean }[] = []
    for (const dispatch of events) {
      if (dispatch.type !== 'room/dispatch' || dispatch.data.targetIds === undefined || dispatch.data.held === true) continue
      for (const targetId of dispatch.data.targetIds) {
        const id = `${dispatch.seq}:${targetId}`
        const target = state.members.find(member => memberId(events, member) === targetId)
        const cli = target !== undefined && target.kind !== 'main-agent'
        if (this.agentScheduled.has(`${room.id}:${id}`)) continue
        const edges = events.filter(event => event.type === 'room/delivery-state' && event.data.id === id)
        const last = edges.at(-1)
        if (last === undefined && closedGoal(state, dispatch.data.plan?.goalId)) {
          appendRoomEvent(room, 'room/delivery-state', { id, dispatchSeq: dispatch.seq, memberId: targetId, state: 'cancelled', error: 'Goal closed before delivery admission' })
          await this.ctx.sessions.flush(room)
          await this.hooks.settled?.(room, dispatch.seq, { state: 'cancelled', error: 'Goal closed before delivery admission' })
          continue
        }
        // What the core says became of this delivery's execution (CLI members).
        const executionId = (last?.type === 'room/delivery-state' ? last.data.steerOf?.executionId : undefined) ?? runExecutionId(events, id)
        const core = cli ? ledgers.find(cliChildId(events, target), id, executionId) : undefined
        // A round this process follows: its own edges land when it settles.
        const followed = executionId
        if ((core !== undefined && claimed.has(core.id)) || (followed !== undefined && claimed.has(followed))) continue
        if (last?.type === 'room/delivery-state') {
          if (last.data.state === 'running' || last.data.state === 'uncertain') {
            // A legacy edge a human once reconciled in the core: that finding.
            if (core !== undefined && isCoreOutcome(core.status) && !coreInterrupted(core)) await this.journalCore(room, dispatch.seq, id, targetId, target!, core)
            // Still running in the core: its own run writes the edges.
            else if (last.data.state === 'running' && core !== undefined && (core.status === 'queued' || core.status === 'running')) continue
            // A restart cut it off (the core closed it, or holds no row — the
            // room's own agent, a delivery from before S7, a legacy edge).
            else await this.closeInterrupted(room, dispatch.seq, id, targetId, target)
          } else if (!interruptedByRestart({ state: last.data.state, ...last.data.endedBy === undefined ? {} : { endedBy: last.data.endedBy }, ...last.data.text === undefined ? {} : { text: last.data.text }, ...last.data.error === undefined ? {} : { error: last.data.error } })) {
            await this.reportOutcome(room, dispatch.seq, id, targetId, last.data.state, last.data.text ?? last.data.error ?? '')
          }
          continue
        }
        // Admitted (and maybe finished) before the room journaled a single
        // edge of it: the core's word, never a second run.
        if (core !== undefined && (core.status === 'uncertain' || isCoreOutcome(core.status))) {
          if (coreInterrupted(core)) await this.closeInterrupted(room, dispatch.seq, id, targetId, target)
          else await this.journalCore(room, dispatch.seq, id, targetId, target!, core)
          continue
        }
        // An obsolete restart report (the legacy 「结果不确定」, 「被取代」,
        // 「Human reconciled …」) never reaches its recipient.
        if (dispatch.data.origin === 'report' && obsoleteRestartReport(dispatch.data.text)) {
          appendRoomEvent(room, 'room/delivery-state', { id, dispatchSeq: dispatch.seq, memberId: targetId, state: 'cancelled', text: OBSOLETE_RESTART_REPORT_TEXT, endedBy: 'restart' })
          await this.ctx.sessions.flush(room)
          continue
        }
        if (target === undefined) continue
        pending.push({ seq: dispatch.seq, text: dispatch.data.deliveryPrompt ?? dispatch.data.text, targetId, target, cli })
      }
    }
    for (const { seq, text, targetId, target, cli } of pending) {
      // Waits for its member's continuation (or 停止).
      if (this.waitsForContinuation(room, targetId, seq)) continue
      // The room's own agent: one round at a time, in its room queue.
      if (!cli && replay(readRoomEvents(room)).deliveries?.some(row => row.memberId === targetId && row.status === 'running')) continue
      // A CLI member: resubmitted under its key. The core runs it once (a
      // key it holds comes back as that execution or its settlement) and
      // orders it in the member's ledger.
      this.dispatch(room, target.name, text, { dispatchSeq: seq, targetId })
    }
    // recover() runs on every live access; only holds whose wake timer this
    // process does not own (a restart lost it) are handed over now.
    for (const member of state.members) {
      const id = memberId(events, member)
      if (!this.holdTimers.has(this.holdKey(room.id, id)) && pendingHolds(events, id).length > 0) await this.releaseHeld(room, id, 'restart')
    }
  }

  /**
   * Close a delivery a restart cut off: `cancelled` + `endedBy: 'restart'` on
   * the delivery and on its still-open card (a legacy restart-failed card is
   * left as it reads). Nothing is reported: the dispatcher hears the
   * continued round's normal report (design D-1, D-3). A formal goal's
   * attempt learns it through the settled hook.
   */
  private async closeInterrupted(room: Session, dispatchSeq: number, id: string, targetId: string, target: RoomMember | undefined): Promise<void> {
    this.admitDelivery(room, dispatchSeq)
    const events = readRoomEvents(room)
    const last = events.filter(event => event.type === 'room/delivery-state' && event.data.id === id).at(-1)
    if (last?.type !== 'room/delivery-state' || last.data.endedBy !== 'restart') {
      appendRoomEvent(room, 'room/delivery-state', { id, dispatchSeq, memberId: targetId, state: 'cancelled', text: RESTART_INTERRUPTED_TEXT, endedBy: 'restart' })
    }
    const run = replay(events).executions?.find(row => row.id === id)
    if (run !== undefined && target !== undefined && (run.state === 'running' || (run.state === 'failed' && interruptedByRestart(run)))) {
      const childSessionId = runChildSessionId(room.id, target) ?? (target.kind === 'main-agent' ? undefined : SessionId(cliChildId(events, target)))
      const executionId = runExecutionId(events, id)
      appendRoomEvent(room, 'room/run-state', { member: run.member, runId: id, startedAt: run.startedAt, state: 'cancelled', endedBy: 'restart',
        ...childSessionId === undefined ? {} : { childSessionId },
        ...executionId === undefined ? {} : { executionId } })
    }
    await this.ctx.sessions.flush(room)
    await this.hooks.settled?.(room, dispatchSeq, { state: 'cancelled', interrupted: 'restart' })
  }

  /**
   * Journal the outcome the core settled a delivery's execution with (or an
   * operator once reconciled it to — the evidence as the delivery's text),
   * restore its mirrored reply from the member's execution turns, and report
   * it to whoever waits on it.
   */
  private async journalCore(room: Session, dispatchSeq: number, id: string, targetId: string, target: RoomMember, core: CoreRow): Promise<void> {
    if (!isCoreOutcome(core.status)) return
    this.admitDelivery(room, dispatchSeq)
    const events = readRoomEvents(room)
    const run = replay(events).executions?.find(row => row.id === id)
    const lastEdge = events.findLast(event => event.type === 'room/delivery-state' && event.data.id === id)
    const joined = lastEdge?.type === 'room/delivery-state' ? lastEdge.data.steerOf : undefined
    const childSessionId = runChildSessionId(room.id, target) ?? SessionId(cliChildId(events, target))
    const executionId = runExecutionId(events, id) ?? core.id
    const child = this.ctx.sessions.get(childSessionId)
    const childEvents = child === undefined ? ((await inspectCold(this.ctx, childSessionId))?.events ?? []).map(roomEventOf) : readRoomEvents(child)
    const reply = executionReply(childEvents, executionId)
    const childTurn = reply.turns.at(-1)
    const said = core.error === undefined || core.error.trim() === '' ? undefined : core.error
    const output = said ?? (reply.text === '' ? undefined : reply.text)
    if (joined === undefined && run !== undefined && reply.text !== ''
      && !events.some(event => event.type === 'room/speech' && event.data.runId === id)) {
      const reportedTo = reportRecipient(events, dispatchSeq)?.name ?? continuedRecipient(events, dispatchSeq, targetId)
      const asks = askOffsets(events, id, reply.text)
      appendRoomEvent(room, 'room/speech', {
        member: run.member, text: reply.text, ...asks.length === 0 ? {} : { asks }, childSessionId, runId: id,
        ...reply.messageId === undefined ? {} : { messageId: reply.messageId },
        durationMs: Date.now() - run.startedAt,
        ...reportedTo === undefined ? {} : { reportedTo },
      })
      floatRunningCards(room, run.member)
    }
    appendRoomEvent(room, 'room/delivery-state', { id, dispatchSeq, memberId: targetId, state: core.status,
      ...core.status === 'failed' ? { error: said ?? 'the member round failed' } : output === undefined ? {} : { text: output } })
    if (joined === undefined && run !== undefined && run.state !== core.status) {
      appendRoomEvent(room, 'room/run-state', { member: run.member, runId: id, startedAt: run.startedAt, state: core.status, childSessionId,
        ...childTurn === undefined ? {} : { childTurn },
        executionId,
        ...core.status === 'failed' ? { error: said ?? 'the member round failed' } : {} })
    }
    await this.ctx.sessions.flush(room)
    await this.reportOutcome(room, dispatchSeq, id, targetId, core.status, output ?? '')
    await this.reportContinued(room, dispatchSeq, id, targetId, { state: core.status,
      ...output === undefined ? {} : core.status === 'failed' ? { error: output } : { text: output } })
  }

  /**
   * Rounds another caller started on a room member (`execution:<id>`, shown
   * by the service while it follows them) that a restart cut off: their card
   * closes with what the core says — 「被重启打断」 when the core closed the
   * row as interrupted, else its outcome.
   */
  private async recoverOutsideRuns(room: Session, state: RoomState, ledgers: CoreLedgers): Promise<void> {
    let wrote = false
    for (const run of state.executions ?? []) {
      if (!run.id.startsWith('execution:') || run.executionId === undefined || this.followed.has(`${room.id}:${run.id}`)) continue
      const restartLost = run.state === 'failed' && interruptedByRestart(run)
      if (run.state !== 'running' && !restartLost) continue
      const member = state.members.find(entry => entry.id === run.memberId)
      const childSessionId = run.childSessionId ?? (member === undefined ? undefined : SessionId(String(member.childSessionId ?? member.id ?? member.name)))
      if (childSessionId === undefined) continue
      const core = ledgers.find(String(childSessionId), undefined, run.executionId)
      if (core === undefined || core.status === 'queued' || core.status === 'running') continue
      if (coreInterrupted(core) || !isCoreOutcome(core.status)) {
        if (restartLost) continue
        appendRoomEvent(room, 'room/run-state', { member: run.member, runId: run.id, startedAt: run.startedAt, state: 'cancelled', endedBy: 'restart', childSessionId, executionId: run.executionId })
      } else {
        const childTurn = executionTurns(this.ctx.sessions.get(childSessionId), run.executionId)?.at(-1)
        appendRoomEvent(room, 'room/run-state', { member: run.member, runId: run.id, startedAt: run.startedAt, state: core.status, childSessionId,
          ...childTurn === undefined ? {} : { childTurn }, executionId: run.executionId,
          ...core.status === 'failed' ? { error: core.error ?? 'the member round failed' } : {} })
      }
      wrote = true
    }
    if (wrote) await this.ctx.sessions.flush(room)
  }

  /** Execute one dispatch: run-state running → member turn → settle edges. */
  private async run(room: Session, memberName: string, text: string, options: DispatchOptions): Promise<void> {
    if (this.hooks.allows?.(room, options.dispatchSeq) === false) return
    const state = replay(readRoomEvents(room))
    const member = state.members.find(entry => options.targetId === undefined ? entry.name === memberName : memberId(readRoomEvents(room), entry) === options.targetId)
    // Removed between the dispatch and its execution: nothing to run, and the
    // removal event is already the journal's answer.
    if (member === undefined) return
    memberName = member.name
    const identity = memberId(readRoomEvents(room), member)
    const deliveryId = options.dispatchSeq === undefined ? undefined : `${options.dispatchSeq}:${identity}`
    if (deliveryId !== undefined && options.direct === undefined) {
      const delivery = replayDeliveries(readRoomEvents(room)).find(row => row.id === deliveryId)
      const source = readRoomEvents(room).find(event => event.type === 'room/dispatch' && event.seq === options.dispatchSeq)
      if (delivery?.edited === true) text = withAttachmentPaths(delivery.text, source?.type === 'room/dispatch' ? source.data.attachments : undefined)
      else if (source?.type === 'room/dispatch' && source.data.deliveryPrompt !== undefined) text = source.data.deliveryPrompt
    }
    // The member has a round a restart cut off that nothing continued yet:
    // this delivery waits (queued) for its continuation or the human's 停止;
    // a recovery pass sends it then.
    if (deliveryId !== undefined && this.waitsForContinuation(room, identity, options.dispatchSeq)) return
    // Settled while it waited in the queue (a removal cancels queued work;
    // an undo must not resurrect it).
    if (deliveryId !== undefined && state.deliveries?.some(delivery => delivery.id === deliveryId && delivery.status !== 'queued')) return
    const runId = deliveryId ?? randomUUID()
    // A human's `/compact` to a CLI member runs as a compaction round: its
    // run-state edges say so (the card reads 「正在压缩」, and no child turn is
    // recorded — compaction writes none, so the last one would be another run's).
    const compactRun = member.kind !== 'main-agent' && isCompactDispatch(readRoomEvents(room), options.dispatchSeq)
    const cursor = previousCursor(readRoomEvents(room), memberName, options.dispatchSeq ?? Number.MAX_SAFE_INTEGER)
    let startedAt: number | undefined
    let executionId: string | undefined
    const admitted = async (execution?: LocalAgentExecutionAdmitted): Promise<number> => {
      if (startedAt !== undefined) throw new Error('Room delivery was admitted twice')
      startedAt = execution?.admittedAt ?? Date.now()
      executionId = execution?.executionId
      this.admitDelivery(room, options.dispatchSeq)
      if (deliveryId !== undefined) appendRoomEvent(room, 'room/delivery-state', { id: deliveryId, dispatchSeq: options.dispatchSeq!, memberId: identity, state: 'running' })
      // Re-read the roster: the captured member snapshot predates the child
      // handle's publication (member-updated lands between admission and settle).
      const current = replay(readRoomEvents(room)).members.find(entry => memberId(readRoomEvents(room), entry) === identity)
      memberName = current?.name ?? memberName
      const childSessionId = runChildSessionId(room.id, current ?? member)
      // Where this run's child events begin (the core's admission says, for
      // an execution): kept for readers of runs without an execution id.
      const fromSeq = execution?.childFromSeq ?? childFromSeq(childSessionId, childSessionId === undefined ? undefined : this.ctx.sessions.get(childSessionId))
      appendRoomEvent(room, 'room/run-state', { member: memberName, state: 'running', startedAt, runId,
        ...childSessionId === undefined ? {} : { childSessionId },
        ...fromSeq === undefined ? {} : { childFromSeq: fromSeq },
        ...execution === undefined ? {} : { executionId: execution.executionId },
        ...compactRun ? { operation: 'compact' as const } : {},
      })
      await this.hooks.admitted?.(room, options.dispatchSeq)
      await this.ctx.sessions.flush(room)
      return startedAt
    }
    let outcome: RunOutcome
    // The execution this run follows stays claimed until its outcome is
    // journaled: a recovery pass meanwhile reads the core's settled row as
    // this run's to write, never its own.
    const follow: { executionId?: string } = {}
    try {
      try {
        const reached = member.kind === 'main-agent'
          ? await this.runMainAgent(room, member, cursor, text, await admitted(), options.relayIds ?? [], options.dispatchSeq, options.direct, options.delivery)
          : await this.runCliMember(room, member, text, admitted, options.relayIds ?? [], runId, deliveryId, options.dispatchSeq, follow)
        // Settled elsewhere before the core reached it, or another room run owns it.
        if (reached === DROPPED) return
        outcome = reached
      } catch (error: unknown) {
        this.ctx.logger.warn(`room: dispatch to "${memberName}" failed: ${String(error)}`)
        outcome = { state: 'failed', error: faultMessage(error) }
      }
      // Withdrawn (or otherwise settled) before its member ever took it in:
      // the journal already holds its outcome — nothing ran, nothing to add.
      if (startedAt === undefined && deliveryId !== undefined
        && replay(readRoomEvents(room)).deliveries?.some(row => row.id === deliveryId && row.status !== 'queued' && row.status !== 'running') === true) return
      outcome = await this.settle(room, member, runId, startedAt ?? Date.now(), outcome, executionId)
      await this.hooks.settled?.(room, options.dispatchSeq, outcome)
      if (deliveryId !== undefined) {
        appendRoomEvent(room, 'room/delivery-state', { id: deliveryId, dispatchSeq: options.dispatchSeq!, memberId: identity, state: outcome.state,
          ...outcome.text === undefined ? {} : { text: outcome.text }, ...outcome.error === undefined ? {} : { error: outcome.error } })
        await this.ctx.sessions.flush(room)
      }
    } finally {
      if (follow.executionId !== undefined) claimed.delete(follow.executionId)
    }
    if (deliveryId !== undefined) {
      await this.reportOutcome(room, options.dispatchSeq!, deliveryId, identity, outcome.state, outcome.text ?? outcome.error ?? '')
      await this.reportContinued(room, options.dispatchSeq!, deliveryId, identity, outcome)
    }
  }

  /**
   * The continued round's result goes to whoever waited on the round a
   * restart cut off (design D-3): a follow-up on each interrupted delivery of
   * this member the dispatch `continues` that would have reported — the same
   * recipient, task and goal cadence, keyed on the continuing delivery. Not
   * when the continuing dispatch already reports to that same recipient.
   */
  private async reportContinued(room: Session, dispatchSeq: number, deliveryId: string, identity: string, outcome: RunOutcome): Promise<void> {
    const events = readRoomEvents(room)
    const source = events.find(event => event.seq === dispatchSeq)
    if (source?.type !== 'room/dispatch') return
    const own = reportRecipient(events, dispatchSeq)?.name
    for (const original of source.data.continues ?? []) {
      if (!original.endsWith(`:${identity}`)) continue
      const continued = followUpReportSource(events, original)
      if (continued === undefined || continued.recipient === own) continue
      await this.reportFollowUp(room, continued.deliveryId, { reportFor: deliveryId }, outcome.state, outcome.text ?? outcome.error ?? '')
    }
  }

  /**
   * Report one delivery's outcome to whoever is waiting on it (the
   * coordinator for plan work, else the dispatch's `replyTo`), at most once
   * per delivery. Public so a removal can settle the waits it breaks.
   */
  /** Report-gate decisions per recipient, one at a time (see reportOutcome). */
  private readonly gateQueues = new Map<string, Promise<void>>()

  /**
   * Gate one arrived report for the member waiting on it. Decisions for the
   * same recipient run one at a time: a decision-model judgement takes a
   * second or two, and a later report deciding meanwhile (the 「最后一个结果」
   * rule) would hand over its batch without the one still being judged —
   * which then got held behind a round that had already answered.
   */
  async reportOutcome(room: Session, dispatchSeq: number, deliveryId: string, fromId: string, outcome: string, text: string, followUp?: FollowUpReport): Promise<void> {
    const source = readRoomEvents(room).find(event => event.seq === dispatchSeq)
    const key = `${room.id} ${source?.type === 'room/dispatch' ? source.data.replyTo ?? '' : ''}`
    const next = (this.gateQueues.get(key) ?? Promise.resolve())
      .catch(() => {})
      .then(() => this.gateReport(room, dispatchSeq, deliveryId, fromId, outcome, text, followUp))
    this.gateQueues.set(key, next)
    void next.then(() => { if (this.gateQueues.get(key) === next) this.gateQueues.delete(key) }, () => { if (this.gateQueues.get(key) === next) this.gateQueues.delete(key) })
    return next
  }

  /**
   * A follow-up report on a delivery whose report was handed over long ago
   * (member-self-started-rounds A④/C②): the same gate, recipient, task and
   * plan cadence as the delivery's own report, deduplicated on the
   * follow-up's own key instead of the delivery id. A delivery that would
   * not have reported (human-dispatched, a notify, no `replyTo`) reports no
   * follow-up either.
   * @param room - the room.
   * @param deliveryId - the original delivery (`<seq>:<memberId>`).
   * @param followUp - the follow-up's own key (`execution:<id>` / `background-task:<memberId>:<taskId>`).
   * @param outcome - `done` | `failed` | … of the follow-up round, or `uncertain` for a lost task.
   * @param text - what is reported.
   */
  async reportFollowUp(room: Session, deliveryId: string, followUp: FollowUpReport, outcome: string, text: string): Promise<void> {
    const events = readRoomEvents(room)
    const row = (replay(events).deliveries ?? []).find(entry => entry.id === deliveryId)
    if (row === undefined) return
    await this.reportOutcome(room, row.dispatchSeq, deliveryId, row.memberId, outcome, text, followUp)
  }

  private async gateReport(room: Session, dispatchSeq: number, deliveryId: string, fromId: string, outcome: string, text: string, followUp?: FollowUpReport): Promise<void> {
    const events = readRoomEvents(room)
    const source = events.find(event => event.seq === dispatchSeq)
    if (source?.type !== 'room/dispatch' || (source.data.origin !== 'coordinator' && source.data.origin !== 'member') || source.data.replyTo === undefined) return
    // The dedupe key: the delivery itself, or a follow-up's own key.
    const key = followUp?.reportFor ?? deliveryId
    if (events.some(event => event.type === 'room/dispatch' && event.data.reportFor === key)) return
    if (events.some(event => event.type === 'room/relay' && event.data.intent?.reportFor === key)) return
    const state = replay(events)
    if (closedGoal(state, source.data.plan?.goalId)) return
    const recipient = source.data.plan === undefined ? state.members.find(member => memberId(events, member) === source.data.replyTo) : coordinatorMember(state, events)
    if (recipient === undefined) return
    // A removed sender is no longer on the roster: read its last known name.
    const senderName = state.members.find(member => memberId(events, member) === fromId)?.name
      ?? events.reduce<string | undefined>((name, event) => event.type === 'room/member-added' && event.data.id === fromId ? event.data.name : name, undefined)
    // The envelope (`【#m12 的回报 · 来自 ada · 完成】`) carries who and how;
    // the text is the member's own conclusion.
    const reportText = text.trim() === '' ? `（${outcome === 'done' ? '没有文字输出' : outcome}）` : text.slice(0, 32000)
    const sourceTask = (state.deliveries ?? []).find(row => row.id === deliveryId)?.task
    const intent: RoomHeldDispatch = { origin: 'report', hop: (source.data.hop ?? 1) + 1, reportFor: key,
      ...followUp === undefined ? {} : { followUpOf: deliveryId },
      ...sourceTask === undefined ? {} : { task: sourceTask },
      ...source.data.plan === undefined ? {} : { plan: { goalId: source.data.plan.goalId } } }
    // The gate decides WHEN the recipient gets it; plan work keeps its own cadence.
    const recipientId = memberId(events, recipient)
    const deliveries = state.deliveries ?? []
    const verdict = source.data.plan !== undefined
      ? { hold: false, reason: 'plan' }
      : await judgeReport(this.ctx, {
        timing: state.settings?.reportTiming ?? 'judge',
        threshold: state.settings?.reportThreshold ?? 0.5,
        outcome,
        outstanding: outstandingFor(deliveries, recipientId, deliveryId).length,
        state: () => gateState(readRoomEvents(room), recipient, [
          ...deliveries.filter(row => row.memberId === recipientId && row.origin === 'report' && pendingHolds(events, recipientId).includes(row.dispatchSeq))
            .map(row => ({ from: '', outcome: '', text: row.text })),
          { from: senderName ?? fromId, outcome, text: reportText },
        ], Date.now()),
      })
    // The judgement awaited: a concurrent path may have reported meanwhile.
    if (readRoomEvents(room).some(event => event.type === 'room/dispatch' && event.data.reportFor === key)) return
    // Every timing decision the room weighed is recorded (the timeline row,
    // Context Lens); the each-setting and plan cadence decide nothing.
    if (verdict.reason !== 'setting' && verdict.reason !== 'plan') {
      const gatedExecution = runExecutionId(events, key)
      appendRoomEvent(room, 'room/decision', decisionRecord('report-timing', {
        outcome: verdict.hold ? 'later' : 'now',
        ...verdict.reason === 'model' ? {} : { rule: verdict.reason },
        ...verdict.probability === undefined ? {} : { probability: verdict.probability },
        ...verdict.call === undefined ? {} : { call: verdict.call },
        about: { from: senderName ?? fromId, to: recipient.name },
        // What it decided for (batch 5 S9): the gated run and its task.
        ...sourceTask === undefined ? {} : { task: sourceTask },
        runId: key,
        ...gatedExecution === undefined ? {} : { executionId: gatedExecution },
      }))
    }
    if (verdict.hold) {
      await this.holdReport(room, recipient, reportText, intent, verdict)
      return
    }
    const sent = sendOrHold(room, { to: recipient, text: reportText, fromName: senderName ?? fromId, intent })
    if (sent.delivered) {
      appendRoomEvent(room, 'room/report-gate', { dispatchSeq: sent.seq, memberId: recipientId, member: recipient.name, verdict: 'deliver', reason: verdict.reason,
        ...verdict.probability === undefined ? {} : { probability: verdict.probability } })
    }
    await this.ctx.sessions.flush(room)
    if (sent.delivered && this.hooks.allows?.(room, sent.seq) !== false) this.dispatch(room, recipient.name, reportText, { dispatchSeq: sent.seq, targetId: memberId(events, recipient) })
  }


  /**
   * Mark the relays this run delivered as sent. Delivery = the member's own
   * session received the prompt (the followup accepted / the CLI run
   * started): the text lives in the member's private context from then on,
   * so a later run failure cannot un-deliver it.
   */
  /**
   * A round of this member started: every report held for it is now in its
   * context — carried by this prompt (`seqs`) or already in its inbox — so
   * close those holds and drop the member's wake timer.
   */
  async markHeldReleased(room: Session, member: RoomMember, seqs: readonly number[]): Promise<void> {
    const events = readRoomEvents(room)
    const id = memberId(events, member)
    for (const seq of seqs) appendRoomEvent(room, 'room/delivery-state', { id: `${seq}:${id}`, dispatchSeq: seq, memberId: id, state: 'done', text: 'carried' })
    const open = pendingHolds(events, id)
    for (const seq of new Set([...seqs, ...open])) appendRoomEvent(room, 'room/report-gate', { dispatchSeq: seq, memberId: id, member: member.name, verdict: 'release', reason: 'carried' })
    this.clearHoldTimer(room.id, id)
    if (seqs.length > 0 || open.length > 0) await this.ctx.sessions.flush(room)
  }

  private holdKey(roomId: string, recipientId: string): string { return `${roomId} ${recipientId}` }

  private clearHoldTimer(roomId: string, recipientId: string): void {
    const key = this.holdKey(roomId, recipientId)
    const timer = this.holdTimers.get(key)
    if (timer !== undefined) clearTimeout(timer)
    this.holdTimers.delete(key)
  }

  /**
   * Keep a report for later: journal it as a held dispatch and arm the
   * wake-anyway timer. It is NOT pushed into an agent inbox: the host runs
   * one turn per queued inbox message, so held reports would each wake their
   * own turn. They ride the recipient's next round instead — the room's own
   * prompt, or (a human waking a native agent directly) the turn's first step
   * through {@link heldReportsMessage}.
   */
  private async holdReport(room: Session, recipient: RoomMember, text: string, intent: RoomHeldDispatch, verdict: GateVerdict): Promise<void> {
    const events = readRoomEvents(room)
    const recipientId = memberId(events, recipient)
    const dispatch = appendRoomEvent(room, 'room/dispatch', {
      id: randomUUID(), origin: 'report', targets: [recipient.name], targetIds: [recipientId], text, held: true,
      hop: intent.hop, ...intent.task === undefined ? {} : { task: intent.task }, ...intent.reportFor === undefined ? {} : { reportFor: intent.reportFor },
      ...intent.followUpOf === undefined ? {} : { followUpOf: intent.followUpOf },
      ...intent.plan === undefined ? {} : { plan: intent.plan },
    })
    appendRoomEvent(room, 'room/report-gate', { dispatchSeq: dispatch.seq, memberId: recipientId, member: recipient.name, verdict: 'hold', reason: verdict.reason,
      ...verdict.probability === undefined ? {} : { probability: verdict.probability } })
    // Armed before the flush yields: a concurrent recover() must see this
    // process owns the hold.
    const key = this.holdKey(room.id, recipientId)
    if (!this.holdTimers.has(key)) {
      const timer = setTimeout(() => {
        this.holdTimers.delete(key)
        void this.releaseHeld(room, recipientId, 'timeout').catch(error => this.ctx.logger.warn(`room: held report release failed: ${String(error)}`))
      }, (replay(events).settings?.reportWaitMinutes ?? 3) * 60_000)
      timer.unref?.()
      this.holdTimers.set(key, timer)
    }
    await this.ctx.sessions.flush(room)
  }

  /**
   * Wake a member for the reports held for it (the hold timeout, a human's
   * 「现在交给」, or a restart). One short release round: an inbox already
   * holds the reports; a CLI member gets them carried by the round's prompt.
   * A no-op when nothing is held any more, or when a release still on its
   * way hands every held report over already; otherwise the new round names
   * only the holds no pending release covers.
   * @returns whether a release round was dispatched.
   */
  async releaseHeld(room: Session, recipientId: string, reason: 'timeout' | 'manual' | 'restart'): Promise<boolean> {
    this.clearHoldTimer(room.id, recipientId)
    const events = readRoomEvents(room)
    // Only the holds no pending release already hands over: each room entry
    // (and each timeout) would otherwise queue the same release again.
    const covered = pendingReleaseSeqs(events, recipientId)
    const open = pendingHolds(events, recipientId).filter(seq => !covered.has(seq))
    const recipient = replay(events).members.find(member => memberId(events, member) === recipientId)
    if (open.length === 0 || recipient === undefined) return false
    const ids = open.map(seq => `#${messageId(seq)}`).join('、')
    const text = `（以上 ${open.length} 条回报一直等着交给你：${ids}${reason === 'timeout' ? '，已经等了一段时间' : ''}。用户也已在房间里看到，不要复述。）`
    const releaseTask = replay(events).deliveries?.find(row => row.dispatchSeq === open[0] && row.memberId === recipientId)?.task
    const releaseDecision = holdDecision(events, open[0]!)
    const release = appendRoomEvent(room, 'room/dispatch', { id: randomUUID(), origin: 'report', targets: [recipient.name], targetIds: [recipientId], text, releases: open, releaseReason: reason, hop: 1,
      ...releaseTask === undefined ? {} : { task: releaseTask }, ...releaseDecision === undefined ? {} : { releaseDecision } })
    await this.ctx.sessions.flush(room)
    this.dispatch(room, recipient.name, text, { dispatchSeq: release.seq, targetId: recipientId })
    return true
  }

  /**
   * Close the queued release rounds of a recipient that would hand over
   * nothing (see {@link redundantReleases}) — the duplicates older journals
   * queued on every room entry — so none of them costs a round; taken out of
   * the core's queue too when this process submitted them.
   */
  private async dropRedundantReleases(room: Session, recipientId: string): Promise<void> {
    const redundant = redundantReleases(readRoomEvents(room), recipientId)
    if (redundant.length === 0) return
    for (const row of redundant) appendRoomEvent(room, 'room/delivery-state', { id: row.id, dispatchSeq: row.dispatchSeq, memberId: row.memberId, state: 'cancelled', text: DUPLICATE_RELEASE_TEXT })
    await this.ctx.sessions.flush(room)
    for (const row of redundant) this.withdraw(String(room.id), row.id)
  }

  private async markSent(room: Session, relays: readonly RoomRelay[]): Promise<void> {
    if (relays.length === 0) return
    for (const relay of relays) appendRoomEvent(room, 'room/relay-resolved', { id: relay.id, state: 'sent' })
    await this.ctx.sessions.flush(room)
  }

  /** Main-agent member turn: a producer-sourced followup on the room's own agent. */
  private async runMainAgent(
    room: Session, member: RoomMember, cursor: number | undefined,
    text: string, _startedAt: number, relayIds: readonly string[], dispatchSeq: number | undefined,
    direct?: ReturnType<typeof createUserMessage>, delivery?: 'queue' | 'steer',
  ): Promise<RunOutcome> {
    const agent = this.ctx.agents.get(room.id)
    if (agent === undefined) {
      // Fail loud: the room's own agent is not live, the message goes nowhere.
      return { state: 'failed', error: 'the room session has no live agent' }
    }
    // A human message reaches the agent as itself: the room's additions
    // (briefing, room changes, notifications, held reports — never the
    // human's words again) wait for that turn's first step.
    const { prompt, carried, heldCarried } = assembleMemberPrompt(room, member, cursor, text, relayIds, dispatchSeq)
    const before = readRoomEvents(room).at(-1)?.seq ?? -1
    const entry = dispatchSeq === undefined ? undefined : readRoomEvents(room).find(event => event.seq === dispatchSeq)
    const authority = entry?.type === 'room/dispatch' ? entry.data.authority : undefined
    if (authority !== undefined) {
      const access = this.ctx.get('remoteAccess') as { decide(request: object): { kind: string } } | undefined
      if (access?.decide({ principal: JSON.parse(authority.principal), action: authority.action,
        resources: [{ kind: 'session', id: room.id }], args: JSON.parse(authority.args) }).kind !== 'allow') {
        throw new Error('Participant access was revoked or is unavailable')
      }
    }
    const message = direct ?? createUserMessage({ content: [{ type: 'text', text: prompt }],
      source: authority === undefined ? roomSource() : { kind: 'user', principal: JSON.parse(authority.principal) } })
    const steerable = agent as typeof agent & { readonly status?: string; steer?: (input: typeof message) => void; inject?: (input: typeof message) => void }
    const running = steerable.status === 'running' && typeof steerable.steer === 'function'
    if (direct !== undefined && prompt.trim() !== '') {
      if (delivery === 'steer' && running && typeof steerable.inject === 'function') {
        steerable.inject(createUserMessage({ content: [{ type: 'text', text: prompt.trim() }], source: roomSource() }))
      } else this.directExtras.set(String(direct.id), prompt.trim())
    }
    // Reports and explicit steer requests join a running turn at its next step.
    const source = dispatchSeq === undefined ? undefined : readRoomEvents(room).find(event => event.seq === dispatchSeq)
    const report = source?.type === 'room/dispatch' && source.data.origin === 'report'
    if ((report || delivery === 'steer') && running) steerable.steer!(message)
    else agent.followup(message)
    await this.markHeldReleased(room, member, heldCarried)
    await this.markSent(room, [
      ...carried,
      ...replay(readRoomEvents(room)).relays.filter(relay => relayIds.includes(relay.id)),
    ])
    // The followup's own turn converging to idle IS the run; the main agent's
    // reply is its ordinary assistant speech (no room/speech projection —
    // speech mirrors CLI members only). Its last assistant text is the
    // outcome a waiting sender's report quotes.
    await agent.whenIdle()
    if (direct !== undefined) {
      this.directMessages.delete(String(direct.id))
      this.directExtras.delete(String(direct.id))
    }
    const output = lastAssistantText(readRoomEvents(room), before)
    return { state: 'done', ...output === '' ? {} : { text: output } }
  }

  /**
   * CLI member turn through local-agent's execution entry `run()`, then the
   * speech mirror. The core decides first round vs continuation from its own
   * records (scope, cwd and model of a continuation come from there), queues
   * the round in the member's ledger under this delivery's key, evaluates the
   * prompt when the round reaches the head of that queue, and calls back at
   * admission — where room writes its running edges. The core's ledger is
   * the member's only queue (batch 5 S7).
   */
  private async runCliMember(
    room: Session, member: RoomMember, text: string, admitted: (execution?: LocalAgentExecutionAdmitted) => Promise<number>,
    relayIds: readonly string[], runId: string, deliveryId: string | undefined, dispatchSeq: number | undefined,
    follow: { executionId?: string },
  ): Promise<RunOutcome | typeof DROPPED> {
    const facade = probeLocalAgent(this.ctx)
    if (facade === undefined) {
      this.ctx.logger.warn(`room: cannot dispatch to "${member.name}": local-agent facade unavailable`)
      throw new Error('the local-agent delegation facade is unavailable')
    }
    // Roster invariant: cli members always carry a provider (invite enforces).
    const provider = member.provider ?? ''
    const identity = memberId(readRoomEvents(room), member)
    // The member's stable child identity: the roster's, else its room id —
    // the same id a prepared member is reserved under, so the first round
    // creates the child there and every later round names it before its
    // handle reaches the journal.
    const childSessionId = member.childSessionId ?? identity
    let startedAt: number | undefined
    // The human's `/compact` (alone, to this member) compacts its context
    // instead of prompting it: a compaction round (local-agent queues it like
    // any round), one transcript row, no reply.
    const compacting = isCompactDispatch(readRoomEvents(room), dispatchSeq)
    const prepared = member.childSessionId !== undefined && facade.isPreparedMember?.(member.childSessionId) === true
    if (compacting && (member.childSessionId === undefined || prepared)) {
      startedAt = await admitted()
      return { state: 'done', text: NOTHING_TO_COMPACT_TEXT }
    }
    const current = (): RoomMember | undefined => replay(readRoomEvents(room)).members.find(entry => memberId(readRoomEvents(room), entry) === identity)
    let carried: readonly RoomRelay[] = []
    let heldCarried: readonly number[] = []
    let dropped = false
    const stop = new AbortController()
    // Until the core admits it, this delivery can be withdrawn (the abort cancels its queued ledger row).
    const stopKey = deliveryId === undefined ? undefined : `${room.id}:${deliveryId}`
    if (stopKey !== undefined) this.queuedStops.set(stopKey, stop)
    const admittedNow = (): void => { if (stopKey !== undefined && this.queuedStops.get(stopKey) === stop) this.queuedStops.delete(stopKey) }
    // Evaluated when the core reaches this round: the prompt carries what the
    // member has not seen by then. A delivery settled while it waited (a
    // removal, a move-on) or a removed member never reaches the member.
    const input = async (): Promise<readonly ContentBlock[]> => {
      const now = current()
      const settledMeanwhile = deliveryId !== undefined && replay(readRoomEvents(room)).deliveries?.some(row => row.id === deliveryId && row.status !== 'queued') === true
      if (now === undefined || settledMeanwhile) {
        dropped = true
        stop.abort()
        throw new Error('room delivery settled before the member reached it')
      }
      if (compacting) return [{ type: 'text', text: COMPACT_COMMAND }]
      const selection = deliveryId === undefined ? undefined : await this.prepareBatch(room, now.name, deliveryId)
      const head = deliveryId === undefined ? undefined : replayDeliveries(readRoomEvents(room)).find(row => row.id === deliveryId)
      const source = readRoomEvents(room).find(event => event.type === 'room/dispatch' && event.seq === dispatchSeq)
      const latestText = head?.edited === true
        ? withAttachmentPaths(head.text, source?.type === 'room/dispatch' ? source.data.attachments : undefined)
        : text
      const cursor = previousCursor(readRoomEvents(room), now.name, dispatchSeq ?? Number.MAX_SAFE_INTEGER)
      const assembled = assembleMemberPrompt(room, now, cursor, latestText, relayIds, dispatchSeq)
      carried = assembled.carried
      heldCarried = assembled.heldCarried
      const prompt = [assembled.prompt, ...(selection?.candidates ?? []).map(row => queueBatchPrompt(readRoomEvents(room), row))].join('\n\n')
      return [{ type: 'text', text: prompt }]
    }
    const origin = readRoomEvents(room).find(event => event.seq === dispatchSeq)
    const authority = origin?.type === 'room/dispatch' ? origin.data.authority : undefined
    if (authority !== undefined && facade.participantExecutionVersion !== 1) throw new Error('This local-agent core cannot authorize participant execution')
    const { cause, task } = executionFacts(readRoomEvents(room), room.id, dispatchSeq, relayIds)
    // The creation identity matters to a first round only; the core ignores it
    // for a continuation. A prepared member keeps its prepared identity and
    // takes only the label.
    const create = member.childSessionId === undefined
      ? { label: member.name, ...member.model === undefined ? {} : { model: member.model }, ...member.effort === undefined ? {} : { effort: member.effort }, ...member.cwd === undefined ? {} : { cwd: member.cwd } }
      : prepared ? { label: member.name } : undefined
    const progress = (event: LocalAgentRunProgress): void => {
      if (event.kind !== 'settled') return
      const previous = readRoomEvents(room).filter(row => row.type === 'room/run-state' && row.data.runId === runId).at(-1)
      if (previous?.type !== 'room/run-state') return
      // Usage in one place (batch 5 S6): the round's spend is never copied
      // here. Calls carry theirs on the member log's assistant messages, the
      // CLI's own round total sits on the execution's end record, and the
      // timeline reads both through the core's readExecution. Only the
      // observed model and effort are the room's to note.
      if (event.observedModel === undefined && event.observedEffort === undefined) return
      appendRoomEvent(room, 'room/execution-metadata', { runId,
        ...event.observedModel === undefined ? {} : { model: event.observedModel },
        ...event.observedEffort === undefined ? {} : { effort: event.observedEffort },
      })
      void this.ctx.sessions.flush(room).catch(error => this.ctx.logger.warn(`room: execution metadata flush failed: ${String(error)}`))
    }
    let handle: LocalAgentExecutionHandle
    try {
      handle = await facade.run({
        parentSessionId: room.id,
        provider,
        member: { childSessionId, ...create === undefined ? {} : { create } },
        input,
        operation: compacting ? 'compact' : 'prompt',
        caller: 'room',
        ...authority === undefined ? {} : { authority },
        ...cause === undefined ? {} : { cause },
        ...task === undefined ? {} : { task },
        // One delivery is one execution: a retry or a recovery replay of the
        // same delivery is never admitted twice.
        key: deliveryId ?? (relayIds.length > 0 ? `relay:${relayIds.join(',')}` : runId),
        callerRef: runId,
        // The members page's queue row reads 「来自协作间：…」 (display only; an older core ignores it).
        ...compacting ? {} : { preview: previewOf(readRoomEvents(room), dispatchSeq, text) },
        signal: stop.signal,
        on: { admitted: async (execution) => { admittedNow(); startedAt = await admitted(execution) }, progress },
      })
    } catch (error) {
      admittedNow()
      // The core refuses a round of a member whose operator paused its queue
      // with typed input waiting: say where to clear it instead of a bare failure.
      const refused = this.refusal(error)
      throw refused === undefined ? error : new Error(refused)
    }
    void handle.settled.then(admittedNow, admittedNow)
    if (claimed.has(handle.executionId)) return DROPPED
    claimed.add(handle.executionId)
    // Released by run() once the outcome is journaled.
    follow.executionId = handle.executionId
    return await this.followCliRound(room, member, handle, {
      startedAt: () => startedAt, admitted, assembled: () => ({ carried, heldCarried, dropped }),
      relayIds, runId, deliveryId, dispatchSeq, compacting, childSessionId, facade,
    })
  }

  /**
   * Why the core refused a member round, in the room's words, when it was
   * the member's own state: its queue paused by the operator with typed
   * input waiting. Undefined for any other failure.
   */
  private refusal(error: unknown): string | undefined {
    return /inbox is paused/.test(faultMessage(error)) ? MEMBER_PAUSED_TEXT : undefined
  }

  /** The rest of a CLI round once the core queued it: publish, mirror, settle. */
  private async followCliRound(room: Session, member: RoomMember, handle: LocalAgentExecutionHandle, round: {
    readonly startedAt: () => number | undefined
    readonly admitted: (execution?: LocalAgentExecutionAdmitted) => Promise<number>
    readonly assembled: () => { readonly carried: readonly RoomRelay[]; readonly heldCarried: readonly number[]; readonly dropped: boolean }
    readonly relayIds: readonly string[]
    readonly runId: string
    readonly deliveryId: string | undefined
    readonly dispatchSeq: number | undefined
    readonly compacting: boolean
    readonly childSessionId: string
    readonly facade: LocalAgentFacade
  }): Promise<RunOutcome | typeof DROPPED> {
    const { relayIds, runId, dispatchSeq } = round
    const run = await handle.started.catch(() => undefined)
    if (run === undefined) {
      const settlement = await handle.settled
      if (round.assembled().dropped) return DROPPED
      const refused = settlement.outcome === 'done' ? undefined : this.refusal(settlement.error ?? '')
      if (refused !== undefined) return { state: 'failed', error: refused }
      // Ended before it started (a refused admission, a cancelled queue row),
      // or a replayed key whose execution already ended: nothing to mirror.
      return { state: settlement.outcome, ...settlement.error === undefined ? {} : { error: settlement.error }, turns: settlement.turns }
    }
    // A provider that never reported its admission: the run published, so it was admitted.
    if (round.startedAt() === undefined) await round.admitted({ executionId: handle.executionId, admittedAt: Date.now(), childFromSeq: 0 })
    const { carried, heldCarried } = round.assembled()
    try {
      if (member.childSessionId === undefined) {
        // The journal learns the member's child identity once it exists.
        appendRoomEvent(room, 'room/member-updated', { name: replay(readRoomEvents(room)).members.find(entry => entry.id === member.id)?.name ?? member.name, childSessionId: run.id })
      }
      await this.markSent(room, [
        ...carried,
        ...replay(readRoomEvents(room)).relays.filter(relay => relayIds.includes(relay.id)),
      ])
      await this.markHeldReleased(room, member, heldCarried)
      await this.ctx.sessions.flush(room)
    } catch (error) {
      // Native work already exists. Never claim a terminal room outcome while
      // that work is still active merely because publishing its handle failed.
      await handle.settled
      throw error
    }
    const result = await run.result
    const startedAt = round.startedAt() ?? Date.now()
    if (round.compacting) {
      // The core's compaction fact is in place once the execution settled.
      const settlement = await handle.settled
      return { ...await this.recordCompaction(room, member, runId, run.id, result, startedAt), turns: settlement.turns }
    }
    const output = runOutputText(result.output)
    const interrupted = result.stopReason === 'completed' ? undefined
      : result.stopReason === 'aborted' ? 'cancelled' as const : 'failed' as const
    // Who hears this round's reply: its own dispatch's recipient, else — a
    // round that continues one a restart cut off — the original's (D-3).
    const reportedTo = dispatchSeq === undefined ? undefined
      : reportRecipient(readRoomEvents(room), dispatchSeq)?.name ?? continuedRecipient(readRoomEvents(room), dispatchSeq, memberId(readRoomEvents(room), member))
    // The member's own closing message: per-message tools address it in its session.
    const closingMessageId = lastAssistantMessageId(this.ctx.sessions.get(run.id))
    const asks = askOffsets(readRoomEvents(room), runId, output)
    const speech = output !== '' || interrupted === undefined ? appendRoomEvent(room, 'room/speech', {
      member: replay(readRoomEvents(room)).members.find(entry => entry.id === member.id)?.name ?? member.name,
      text: output,
      ...asks.length === 0 ? {} : { asks },
      childSessionId: run.id,
      runId,
      ...closingMessageId === undefined ? {} : { messageId: closingMessageId },
      durationMs: Date.now() - startedAt,
      ...interrupted === undefined ? {} : { interrupted },
      ...reportedTo === undefined ? {} : { reportedTo },
    }) : undefined
    if (speech !== undefined) {
      floatRunningCards(room, speech.data.member)
      await this.ctx.sessions.flush(room)
    }
    // The execution's recorded turns arrive with its settlement (the speech
    // above never waits for it).
    const { turns } = await handle.settled
    if (result.stopReason === 'completed') {
      await this.ctx.sessions.flush(room)
      return { state: 'done', text: runOutputText(result.output), turns }
    } else if (result.stopReason === 'aborted') {
      return { state: 'cancelled', text: output, turns }
    } else {
      return { state: 'failed', text: output, error: `the member run ended with stopReason "${result.stopReason}"`, turns }
    }
  }

  /**
   * The room's row for a member's compaction round: its outcome and summary
   * from the member session's `local-agent/compaction` event recorded during
   * THIS run (the room never re-derives them, and never reads an earlier
   * run's) — its sizes and spend are read from that fact at display time,
   * never copied (batch 5 S6) — and no
   * speech — Kimi answers `/compact` with its summary, which is the row's,
   * not a reply. Whether the member reports compaction numbers is the core
   * fact's own mark (batch 5 S2: local-agent writes the fact for every
   * `/compact` execution, `unrecorded` when the provider reported none), never
   * room's guess: a fact marked unrecorded for its sizes and spend makes the
   * row `unreported`. A run whose range holds no fact (a core from before S2)
   * shows what it has — no numbers — and is not inferred to be unreported.
   */
  private async recordCompaction(
    room: Session, member: RoomMember, runId: string, childSessionId: string, result: { readonly stopReason: string; readonly diagnostic?: string },
    startedAt: number | undefined,
  ): Promise<RunOutcome> {
    const events = readRoomEvents(room)
    const compaction = runChildEvents(events, runId, this.ctx.sessions.get(SessionId(childSessionId))).findLast(event => event.type === 'local-agent/compaction')
    const data: Partial<LocalAgentCompactionEvent> = compaction?.type === 'local-agent/compaction' ? compaction.data : {}
    const outcome = data.outcome ?? (result.stopReason === 'completed' ? 'completed' : 'failed')
    const unreported = outcome === 'completed' && compactionUnreported(data)
    appendRoomEvent(room, 'room/member-compacted', {
      member: replay(events).members.find(entry => entry.id === member.id)?.name ?? member.name,
      // The fact's sizes and spend stay on the member log's compaction fact
      // (batch 5 S6): the row reads them through readExecution, never a copy.
      memberId: memberId(events, member), runId, outcome,
      ...data.summary === undefined ? {} : { summary: data.summary },
      ...outcome === 'completed' ? {} : { error: data.error ?? result.diagnostic ?? `compaction ${outcome}` },
      ...startedAt === undefined ? {} : { durationMs: Date.now() - startedAt },
      ...unreported ? { unreported: true as const } : {},
    })
    await this.ctx.sessions.flush(room)
    return outcome === 'completed'
      ? { state: 'done', text: unreported ? COMPACT_UNREPORTED_TEXT : COMPACTED_TEXT }
      : { state: 'failed', text: '', error: data.error ?? result.diagnostic ?? `compaction ${outcome}` }
  }

  /** Settle only this execution, preserving newer runs. */
  private async settle(
    room: Session, member: RoomMember, runId: string, startedAt: number, outcome: RunOutcome, executionId: string | undefined,
  ): Promise<RunOutcome> {
    const events = readRoomEvents(room)
    const currentMember = replay(events).members.find(entry => memberId(events, entry) === memberId(events, member))
    const memberName = currentMember?.name ?? member.name
    // A terminal edge since this run's running edge (a cancel, a stop) wins;
    // one before it (the 待对账 wait row of a delivery that waited) does not.
    const lastRunning = events.findLastIndex(event => event.type === 'room/run-state' && event.data.runId === runId && event.data.state === 'running')
    const terminal = events.find((event, index) => index > lastRunning && event.type === 'room/run-state' && event.data.runId === runId && event.data.state !== 'running')
    if (terminal?.type === 'room/run-state' && terminal.data.state !== 'running') {
      return { ...outcome, state: terminal.data.state, ...terminal.data.error === undefined ? {} : { error: terminal.data.error } }
    }
    const childSessionId = runChildSessionId(room.id, currentMember ?? member)
    const compactRun = events.some(event => event.type === 'room/run-state' && event.data.runId === runId && event.data.operation === 'compact')
    // An execution's round is its recorded turns (the settlement); a run
    // without one (the room's own agent) reads its range from childFromSeq.
    const childTurn = compactRun ? undefined
      : executionId !== undefined ? outcome.turns?.at(-1)
      : runChildTurn(events, runId, childSessionId === undefined ? undefined : this.ctx.sessions.get(childSessionId))
    appendRoomEvent(room, 'room/run-state', {
      member: memberName, runId, state: outcome.state, startedAt, elapsedMs: Date.now() - startedAt,
      ...childSessionId === undefined ? {} : { childSessionId },
      ...childTurn === undefined ? {} : { childTurn },
      ...executionId === undefined ? {} : { executionId },
      ...compactRun ? { operation: 'compact' as const } : {},
      ...outcome.error === undefined ? {} : { error: outcome.error },
    })
    await this.ctx.sessions.flush(room)
    return outcome
  }
}
