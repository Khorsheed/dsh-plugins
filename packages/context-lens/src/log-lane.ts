/**
 * The log lane: reconstructs requests from an on-disk session log, read through
 * the host's `sessionPersistence` service (which owns the root layout, the
 * zstd framing, and the format-version chain). Two drivers share one fold:
 *
 * - **Child scopes** — a `subagent_dsh` one-shot child runs in a NEW process,
 *   so the parent's `llm/stream` never sees its requests; the scope fills from
 *   the child's own log, incrementally (the cursor resumes at the consumed
 *   offset across panel queries).
 * - **Main-session backfill** — the panel otherwise shows only turns captured
 *   live since mount; the session's own log reconstructs the pre-mount history
 *   at log fidelity ({@link reconstructSession}), once per session.
 *
 * Honesty contract (one-shot child logs lack two things by design): no
 * `request/header` events means `config` stays `{}` until a header says
 * otherwise, and a missing system prompt never lands in the log, so the system
 * segment stays empty. Main-session logs carry both (`request/header` →
 * config + tools; `system/message` → rendered prompt blocks. New hosts carry
 * `contentIndex` / `noticeIndex` section attribution, preserved as named
 * fragments; legacy whole-prompt blocks remain unnamed. The lane never invents either.
 *
 * Each `assistant/message` (a settled, usage-carrying response) or
 * `assistant/attempt` (a settled failure) completes one request row.
 *
 * @module @khorsheed/dsh-context-lens/log-lane
 */
import { countToolCalls } from './tool-summary.ts'
import { communityEvent } from './plugin-events.ts'
import type { MessagesSearchRequest, RequestConfig, RequestUsage, ResponseSummary } from './types.ts'
import type { CapturedResponse } from './types.ts'
import type { AssistantStreamRecord } from '@deepseek-ai/dsh-llm'
import { responseFromSpans, toolExecutionFromMeta, type BlockSpan, type StoredRequest, type ToolExecutionInterval } from './store.ts'
import { contentHash, splitRequest, type ScopeFingerprint } from './segmenter.ts'
import type { ReplacementFact } from './changes.ts'
import { selfCauseOf, type SelfCause } from './room.ts'
import { AMBIENT_SOURCES, fromLogMessage, lastParagraph, messageKey, previewLine, serializeMessage, stripRoomPreamble, type CapturedMessage } from './messages.ts'

/** The structural minimum of one decoded session-log row (untrusted JSON). */
export interface SessionLogRow {
  type: string
  seq?: number
  time?: number
  data?: unknown
  ignorable?: true
  surfaceOp?: 'append' | { op: 'replace'; startSeq: number; endSeq: number }
  sourceEventSeqs?: number[]
}

/** What the lane asks of the host's persistence service (structural probe). */
export interface SessionLogHandle {
  read(offset?: number, length?: number): Promise<{ events: SessionLogRow[] }>
  close(): Promise<void>
}

/** The `sessionPersistence` service face this lane uses. */
export interface SessionLogReader {
  open(id: string, access: 'read'): Promise<SessionLogHandle>
}

/** Structural check for the probed `sessionPersistence` service. */
export function isSessionLogReader(value: unknown): value is SessionLogReader {
  return typeof value === 'object' && value !== null
    && typeof (value as { open?: unknown }).open === 'function'
}

/** A folded message plus its log position (fold order ≠ request membership). */
interface FoldedMessage {
  seq: number
  message: CapturedMessage
}

/** One delegation call correlated across tool/call → subagent/catalog → tool/result. */
export interface LogDelegation {
  /** The host turn that ran the delegation, when the log scopes it. */
  hostTurn?: number
  /** The delegating tool call; '' for a catalog-only child (an external agent no tool call started). */
  callId: string
  name: string
  at: number
  /** The call arguments' description (the subagent_dsh convention). */
  label?: string
  childId?: string
  catalogLabel?: string
  resultAt?: number
  isError?: boolean
  errorPreview?: string
}

/** Incremental per-log fold state; survives across refreshes (child lane) or one shot (backfill). */
export interface SessionLogCursor {
  /** Events consumed so far (the next read's offset). */
  consumed: number
  /** The log begins at its header/event zero, so request ordinals are anchored. */
  numberedFromStart: boolean
  /** Model-visible messages folded so far, in log order. */
  messages: FoldedMessage[]
  compactions: Map<string, { startedAt: number; hostTurn?: number; request?: BuiltLogRequest }>
  /** Usage-host steps already represented by a CLI compaction fact. */
  compactionSteps: Set<string>
  /** The latest step/start time — when the step was written. */
  stepStartAt: number | undefined
  /** The log mirrors an external agent (its descriptor names a provider that runs in its own process). */
  external?: boolean
  /**
   * The log carries local-agent execution records (`local-agent/execution`):
   * from the first one on, one `assistant/message` is one request, and a
   * request's start is what the log recorded, never guessed.
   */
  recorded?: boolean
  /** The execution whose start record is open (no end yet): every request read meanwhile is its. */
  openExecution?: string
  /** Legacy logs only: the latest event time that marks progress (not a live-stream checkpoint). */
  lastEventAt?: number
  /** Legacy logs only: the progress event before the latest step/start. */
  stepPrevAt?: number
  /**
   * Legacy logs only (no execution records): an external agent's step that
   * reported no usage waits to join the steps after it as one request (an
   * old mirror wrote one call as several steps with the usage on its last).
   */
  deferred?: { request: BuiltLogRequest; hostTurn: number | undefined; blocks: CapturedMessage['content'] }
  /** The latest request/header config, when the log carries any. */
  config: RequestConfig | undefined
  /** The latest request/header tool list, when the log carries any. */
  tools: { name: string; description: string; parameters: Record<string, unknown> }[] | undefined
  /** Read-only historical model streams supplied by the member's original CLI records. */
  modelStreams?: Map<string, readonly AssistantStreamRecord[]>
  /** Read-only request dispatch times supplied by the member's original CLI records. */
  requestStarts?: Map<string, number>
  /** Read-only historical tool execution intervals supplied by the member's original CLI records. */
  toolTimings?: Map<string, ToolExecutionInterval>
  /** tool/call times by callId. */
  callAt: Map<string, number>
  /** callId → tool name (tool-row labels). */
  callNames: Map<string, string>
  /** callId → the built request whose response issued it (exec attribution). */
  callOwners: Map<string, BuiltLogRequest>
  /** messageId → producing request's generation ms. */
  messageDurations: Map<string, number>
  /** The previous request's diff baseline. */
  previous: ScopeFingerprint | undefined
  /** Requests built so far (kept for late tool-exec closes). */
  requests: BuiltLogRequest[]
  /** The currently open host turn's number (turn/start … turn/end). */
  turnHost: number | undefined
  /** Whether the current turn already contributed its query preview. */
  turnQuerySeen: boolean
  /** Whether the current turn already named the non-human message that started it. */
  turnTriggerSeen: boolean
  /** Delegation calls awaiting their catalog/result. */
  pendingDelegations: Map<string, LogDelegation>
  /** Set once a read failed this cursor; the lane stops hammering a bad log. */
  broken: string | undefined
  /**
   * Whether a request of this host turn keeps its full segments. Every
   * request carries its whole context, so materializing a long log at once
   * grows with the square of its length; the backfill materializes only its
   * window and records the rest as bodiless rows. Absent: materialize all.
   */
  materialize?: (hostTurn: number | undefined, index: number) => boolean
  /** The last request's messages when it was not materialized (the next full one diffs against them). */
  previousMessages?: CapturedMessage[]
  previousToolNames?: string[]
}

/** A request row built from the log, before the store assigns its sequence. */
export type BuiltLogRequest = Omit<StoredRequest, 'seq' | 'sessionId' | 'scopeId' | 'turnSeq'>

/** Read the official auxiliary request structurally; malformed rows never become facts. */
export function messagesSearchRequestOf(data: Record<string, unknown>, row: Pick<SessionLogRow, 'seq' | 'time'>): MessagesSearchRequest | undefined {
  const endpoint = data['endpoint']
  const apiVersion = data['apiVersion']
  const body = data['body']
  if (typeof endpoint !== 'string' || endpoint === '' || typeof apiVersion !== 'string'
    || typeof body !== 'object' || body === null || Array.isArray(body)) return undefined
  const record = body as Record<string, unknown>
  const tools = Array.isArray(record['tools']) ? record['tools'] : []
  const searchTool = tools.find(tool => typeof tool === 'object' && tool !== null
    && (tool as { name?: unknown }).name === 'web_search') as { max_uses?: unknown } | undefined
  return {
    ...row.seq === undefined ? {} : { seq: row.seq },
    ...row.time === undefined ? {} : { at: row.time },
    endpoint,
    apiVersion,
    ...typeof record['model'] === 'string' ? { model: record['model'] } : {},
    ...typeof record['max_tokens'] === 'number' ? { maxTokens: record['max_tokens'] } : {},
    ...typeof searchTool?.max_uses === 'number' ? { maxUses: searchTool.max_uses } : {},
    body: record as MessagesSearchRequest['body'],
  }
}

/** Optional fold hooks beyond the request rows (the backfill driver uses them all). */
export interface FoldSink {
  turnStart?(hostTurn: number, at: number | undefined, seq?: number): void
  turnEnd?(hostTurn: number, reason: { kind: string; error?: { message?: string } }, at: number | undefined): void
  /** The turn's first human user message (the turn list's query preview). */
  queryText?(hostTurn: number | undefined, text: string, at: number | undefined): void
  /** The turn's first message from a non-human producer (the turn's trigger when no human spoke). */
  triggerText?(hostTurn: number | undefined, source: string, text: string): void
  /** Each committed assistant message id; the last one of a turn is its closing message. */
  closingMessage?(hostTurn: number | undefined, messageId: string): void
  /** One completed request, tagged with its host turn when the log scopes it. */
  request?(hostTurn: number | undefined, request: BuiltLogRequest): void
  /** One official auxiliary Messages request, tagged with its host turn when known. */
  searchRequest?(hostTurn: number | undefined, request: MessagesSearchRequest): void
  /** One delegation run, emitted when its tool/result lands (or at fold flush). */
  delegation?(delegation: LogDelegation): void
  /** A surface replacement the log implies without a replace op (a CLI member's compaction). */
  replacement?(fact: ReplacementFact): void
  /** One `local-agent/execution` record (a member execution's start or end). */
  execution?(record: ExecutionRecord): void
  /**
   * Every `subagent/catalog` row as written, whatever delegation call it may
   * bind to: a member log's rows name its CLI's own subagents (grandchild
   * sessions), which lens pairs by their execution records, never by order.
   */
  catalog?(childId: string, label: string | undefined, at: number | undefined): void
}

/** One `local-agent/execution` record, read structurally (lens keeps no dependency on local-agent). */
export type ExecutionRecord =
  | { phase: 'start'; executionId: string; operation: 'prompt' | 'compact'; caller?: string; cause?: Record<string, unknown>; task?: { sessionId: string; id: string }; at?: number }
  | { phase: 'end'; executionId: string; outcome?: string; turns: number[]; unrecorded: string[]; at?: number }

/** Structural read of a `local-agent/execution` payload; undefined when malformed. */
export function readExecutionRecord(data: Record<string, unknown>, at: number | undefined): ExecutionRecord | undefined {
  const executionId = data['executionId']
  if (typeof executionId !== 'string' || executionId === '') return undefined
  if (data['phase'] === 'start') {
    const cause = typeof data['cause'] === 'object' && data['cause'] !== null ? data['cause'] as Record<string, unknown> : undefined
    const task = data['task'] as { sessionId?: unknown; id?: unknown } | undefined
    return {
      phase: 'start', executionId,
      operation: data['operation'] === 'compact' ? 'compact' : 'prompt',
      ...typeof data['caller'] === 'string' ? { caller: data['caller'] } : {},
      ...cause === undefined ? {} : { cause },
      ...typeof task?.sessionId === 'string' && typeof task.id === 'string' ? { task: { sessionId: task.sessionId, id: task.id } } : {},
      ...at === undefined ? {} : { at },
    }
  }
  if (data['phase'] !== 'end') return undefined
  return {
    phase: 'end', executionId,
    ...typeof data['outcome'] === 'string' ? { outcome: data['outcome'] } : {},
    turns: Array.isArray(data['turns']) ? data['turns'].filter((turn): turn is number => typeof turn === 'number') : [],
    unrecorded: Array.isArray(data['unrecorded']) ? data['unrecorded'].filter((item): item is string => typeof item === 'string') : [],
    ...at === undefined ? {} : { at },
  }
}

/** A `cli-subagent` execution cause (local-agent member-cli-subagents), read structurally. */
export interface CliSubagentCause {
  /** The member's child session that called it. */
  sessionId?: string
  /** The member's `Agent`/`AgentSwarm`/`Task` tool call id. */
  callId: string
  /** The member execution the call ran in. */
  executionId?: string
  /** The subagent type (`explore`, `coder`, …). */
  name?: string
  /** Its place in an `AgentSwarm` call (0-based index). */
  group?: { index: number; size: number }
  background?: true
  resumed?: true
}

/** The `cli-subagent` cause of an execution start, or undefined for any other cause. */
export function cliSubagentCauseOf(cause: Record<string, unknown> | undefined): CliSubagentCause | undefined {
  if (cause?.['kind'] !== 'cli-subagent' || typeof cause['callId'] !== 'string' || cause['callId'] === '') return undefined
  const group = cause['group'] as { index?: unknown; size?: unknown } | undefined
  return {
    callId: cause['callId'],
    ...typeof cause['sessionId'] === 'string' ? { sessionId: cause['sessionId'] } : {},
    ...typeof cause['executionId'] === 'string' ? { executionId: cause['executionId'] } : {},
    ...typeof cause['name'] === 'string' && cause['name'] !== '' ? { name: cause['name'] } : {},
    ...typeof group?.index === 'number' && typeof group.size === 'number' ? { group: { index: group.index, size: group.size } } : {},
    ...cause['background'] === true ? { background: true as const } : {},
    ...cause['resumed'] === true ? { resumed: true as const } : {},
  }
}

/**
 * Subagent providers that run inside this host, so their requests pass
 * through the live capture. Every other provider (claude-local, codex-local,
 * kimi-cli, dsh-cli, …) is its own process, mirrored into its log after the
 * fact.
 */
export const IN_PROCESS_PROVIDERS: ReadonlySet<string> = new Set(['spawn', 'fork'])

/** Legacy logs only: a step/start this close to its answer was written after the call, not when it began. */
const MIRROR_LAG_MS = 50

/** A fresh cursor for one log. */
export function openCursor(): SessionLogCursor {
  return {
    consumed: 0,
    numberedFromStart: false,
    messages: [],
    compactions: new Map(),
    compactionSteps: new Set(),
    stepStartAt: undefined,
    config: undefined,
    tools: undefined,
    callAt: new Map(),
    callNames: new Map(),
    callOwners: new Map(),
    messageDurations: new Map(),
    previous: undefined,
    requests: [],
    turnHost: undefined,
    turnQuerySeen: false,
    turnTriggerSeen: false,
    pendingDelegations: new Map(),
    broken: undefined,
  }
}

/**
 * Fold new log rows into the cursor. Returns the requests completed by THIS
 * batch (the child-scope driver's whole output); the sink receives those plus
 * the turn/delegation structure (the backfill driver). Tool exec spans can
 * open and close in later batches, so pairing data lives on the cursor.
 */
export function foldLogRows(
  cursor: SessionLogCursor,
  rows: readonly SessionLogRow[],
  sink: FoldSink = {},
): BuiltLogRequest[] {
  const built: BuiltLogRequest[] = []
  for (const stored of rows) {
    const row = communityEvent(stored)
    if (row.type !== 'local-agent/compaction') continue
    const data = (typeof row.data === 'object' && row.data !== null ? row.data : {}) as Record<string, unknown>
    const mirror = data['mirror'] as { turn?: unknown; step?: unknown } | undefined
    if (typeof mirror?.turn === 'number' && typeof mirror.step === 'number') cursor.compactionSteps.add(`${mirror.turn}:${mirror.step}`)
  }
  for (const stored of rows) {
    const row = communityEvent(stored)
    if (cursor.consumed === 0) cursor.numberedFromStart = row.type === 'session' || row.seq === 0
    cursor.consumed += 1
    if (row.ignorable) continue
    const data = (typeof row.data === 'object' && row.data !== null ? row.data : {}) as Record<string, unknown>
    switch (row.type) {
      case 'turn/start': {
        const hostTurn = typeof data['turn'] === 'number' ? data['turn'] : undefined
        cursor.turnHost = hostTurn
        cursor.turnQuerySeen = false
        cursor.turnTriggerSeen = false
        if (hostTurn !== undefined) sink.turnStart?.(hostTurn, row.time, row.seq)
        break
      }
      case 'turn/end': {
        flushDeferred(cursor, built, sink)
        const hostTurn = typeof data['turn'] === 'number' ? data['turn'] : cursor.turnHost
        const reason = typeof data['reason'] === 'object' && data['reason'] !== null
          ? data['reason'] as { kind: string; error?: { message?: string } }
          : { kind: 'unknown' }
        if (hostTurn !== undefined) sink.turnEnd?.(hostTurn, reason, row.time)
        cursor.turnHost = undefined
        break
      }
      case 'step/start':
        cursor.stepStartAt = row.time
        if (cursor.lastEventAt === undefined) delete cursor.stepPrevAt
        else cursor.stepPrevAt = cursor.lastEventAt
        break
      case 'web/deepseek-search-llm-request': {
        const request = messagesSearchRequestOf(data, row)
        if (request !== undefined) sink.searchRequest?.(cursor.turnHost, request)
        break
      }
      case 'subagent/descriptor': {
        const provider = data['provider']
        if (typeof provider === 'string' && !IN_PROCESS_PROVIDERS.has(provider)) cursor.external = true
        break
      }
      case 'request/header': {
        const header = data['header'] as { config?: Record<string, unknown>; tools?: unknown } | undefined
        const config = header?.config
        if (config !== undefined) {
          cursor.config = {
            ...typeof config['provider'] === 'string' ? { provider: config['provider'] } : {},
            ...typeof config['model'] === 'string' ? { model: config['model'] } : {},
            ...typeof config['reasoningEffort'] === 'string' ? { reasoningEffort: config['reasoningEffort'] } : {},
            ...typeof config['temperature'] === 'number' ? { temperature: config['temperature'] } : {},
            ...typeof config['maxTokens'] === 'number' ? { maxTokens: config['maxTokens'] } : {},
          }
        }
        if (Array.isArray(header?.tools)) {
          cursor.tools = header.tools.filter(
            (tool): tool is { name: string; description: string; parameters: Record<string, unknown> } =>
              typeof tool === 'object' && tool !== null
              && typeof (tool as { name?: unknown }).name === 'string'
              && typeof (tool as { description?: unknown }).description === 'string'
              && typeof (tool as { parameters?: unknown }).parameters === 'object',
          )
        }
        break
      }
      case 'system/message':
      case 'developer/message': {
        for (const message of systemMessages(data['message'])) {
          message.sourceTurn = typeof data['turn'] === 'number' ? data['turn'] : cursor.turnHost
          placeMessage(cursor, row, message)
        }
        break
      }
      case 'user/message': {
        const message = fromLogMessage(data)
        if (message !== undefined) message.sourceTurn = cursor.turnHost
        if (message !== undefined) {
          placeMessage(cursor, row, message)
          if (!cursor.turnQuerySeen && message.sourceKind === 'user') {
            cursor.turnQuerySeen = true
            sink.queryText?.(cursor.turnHost, collapseQuery(serializeMessage(message)), row.time)
          } else if (!cursor.turnTriggerSeen && (row.surfaceOp === undefined || row.surfaceOp === 'append') && !AMBIENT_SOURCES.has(message.sourceKind)) {
            cursor.turnTriggerSeen = true
            sink.triggerText?.(cursor.turnHost, message.sourceKind, lastParagraph(serializeMessage(message)))
          }
        }
        break
      }
      case 'assistant/message': {
        const hostTurn = typeof data['turn'] === 'number' ? data['turn'] : cursor.turnHost
        if (cursor.deferred !== undefined && cursor.deferred.hostTurn !== hostTurn) flushDeferred(cursor, built, sink)
        const message = fromLogMessage(data['message'])
        if (typeof data['step'] === 'number' && cursor.compactionSteps.has(`${hostTurn}:${data['step']}`)) break
        if (message !== undefined && isMirrorAnnotation(cursor, data, message)) {
          // History, not a request: judged before buildRequest, so it neither
          // takes a request number nor moves the next request's diff baseline,
          // and it never ends or joins a waiting legacy call.
          message.sourceTurn = hostTurn
          placeMessage(cursor, row, message)
          break
        }
        const own = buildRequest(cursor, row, data, false)
        let request = own
        if (cursor.deferred !== undefined) {
          // The rest of the deferred call: it joins the request the call began.
          request = cursor.deferred.request
          const blocks = [...cursor.deferred.blocks, ...message?.content ?? []]
          cursor.deferred.blocks = blocks
          joinCall(request, own, blocks)
        }
        if (cursor.external === true && cursor.recorded !== true && own.usage === undefined && own.status !== 'failed') {
          cursor.deferred ??= { request, hostTurn, blocks: [...message?.content ?? []] }
        } else {
          delete cursor.deferred
          built.push(request)
          cursor.requests.push(request)
          sink.request?.(hostTurn, request)
        }
        if (message !== undefined) message.sourceTurn = typeof data['turn'] === 'number' ? data['turn'] : cursor.turnHost
        if (message !== undefined) {
          placeMessage(cursor, row, message)
          if (message.id !== undefined) {
            if (request.settledAt !== undefined) {
              cursor.messageDurations.set(message.id, request.settledAt - request.startedAt)
            }
            sink.closingMessage?.(hostTurn, message.id)
          }
          for (const block of message.content) {
            if (block.type === 'tool-call' && block.id !== undefined) {
              cursor.callOwners.set(block.id, request)
            }
          }
        }
        break
      }
      case 'assistant/attempt': {
        const request = buildRequest(cursor, row, data, true)
        built.push(request)
        cursor.requests.push(request)
        sink.request?.(typeof data['turn'] === 'number' ? data['turn'] : cursor.turnHost, request)
        break
      }
      case 'tool/call': {
        const callId = typeof data['callId'] === 'string' ? data['callId'] : undefined
        const name = typeof data['name'] === 'string' ? data['name'] : undefined
        if (callId !== undefined) {
          cursor.callAt.set(callId, row.time ?? 0)
          if (name !== undefined) cursor.callNames.set(callId, name)
          const owner = cursor.callOwners.get(callId)
          if (owner !== undefined && name !== undefined) {
            owner.execs.push({ callId, name, start: row.time ?? owner.settledAt ?? owner.startedAt })
          }
          if (name !== undefined && isDelegationTool(name)) {
            const delegation: LogDelegation = {
              ...typeof data['turn'] === 'number' ? { hostTurn: data['turn'] } : {},
              callId,
              name,
              at: row.time ?? 0,
              ...delegationLabel(typeof data['arguments'] === 'string' ? data['arguments'] : ''),
            }
            cursor.pendingDelegations.set(callId, delegation)
          }
        }
        break
      }
      case 'subagent/catalog': {
        const childId = typeof data['childId'] === 'string' ? data['childId'] : undefined
        if (childId !== undefined && childId.length > 0) {
          sink.catalog?.(childId, typeof data['label'] === 'string' && data['label'].length > 0 ? data['label'] : undefined, row.time)
          // FIFO bind: the catalog belongs to the oldest unbound delegation call.
          let bound = false
          for (const pending of cursor.pendingDelegations.values()) {
            if (pending.childId === undefined) {
              pending.childId = childId
              if (typeof data['label'] === 'string' && data['label'].length > 0) pending.catalogLabel = data['label']
              bound = true
              break
            }
          }
          // A child no tool call started (an external agent a provider or the
          // user brought in) still is a child of this turn: surface it as-is.
          if (!bound) {
            sink.delegation?.({
              ...cursor.turnHost === undefined ? {} : { hostTurn: cursor.turnHost },
              callId: '',
              name: 'subagent/catalog',
              at: row.time ?? 0,
              childId,
              ...typeof data['label'] === 'string' && data['label'].length > 0 ? { catalogLabel: data['label'] } : {},
            })
          }
        }
        break
      }
      case 'compaction/start': {
        const id = data['compactionId']
        if (typeof id === 'string') cursor.compactions.set(id, { startedAt: row.time ?? 0, ...typeof data['turn'] === 'number' ? { hostTurn: data['turn'] } : {} })
        break
      }
      case 'compaction/summary': {
        const request = buildCompaction(cursor, row, data)
        if (request) {
          const id = request.compaction!.id
          cursor.compactions.set(id, { ...cursor.compactions.get(id), startedAt: request.startedAt, request })
          built.push(request); sink.request?.(cursor.turnHost, request)
        }
        break
      }
      case 'local-agent/execution': {
        const record = readExecutionRecord(data, row.time)
        if (record === undefined) break
        if (cursor.recorded !== true) {
          // From here on the log records its executions: a legacy call still waiting to join closes as it is.
          flushDeferred(cursor, built, sink)
          cursor.recorded = true
        }
        if (record.phase === 'start') cursor.openExecution = record.executionId
        else {
          if (cursor.openExecution === record.executionId) delete cursor.openExecution
          // Only a whole-round usage exists: the step carrying it reads as the round's total.
          if (record.unrecorded.includes('per-call-usage')) {
            for (const request of cursor.requests) if (request.executionId === record.executionId && request.usage !== undefined) request.roundTotal = true
          }
        }
        sink.execution?.(record)
        break
      }
      case 'local-agent/compaction': {
        const request = buildCliCompaction(cursor, row, data)
        if (request) { built.push(request); sink.request?.(request.compaction!.hostTurn, request) }
        if (request?.status === 'ok') {
          const fact = applyCliCompaction(cursor, row, data, request.compaction!.id)
          if (fact !== undefined) sink.replacement?.(fact)
        }
        break
      }
      case 'compaction/end':
        if (typeof data['compactionId'] === 'string') cursor.compactions.delete(data['compactionId'])
        break
      case 'tool/result': {
        const message = fromLogMessage(data['message'])
        if (message !== undefined) message.sourceTurn = typeof data['turn'] === 'number' ? data['turn'] : cursor.turnHost
        if (message !== undefined) placeMessage(cursor, row, message)
        if (row.surfaceOp && row.surfaceOp !== 'append') break
        const callId = message?.toolCallId
          ?? (typeof data['toolCallId'] === 'string' ? data['toolCallId'] : undefined)
        if (callId !== undefined) {
          const execution = toolExecutionFromMeta(data['meta']) ?? cursor.toolTimings?.get(callId)
          const owner = cursor.callOwners.get(callId)
          const span = owner?.execs.find(exec => exec.callId === callId && exec.end === undefined)
          if (span !== undefined) {
            if (execution !== undefined) {
              span.start = execution.startedAt
              span.end = execution.endedAt
            } else if (row.time !== undefined) span.end = row.time
            span.isError = message?.isError === true
            if (message !== undefined) span.result = serializeMessage(message)
          }
          const delegation = cursor.pendingDelegations.get(callId)
          if (delegation !== undefined) {
            cursor.pendingDelegations.delete(callId)
            if (row.time !== undefined) delegation.resultAt = row.time
            delegation.isError = message?.isError === true
            if (delegation.isError && message !== undefined) {
              delegation.errorPreview = previewLine(serializeMessage(message))
            }
            sink.delegation?.(delegation)
          }
        }
        break
      }
      default:
        // Unknown / log-only rows carry no request information; ignorable
        // plugin rows (e.g. local-agent/stream) land here by design.
        break
    }
    if (row.time !== undefined && row.type !== 'local-agent/stream') cursor.lastEventAt = row.time
  }
  return built
}

/** One attributed block index in the incremental system-prompt log. */
interface SystemSectionBlock {
  name: string
  state: 'active' | 'retired' | 'notice'
  index: number
}

function blockIndex(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined
}

/** Split incremental system messages by section attribution without losing notice blocks. */
function systemMessages(raw: unknown): CapturedMessage[] {
  const whole = fromLogMessage(raw)
  if (whole === undefined || typeof raw !== 'object' || raw === null) return []
  const source = (raw as Record<string, unknown>)['source']
  if (typeof source !== 'object' || source === null) return [whole]
  const sections = (source as Record<string, unknown>)['sections']
  if (!Array.isArray(sections) || sections.length === 0) return [whole]
  const attributed = new Map<number, SystemSectionBlock>()
  for (const value of sections) {
    if (typeof value !== 'object' || value === null) continue
    const section = value as Record<string, unknown>
    if (typeof section['name'] !== 'string' || section['name'] === '') continue
    const state = section['state'] === 'active' ? 'active' : section['state'] === 'retired' ? 'retired' : undefined
    if (state === undefined) continue
    const notices = Array.isArray(section['noticeIndex']) ? section['noticeIndex'] : []
    const entries: SystemSectionBlock[] = []
    if (state === 'active') {
      const index = blockIndex(section['contentIndex'])
      if (index !== undefined) entries.push({ name: section['name'], state, index })
    }
    for (const value of notices) {
      const index = blockIndex(value)
      if (index !== undefined) entries.push({ name: section['name'], state: state === 'retired' ? 'retired' : 'notice', index })
    }
    for (const entry of entries) {
      if (entry.index >= whole.content.length || attributed.has(entry.index)) return [whole]
      attributed.set(entry.index, entry)
    }
  }
  if (attributed.size === 0) return [whole]
  return whole.content.map((block, index) => {
    const section = attributed.get(index)
    return {
      ...whole,
      content: [block],
      ...section === undefined ? {} : { sourceSection: section.name, sourceState: section.state },
    }
  })
}

/** Apply inclusive endpoints in CURRENT surface order (seq order may differ). */
function placeMessage(cursor: SessionLogCursor, row: SessionLogRow, message: CapturedMessage): void {
  const node = { seq: row.seq ?? cursor.consumed, message }
  const op = row.surfaceOp
  // Markerless legacy fixtures behave as append; native decoded logs carry the marker.
  if (op === undefined || op === 'append') { cursor.messages.push(node); return }
  let start = cursor.messages.findIndex(item => item.seq === op.startSeq)
  let end = cursor.messages.findIndex(item => item.seq === op.endSeq)
  if (op.op !== 'replace' || (start >= 0 && end >= 0 && end < start)) throw new Error(`Invalid context surface replacement at event ${row.seq}`)
  if (row.type !== 'system/message' && (start < 0 || end < 0)) throw new Error(`Invalid context surface replacement at event ${row.seq}`)
  // A later system prompt may name content an earlier compaction already removed.
  // It is still current content, not a corrupt log; splice only what remains.
  if (start < 0) start = end
  if (end < 0) end = start
  if (start < 0 && end < 0) { cursor.messages.push(node); return }
  if (row.type === 'tool/result') {
    const original = cursor.messages[start]!.message
    const beforeChars = original.pruning?.beforeChars ?? serializeMessage(original).length
    const afterChars = serializeMessage(message).length
    if (afterChars < beforeChars) message.pruning = { beforeChars, afterChars }
  }
  cursor.messages.splice(start, end - start + 1, node)
  const compression = message.compactionId === undefined ? undefined : cursor.compactions.get(message.compactionId)?.request?.compaction
  if (compression) compression.applied = true
}

/**
 * An external CLI member's compaction (local-agent's `local-agent/compaction`,
 * read structurally): one compaction request with the call's usage and the
 * CLI's summary as its output. The CLI's input is not in the log, so the
 * request carries none (inputPartial). It belongs to the turn it ran in (the
 * CLI's own, mid-turn); run between turns (`/compact`) it has no turn, only
 * the execution whose records bracket it (`executionId`). What the source
 * does not report (`unrecorded`) is carried as written.
 */
function buildCliCompaction(cursor: SessionLogCursor, row: SessionLogRow, data: Record<string, unknown>): BuiltLogRequest | undefined {
  const outcome = data['outcome']
  if (outcome !== 'completed' && outcome !== 'failed' && outcome !== 'cancelled') return undefined
  const num = (value: unknown): number | undefined => typeof value === 'number' && Number.isFinite(value) ? value : undefined
  const between = cursor.turnHost === undefined
  const hostTurn = cursor.turnHost
  // The call's input is the member's whole context at that moment — the
  // history this log already folded, under the same system prompt and tools
  // (kimi's llm.request kind:compaction: messageCount = the history,
  // droppedCount 0, the same prompt and tools hashes); only the CLI's own
  // compaction instruction is not in the log (inputPartial). It takes no
  // request number: its log index sits between the requests around it (a
  // body rebuild selects it by that index, like any bodiless request).
  const logIndex = cursor.requests.length - 0.5
  const temp = openCursor()
  temp.messages = cursor.messages
  if (cursor.tools !== undefined) temp.tools = cursor.tools
  if (cursor.materialize !== undefined) {
    const materialize = cursor.materialize
    temp.materialize = host => materialize(host, logIndex)
  }
  temp.turnHost = hostTurn
  temp.stepStartAt = num(data['startedAt']) ?? row.time
  temp.config = {
    ...cursor.config,
    ...typeof data['provider'] === 'string' ? { provider: data['provider'] } : {},
    ...typeof data['model'] === 'string' ? { model: data['model'] } : {},
  }
  const summary = typeof data['summary'] === 'string' && data['summary'] !== '' ? data['summary'] : undefined
  const endedAt = num(data['endedAt'])
  const ended: SessionLogRow = endedAt === undefined ? row : { ...row, time: endedAt }
  const result = buildRequest(temp, ended, {
    ...summary === undefined ? {} : { message: { role: 'assistant', content: [{ type: 'text', text: summary }] } },
    usage: data['usage'],
  }, outcome !== 'completed')
  const before = num(data['beforeTokens']), after = num(data['afterTokens'])
  const unrecorded = Array.isArray(data['unrecorded']) ? data['unrecorded'].filter((item): item is string => typeof item === 'string') : []
  return {
    ...result,
    logIndex,
    ...cursor.openExecution === undefined ? {} : { executionId: cursor.openExecution },
    ...outcome === 'completed' ? {} : { status: 'failed' as const, error: typeof data['error'] === 'string' ? data['error'] : `compaction ${outcome}` },
    responseSummary: { kind: 'compaction' }, purpose: 'compaction',
    compaction: {
      id: `cli:${row.seq ?? row.time ?? 0}`, applied: outcome === 'completed', inputPartial: true,
      ...hostTurn === undefined ? {} : { hostTurn },
      ...between ? { betweenTurns: true } : {},
      source: data['source'] === 'auto' ? 'auto' : 'manual',
      ...before === undefined ? {} : { beforeTokens: before },
      ...after === undefined ? {} : { afterTokens: after },
      ...unrecorded.length === 0 ? {} : { unrecorded },
    },
  }
}

/**
 * What a CLI member's compaction did to its context, applied to the folded
 * surface. The member log is append-only (a mirror never rewrites what it
 * wrote), so the replacement is implied, not recorded: the CLI kept the user
 * messages verbatim (kimi: `keptUserMessageCount`, the newest ones when it
 * kept fewer) and put one summary note in place of everything else — the text
 * the CLI itself put there (`contextSummary`), else its summary, else a
 * marker (Codex states none). The returned fact types the next request's
 * cache break as this compaction, linked to its request.
 */
function applyCliCompaction(cursor: SessionLogCursor, row: SessionLogRow, data: Record<string, unknown>, compactionId: string): ReplacementFact | undefined {
  const users = cursor.messages.filter(item => item.message.role === 'user')
  const keep = typeof data['keptUserMessages'] === 'number' && Number.isFinite(data['keptUserMessages'])
    ? users.slice(Math.max(0, users.length - data['keptUserMessages']))
    : users
  const kept = new Set(keep)
  const replaced = cursor.messages.filter(item => !kept.has(item))
  if (replaced.length === 0) return undefined
  const text = typeof data['contextSummary'] === 'string' && data['contextSummary'] !== '' ? data['contextSummary']
    : typeof data['summary'] === 'string' && data['summary'] !== '' ? data['summary']
      : '（CLI 未提供摘要）'
  const id = `cli-compaction:${row.seq ?? cursor.consumed}`
  const summary: CapturedMessage = { id, role: 'user', sourceKind: 'compact-checkpoint', compactionId, content: [{ type: 'text', text }] }
  cursor.messages = [...keep, { seq: row.seq ?? cursor.consumed, message: summary }]
  const replacedSeqs = replaced.map(item => item.seq)
  return {
    newId: id,
    replacedIds: replaced.map(item => item.message.id).filter((value): value is string => value !== undefined),
    kind: 'compaction',
    sourceKind: 'local-agent',
    sourceOp: data['source'] === 'auto' ? 'auto' : 'manual',
    ...row.seq === undefined ? {} : { eventSeq: row.seq },
    replacedSeqs,
    compactionId,
  }
}

/** Recover recorded model-backed summaries without inventing the missing instruction. */
function buildCompaction(cursor: SessionLogCursor, row: SessionLogRow, data: Record<string, unknown>): BuiltLogRequest | undefined {
  const id = data['compactionId']
  if (typeof id !== 'string' || (data['llmStreamCall'] !== true && data['usage'] === undefined)) return undefined
  const start = cursor.compactions.get(id)
  const seqs = Array.isArray(data['shadowedSeqs']) ? data['shadowedSeqs'] : []
  const selected = new Set(seqs)
  const region = cursor.messages.filter(item => selected.has(item.seq))
  const summary = fromLogMessage({ role: 'assistant', content: data['summary'] })
  if (!summary) return undefined
  const temp = openCursor()
  if (cursor.materialize !== undefined) temp.materialize = cursor.materialize
  temp.turnHost = start?.hostTurn
  // The summarize call replays the conversation prefix: the system head at
  // surface node 0, the header's tools, then the region (compaction-basic
  // buildSummarizationInput). Only its trailing instruction lives in host
  // code rather than the log, so the request stays inputPartial.
  const head = cursor.messages[0]
  temp.messages = head !== undefined && head.message.role === 'system' && !selected.has(head.seq) ? [head, ...region] : region
  if (cursor.tools !== undefined) temp.tools = cursor.tools
  temp.stepStartAt = start?.startedAt ?? row.time
  temp.config = {
    ...typeof data['provider'] === 'string' ? { provider: data['provider'] } : {},
    ...typeof data['model'] === 'string' ? { model: data['model'] } : {},
    ...typeof data['maxTokens'] === 'number' ? { maxTokens: data['maxTokens'] } : {},
  }
  const result = buildRequest(temp, row, { message: { role: 'assistant', content: data['summary'] }, usage: data['usage'] }, false)
  return { ...result, responseSummary: { kind: 'compaction' }, purpose: 'compaction', compaction: {
    id, applied: false, ...start?.hostTurn === undefined ? {} : { hostTurn: start.hostTurn },
    ...Array.isArray(data['shadowedSeqs']) && region.length === seqs.length ? { replacedCount: region.length, replacedChars: region.reduce((n, item) => n + serializeMessage(item.message).length, 0) } : {}, inputPartial: true,
  } }
}

/**
 * One-shot reconstruction of a whole session log into turns (the main-session
 * backfill). Requests group by their host turn number (step-scoped events
 * carry it; a torn bracket falls back to the fold's open-turn state). Turns
 * never closed by a turn/end (a crash) come out with `endReasonKind` unset.
 */
export function reconstructSession(
  rows: readonly SessionLogRow[],
  materialize?: (hostTurn: number | undefined, index: number) => boolean,
  onReplacement?: (fact: ReplacementFact) => void,
  timing?: { streams?: Map<string, readonly AssistantStreamRecord[]>; requestStarts?: Map<string, number>; toolTimings?: Map<string, ToolExecutionInterval> },
): LogTurn[] {
  const cursor = openCursor()
  if (materialize !== undefined) cursor.materialize = materialize
  cursor.modelStreams = timing?.streams ?? new Map()
  cursor.requestStarts = timing?.requestStarts ?? new Map()
  cursor.toolTimings = timing?.toolTimings ?? new Map()
  const turns: LogTurn[] = []
  const byHostTurn = new Map<number, LogTurn>()
  // Children catalogued outside any turn (a room member run started by a
  // human dispatch) gather in one holder the store files as room members.
  const orphans: LogDelegation[] = []
  const place = (delegation: LogDelegation): void => {
    const turn = turnFor(delegation.hostTurn, delegation.at)
    if (turn !== undefined) turn.delegations.push(delegation)
    else if (delegation.childId !== undefined) orphans.push(delegation)
  }
  const turnFor = (hostTurn: number | undefined, at: number | undefined): LogTurn | undefined => {
    if (hostTurn === undefined) return undefined
    let turn = byHostTurn.get(hostTurn)
    if (turn === undefined) {
      turn = {
        hostTurn,
        query: '',
        ...at === undefined ? { startedAt: 0 } : { startedAt: at },
        requests: [],
        delegations: [],
      }
      byHostTurn.set(hostTurn, turn)
      turns.push(turn)
    } else if (turn.startedAt === 0 && at !== undefined) {
      turn.startedAt = at
    }
    return turn
  }
  // Execution starts by id: a turn opened inside a `self` execution is that round (its header says why it ran).
  const starts = new Map<string, Extract<ExecutionRecord, { phase: 'start' }>>()
  const markSelf = (turn: LogTurn | undefined, executionId: string | undefined): void => {
    const cause = executionId === undefined ? undefined : selfCauseOf(starts.get(executionId)?.cause)
    if (turn !== undefined && cause !== undefined && turn.selfCause === undefined) turn.selfCause = { ...cause, executionId: executionId! }
  }
  const sink: FoldSink = {
    turnStart: (hostTurn, at, seq) => {
      const turn = turnFor(hostTurn, at)
      if (turn !== undefined && seq !== undefined && turn.startSeq === undefined) turn.startSeq = seq
      markSelf(turn, cursor.openExecution)
    },
    execution: (record) => {
      if (record.phase === 'start') starts.set(record.executionId, record)
      else for (const hostTurn of record.turns) markSelf(byHostTurn.get(hostTurn), record.executionId)
    },
    turnEnd: (hostTurn, reason, at) => {
      const turn = turnFor(hostTurn, at)
      if (turn === undefined) return
      if (at !== undefined) turn.endedAt = at
      turn.endReasonKind = reason.kind
      if (reason.kind === 'error' && reason.error?.message !== undefined) turn.endError = reason.error.message
    },
    queryText: (hostTurn, text, at) => {
      const turn = turnFor(hostTurn, at)
      if (turn !== undefined && turn.query === '') turn.query = text
    },
    triggerText: (hostTurn, source, text) => {
      const turn = turnFor(hostTurn, undefined)
      if (turn !== undefined && turn.trigger === undefined) turn.trigger = { source, text }
    },
    closingMessage: (hostTurn, messageId) => {
      const turn = turnFor(hostTurn, undefined)
      if (turn !== undefined) turn.closingMessageId = messageId
    },
    request: (hostTurn, request) => {
      if (request.compaction) {
        turns.push({ hostTurn: -turns.length - 1, purpose: 'compaction', query: 'compaction', startedAt: request.startedAt, endedAt: request.settledAt ?? request.startedAt, endReasonKind: 'completed', requests: [request], delegations: [] })
      } else turnFor(hostTurn, request.startedAt)?.requests.push(request)
    },
    delegation: (delegation) => {
      place(delegation)
    },
    searchRequest: (hostTurn, request) => {
      const turn = turnFor(hostTurn, request.at)
      if (turn !== undefined) (turn.searchRequests ??= []).push(request)
    },
    ...onReplacement === undefined ? {} : { replacement: onReplacement },
  }
  foldLogRows(cursor, rows, sink)
  // An external call still in progress shows the steps it wrote so far.
  flushDeferred(cursor, [], sink)
  // A delegation whose result never landed (a crashed turn) still surfaces.
  for (const pending of cursor.pendingDelegations.values()) place(pending)
  if (orphans.length > 0) {
    turns.push({ hostTurn: -1, purpose: 'room-members', query: '', startedAt: orphans[0]!.at, endedAt: orphans.at(-1)!.at, endReasonKind: 'completed', requests: [], delegations: orphans })
  }
  return turns
}

/** One reconstructed turn (the store turns this into a TurnRecord). */
export interface LogTurn {
  hostTurn: number
  purpose?: string
  query: string
  /** First non-human message of the turn: who started it when no human did. */
  trigger?: { source: string; text: string }
  /** The turn is a round the member's CLI opened itself (a `self` execution): why, and which execution. */
  selfCause?: SelfCause & { executionId: string }
  /** The `turn/start` row's seq (the chat's history-jump target). */
  startSeq?: number
  startedAt: number
  endedAt?: number
  closingMessageId?: string
  /** The turn/end reason kind; absent when the log never closed the turn. */
  endReasonKind?: string
  endError?: string
  /** Auxiliary Messages calls are facts about this turn, not additional model-request rows. */
  searchRequests?: MessagesSearchRequest[]
  requests: BuiltLogRequest[]
  delegations: LogDelegation[]
}

/** The delegation tool family whose calls pair with `subagent/catalog` events. */
function isDelegationTool(name: string): boolean {
  return /^subagent[_-]/.test(name)
}

/** The delegation label out of the call arguments (`description` is the subagent_dsh convention). */
function delegationLabel(args: string): { label?: string } {
  try {
    const parsed: unknown = JSON.parse(args)
    if (typeof parsed === 'object' && parsed !== null) {
      const description = (parsed as { description?: unknown }).description
      if (typeof description === 'string' && description.length > 0) return { label: description }
    }
  } catch {
    // Unparseable model arguments simply carry no label.
  }
  return {}
}

/** The turn-list query preview: the message's own words (no room preamble), one collapsed line, capped. */
function collapseQuery(text: string): string {
  return stripRoomPreamble(text).replace(/\s+/g, ' ').trim().slice(0, 120)
}

/**
 * A log without request headers (an external agent's child: its CLI owns the
 * request) still names who answered on the assistant message's source; the
 * rest of the request config was never recorded and stays absent.
 */
function configFromSource(raw: unknown): RequestConfig {
  const source = (typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>)['source'] : undefined) as Record<string, unknown> | undefined
  return {
    ...typeof source?.['provider'] === 'string' ? { provider: source['provider'] } : {},
    ...typeof source?.['model'] === 'string' ? { model: source['model'] } : {},
  }
}

/** Resolve a missing stream by native coordinate or an unambiguous content identity. */
function historicalStream(
  cursor: SessionLogCursor,
  hostTurn: number | undefined,
  step: unknown,
  rawMessage: unknown,
): { key: string; stream: readonly AssistantStreamRecord[] } | undefined {
  const key = `${hostTurn}:${String(step)}`
  const direct = cursor.modelStreams?.get(key)
  const message = fromLogMessage(rawMessage)
  if (message === undefined) return direct === undefined ? undefined : { key, stream: direct }
  const callIds = message.content.flatMap(block => block.type === 'tool-call' && block.id !== undefined ? [block.id] : []).sort()
  const wantedTexts = message.content.flatMap((block): [string, string][] => block.type === 'text' || block.type === 'reasoning' ? [[block.type, block.text ?? '']] : [])
  const project = (stream: readonly AssistantStreamRecord[]): readonly AssistantStreamRecord[] | undefined => {
    const ids: string[] = []
    const texts: { index: number; value: [string, string] }[] = []
    for (const record of stream) {
      if (record.type !== 'chunk' || record.chunk.type !== 'block-end') continue
      const block = record.chunk.block
      if (block.type === 'tool-call') {
        if (block.id !== undefined) ids.push(block.id)
      } else if (block.type === 'text' || block.type === 'reasoning') texts.push({ index: record.chunk.index, value: [block.type, block.text ?? ''] })
    }
    if (callIds.length > 0 && ids.sort().join('\0') !== callIds.join('\0')) return undefined
    const textStarts = wantedTexts.length === 0 ? [-1] : texts.flatMap((_, start) =>
      wantedTexts.every((value, index) => texts[start + index]?.value[0] === value[0] && texts[start + index]?.value[1] === value[1]) ? [start] : [])
    if (textStarts.length !== 1) return undefined
    const textStart = textStarts[0]!
    const selectedText = new Set(texts.slice(Math.max(0, textStart), Math.max(0, textStart) + wantedTexts.length).map(block => block.index))
    const projected = stream.filter(record => record.type !== 'chunk'
      || (callIds.length > 0 && (record.chunk.type === 'block-start' && record.chunk.blockType === 'tool-call'
        || record.chunk.type === 'block-end' && record.chunk.block.type === 'tool-call'))
      || ((record.chunk.type === 'block-start' || record.chunk.type === 'block-end') && selectedText.has(record.chunk.index)))
    return projected.length === 0 ? undefined : projected
  }
  if (direct !== undefined) {
    const stream = project(direct)
    if (stream !== undefined) return { key, stream }
  }
  const matches: { key: string; stream: readonly AssistantStreamRecord[] }[] = []
  for (const [candidateKey, original] of cursor.modelStreams ?? []) {
    if (!candidateKey.startsWith(`${hostTurn}:`)) continue
    const stream = project(original)
    if (stream !== undefined) matches.push({ key: candidateKey, stream })
  }
  return matches.length === 1 ? matches[0] : undefined
}

/** One settled request out of its assistant event: stream timing, usage, and the segment split. */
function buildRequest(
  cursor: SessionLogCursor,
  row: SessionLogRow,
  data: Record<string, unknown>,
  failed: boolean,
): BuiltLogRequest {
  const written = cursor.stepStartAt ?? row.time ?? 0
  // Legacy logs only: written with its answer, the step opened after the call
  // was over, so the call is taken to start at the previous event. A log with
  // execution records keeps what it recorded (below).
  const late = cursor.recorded !== true && cursor.external === true && row.time !== undefined && row.time - written < MIRROR_LAG_MS && cursor.stepPrevAt !== undefined
  const inferredStartedAt = late ? cursor.stepPrevAt! : written
  const mirroredSettledAt = row.time ?? inferredStartedAt
  const hostTurn = typeof data['turn'] === 'number' ? data['turn'] : cursor.turnHost
  const historyKey = `${hostTurn}:${String(data['step'])}`
  const history = historicalStream(cursor, hostTurn, data['step'], data['message'])
  let stream: readonly unknown[] = Array.isArray(data['stream']) ? data['stream'] : []
  if (stream.length === 0) stream = history?.stream ?? []
  const streamFacts = readStream(stream)
  // A mirror writes the step after its model call, never at dispatch. Only
  // original request records can replace the legacy previous-event estimate.
  const requestStart = cursor.requestStarts?.get(history?.key ?? historyKey)
  // A recorded external log with no original dispatch time: the stream's own
  // first chunk when it has one, else the step's write time, marked as such.
  const recordedOnly = cursor.recorded === true && cursor.external === true && requestStart === undefined
  const startedAt = requestStart !== undefined
    ? Math.min(requestStart, streamFacts.firstChunkAt ?? requestStart)
    : recordedOnly ? streamFacts.firstChunkAt ?? written : inferredStartedAt
  const blockEnds = streamFacts.blocks.flatMap(block => block.end === undefined ? [] : [block.end])
  const callsComplete = streamFacts.blocks.filter(block => block.kind === 'tool-call')
    .every(block => block.callId !== undefined && typeof cursor.toolTimings?.get(block.callId)?.endedAt === 'number')
  const settledAt = requestStart !== undefined && blockEnds.length > 0 && callsComplete
    ? Math.max(requestStart, ...blockEnds, ...streamFacts.blocks.flatMap(block => block.callId === undefined ? [] : [cursor.toolTimings?.get(block.callId)?.endedAt ?? Number.NEGATIVE_INFINITY]))
    : mirroredSettledAt
  const usage = readUsage(data['usage'])
  const messages = cursor.messages.map(folded => folded.message)
    .filter(message => message.content.length > 0 || message.role !== 'system' && message.role !== 'developer' && message.role !== 'assistant')
  let segments: ReturnType<typeof splitRequest>
  // The request's position among this log's requests (a merged external call keeps its first step's).
  const logIndex = cursor.requests.length
  const bodiless = cursor.materialize?.(hostTurn, logIndex) === false
  if (bodiless) {
    // Outside the window: keep the structure, not the copied context.
    cursor.previousMessages = messages
    cursor.previousToolNames = (cursor.tools ?? []).map(tool => tool.name)
    cursor.previous = undefined
    segments = { system: [], tools: [], history: [], added: [], totalChars: 0, fingerprint: { messageKeys: [], toolNames: [] } }
  } else {
    if (cursor.previous === undefined && cursor.previousMessages !== undefined) {
      cursor.previous = { messageKeys: cursor.previousMessages.map(message => messageKey(message, contentHash)), toolNames: cursor.previousToolNames ?? [] }
    }
    delete cursor.previousMessages
    segments = splitRequest({
      messages,
      ...cursor.tools === undefined ? {} : { tools: cursor.tools },
      context: {
        ...cursor.previous === undefined ? {} : { previous: cursor.previous },
        assemblies: [],
        resolveToolName: callId => cursor.callNames.get(callId),
        durationFor: messageId => cursor.messageDurations.get(messageId),
      },
    })
    cursor.previous = segments.fingerprint
  }

  const message = failed ? undefined : fromLogMessage(data['message'])
  const blocks = message !== undefined
    ? spansFromMessage(message, streamFacts, startedAt)
    : streamFacts.blocks
  // The response's own content: the committed message is authoritative; an
  // attempt (failed) keeps whatever its stream delivered.
  const response = message !== undefined
    ? responseFromMessage(message)
    : responseFromSpans(streamFacts.blocks)

  const finish = streamFacts.finish
  const error = failed
    ? (finish?.failure ?? 'attempt settled without a committed message')
    : undefined
  const finishKind = finish?.kind
  return {
    ...cursor.numberedFromStart ? { requestNumber: cursor.requests.length + 1 } : {},
    logIndex,
    ...cursor.openExecution === undefined ? {} : { executionId: cursor.openExecution },
    ...recordedOnly && streamFacts.firstChunkAt === undefined ? { startUnrecorded: true as const } : {},
    ...bodiless ? { bodiless: true as const } : {},
    ...hostTurn === undefined ? {} : { hostTurn },
    startedAt,
    status: failed ? 'failed' : 'ok',
    ...error === undefined ? {} : { error },
    config: cursor.config ?? configFromSource(data['message']),
    ...usage === undefined ? {} : { usage },
    responseSummary: message !== undefined ? summarizeMessage(message) : summarizeBlocks(streamFacts.blocks),
    ...response === undefined ? {} : { response },
    segments: {
      system: segments.system,
      tools: segments.tools,
      history: segments.history,
      added: segments.added,
    },
    totalChars: segments.totalChars,
    ...streamFacts.firstChunkAt === undefined ? {} : { firstChunkAt: streamFacts.firstChunkAt },
    settledAt,
    ...finishKind === undefined ? {} : { finishKind },
    blocks,
    execs: [],
    fingerprint: segments.fingerprint,
  }
}

/** Block spans for a committed response: stream timing with the message's tool-call identity. */
function spansFromMessage(
  message: CapturedMessage,
  facts: StreamFacts,
  fallbackStart: number,
): BlockSpan[] {
  const calls = message.content.filter(block => block.type === 'tool-call')
  const spans = facts.blocks.map(span => ({ ...span }))
  for (const span of spans) {
    if (span.kind !== 'tool-call') continue
    // The stream's block-end carries the assembled block on the in-process
    // lane; the log's compact records do too (raw chunk records), so the span
    // may already know its call. Match by stream order otherwise.
    if (span.callId !== undefined) continue
    const call = calls.find(block => block.id !== undefined
      && !spans.some(other => other !== span && other.callId === block.id))
    if (call?.id !== undefined) {
      span.callId = call.id
      if (call.name !== undefined) span.toolName = call.name
      if (call.arguments !== undefined) span.args = call.arguments
    }
  }
  if (spans.length === 0 && message.content.length > 0) {
    // A response with no surviving block records (compact runs only): one
    // coarse span keeps the lane honest about when the response was live.
    return [{ kind: 'text', index: 0, start: facts.firstChunkAt ?? fallbackStart }]
  }
  return spans
}

/** A deferred call's step that never got its usage step still counts as a request. */
function flushDeferred(cursor: SessionLogCursor, built: BuiltLogRequest[], sink: FoldSink): void {
  const deferred = cursor.deferred
  if (deferred === undefined) return
  delete cursor.deferred
  built.push(deferred.request)
  cursor.requests.push(deferred.request)
  sink.request?.(deferred.hostTurn, deferred.request)
}

/**
 * A mirror annotation: an external agent's `assistant/message` carrying only
 * reasoning/text, with no usage and an empty LOGGED model stream (judged on
 * the row itself, before any read-time `harness.timing` enrichment). No
 * provider writes a real model call that way — every mirrored call carries
 * its usage or its stream — but mirrors did write such steps for content they
 * had only from a live preview (kimi live's gap fill sealed a later call's
 * streamed reasoning as its own step until 2026-11-06; a non-text chunk's
 * placeholder). Structural, in recorded and unrecorded logs alike; usage, a
 * logged stream, or an `interrupted` mark (a stopped round's cut-off partial,
 * written from live text) always makes it a request.
 */
function isMirrorAnnotation(cursor: SessionLogCursor, data: Record<string, unknown>, message: CapturedMessage): boolean {
  if (cursor.external !== true || readUsage(data['usage']) !== undefined || data['interrupted'] === true) return false
  if (Array.isArray(data['stream']) && data['stream'].length > 0) return false
  return message.content.length > 0 && message.content.every(block => block.type === 'text' || block.type === 'reasoning')
}

/** Fold one more step of a call into the request the call began (its input stays the first step's). */
function joinCall(request: BuiltLogRequest, step: BuiltLogRequest, blocks: CapturedMessage['content']): void {
  const message = { role: 'assistant', content: blocks } as CapturedMessage
  const response = responseFromMessage(message)
  if (response !== undefined) request.response = response
  request.responseSummary = summarizeMessage(message)
  request.status = step.status
  if (step.error !== undefined) request.error = step.error
  if (step.usage !== undefined) request.usage = step.usage
  if (step.firstChunkAt !== undefined) request.firstChunkAt = Math.min(request.firstChunkAt ?? step.firstChunkAt, step.firstChunkAt)
  if (step.settledAt !== undefined) request.settledAt = step.settledAt
  if (step.finishKind !== undefined) request.finishKind = step.finishKind
  request.blocks.push(...step.blocks)
  request.execs.push(...step.execs)
}

/** The response's own content from a committed assistant message (authoritative). */
function responseFromMessage(message: CapturedMessage): CapturedResponse | undefined {
  const reasoning = message.content
    .filter(block => block.type === 'reasoning')
    .map(block => block.text ?? '')
    .join('')
  const text = message.content
    .filter(block => block.type === 'text')
    .map(block => block.text ?? '')
    .join('')
  const toolCalls = message.content
    .filter(block => block.type === 'tool-call' && block.name !== undefined)
    .map(block => ({ ...block.id === undefined ? {} : { callId: block.id }, name: block.name as string, arguments: block.arguments ?? '' }))
  if (reasoning === '' && text === '' && toolCalls.length === 0) return undefined
  return {
    ...reasoning === '' ? {} : { reasoning },
    ...text === '' ? {} : { text },
    toolCalls,
  }
}

/** The response hint from a committed message's blocks (structured 明细头锚点). */
function summarizeMessage(message: CapturedMessage): ResponseSummary {
  const calls = message.content.filter(block => block.type === 'tool-call' && block.name !== undefined)
  if (calls.length > 0) {
    const first = calls[0] as CapturedMessage['content'][number]
    const hint = hintFromArgs(first.arguments)
    return {
      kind: 'tool',
      name: first.name as string,
      ...hint === undefined ? {} : { hint },
      ...calls.length > 1 ? { more: calls.length - 1, toolCounts: countToolCalls(calls.map(call => call.name as string)) } : {},
    }
  }
  const hasText = message.content.some(block => block.type === 'text' && (block.text ?? '').trim().length > 0)
  if (hasText) return { kind: 'text' }
  const hasReasoning = message.content.some(block => block.type === 'reasoning' && (block.text ?? '').trim().length > 0)
  return hasReasoning ? { kind: 'reasoning' } : { kind: 'none' }
}

/** The response summary when only stream spans survived (an attempt). */
function summarizeBlocks(blocks: readonly BlockSpan[]): ResponseSummary {
  const calls = blocks.filter(block => block.kind === 'tool-call' && block.toolName !== undefined)
  if (calls.length === 0) {
    if (blocks.some(block => block.kind === 'text')) return { kind: 'text' }
    return blocks.some(block => block.kind === 'reasoning') ? { kind: 'reasoning' } : { kind: 'none' }
  }
  const first = calls[0] as BlockSpan
  const hint = hintFromArgs(first.args)
  return {
    kind: 'tool',
    name: first.toolName as string,
    ...hint === undefined ? {} : { hint },
    ...calls.length > 1 ? { more: calls.length - 1, toolCounts: countToolCalls(calls.map(call => call.toolName as string)) } : {},
  }
}

/** The one-line argument hint — the reference reconstruction's key order. */
function hintFromArgs(args: string | undefined): string | undefined {
  if (args === undefined) return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(args)
  } catch {
    return undefined
  }
  if (typeof parsed !== 'object' || parsed === null) return undefined
  const value = parsed as Record<string, unknown>
  const what = value['what']
  if (typeof what === 'string' && what.length > 0) return previewLine(what, 40)
  const file = value['file_path'] ?? value['path'] ?? value['filePath']
  if (typeof file === 'string' && file.length > 0) return previewLine(file.split('/').pop() ?? file, 40)
  const purpose = value['for']
  if (typeof purpose === 'string' && purpose.length > 0) return previewLine(purpose, 40)
  const description = value['description']
  if (typeof description === 'string' && description.length > 0) return previewLine(description, 40)
  return undefined
}

interface StreamFacts {
  firstChunkAt?: number
  blocks: BlockSpan[]
  finish?: { kind: string; failure?: string }
}

/**
 * Block timing out of one compact stream record list (`AssistantStreamRecord`):
 * block-start/block-end ride as raw `chunk` records, deltas pack into runs
 * whose `time0` still counts toward the first-chunk time.
 */
function readStream(records: readonly unknown[]): StreamFacts {
  const blocks: BlockSpan[] = []
  let firstChunkAt: number | undefined
  let finish: StreamFacts['finish']
  const note = (time: unknown) => {
    if (typeof time !== 'number') return
    if (firstChunkAt === undefined || time < firstChunkAt) firstChunkAt = time
  }
  for (const raw of records) {
    if (typeof raw !== 'object' || raw === null) continue
    const record = raw as Record<string, unknown>
    if (record['type'] === 'chunk') {
      const time = record['time']
      const chunk = record['chunk'] as Record<string, unknown> | undefined
      if (typeof time !== 'number' || chunk === undefined) continue
      note(time)
      switch (chunk['type']) {
        case 'block-start':
          blocks.push({
            kind: typeof chunk['blockType'] === 'string' ? chunk['blockType'] : 'unknown',
            index: typeof chunk['index'] === 'number' ? chunk['index'] : blocks.length,
            start: time,
          })
          break
        case 'block-end': {
          const index = chunk['index']
          const span = blocks.find(block => block.index === index && block.end === undefined)
          if (span !== undefined) {
            span.end = time
            const block = chunk['block'] as Record<string, unknown> | undefined
            // The assembled block is authoritative over the accumulated runs.
            if (typeof block?.['text'] === 'string') span.text = block['text']
            if (block?.['type'] === 'tool-call') {
              if (typeof block['id'] === 'string') span.callId = block['id']
              if (typeof block['name'] === 'string') span.toolName = block['name']
              if (typeof block['arguments'] === 'string') span.args = block['arguments']
            }
          }
          break
        }
        case 'finish': {
          const reason = chunk['reason'] as Record<string, unknown> | undefined
          const kind = typeof reason?.['kind'] === 'string' ? reason['kind'] : undefined
          const failure = reason?.['failure'] as Record<string, unknown> | undefined
          finish = {
            kind: kind ?? 'unknown',
            ...typeof failure?.['message'] === 'string' ? { failure: failure['message'] } : {},
          }
          break
        }
        default:
          break
      }
    } else {
      // Packed delta runs: their time0 is the run's first chunk's time. Their
      // fragments accumulate onto the open span so a torn stream keeps the
      // partial response (the attempt path reads it).
      note(record['time0'])
      const span = blocks.find(block => block.index === record['index'] && block.end === undefined)
      if (span !== undefined) {
        if (Array.isArray(record['texts'])) {
          span.text = (span.text ?? '') + record['texts'].join('')
        } else if (Array.isArray(record['args'])) {
          span.args = (span.args ?? '') + record['args'].join('')
        }
      }
    }
  }
  return {
    ...firstChunkAt === undefined ? {} : { firstChunkAt },
    blocks,
    ...finish === undefined ? {} : { finish },
  }
}

/** Structural read of one usage object (provider figures, cache fields optional). */
function readUsage(raw: unknown): RequestUsage | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const value = raw as Record<string, unknown>
  if (typeof value['inputTokens'] !== 'number' || typeof value['outputTokens'] !== 'number') return undefined
  return {
    inputTokens: value['inputTokens'],
    outputTokens: value['outputTokens'],
    ...typeof value['totalTokens'] === 'number' ? { totalTokens: value['totalTokens'] } : {},
    ...typeof value['cacheReadTokens'] === 'number' ? { cacheReadTokens: value['cacheReadTokens'] } : {},
    ...typeof value['cacheWriteTokens'] === 'number' ? { cacheWriteTokens: value['cacheWriteTokens'] } : {},
  }
}
