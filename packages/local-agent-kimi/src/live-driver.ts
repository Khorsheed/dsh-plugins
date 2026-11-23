/**
 * The kimi provider's live driver: one resident `kimi acp` process per member
 * (child session), driven over the vendor's Agent Client Protocol (ACP) —
 * JSON-RPC NDJSON over stdio (protocol-probed against kimi 0.36.1; the
 * harness `subagent-acp` package is the reference implementation). A
 * delegation round is a `session/prompt` on the member's resident session
 * instead of a fresh `kimi -p` process, which buys what the process boundary
 * could not: runtime-level graceful interrupt (`session/cancel`; the process
 * survives and the session stays continuable) and push-driven mirroring
 * (`session/update` notifications trigger throttled file-mirror passes — see
 * below why the transcript itself stays file-sourced).
 *
 * Mirroring contract (the kimi-specific call): kimi's ACP updates are
 * token-level chunks, NOT the wire.jsonl line fold the exec mirror owns — so
 * completed items always fold from the file: push events merely TRIGGER
 * throttled `mirrorKimiDelta` passes and the settle pass stays authoritative
 * (one fold, one offset, zero divergence between the two drivers). Every
 * transcript item folds 1:1 into the child session log.
 * Live output rides the `local-agent/stream` channel: chunk deltas
 * accumulate per streaming item and publish throttled updates at the item's
 * reserved (turn, step) — the member live node renders them as-is — while
 * the item's durable content lands as ONE atomic step/start→…→step/end
 * triple at that step, written by the completing wire line's fold or at
 * settle. Durable steps stay dense and strictly sequential (the released-log
 * reader validates exactly that on every cold open); snapshots never hold a
 * step open across appends.
 *
 * Lifecycle mirrors the dsh/codex live drivers' discipline: lazy spawn with an
 * initialize handshake (loadSession capability required — crash recovery is
 * `session/load` of the recorded session id), one in-flight spawn per member,
 * idle-timeout reclaim (stdin EOF → grace → SIGTERM ladder), a channel breaker
 * with cooldown, `disposeAll` on unload, and cancellation honored in every
 * window. The wire adapter is self-contained (no `@agentclientprotocol/sdk`
 * dependency): StringDecoder framing, request correlation, and unattended
 * auto-answers for `session/request_permission` (allow — matching the exec
 * mode's auto-approve behavior; the proposal's default policy).
 * @module @khorsheed/dsh-local-agent-kimi/live-driver
 */

import type { LocalAgentResolvedConfiguration, LocalAgentSelfAdmission, LocalAgentSelfAdmissionRequest } from '@khorsheed/dsh-local-agent/types'
import { configureKimiSession } from './session-configuration.ts'
import { kimiNativeConfiguration, type KimiNativeConfiguration } from './model-catalog.ts'
import { StringDecoder } from 'node:string_decoder'
import { appendFileSync, readFileSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { TokenUsage } from '@deepseek-ai/dsh-llm'
import type { Session } from '@deepseek-ai/dsh-session'
import { SessionId } from '@deepseek-ai/dsh-session'
import {
  settleRunResult,
  subprocessRunHandle,
  type SubagentResult,
  type SubagentRun,
  type SubagentStartRequest,
  type SubagentStopReason,
} from '@deepseek-ai/dsh-subagent'
import type { SubprocessHandle, SubprocessSpawnSpec } from '@deepseek-ai/dsh-subprocess'
import {
  participantMessageSource,
  appendMirrorContent,
  appendMirrorStep,
  closeMirrorTurn,
  openMirrorTurn,
  delegationEnv,
  persistChildSession,
  recordContextOccupancy,
  LiveStreamPublisher,
  LiveFlush,
  LIVE_FLUSH_INTERVAL_MS,
  type MirrorBlock,
} from '@khorsheed/dsh-local-agent'
import { endpointAuthEnv, hasEndpointCredential, type KimiEndpointAuth } from './endpoint-auth.ts'
import { ensureKimiEndpointProvider, KIMI_MANAGED_BASE_URL } from './provision.ts'
import { MEMBER_BRIDGE_SOCKET_ENV, MEMBER_BRIDGE_TOKEN_ENV } from '@khorsheed/dsh-local-agent/types'
import { MEMBER_TOOL_TIMEOUT_MS } from './member-bridge-config.ts'
import {
  DEFAULT_DISPOSE_GRACE_MS,
  mirrorKimiDelta,
  textTask,
} from './kimi-cli-provider.ts'
import { kimiMirrorSource, nextKimiSessionStep, nextWrittenKimiStep } from './session-mirror.ts'
import type { KimiMirrorDelta, KimiMirrorOptions, KimiMirrorStreams } from './session-mirror.ts'
import { addTokenUsage, findKimiSessionDir, wirePath } from './session-view.ts'
import { readKimiCompaction } from './kimi-compaction.ts'
import { findOpenSelfTurn, firstUserPromptLine, foldedTaskResults, isTaskOrigin, nextSelfTurn, readQueuedPrompt, readTurnAt, turnEndedStopReason, wireLineCount, type FoldedTaskResult, type SelfTurnPrompt } from './self-turn.ts'
import { kimiTasksDir, readKimiBackgroundTasks } from './background-tasks.ts'
import { KimiSubagentMirror } from './subagent-mirror.ts'
import { writeKimiDefaultModel } from './provision.ts'
import {
  inspectKimiSessionLock,
  isKimiSessionOccupied,
  setAsideKimiSessionLock,
  type KimiSessionLockProbes,
  type KimiSessionLockState,
} from './session-lock.ts'

/** Default idle lifetime of an unused resident runtime before reclaim. */
/** The host's todo item (`@deepseek-ai/dsh-tool-todo`'s TodoItem). */
interface KimiTodoItem { content: string; status: 'pending' | 'in_progress' | 'completed' }

export const DEFAULT_LIVE_IDLE_MS = 30 * 60_000

/**
 * How long a resident runtime with running background work is kept past its
 * idle lifetime, counted from the member's last activity (a round ending, or
 * an observed change in its running tasks). User decision 2026-11-06: 4 hours.
 */
export const DEFAULT_LIVE_KEEPALIVE_CAP_MS = 4 * 60 * 60_000

/**
 * A member's running background work, as the idle check sees it: the ids of
 * Kimi's running background tasks, and whether a turn kimi opened itself is
 * still open on the wire.
 */
export interface KimiBackgroundWork {
  readonly runningTaskIds: readonly string[]
  readonly selfTurnOpen: boolean
}

/** One member's self-turn observer (see `KimiAcpLiveDriver.watchSelfTurns`). */
interface SelfTurnObserver {
  /** The resident process it watches; another process (a respawn) gets a fresh observer. */
  readonly runtime: KimiLiveRuntime
  /** The wire's size at the last read (-1: read at the next look). */
  size: number
  dir?: string | undefined
  timer?: NodeJS.Timeout | undefined
}

/**
 * The tool call that started a kimi background task: its state file's
 * `parentToolCallId`, else the wire's `task.started` line for it. Undefined
 * when neither names one.
 */
async function kimiTaskCallId(sessionDir: string, wire: string, taskId: string): Promise<string | undefined> {
  const named = (value: unknown): string | undefined => typeof value === 'string' && value !== '' ? value : undefined
  try {
    const info = JSON.parse(await readFile(join(kimiTasksDir(sessionDir), `${taskId}.json`), 'utf8')) as { parentToolCallId?: unknown }
    const callId = named(info?.parentToolCallId)
    if (callId !== undefined) return callId
  } catch { /* no state file (or one being rewritten): the wire below */ }
  for (const raw of wire.split('\n')) {
    if (!raw.includes('"task.started"') || !raw.includes(taskId)) continue
    try {
      const row = JSON.parse(raw) as { type?: unknown; info?: { taskId?: unknown; parentToolCallId?: unknown } }
      if (row.type === 'task.started' && row.info?.taskId === taskId) return named(row.info.parentToolCallId)
    } catch { /* a partial line */ }
  }
  return undefined
}

/** Default timeout for a wire request acknowledgement (never for session/prompt). */
export const DEFAULT_LIVE_REQUEST_TIMEOUT_MS = 30_000

/** Default timeout for the ACP handshake (a cold boot can be slow). */
export const DEFAULT_LIVE_INITIALIZE_TIMEOUT_MS = 60_000

/** Bounded wait for an interrupted turn to converge while a run disposes. */
export const DEFAULT_LIVE_DISPOSE_CONVERGE_MS = 5_000

/** How long a tripped channel breaker stays on the exec fallback. */
export const DEFAULT_LIVE_CHANNEL_RETRY_MS = 5 * 60_000

/** Minimum gap between push-triggered mirror passes. */
export const DEFAULT_LIVE_MIRROR_THROTTLE_MS = 500

/** Default minimum interval between one streaming item's snapshot messages. */
export const DEFAULT_SNAPSHOT_MIN_INTERVAL_MS = LIVE_FLUSH_INTERVAL_MS

/** Default minimum text growth between one streaming item's snapshot messages. */
export const DEFAULT_SNAPSHOT_MIN_CHARS = 0

/** Grace between stdin EOF and SIGTERM when reclaiming an ACP server. */
const RECLAIM_EOF_GRACE_MS = 1_000

/** The ACP protocol version this driver speaks (kimi 0.36.1 probe). */
const ACP_PROTOCOL_VERSION = 1

/**
 * The ACP channel could not come up (spawn failure, handshake
 * timeout/mismatch, or a missing loadSession capability). The provider
 * catches exactly this and falls back to the exec one-shot; any other error
 * is a real round failure.
 */
export class LiveChannelUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LiveChannelUnavailableError'
  }
}

/** Internal timeouts; tests inject small values. */
export interface KimiLiveDriverTimeouts {
  readonly initializeMs: number
  readonly requestMs: number
  readonly convergeMs: number
  readonly channelRetryMs: number
  readonly mirrorThrottleMs: number
  /** How long a completed round's settle waits for its streams' wire steps (0 turns the wait off). */
  readonly settleFoldWaitMs?: number
  /** How long a prompt waits for a turn kimi opened on its own to end before sending anyway. */
  readonly selfTurnWaitMs?: number
  /** Wire poll cadence while waiting on / following a self-opened turn. */
  readonly selfTurnPollMs?: number
  /** How long an answerless `end_turn` waits for the wire to show whether it collided with a self turn. */
  readonly collisionGraceMs?: number
  /** The self-turn observer's look cadence while a member has background work (default 2 s). */
  readonly selfTurnObserveMs?: number
  /** Re-read cadence of the member's open subagents (subagent-mirror.ts; default 2 s). */
  readonly subagentPollMs?: number
}

export const DEFAULT_TIMEOUTS: KimiLiveDriverTimeouts = {
  initializeMs: DEFAULT_LIVE_INITIALIZE_TIMEOUT_MS,
  requestMs: DEFAULT_LIVE_REQUEST_TIMEOUT_MS,
  convergeMs: DEFAULT_LIVE_DISPOSE_CONVERGE_MS,
  channelRetryMs: DEFAULT_LIVE_CHANNEL_RETRY_MS,
  mirrorThrottleMs: DEFAULT_LIVE_MIRROR_THROTTLE_MS,
}

/** Settle-mirror quiescence: poll cadence, required consecutive stable reads, and the overall bound. */
const SETTLE_MIRROR_POLL_MS = 300
const SETTLE_MIRROR_STABLE_READS = 3
const SETTLE_MIRROR_QUIESCE_MS = 3_000
/**
 * A completed round waits this long for the wire to land the steps its live
 * streams still hold: kimi can flush a final step well after the prompt
 * resolves, and a stream finalized from its live text carries no usage (the
 * step's usage.record, read later, belongs to a closed turn and is dropped).
 */
const SETTLE_MIRROR_FOLD_WAIT_MS = 10_000
/** A compaction round polls the wire for its end this often, for at most this long. */
const COMPACTION_POLL_MS = 500
const COMPACTION_TIMEOUT_MS = 10 * 60_000
/**
 * Self-opened turns (see self-turn.ts): a prompt waits at most this long for
 * one to end, polling the wire; an answerless `end_turn` gets this grace for
 * the wire to show a collision before it counts as an empty answer.
 */
const SELF_TURN_WAIT_MS = 10 * 60_000
const SELF_TURN_POLL_MS = 500
const COLLISION_GRACE_MS = 2_000
/** The self-turn observer looks at the wire this often while background work runs (B②). */
const SELF_TURN_OBSERVE_MS = 2_000
/** How long a load waits for this driver's own retiring process to release the session. */
const OWN_EXIT_WAIT_MS = 5_000
/** How long a requested reload may take to spawn the fresh process and load the session. */
const RELOAD_TIMEOUT_MS = 30_000

/** How much of the live event stream crosses into the child session. */
export type KimiLiveMirrorGranularity = 'event' | 'token'

/** Fully resolved inputs for one live round. */
export interface KimiLiveRoundSpec {
  readonly configuration?: LocalAgentResolvedConfiguration
  /** Parent Session workspace; also the runtime process cwd and ACP session cwd. */
  readonly cwd: string
  /** The `kimi` harness's scoped home, injected as the runtime's `KIMI_CODE_HOME`. */
  readonly homeDir: string
  /** The named credential scope this round belongs to; absent means the default scope. */
  readonly scope?: string | undefined
  /** dsh subagent session recording this delegation (always live on this path). */
  readonly childSession: Session
  /** The delegating session (member-channel registration). */
  readonly parentSessionId: string
  /**
   * Resume round: continue the session recorded as `cliSessionId`, appending
   * under this turn number. Also the reattach path after a runtime crash.
   */
  readonly resume?: { readonly cliSessionId: string; readonly turn: number } | undefined
  /** Fresh round: called with the server-assigned session id (delegation record). */
  readonly onCliSessionId?: ((cliSessionId: string) => void) | undefined
  /** `compact`: compact the session's context instead of prompting (see {@link KimiAcpLiveDriver.compactLocked}). */
  readonly operation?: 'compact' | undefined
}

type JsonObject = Record<string, unknown>

function thrown(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value))
}

function endpointFingerprint(endpoint: KimiEndpointAuth | undefined): string {
  return createHash('sha256').update(JSON.stringify([
    endpoint?.baseUrl,
    endpoint?.apiKey,
  ])).digest('hex')
}

/**
 * Auth-shaped failure signatures in kimi's error output: the endpoint
 * rejected the credential. Mirrors the exec path's detector
 * (KIMI_AUTH_FAILURE in kimi-cli-provider.ts); the live path matches against
 * session/prompt failure messages, which is where a mid-run 401 surfaces
 * when the process does not exit.
 */
export const KIMI_LIVE_AUTH_FAILURE = /401|unauthorized|invalid api key|not authenticated|authentication required/i

/**
 * kimi ACP session ids are directory names (`session_<uuid>`); the family
 * delegation record convention is the bare uuid (the exec path's settle-time
 * stderr parse). Strip the prefix so live- and exec-written records stay
 * interchangeable.
 */
export function bareKimiSessionId(acpSessionId: string): string {
  return acpSessionId.startsWith('session_') ? acpSessionId.slice('session_'.length) : acpSessionId
}

/** The ACP-native form of a recorded kimi session id (idempotent). */
export function acpKimiSessionId(recordedId: string): string {
  return recordedId.startsWith('session_') ? recordedId : `session_${recordedId}`
}

/**
 * The separator a new text segment needs after the round's text so far: a
 * blank line (markdown's paragraph break), counting the newlines the previous
 * text already ends with and the new segment already starts with. Empty when
 * nothing came before, or when the two already form a blank line.
 * @param before - the round's text so far.
 * @param next - the new segment's first chunk.
 * @returns "", "\n" or "\n\n".
 */
export function textSegmentSeparator(before: string, next: string): string {
  if (before === '') return ''
  const trailing = before.length - before.replace(/\n+$/, '').length
  const leading = next.length - next.replace(/^\n+/, '').length
  return '\n'.repeat(Math.max(0, 2 - trailing - leading))
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/**
 * Map an ACP prompt stop reason onto the shared stop contract (the harness
 * subagent-acp mapping, verbatim): an unclean stop is never 'completed'.
 */
export function acpStopReasonToHarness(reason: string): SubagentStopReason {
  switch (reason) {
    case 'end_turn':
      return 'completed'
    case 'max_tokens':
      return 'max-tokens'
    case 'refusal':
      return 'refusal'
    case 'cancelled':
      return 'aborted'
    default:
      return 'error'
  }
}

/**
 * The readable reason inside a JSON-RPC error's `data`: kimi wraps its own
 * sentence as `data.details` under a generic "Internal error" message.
 */
function acpErrorDetails(data: unknown): string | undefined {
  if (typeof data === 'string') return data.trim() === '' ? undefined : data.trim()
  if (data === null || typeof data !== 'object') return undefined
  for (const field of ['details', 'message']) {
    const value = (data as Record<string, unknown>)[field]
    if (typeof value === 'string' && value.trim() !== '') return value.trim()
  }
  return undefined
}

/**
 * A JSON-RPC error response. The message carries the server's own reason
 * (`data.details`) when it gave one — kimi answers "Internal error" with the
 * real sentence in `data` — so the room shows why, not just that.
 */
export class AcpRequestError extends Error {
  readonly code: number | undefined
  /** The server's reason from `data`, when it gave one. */
  readonly details: string | undefined
  constructor(wire: { code?: unknown; message?: string; data?: unknown }) {
    const details = acpErrorDetails(wire.data)
    const generic = wire.message ?? 'wire error'
    super(`subagent-kimi live: ${details ?? generic}`)
    this.name = 'AcpRequestError'
    this.code = typeof wire.code === 'number' ? wire.code : undefined
    this.details = details
  }
}

/**
 * kimi refused session/load because another process holds the session's
 * lock, and the lock is not provably stale (the holder runs, lives on
 * another machine, or its lock file is unreadable). Thrown before any prompt
 * went out: nothing was sent to the model.
 */
export class KimiSessionOccupiedError extends Error {
  /** Always true: the failure happened while loading, before a prompt. */
  readonly beforePrompt = true
  constructor(message: string, readonly holder: KimiSessionLockState['kind']) {
    super(message)
    this.name = 'KimiSessionOccupiedError'
  }
}

/** Who holds a session kimi refused to load, appended to kimi's own sentence. */
function occupiedHolderNote(state: KimiSessionLockState): string {
  switch (state.kind) {
    case 'alive':
      return ` (Kimi process ${state.holder.pid} is still running and holds it${state.holder.hostname === '' ? '' : `; lock written on host ${state.holder.hostname}`})`
    case 'unreadable':
      return ' (its lock file could not be read)'
    default:
      return ''
  }
}

/**
 * The ACP wire peer: newline-delimited JSON-RPC over the child's stdio.
 * Self-contained on purpose (no SDK dependency): StringDecoder framing for
 * split UTF-8 tails, request correlation, and server→client request answering
 * (the permission surface).
 */
class AcpWirePeer {
  private buffer = ''
  private readonly decoder = new StringDecoder('utf8')
  private nextId = 0
  private readonly pending = new Map<string, {
    resolve: (result: unknown) => void
    reject: (error: Error) => void
    timer: NodeJS.Timeout | undefined
  }>()
  private closed = false

  constructor(
    input: SubprocessHandle['stdout'],
    private readonly output: SubprocessHandle['stdin'],
    private readonly warn: (message: string) => void,
    private readonly onServerRequest: (method: string, params: JsonObject) => unknown,
    private readonly onNotification: (method: string, params: JsonObject) => void,
    private readonly requestMs: number,
  ) {
    input?.on('data', (chunk: Buffer) => { this.feed(this.decoder.write(chunk)) })
  }

  private write(message: JsonObject): void {
    this.output?.write(JSON.stringify(message) + '\n')
  }

  /** Send one request; `timeoutMs` 0 means turn-length (no timer — session/prompt). */
  request<T>(method: string, params: JsonObject, timeoutMs?: number): Promise<T> {
    if (this.closed) return Promise.reject(new Error('subagent-kimi live: the wire is closed'))
    this.nextId += 1
    const id = `req_${this.nextId}`
    const timeout = timeoutMs ?? this.requestMs
    return new Promise<T>((resolve, reject) => {
      let timer: NodeJS.Timeout | undefined
      if (timeout > 0) {
        timer = setTimeout(() => {
          this.pending.delete(id)
          reject(new Error(`subagent-kimi live: ${method} timed out`))
          timer?.unref()
        }, timeout)
        timer.unref()
      }
      this.pending.set(id, { resolve: result => resolve(result as T), reject, timer })
      this.write({ jsonrpc: '2.0', id, method, params })
    })
  }

  notify(method: string, params?: JsonObject): void {
    this.write(params === undefined ? { jsonrpc: '2.0', method } : { jsonrpc: '2.0', method, params })
  }

  /** Detach and reject every outstanding request (a turn-length prompt settles here on teardown). */
  close(): void {
    if (this.closed) return
    this.closed = true
    for (const request of this.pending.values()) {
      if (request.timer !== undefined) clearTimeout(request.timer)
      request.reject(new Error('subagent-kimi live: the wire closed'))
    }
    this.pending.clear()
  }

  private feed(text: string): void {
    this.buffer += text
    let index = this.buffer.indexOf('\n')
    while (index >= 0) {
      const line = this.buffer.slice(0, index)
      this.buffer = this.buffer.slice(index + 1)
      index = this.buffer.indexOf('\n')
      if (line.trim() !== '') this.dispatchLine(line)
    }
  }

  /** Handle one wire line; a malformed or hostile line never escapes this frame. */
  private dispatchLine(line: string): void {
    let message: { id?: unknown; result?: unknown; error?: unknown; method?: unknown; params?: unknown }
    try {
      message = JSON.parse(line) as typeof message
    } catch {
      this.warn('subagent-kimi live: ignored a malformed wire line')
      return
    }
    try {
      const hasId = typeof message.id === 'string' || typeof message.id === 'number'
      if (hasId && typeof message.method === 'string') {
        // A server→client REQUEST (permission / fs / terminal): answer unattended.
        const id = message.id
        try {
          const result = this.onServerRequest(message.method, (message.params ?? {}) as JsonObject)
          this.write({ jsonrpc: '2.0', id: id as string, result: result as unknown })
        } catch (error) {
          this.write({
            jsonrpc: '2.0', id: id as string,
            error: { code: -32603, message: thrown(error).message },
          })
        }
        return
      }
      if (hasId && ('result' in message || 'error' in message)) {
        const request = this.pending.get(String(message.id))
        if (request === undefined) return
        this.pending.delete(String(message.id))
        if (request.timer !== undefined) clearTimeout(request.timer)
        const wireError = message.error as { code?: unknown; message?: string; data?: unknown } | undefined
        if (wireError !== undefined && wireError !== null) {
          request.reject(new AcpRequestError(wireError))
        } else {
          request.resolve(message.result)
        }
        return
      }
      if (typeof message.method === 'string') {
        this.onNotification(message.method, (message.params ?? {}) as JsonObject)
      }
    } catch (error) {
      this.warn(`subagent-kimi live: wire line handler failed: ${thrown(error).message}`)
    }
  }
}

/**
 * One resident `kimi acp` process: the wire peer, the loaded session id, the
 * per-session turn chain (one prompt at a time — a cancelled turn converges
 * before the next prompt goes out), and the reclaim ladder.
 */
class KimiLiveRuntime {
  dead = false
  /** Spawn time: a wire turn stamped before it belongs to an earlier process. */
  readonly spawnedAt = Date.now()
  /**
   * A round stopped following a prompt kimi had queued behind its own turn
   * (cancel or failure): kimi still runs that prompt's turn, which ACP cannot
   * cancel, so the next prompt waits for ANY open turn, not just a self one.
   */
  queuedTurnAbandoned = false
  /**
   * The `turn.prompt` lines of turns kimi opened itself that the self-turn
   * observer already dealt with (admitted and followed, or left to the 11-01
   * fold) — so a turn is offered to the core once.
   */
  readonly selfTurnsHandled = new Set<number>()
  private reclaimed = false
  readonly peer: AcpWirePeer
  /** The member's ACP session; assigned by the first round's session/new or session/load. */
  sessionId: string | undefined
  /**
   * The model this process was spawned with (the scoped `default_model` value
   * rewritten just before spawn; undefined means the config decided). A round
   * resolving a different model for the member retires this runtime so the
   * respawn binds the new one.
   */
  configurationKey: string | undefined
  boundModel: string | undefined
  /** In-memory only: the endpoint and key material this process was spawned with. */
  endpointFingerprint: string | undefined
  modelConfiguration: KimiNativeConfiguration | undefined
  /** Serializes session/prompt per member (converge-before-next-turn). */
  turnChain: Promise<unknown> = Promise.resolve()
  /** The active round's notification sink; installed per round, cleared at settle. */
  onSessionUpdate: ((update: JsonObject) => void) | undefined
  onDead: (() => void) | undefined
  /**
   * Runs after a reclaim had to terminate the process: a signalled kimi
   * skips its exit handler and leaves its session lock behind (probed against
   * kimi 2.4.1 — stdin EOF releases the lock, SIGTERM does not).
   */
  onForcedExit: (() => Promise<void>) | undefined
  private stderrTail = ''
  private readonly stderrDecoder = new StringDecoder('utf8')

  constructor(
    readonly child: SubprocessHandle,
    onServerRequest: (method: string, params: JsonObject) => unknown,
    warn: (message: string) => void,
    requestMs: number,
  ) {
    this.peer = new AcpWirePeer(
      child.stdout,
      child.stdin,
      warn,
      onServerRequest,
      (method, params) => {
        if (method !== 'session/update') return
        const sessionId = params['sessionId']
        if (sessionId !== this.sessionId) return
        const update = (params['update'] ?? {}) as JsonObject
        if (update['sessionUpdate'] === 'config_option_update') this.modelConfiguration = kimiNativeConfiguration(update)
        this.onSessionUpdate?.(update)
      },
      requestMs,
    )
    child.stderr?.on('data', (chunk: Buffer) => {
      this.stderrTail = (this.stderrTail + this.stderrDecoder.write(chunk)).slice(-4096)
    })
    void child.done.then(
      () => { this.markDead() },
      () => { this.markDead() },
    )
  }

  get diagnostics(): string {
    return this.stderrTail.trim()
  }

  /** Reclaim started and the process has not exited yet (it may still hold its session lock). */
  get retiring(): boolean {
    return this.reclaimed && !this.dead
  }

  private markDead(): void {
    if (this.dead) return
    this.dead = true
    this.peer.close()
    this.onDead?.()
  }

  /** Graceful teardown: close the wire, EOF stdin, grace, then the terminate ladder. */
  async reclaim(): Promise<void> {
    if (this.reclaimed) return
    this.reclaimed = true
    this.peer.close()
    if (!this.dead) {
      this.child.stdin?.end()
      await Promise.race([this.child.done.catch(() => {}), delay(RECLAIM_EOF_GRACE_MS)])
    }
    // stdin EOF is the exit that releases kimi's session lock (its exit
    // handler runs); the terminate ladder below is the fallback for a process
    // that did not leave on EOF, and a signalled kimi leaves the lock behind.
    let forced = false
    if (!this.dead) {
      // Host 0.1.5 hides the child pid; terminate() is an idempotent no-op
      // once the managed range is gone.
      forced = true
      this.child.terminate()
      await this.child.waitForExit()
    }
    await this.child.done.catch(() => {})
    this.markDead()
    if (forced) await this.onForcedExit?.().catch(() => undefined)
  }
}

/**
 * The kimi live driver owns every resident ACP runtime of this provider
 * generation. Created only when `live: true`; disposed with the plugin.
 */
export class KimiAcpLiveDriver {
  private readonly runtimes = new Map<string, KimiLiveRuntime>()
  /** Every runtime this driver spawned whose process has not exited (retiring ones included). */
  private readonly owned = new Set<KimiLiveRuntime>()
  private readonly ensuring = new Map<string, Promise<KimiLiveRuntime>>()
  /** The model each in-flight spawn is binding (a stale-model spawn never serves a switched member). */
  private readonly ensuringModel = new Map<string, string | undefined>()
  private readonly ensuringConfiguration = new Map<string, string | undefined>()
  private readonly ensuringEndpoint = new Map<string, string>()
  private readonly idleTimers = new Map<string, NodeJS.Timeout>()
  /**
   * The member's last activity (epoch ms): a round or preparation ending,
   * or an observed change in its running background tasks. The keep-alive
   * cap counts from here.
   */
  private readonly lastActivity = new Map<string, number>()
  /** The running task ids last observed per member (sorted, joined): a change is activity. */
  private readonly observedTasks = new Map<string, string>()
  /** The self-turn observer per member, while it has background work (see watchSelfTurns). */
  private readonly selfObservers = new Map<string, SelfTurnObserver>()
  /** Per-member round serialization (the resume lock covers resume-vs-resume only). */
  private readonly roundChains = new Map<string, Promise<unknown>>()
  /** Rounds accepted and not yet settled, per member (a reload asked meanwhile waits for them). */
  private readonly roundsInFlight = new Map<string, number>()
  /** The spec each member's runtime was last ensured with: a reload respawns from it. */
  private readonly lastSpecs = new Map<string, KimiLiveRoundSpec>()
  /**
   * Each member's subagent mirror (subagent-mirror.ts): it outlives a round
   * (a background subagent keeps running after the member's turn) and its
   * open subagents end with the member's process.
   */
  private readonly subagentMirrors = new Map<string, KimiSubagentMirror>()
  private channelBrokenAt: number | undefined
  private disposed = false
  /**
   * Set by drain() (a settings-driven generation handoff): new rounds are
   * refused so the provider falls back to exec, while in-flight rounds finish
   * on their runtime undisturbed. Unlike `disposed`, the driver still serves
   * what it already accepted.
   */
  private draining = false
  private readonly disposeController = new AbortController()

  constructor(
    private readonly ctx: Context,
    private readonly config: {
      liveIdleMs?: number
      /** Maximum batching wait for incremental streaming messages. */
      snapshotMinIntervalMs?: number
      /** @deprecated Character growth no longer gates live publication. */
      snapshotMinChars?: number
      /**
       * Resolver for the member's effective model, read at each RUNTIME
       * SPAWN. `kimi acp` takes no model flag, so this path pins the scoped
       * config's `default_model` instead of extending the argv. Absent, or
       * resolving to nothing for the member, writes nothing at all. A runtime
       * whose bound model no longer matches the member's resolved model is
       * retired and respawned onto the new one.
       */
      model?: (childSessionId: string) => string | undefined
      /**
       * Resolver for the scope's endpoint credential, read at each ROUND.
       * A changed fingerprint retires the resident process before this round;
       * the next spawn authenticates through the managed provider's
       * `api_key_env` indirection and resolved baseUrl.
       */
      endpoint?: (scopeHome: string) => Promise<KimiEndpointAuth>
      /** Host probes for the session-lock check (tests inject them). */
      sessionLock?: KimiSessionLockProbes
      /** Keep-alive cap for a runtime with running background work (default {@link DEFAULT_LIVE_KEEPALIVE_CAP_MS}). */
      keepAliveCapMs?: number
      /**
       * Reads the member's running background work (default: Kimi's
       * `tasks/*.json` and the wire's open self turn). Tests inject it.
       */
      backgroundWork?: (childSessionId: string) => Promise<KimiBackgroundWork>
      /**
       * Told when this driver reclaims a resident process while background
       * tasks were running in it (idle cap, reload, model switch, settings
       * drain — not plugin unload): those tasks lose their process, and the
       * task read reports them `lost` (`process-reclaimed`).
       */
      onReclaimedWithTasks?: (childSessionId: string, taskIds: readonly string[]) => void
    } = {},
    private readonly timeouts: KimiLiveDriverTimeouts = DEFAULT_TIMEOUTS,
  ) {}

  /** Whether the channel is in its post-failure cooldown (rounds fall back to exec). */
  get disabled(): boolean {
    return this.channelBrokenAt !== undefined
      && Date.now() - this.channelBrokenAt < (this.timeouts.channelRetryMs ?? DEFAULT_LIVE_CHANNEL_RETRY_MS)
  }

  /** Count of resident runtimes currently registered (zombie accounting in tests). */
  get liveCount(): number {
    return this.runtimes.size
  }

  private clearIdleTimer(key: string): void {
    const timer = this.idleTimers.get(key)
    if (timer !== undefined) clearTimeout(timer)
    this.idleTimers.delete(key)
  }

  /** A round or preparation ended: the member's activity, and a fresh idle lifetime. */
  private armIdleTimer(key: string): void {
    this.lastActivity.set(key, Date.now())
    this.scheduleIdleCheck(key, this.config.liveIdleMs ?? DEFAULT_LIVE_IDLE_MS)
    // A round may have started background work: look for turns kimi opens on its own.
    this.watchSelfTurns(key)
  }

  private scheduleIdleCheck(key: string, delayMs: number): void {
    this.clearIdleTimer(key)
    const timer: NodeJS.Timeout = setTimeout(() => { void this.idleCheck(key, timer) }, Math.max(0, delayMs))
    timer.unref()
    this.idleTimers.set(key, timer)
  }

  /**
   * The idle lifetime ran out (member-self-started-rounds C①). A runtime
   * with running background tasks, or a turn kimi opened itself, is kept —
   * reclaiming it would cut those tasks off — up to the keep-alive cap from
   * the member's last activity; a change in the running tasks counts as
   * activity. Without background work the runtime is reclaimed as always;
   * when the work has only just ended, it gets one more idle lifetime first.
   * @param key - the member's child session id.
   * @param timer - the timer that fired (a round starting meanwhile replaces or clears it).
   */
  private async idleCheck(key: string, timer: NodeJS.Timeout): Promise<void> {
    if (this.idleTimers.get(key) !== timer) return
    const runtime = this.runtimes.get(key)
    if (runtime === undefined || runtime.dead) {
      await this.reclaim(key)
      return
    }
    const work = await this.readBackgroundWork(key)
    // A round, reload or reclaim got there first.
    if (this.idleTimers.get(key) !== timer || this.runtimes.get(key) !== runtime) return
    const idleMs = this.config.liveIdleMs ?? DEFAULT_LIVE_IDLE_MS
    const now = Date.now()
    const before = this.observedTasks.get(key) ?? ''
    const running = this.noteObservedTasks(key, work?.runningTaskIds ?? [], now)
    if (work?.selfTurnOpen === true) this.lastActivity.set(key, now)
    if (!running && work?.selfTurnOpen !== true) {
      if (before === '') {
        await this.reclaim(key)
        return
      }
      // The work ended since the last look: from here, a normal idle lifetime.
      this.scheduleIdleCheck(key, idleMs)
      return
    }
    const until = this.keepAliveDeadline(key) ?? now
    if (now >= until) {
      this.ctx.logger.warn(`local-agent-kimi: member ${key}'s kimi process kept background work past the keep-alive cap; reclaiming it`)
      await this.reclaim(key)
      return
    }
    this.scheduleIdleCheck(key, Math.min(idleMs, until - now))
  }

  /** Record the running task ids; a change is activity. Answers whether any runs. */
  private noteObservedTasks(key: string, taskIds: readonly string[], now: number): boolean {
    const seen = [...taskIds].sort().join('\n')
    if (seen !== (this.observedTasks.get(key) ?? '')) this.lastActivity.set(key, now)
    if (seen === '') this.observedTasks.delete(key)
    else this.observedTasks.set(key, seen)
    return seen !== ''
  }

  private keepAliveDeadline(key: string): number | undefined {
    const last = this.lastActivity.get(key)
    return last === undefined ? undefined : last + (this.config.keepAliveCapMs ?? DEFAULT_LIVE_KEEPALIVE_CAP_MS)
  }

  /**
   * The task read's view of the member's running tasks (the room's tray reads
   * them anyway): a change counts as activity, like the idle check's own look.
   * @param key - the member's child session id.
   * @param runningTaskIds - the ids of the tasks the read found running.
   * @returns the latest time the resident process is kept for them (the
   *   tray's 「进程最晚保留到」), or undefined when the member has no resident
   *   process or nothing runs.
   */
  observeBackgroundTasks(key: string, runningTaskIds: readonly string[]): number | undefined {
    const runtime = this.runtimes.get(key)
    if (runtime === undefined || runtime.dead) return undefined
    if (!this.noteObservedTasks(key, runningTaskIds, Date.now())) return undefined
    this.watchSelfTurns(key, false)
    return this.keepAliveDeadline(key)
  }

  /**
   * The member's running background work, read from kimi's own files (or
   * the injected reader). An unreadable session answers undefined — the
   * caller treats it as no work, exactly as before keep-alive existed.
   */
  private async readBackgroundWork(key: string, runtime = this.runtimes.get(key)): Promise<KimiBackgroundWork | undefined> {
    try {
      if (this.config.backgroundWork !== undefined) return await this.config.backgroundWork(key)
      const spec = this.lastSpecs.get(key)
      const recorded = runtime?.sessionId === undefined ? spec?.resume?.cliSessionId : bareKimiSessionId(runtime.sessionId)
      if (spec === undefined || recorded === undefined) return undefined
      const dir = await findKimiSessionDir(spec.homeDir, recorded)
      if (dir === undefined) return undefined
      const tasks = await readKimiBackgroundTasks(dir)
      const wire = await readFile(wirePath(dir), 'utf8').catch(() => '')
      return {
        runningTaskIds: tasks.filter(task => task.state === 'running').map(task => task.id),
        selfTurnOpen: findOpenSelfTurn(wire, runtime?.spawnedAt) !== undefined,
      }
    } catch (error) {
      this.ctx.logger.warn(`local-agent-kimi: reading member ${key}'s background tasks failed: ${thrown(error).message}`)
      return undefined
    }
  }

  /**
   * Whether the member's resident process runs background tasks right now
   * (the self-heal's deferral). False without a process.
   */
  async hasRunningBackgroundTasks(key: string): Promise<boolean> {
    const runtime = this.runtimes.get(key)
    if (runtime === undefined || runtime.dead) return false
    return ((await this.readBackgroundWork(key, runtime))?.runningTaskIds.length ?? 0) > 0
  }

  /**
   * Start (or nudge) the member's self-turn observer (member-self-started-rounds
   * B②): while the member's resident process runs background tasks, look at
   * kimi's wire every {@link SELF_TURN_OBSERVE_MS} for a turn kimi opens on its
   * own when one of them ends, and offer it to the core as an execution of its
   * own (`admitSelf`). The look is a `stat`; the wire is read only when it
   * grew. The observer stops when nothing runs and no self turn is open, and
   * with the process.
   */
  private watchSelfTurns(key: string, nudge = true): void {
    if (this.disposed) return
    const runtime = this.runtimes.get(key)
    if (runtime === undefined || runtime.dead) return
    const known = this.selfObservers.get(key)
    if (known !== undefined && known.runtime === runtime) {
      // Already looking: a round that just ended may have started a task, so read again at the next look.
      if (nudge) known.size = -1
      return
    }
    this.stopSelfObserver(key)
    const observer: SelfTurnObserver = { runtime, size: -1 }
    this.selfObservers.set(key, observer)
    this.scheduleSelfLook(key, observer, 0)
  }

  private stopSelfObserver(key: string): void {
    const observer = this.selfObservers.get(key)
    if (observer === undefined) return
    if (observer.timer !== undefined) clearTimeout(observer.timer)
    this.selfObservers.delete(key)
  }

  private scheduleSelfLook(key: string, observer: SelfTurnObserver, delayMs: number): void {
    if (this.selfObservers.get(key) !== observer) return
    if (observer.timer !== undefined) clearTimeout(observer.timer)
    const timer: NodeJS.Timeout = setTimeout(() => {
      if (observer.timer === timer) observer.timer = undefined
      void this.selfLook(key, observer).catch((error: unknown) => {
        this.ctx.logger.warn(`local-agent-kimi: looking for member ${key}'s self-opened turns failed: ${thrown(error).message}`)
        this.scheduleSelfLook(key, observer, this.timeouts.selfTurnObserveMs ?? SELF_TURN_OBSERVE_MS)
      })
    }, Math.max(0, delayMs))
    timer.unref?.()
    observer.timer = timer
  }

  /** The member's kimi session directory (the wire's home), or undefined when not found yet. */
  private async memberSessionDir(key: string, runtime: KimiLiveRuntime): Promise<string | undefined> {
    const spec = this.lastSpecs.get(key)
    const recorded = runtime.sessionId === undefined ? spec?.resume?.cliSessionId : bareKimiSessionId(runtime.sessionId)
    if (spec === undefined || recorded === undefined) return undefined
    return await findKimiSessionDir(spec.homeDir, recorded).catch(() => undefined)
  }

  /** One look of the self-turn observer (see {@link watchSelfTurns}). */
  private async selfLook(key: string, observer: SelfTurnObserver): Promise<void> {
    const every = this.timeouts.selfTurnObserveMs ?? SELF_TURN_OBSERVE_MS
    const rt = observer.runtime
    const current = (): boolean => this.selfObservers.get(key) === observer && !this.disposed && !rt.dead && this.runtimes.get(key) === rt
    if (!current()) {
      if (this.selfObservers.get(key) === observer) this.stopSelfObserver(key)
      return
    }
    // A round of ours owns the wire meanwhile: it waits for a self turn itself
    // (prompt-waits-for-self-turn), and the 11-01 fold covers what it saw.
    if ((this.roundsInFlight.get(key) ?? 0) > 0) {
      this.scheduleSelfLook(key, observer, every)
      return
    }
    observer.dir ??= await this.memberSessionDir(key, rt)
    if (observer.dir !== undefined) {
      const path = wirePath(observer.dir)
      const size = await stat(path).then(meta => meta.size, () => -1)
      // Unchanged since the last read: nothing new (a task ending writes its
      // `task.terminated` to the wire, so the stop check below waits for growth too).
      if (size >= 0 && size === observer.size) {
        this.scheduleSelfLook(key, observer, every)
        return
      }
      const wire = size < 0 ? '' : await readFile(path, 'utf8').catch(() => '')
      observer.size = size
      if (!current()) return
      if ((this.roundsInFlight.get(key) ?? 0) > 0) {
        observer.size = -1
        this.scheduleSelfLook(key, observer, every)
        return
      }
      const next = nextSelfTurn(wire, rt.spawnedAt, rt.selfTurnsHandled)
      if (next !== undefined) {
        rt.selfTurnsHandled.add(next.line)
        await this.offerSelfTurn(key, rt, observer.dir, wire, next)
        observer.size = -1
        this.scheduleSelfLook(key, observer, 0)
        return
      }
    }
    const work = await this.readBackgroundWork(key, rt)
    if (!current()) return
    if ((work?.runningTaskIds.length ?? 0) === 0 && work?.selfTurnOpen !== true) {
      this.stopSelfObserver(key)
      return
    }
    this.scheduleSelfLook(key, observer, every)
  }

  /**
   * Offer one self-opened turn to the core (A②). Only a background task's
   * notification that names its task, status and notification id becomes an
   * execution — the mirror pairs the round by that id (A③). Anything else
   * (`cron_job`, `system_trigger`, an older kimi without the id), a core
   * without `admitSelf`, or a refusal (the member's slot is taken) leaves the
   * turn to the 11-01 fold: it joins the member's next round.
   */
  private async offerSelfTurn(key: string, rt: KimiLiveRuntime, dir: string, wire: string, prompt: SelfTurnPrompt): Promise<void> {
    if (!isTaskOrigin(prompt.origin) || prompt.taskId === undefined || prompt.taskStatus === undefined || prompt.notificationId === undefined) {
      this.ctx.logger.warn(`local-agent-kimi: kimi opened a turn on its own for member ${key} (origin ${prompt.origin}); it joins the member's next round`)
      return
    }
    const registry = this.ctx.get('localAgent') as { admitSelf?: (request: LocalAgentSelfAdmissionRequest) => Promise<LocalAgentSelfAdmission | undefined> } | undefined
    if (typeof registry?.admitSelf !== 'function') return
    const taskCallId = await kimiTaskCallId(dir, wire, prompt.taskId)
    const taskId = prompt.taskId
    let admission: LocalAgentSelfAdmission | undefined
    try {
      admission = await registry.admitSelf({
        childSessionId: key,
        provider: 'kimi-cli',
        cause: { kind: 'self', reason: 'background-task', taskId, taskStatus: prompt.taskStatus, notificationId: prompt.notificationId },
        ...taskCallId === undefined ? {} : { taskCallId },
        follow: ({ session, signal }) => this.followSelfTurn(key, rt, dir, prompt, session, signal),
      })
    } catch (error) {
      this.ctx.logger.warn(`local-agent-kimi: admitting member ${key}'s self-opened turn failed: ${thrown(error).message}`)
      return
    }
    if (admission === undefined) {
      this.ctx.logger.info(`local-agent-kimi: member ${key}'s self-opened turn (${prompt.notificationId}) was not admitted; it joins the member's next round`)
      return
    }
    await admission.settled
  }

  /**
   * Follow one admitted self-opened turn (A③) and mirror it into the child
   * session as a turn of its own: no user message (the notification is not
   * the human's), its steps folded from the wire as they close (ACP pushes
   * nothing for a turn it did not drive), the round's spend reported like any
   * round's. It holds the member's round chain, so a reload or the next
   * prompt waits for it. kimi cannot be told to stop it: a cancel ends the
   * following only, and the next prompt then waits for the turn to end.
   * @returns the round's result (its answer is the turn's text, one paragraph per model step).
   */
  private async followSelfTurn(key: string, rt: KimiLiveRuntime, dir: string, prompt: SelfTurnPrompt, session: Session, signal: AbortSignal): Promise<SubagentResult> {
    const spec = this.lastSpecs.get(key)
    if (spec === undefined || rt.sessionId === undefined) throw new Error('subagent-kimi: the member has no resident session to follow')
    const homeDir = spec.homeDir
    const cliSessionId = bareKimiSessionId(rt.sessionId)
    const pollMs = this.timeouts.selfTurnPollMs ?? SELF_TURN_POLL_MS
    const waitMs = this.timeouts.selfTurnWaitMs ?? SELF_TURN_WAIT_MS
    this.clearIdleTimer(key)
    let release!: () => void
    const done = new Promise<void>((resolve) => { release = resolve })
    this.roundChains.set(key, (this.roundChains.get(key) ?? Promise.resolve()).catch(() => {}).then(() => done))
    this.roundsInFlight.set(key, (this.roundsInFlight.get(key) ?? 0) + 1)
    rt.turnChain = rt.turnChain.catch(() => {}).then(() => done)
    const turn = session.snapshotEvents().filter(event => event.type === 'turn/start').length + 1
    const startedAt = Date.now()
    let segments: readonly string[] = []
    let stopReason: SubagentStopReason = 'completed'
    let diagnostic: string | undefined
    let roundUsage: TokenUsage | undefined
    let roundModel: string | undefined
    const pass = async (settle: boolean): Promise<void> => {
      const delta = await mirrorKimiDelta(this.ctx, session, homeDir, cliSessionId, { throughTurn: turn, ...settle ? { settle: true } : {} })
      if (delta.usageUnattached !== undefined) roundUsage = addTokenUsage(roundUsage, delta.usageUnattached)
      if (delta.model !== undefined) roundModel = delta.model
      // A turn kimi opened itself may run subagents of its own.
      void this.subagentMirrors.get(key)?.tail()
    }
    try {
      openMirrorTurn(session, turn, 'live')
      const deadline = Date.now() + waitMs
      for (;;) {
        const state = readTurnAt(await readFile(wirePath(dir), 'utf8').catch(() => ''), prompt.line)
        segments = state.segments
        await pass(false).catch((error: unknown) => { this.ctx.logger.warn(`subagent-kimi: self-turn mirror pass failed: ${thrown(error).message}`) })
        if (state.phase === 'ended') {
          stopReason = turnEndedStopReason(state.reason)
          if (stopReason !== 'completed') diagnostic = `kimi's own turn ended ${state.reason}`
          break
        }
        if (signal.aborted || rt.dead || Date.now() >= deadline) {
          stopReason = signal.aborted ? 'aborted' : 'error'
          diagnostic = signal.aborted ? 'stopped following kimi\'s own turn' : rt.dead ? 'the live runtime exited during kimi\'s own turn' : `kimi's own turn outlasted ${waitMs}ms`
          // kimi still runs it: the next prompt waits for any open turn.
          rt.queuedTurnAbandoned = true
          break
        }
        await delay(pollMs)
      }
      await pass(true).catch((error: unknown) => { this.ctx.logger.warn(`subagent-kimi: self-turn settle mirror failed: ${thrown(error).message}`) })
    } finally {
      try {
        closeMirrorTurn(session, turn, stopReason, 'kimi\'s own turn did not complete')
        await this.recordRoundContext(session, undefined, { homeDir, sessionId: cliSessionId, line: prompt.line }, startedAt).catch(() => undefined)
        let usage: TokenUsage | undefined
        for (const event of session.snapshotEvents()) {
          if (event.type !== 'assistant/message') continue
          const data = event.data as { turn?: number; usage?: TokenUsage }
          if (data.turn === turn && data.usage !== undefined) usage = addTokenUsage(usage, data.usage)
        }
        usage = addTokenUsage(usage, roundUsage)
        // Another task that ended while this self-opened turn ran joined it too.
        const taskResults = await this.foldedTaskResults({ homeDir, sessionId: cliSessionId, line: prompt.line }, prompt.line).catch(() => [])
        this.ctx.get('localAgent')?.recordRoundSettled(session.id, {
          ...roundModel === undefined ? {} : { observedModel: roundModel },
          ...usage === undefined ? {} : { usage },
          ...taskResults.length === 0 ? {} : { taskResults },
        })
        await persistChildSession(this.ctx, session).catch((error: unknown) => {
          this.ctx.logger.warn(`subagent-kimi: self-turn persistence failed: ${thrown(error).message}`)
        })
      } finally {
        const left = (this.roundsInFlight.get(key) ?? 1) - 1
        if (left > 0) this.roundsInFlight.set(key, left)
        else this.roundsInFlight.delete(key)
        release()
        if (this.runtimes.get(key) === rt) this.armIdleTimer(key)
      }
    }
    const text = segments.reduce((joined, segment) => joined + textSegmentSeparator(joined, segment) + segment, '')
    return {
      stopReason,
      output: text.trim() === '' ? [] : [{ type: 'text', text }],
      ...diagnostic === undefined ? {} : { diagnostic },
    }
  }

  /**
   * Tell the owner which running tasks lose their process with this reclaim
   * (`process-reclaimed`). Kimi's task files keep saying `running` after the
   * process is gone, so reading them before or after the kill is the same.
   */
  private async noteReclaimedTasks(key: string, runtime: KimiLiveRuntime): Promise<void> {
    const report = this.config.onReclaimedWithTasks
    if (report === undefined) return
    const work = await this.readBackgroundWork(key, runtime)
    if (work !== undefined && work.runningTaskIds.length > 0) report(key, work.runningTaskIds)
  }

  private async reclaim(key: string, options: { readonly noteTasks?: boolean } = {}): Promise<void> {
    const runtime = this.runtimes.get(key)
    this.clearIdleTimer(key)
    this.stopSelfObserver(key)
    this.lastActivity.delete(key)
    this.observedTasks.delete(key)
    if (runtime === undefined) return
    this.runtimes.delete(key)
    // The process ran the member's subagents too: one still open can no longer finish.
    void this.subagentMirrors.get(key)?.lost()
    if (options.noteTasks !== false && !runtime.dead) await this.noteReclaimedTasks(key, runtime)
    await runtime.reclaim()
  }

  /**
   * Reclaim every runtime (plugin unload); no process survives the profile.
   * Does not wait to look at background tasks: the unload takes the record
   * with it, and the next host start reads them as `host-restart`.
   */
  async disposeAll(): Promise<void> {
    this.disposed = true
    this.disposeController.abort()
    await Promise.all([...this.ensuring.values()].map(pending => pending.catch(() => undefined)))
    for (const key of [...this.runtimes.keys()]) {
      await this.reclaim(key, { noteTasks: false })
    }
    for (const mirror of this.subagentMirrors.values()) {
      await mirror.idle()
      mirror.dispose()
    }
    this.subagentMirrors.clear()
  }

  /** The member's subagent mirror (created on its first live round). */
  private subagentMirror(spec: KimiLiveRoundSpec): KimiSubagentMirror {
    const key = String(spec.childSession.id)
    let mirror = this.subagentMirrors.get(key)
    if (mirror === undefined) {
      mirror = new KimiSubagentMirror({
        ctx: this.ctx,
        member: spec.childSession,
        homeDir: spec.homeDir,
        transport: 'live',
        ...this.timeouts.subagentPollMs === undefined ? {} : { pollMs: this.timeouts.subagentPollMs },
      })
      this.subagentMirrors.set(key, mirror)
    }
    return mirror
  }

  /** The member's subagent mirror, if it has one (the task read, tests). */
  subagentsOf(childSessionId: string): KimiSubagentMirror | undefined {
    return this.subagentMirrors.get(childSessionId)
  }

  /**
   * True while the member's runtime exists or is being spawned. The settings
   * controller gates a new generation on this: a fresh driver must not serve
   * a member whose retiring generation still hosts the (same) kimi session.
   */
  hasRuntime(key: string): boolean {
    return this.runtimes.has(key) || this.ensuring.has(key)
  }

  /**
   * Drain for a settings-driven generation handoff: refuse new rounds (the
   * provider's catch falls back to exec), let every in-flight round finish on
   * its runtime, then reclaim. Resolves when no runtime or spawn remains.
   * Unlike disposeAll, in-flight work is never interrupted.
   */
  async drain(): Promise<void> {
    this.draining = true
    // Snapshot: rounds chain synchronously at startRound, so every accepted
    // round is already in roundChains; anything later is refused.
    const keys = new Set([...this.runtimes.keys(), ...this.ensuring.keys(), ...this.roundChains.keys()])
    await Promise.all([...keys].map(async (key) => {
      await (this.roundChains.get(key) ?? Promise.resolve()).catch(() => undefined)
      await (this.ensuring.get(key) ?? Promise.resolve()).catch(() => undefined)
      await this.reclaim(key)
    }))
  }

  /** The model a runtime spawned for this member right now would bind. */
  private resolveBoundModel(key: string): string | undefined {
    const model = this.config.model?.(key)?.trim()
    return model === undefined || model === '' ? undefined : model
  }

  private async ensureRuntime(spec: KimiLiveRoundSpec, signal: AbortSignal): Promise<KimiLiveRuntime> {
    const key = String(spec.childSession.id)
    this.lastSpecs.set(key, spec)
    const model = spec.configuration === undefined ? this.resolveBoundModel(key) : spec.configuration.model
    const configurationKey = spec.configuration === undefined ? undefined : JSON.stringify(spec.configuration)
    const endpoint = this.config.endpoint === undefined
      ? undefined
      : await this.config.endpoint(spec.homeDir).catch(() => undefined)
    const endpointKey = endpointFingerprint(endpoint)
    const existing = this.runtimes.get(key)
    if (existing !== undefined && !existing.dead && existing.boundModel === model
      && existing.configurationKey === configurationKey && existing.endpointFingerprint === endpointKey) {
      this.clearIdleTimer(key)
      return existing
    }
    // A model switch retires the member's runtime: the resident process bound
    // its model at spawn, so the next round respawns onto the new model and
    // session/loads the SAME CLI session (the conversation carries over).
    if (existing !== undefined) {
      this.runtimes.delete(key)
      this.clearIdleTimer(key)
      if (!existing.dead) {
        void this.noteReclaimedTasks(key, existing)
        void existing.reclaim()
      }
    }
    const pending = this.ensuring.get(key)
    if (pending !== undefined && this.ensuringModel.get(key) === model
      && this.ensuringConfiguration.get(key) === configurationKey && this.ensuringEndpoint.get(key) === endpointKey) return pending
    // A stale-model spawn in flight: chain behind it, then spawn onto the new
    // model (the chained spawn reclaims the stale runtime via the mismatch
    // path on its own ensure).
    const spawn = (pending ?? Promise.resolve())
      .catch(() => undefined)
      .then(async (stale) => {
        if (stale !== undefined && !stale.dead) {
          if (this.runtimes.get(key) === stale) this.runtimes.delete(key)
          await stale.reclaim()
        }
        return this.spawnRuntime(spec, signal, model, endpoint, endpointKey)
      })
      .finally(() => {
        if (this.ensuring.get(key) === spawn) {
          this.ensuring.delete(key)
          this.ensuringModel.delete(key)
          this.ensuringConfiguration.delete(key)
          this.ensuringEndpoint.delete(key)
        }
      })
    this.ensuring.set(key, spawn)
    this.ensuringModel.set(key, model)
    this.ensuringConfiguration.set(key, configurationKey)
    this.ensuringEndpoint.set(key, endpointKey)
    return spawn
  }

  /**
   * Retire one member's resident runtime (a composer-driven model switch):
   * the process is reclaimed and the member's next round respawns onto the
   * new model, resuming the same CLI session. A member with no runtime (or
   * only a dead one) is a no-op. Lazy: nothing spawns here.
   */
  async retireRuntime(childSessionId: string): Promise<void> {
    const pending = this.ensuring.get(childSessionId)
    if (pending !== undefined) await pending.catch(() => undefined)
    await this.reclaim(childSessionId)
  }

  /**
   * Round-start self-heal: a resident process whose CLI lacks the member's
   * mode tools (its bridge served the placeholder, or an empty list while the
   * mode has tools) is retired here, between rounds, so this round respawns
   * a fresh `kimi acp` that session/loads the same CLI session and lists
   * again. kimi ignores `notifications/tools/list_changed`, so a new process
   * is the only way its tool list refreshes. The registry decides
   * (`memberToolsStale`); an older core without it keeps the process.
   */
  private async retireIfToolsStale(key: string): Promise<void> {
    const runtime = this.runtimes.get(key)
    const token = runtime === undefined || runtime.dead ? undefined : runtimeMember.get(runtime)?.token
    const registry = this.ctx.localAgent
    if (token === undefined || typeof registry.memberToolsStale !== 'function') return
    const reason = await registry.memberToolsStale(token).catch(() => undefined)
    if (reason === undefined || this.runtimes.get(key) !== runtime) return
    // A new process would cut the member's background tasks off: the
    // self-heal waits until they end (the next round start looks again).
    if (await this.hasRunningBackgroundTasks(key)) {
      this.ctx.logger.warn(`local-agent-kimi: member ${key}'s kimi process lacks its mode tools (${reason}); keeping it while its background tasks run`)
      return
    }
    if (this.runtimes.get(key) !== runtime) return
    this.ctx.logger.warn(`local-agent-kimi: respawning member ${key}'s kimi process before its round: ${reason}`)
    await this.retireRuntime(key)
    // The edit dialog and the room show that it happened (an older core lacks the hook).
    if (typeof registry.noteMemberToolsRespawn === 'function') registry.noteMemberToolsRespawn(key, token)
  }

  /**
   * Reload a member's process on request (the room's edit dialog): retire the
   * resident runtime and spawn a fresh one that session/loads the same kimi
   * session, without a prompt — `kimi acp` lists the bridge's tools at
   * session/load. Chained on the member's round queue, so a running round
   * finishes first (`after-round`) and the next round waits for the reload.
   * Undefined when this driver hosts no process for the member.
   */
  reloadMember(key: string, hooks: { readonly onStart: () => void }): { readonly when: 'now' | 'after-round'; readonly done: Promise<'respawned' | 'no-process' | 'failed'> } | undefined {
    if (this.disposed || this.draining || !this.hasRuntime(key)) return undefined
    const when = (this.roundsInFlight.get(key) ?? 0) > 0 ? 'after-round' : 'now'
    const previous = this.roundChains.get(key) ?? Promise.resolve()
    const done = previous.catch(() => {}).then(async () => {
      hooks.onStart()
      return await this.reloadLocked(key)
    })
    this.roundChains.set(key, done.catch(() => ({})))
    return { when, done }
  }

  /** The reload body, between rounds. */
  private async reloadLocked(key: string): Promise<'respawned' | 'no-process' | 'failed'> {
    if (this.disposed || this.draining) return 'no-process'
    const pending = this.ensuring.get(key)
    if (pending !== undefined) await pending.catch(() => undefined)
    const runtime = this.runtimes.get(key)
    const spec = this.lastSpecs.get(key)
    if (runtime === undefined || runtime.dead || spec === undefined) return 'no-process'
    const cliSessionId = runtime.sessionId ?? spec.resume?.cliSessionId
    await this.retireRuntime(key)
    const { onCliSessionId: _fresh, operation: _operation, ...base } = spec
    try {
      await this.prepare({ ...base, ...cliSessionId === undefined ? {} : { resume: { cliSessionId, turn: spec.resume?.turn ?? 0 } } }, AbortSignal.timeout(RELOAD_TIMEOUT_MS))
      return 'respawned'
    } catch (error) {
      this.ctx.logger.warn(`local-agent-kimi: reloading member ${key}'s kimi process failed: ${thrown(error).message}`)
      return 'failed'
    }
  }

  /**
   * Whether {@link startMember} would start the member's process now: the
   * driver is live and holds no process, spawn or round for the member.
   */
  canStartMember(key: string): boolean {
    return !this.disposed && !this.draining && !this.disabled && !this.hasRuntime(key) && (this.roundsInFlight.get(key) ?? 0) === 0
  }

  /**
   * Start a member's resident process with no round: the room's 立即载入
   * for a member that has none (after a host restart, or an idle reclaim).
   * `prepare` runs on a resume spec the core built from durable state, so
   * `kimi acp` session/loads the recorded session and lists the bridge's tools there (kimi 2.4.1), with no prompt and no model call.
   * Chained on the member's round queue; `no-process` when a process or a
   * round appeared meanwhile.
   */
  startMember(spec: KimiLiveRoundSpec): Promise<'respawned' | 'no-process' | 'failed'> {
    const key = String(spec.childSession.id)
    if (!this.canStartMember(key)) return Promise.resolve('no-process')
    const previous = this.roundChains.get(key) ?? Promise.resolve()
    const done = previous.catch(() => {}).then(async (): Promise<'respawned' | 'no-process' | 'failed'> => {
      if (!this.canStartMember(key)) return 'no-process'
      try {
        await this.prepare(spec, AbortSignal.timeout(RELOAD_TIMEOUT_MS))
        return 'respawned'
      } catch (error) {
        this.ctx.logger.warn(`local-agent-kimi: starting member ${key}'s kimi process failed: ${thrown(error).message}`)
        return 'failed'
      }
    })
    this.roundChains.set(key, done.catch(() => ({})))
    return done
  }

  /**
   * The model the member's live runtime is bound to, or undefined when the
   * member has no live runtime (or it bound none). The broker compares this
   * against the post-switch effective model to make a same-model set a no-op.
   */
  runtimeModel(childSessionId: string): string | undefined {
    const runtime = this.runtimes.get(childSessionId)
    return runtime === undefined || runtime.dead ? undefined : runtime.boundModel
  }

  runtimeConfiguration(childSessionId: string): KimiNativeConfiguration | undefined {
    const runtime = this.runtimes.get(childSessionId)
    return runtime === undefined || runtime.dead ? undefined : runtime.modelConfiguration
  }

  /**
   * Spawn the member's resident `kimi acp` and prove the wire: initialize +
   * the loadSession capability (crash recovery needs it — without it the
   * channel is not live-capable and the breaker trips). A cancellation
   * mid-spawn reclaims the half-started process without touching the breaker.
   */
  private async spawnRuntime(
    spec: KimiLiveRoundSpec,
    signal: AbortSignal,
    boundModel: string | undefined,
    endpoint: KimiEndpointAuth | undefined,
    endpointKey: string,
  ): Promise<KimiLiveRuntime> {
    const key = String(spec.childSession.id)
    if (this.disposed) {
      throw new LiveChannelUnavailableError('the live driver is disposed')
    }
    // The member bridge rides the ACP session's inline mcpServers declaration
    // (NOT the scoped mcp.json — that file is the exec path's per-run
    // channel); the resident process serves one member, so its token lives
    // with the process.
    const member = this.registerMember(spec)
    // `kimi acp` has no `-m` (verified against kimi 0.39.1), so the resident
    // path pins the model the only way the CLI offers: the scoped config's
    // `default_model`, rewritten before the process reads it. The write is
    // surgical and idempotent — a runtime already on this model rewrites
    // nothing. Best-effort: a home whose config cannot be written still gets
    // its runtime, running whatever the config already named, and the round's
    // model read-back is what catches the mismatch.
    if (spec.configuration === undefined && boundModel !== undefined) {
      await writeKimiDefaultModel(spec.homeDir, boundModel).catch((error: unknown) => {
        this.ctx.logger.warn(`local-agent-kimi: pinning default_model for the resident runtime failed: ${thrown(error).message}`)
        return false
      })
    }
    // ensureRuntime resolves the endpoint each round and retires a runtime
    // whose credential fingerprint no longer matches.
    await ensureKimiEndpointProvider(spec.homeDir, hasEndpointCredential(endpoint) ? endpoint.baseUrl ?? KIMI_MANAGED_BASE_URL : undefined).catch(() => false)
    const spawnSpec: SubprocessSpawnSpec = {
      argv: ['kimi', ...spec.configuration?.model === undefined ? [] : ['--model', spec.configuration.model], 'acp'],
      cwd: spec.cwd,
      stdio: { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' },
      graceMs: DEFAULT_DISPOSE_GRACE_MS,
      // The ACP session declares the member bridge inline, and ACP's MCP
      // server shape carries no timeout: lift kimi's 60s MCP default for the
      // whole process, or a question card dies before the human answers.
      env: delegationEnv({ KIMI_CODE_HOME: spec.homeDir, KIMI_MCP_TOOL_TIMEOUT_MS: String(MEMBER_TOOL_TIMEOUT_MS), ...endpointAuthEnv(endpoint) }),
    }
    let child: SubprocessHandle
    try {
      child = this.ctx.subprocess.spawn(spawnSpec)
    } catch (error) {
      member?.release()
      this.markChannelBroken()
      throw new LiveChannelUnavailableError(`kimi acp failed to spawn: ${thrown(error).message}`)
    }
    const runtime = new KimiLiveRuntime(
      child,
      (method, params) => this.answerServerRequest(method, params),
      message => { this.ctx.logger.warn(message) },
      this.timeouts.requestMs,
    )
    this.owned.add(runtime)
    // A runtime we had to terminate leaves its session lock behind: clear it
    // (its pid is gone by now) so the next load starts clean.
    runtime.onForcedExit = async () => {
      if (runtime.sessionId !== undefined) await this.recoverStaleLock(spec.homeDir, runtime.sessionId, runtime)
    }
    runtime.onDead = () => {
      this.owned.delete(runtime)
      // Delete only OUR registration (crash-then-respawn interleave safety).
      if (this.runtimes.get(key) === runtime) this.runtimes.delete(key)
      this.clearIdleTimer(key)
      member?.release()
      void this.subagentMirrors.get(key)?.lost()
    }
    const aborted = new Promise<never>((_, reject) => {
      const cancel = (): void => { reject(new Error('subagent-kimi: run cancelled locally')) }
      const unload = (): void => { reject(new LiveChannelUnavailableError('the live driver was disposed during spawn')) }
      if (signal.aborted) {
        cancel()
        return
      }
      if (this.disposeController.signal.aborted) {
        unload()
        return
      }
      signal.addEventListener('abort', cancel, { once: true })
      this.disposeController.signal.addEventListener('abort', unload, { once: true })
    })
    aborted.catch(() => {})
    try {
      const hello = await Promise.race([
        runtime.peer.request<{ agentCapabilities?: { loadSession?: boolean } }>('initialize', {
          protocolVersion: ACP_PROTOCOL_VERSION,
          // Advertise NO optional client capabilities (no fs, no terminal):
          // the child self-serves in its own process.
          clientCapabilities: {},
        }, this.timeouts.initializeMs),
        aborted,
      ])
      if (hello?.agentCapabilities?.loadSession !== true) {
        throw new Error('kimi acp does not advertise loadSession (crash recovery requires it)')
      }
    } catch (error) {
      await runtime.reclaim()
      if (signal.aborted) throw thrown(error)
      this.markChannelBroken()
      throw new LiveChannelUnavailableError(`the kimi acp handshake failed: ${thrown(error).message}`)
    }
    if (this.disposed) {
      await runtime.reclaim()
      throw new LiveChannelUnavailableError('the live driver was disposed during spawn')
    }
    this.channelBrokenAt = undefined
    runtime.boundModel = boundModel
    runtime.configurationKey = spec.configuration === undefined ? undefined : JSON.stringify(spec.configuration)
    runtime.endpointFingerprint = endpointKey
    this.runtimes.set(key, runtime)
    // Stash the member handle for the session declarations.
    runtimeMember.set(runtime, member)
    return runtime
  }

  private markChannelBroken(): void {
    this.channelBrokenAt = Date.now()
  }

  /**
   * Report an auth-shaped round failure to the family registry's auth-failure
   * mark (the exec path's post-exit 401 detection ported to a process that
   * never exits: the match runs against the settled error instead).
   */
  private reportAuthIfShaped(error: Error, scope?: string): void {
    if (!KIMI_LIVE_AUTH_FAILURE.test(error.message)) return
    this.ctx.localAgent.reportAuthFailure('kimi', error.message.split('\n').find(line => line.trim() !== '') ?? error.message, scope)
  }

  /**
   * Register the member channel for one resident process (token + bridge
   * coordinates), duck-typed like the exec path's memberRun but WITHOUT the
   * mcp.json write — the ACP session declares the bridge inline.
   */
  private registerMember(spec: KimiLiveRoundSpec): {
    mcpServers: JsonObject[]
    /** The process's bridge token (the round-start tool check asks by it). */
    token: string
    release(): void
  } | undefined {
    const registry = this.ctx.localAgent
    if (
      typeof registry.registerMemberRun !== 'function'
      || typeof registry.memberBridgeSocketPath !== 'function'
      || typeof registry.memberBridgeCommand !== 'function'
    ) return undefined
    const token = registry.registerMemberRun({
      childSessionId: String(spec.childSession.id),
      parentSessionId: spec.parentSessionId,
      provider: 'kimi-cli',
    })
    const bridge = registry.memberBridgeCommand()
    let released = false
    return {
      token,
      mcpServers: [{
        name: 'dsh-member',
        command: bridge.command,
        args: [...bridge.args],
        env: [
          { name: MEMBER_BRIDGE_SOCKET_ENV, value: registry.memberBridgeSocketPath() },
          { name: MEMBER_BRIDGE_TOKEN_ENV, value: token },
        ],
      }],
      release: () => {
        if (released) return
        released = true
        registry.unregisterMemberRun(token)
      },
    }
  }

  /**
   * Auto-answer the ACP permission surface unattended. `session/request_permission`
   * selects the first allow option (allow_once/allow_always) — matching the
   * exec mode's auto-approve behavior for `kimi -p` — and cancels when the
   * child offered none. Anything else (fs/terminal, which we never
   * advertised) is an error response.
   */
  private answerServerRequest(method: string, params: JsonObject): unknown {
    if (method === 'session/request_permission') {
      const options = Array.isArray(params['options']) ? params['options'] as { kind?: string; optionId?: string }[] : []
      const allow = options.find(o => o.kind === 'allow_once' || o.kind === 'allow_always')
      if (allow !== undefined && typeof allow.optionId === 'string') {
        return { outcome: { outcome: 'selected', optionId: allow.optionId } }
      }
      return { outcome: { outcome: 'cancelled' } }
    }
    throw new Error(`subagent-kimi live: unsupported ACP request ${method}`)
  }

  /**
   * Drive one delegation round on the member's resident ACP session. Mirrors
   * the exec run's settlement contract exactly (settleRunResult + turn/end
   * bookkeeping); cancel is `session/cancel` and the process survives.
   */
  /** Initialize the native session and model controls without sending a prompt. */
  async prepare(spec: KimiLiveRoundSpec, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    if (this.draining || this.disabled) throw new LiveChannelUnavailableError('the live driver is unavailable for preparation')
    try {
      const runtime = await this.ensureRuntime(spec, signal)
      await this.configureSession(runtime, spec)
      signal.throwIfAborted()
      this.armIdleTimer(String(spec.childSession.id))
    } catch (error) {
      await this.reclaim(String(spec.childSession.id))
      throw error
    }
  }

  private async configureSession(rt: KimiLiveRuntime, spec: KimiLiveRoundSpec): Promise<void> {
    const member = runtimeMember.get(rt)
    if (rt.sessionId === undefined) {
      if (spec.resume === undefined) {
        const response = await rt.peer.request<JsonObject & { sessionId?: string }>('session/new', {
          cwd: spec.cwd,
          mcpServers: member?.mcpServers ?? [],
        })
        if (typeof response?.sessionId !== 'string') {
          throw new Error('subagent-kimi live: session/new returned no session id')
        }
        rt.sessionId = response.sessionId
        rt.modelConfiguration = kimiNativeConfiguration(response)
        // The record convention is the bare uuid (the exec path's
        // settle-time parse); the ACP id is a directory name
        // (`session_<uuid>`). Strip before recording so live- and
        // exec-written records stay interchangeable.
      } else {
        // Resume: the record may be bare (exec-written) or carry the ACP
        // prefix (legacy live records); the wire always wants the
        // ACP-native form.
        rt.sessionId = acpKimiSessionId(spec.resume.cliSessionId)
        let response: unknown
        try {
          response = await this.loadSession(rt, spec.homeDir, {
            sessionId: rt.sessionId,
            cwd: spec.cwd,
            mcpServers: member?.mcpServers ?? [],
          })
        } catch (error) {
          // A runtime whose load failed holds no session: never let a later
          // ensure skip the load and prompt an unloaded session.
          rt.sessionId = undefined
          throw error
        }
        rt.modelConfiguration = kimiNativeConfiguration(response)
      }
    }
    if (spec.configuration !== undefined) {
      rt.modelConfiguration = await configureKimiSession(rt.sessionId, rt.modelConfiguration, spec.configuration,
        (method, params) => rt.peer.request(method, params))
    }
    if (spec.resume === undefined && rt.sessionId !== undefined) spec.onCliSessionId?.(bareKimiSessionId(rt.sessionId))
  }

  /**
   * `session/load` with stale-lock recovery. kimi refuses a session whose
   * lock file names a holder it judges alive (a different hostname counts as
   * alive forever, and macOS hostnames drift); a lock left by a process that
   * died by signal (a host restart mid-round) is cleared here when it is
   * provably stale — pid gone or no longer a kimi process, and no runtime of
   * ours holds the session; the hostname is not a criterion, the member's
   * scoped home being local to this host by construction — before the load, and again on kimi's "in use"
   * refusal followed by ONE retry. Any other holder is left alone and the
   * load fails with kimi's own sentence plus who holds the session.
   */
  private async loadSession(rt: KimiLiveRuntime, homeDir: string, params: JsonObject & { sessionId: string }): Promise<unknown> {
    const sessionId = params.sessionId
    await this.recoverStaleLock(homeDir, sessionId, rt)
    try {
      return await rt.peer.request('session/load', params)
    } catch (error) {
      if (!(error instanceof AcpRequestError) || !isKimiSessionOccupied(error.details)) throw error
      // One of our own processes on this session (a reclaim still exiting):
      // wait for it to leave, then load again.
      const own = this.ownedHolder(sessionId, rt)
      if (own !== undefined) {
        if (own.retiring) await Promise.race([own.child.done.catch(() => {}), delay(OWN_EXIT_WAIT_MS)])
        if (!own.dead) {
          throw new KimiSessionOccupiedError(`${error.message} (this member's previous Kimi process is still running)`, 'alive')
        }
        await this.recoverStaleLock(homeDir, sessionId, rt)
        return await rt.peer.request('session/load', params)
      }
      const { state, cleared } = await this.recoverStaleLock(homeDir, sessionId, rt)
      // A lock cleared just now, or one its holder released meanwhile: retry once.
      if (cleared || state.kind === 'absent') return await rt.peer.request('session/load', params)
      throw new KimiSessionOccupiedError(`${error.message}${occupiedHolderNote(state)}`, state.kind)
    }
  }

  /** A live runtime of this driver (other than `except`) on this ACP session. */
  private ownedHolder(acpSessionId: string, except: KimiLiveRuntime | undefined): KimiLiveRuntime | undefined {
    for (const runtime of this.owned) {
      if (runtime !== except && !runtime.dead && runtime.sessionId === acpSessionId) return runtime
    }
    return undefined
  }

  /**
   * Move the session's lock aside when it is provably stale (see
   * session-lock.ts) and no runtime of ours holds the session. Best-effort:
   * an inspection failure reads as an unreadable lock, never as stale.
   */
  private async recoverStaleLock(homeDir: string, acpSessionId: string, loading: KimiLiveRuntime | undefined): Promise<{ state: KimiSessionLockState; cleared: boolean }> {
    const state = await inspectKimiSessionLock(homeDir, acpSessionId, this.config.sessionLock)
      .catch((): KimiSessionLockState => ({ kind: 'unreadable', path: '' }))
    if (state.kind !== 'stale' || this.ownedHolder(acpSessionId, loading) !== undefined) return { state, cleared: false }
    const aside = await setAsideKimiSessionLock(state)
    if (aside === undefined) return { state, cleared: false }
    const why = state.reason === 'dead' ? 'is gone' : 'now runs something other than kimi (pid reused)'
    this.ctx.logger.warn(`local-agent-kimi: cleared a stale kimi session lock for ${acpSessionId}: `
      + `its holder process ${state.holder.pid}${state.holder.hostname === '' ? '' : ` (host ${state.holder.hostname})`} ${why}; `
      + `the lock was moved to ${basename(aside)}`)
    return { state, cleared: true }
  }

  async startRound(request: SubagentStartRequest, spec: KimiLiveRoundSpec): Promise<SubagentRun> {
    // A draining generation refuses new rounds BEFORE chaining so the
    // provider's exec fallback does not queue behind an in-flight round.
    if (this.draining) {
      throw new LiveChannelUnavailableError('the live driver is draining (a settings change retired this generation)')
    }
    const key = String(spec.childSession.id)
    const previous = this.roundChains.get(key) ?? Promise.resolve()
    const round = previous.catch(() => {}).then(() => spec.operation === 'compact' ? this.compactLocked(request, spec) : this.startRoundLocked(request, spec))
    this.roundsInFlight.set(key, (this.roundsInFlight.get(key) ?? 0) + 1)
    this.roundChains.set(key, round.then(
      handle => handle.result.catch(() => ({})),
      () => ({}),
    ).finally(() => {
      const left = (this.roundsInFlight.get(key) ?? 1) - 1
      if (left > 0) this.roundsInFlight.set(key, left)
      else this.roundsInFlight.delete(key)
    }))
    return round
  }

  /**
   * The background-task results kimi folded into a round (A④ 「轮内收到的结果」):
   * the task-origin notifications appended inside the round's own turn — a
   * live round's is the first user prompt after `wireFrom.line`, a
   * self-opened turn's sits at `selfLine`. Empty when the wire cannot be read.
   */
  private async foldedTaskResults(
    wireFrom: { homeDir: string; sessionId: string; line: number } | undefined,
    selfLine?: number,
  ): Promise<FoldedTaskResult[]> {
    if (wireFrom === undefined) return []
    const dir = await findKimiSessionDir(wireFrom.homeDir, wireFrom.sessionId).catch(() => undefined)
    if (dir === undefined) return []
    const wire = await readFile(wirePath(dir), 'utf8').catch(() => '')
    const line = selfLine ?? firstUserPromptLine(wire, wireFrom.line)
    return line === undefined ? [] : foldedTaskResults(wire, line)
  }

  /**
   * After a round: a compaction kimi ran on its own during it (one
   * `local-agent/compaction`, source `auto`), and the occupancy its last
   * `usage_update` reported (one `local-agent/context`, when it moved).
   */
  private async recordRoundContext(
    childSession: Session,
    context: { used: number; size?: number } | undefined,
    wireFrom: { homeDir: string; sessionId: string; line: number } | undefined,
    startedAt: number,
  ): Promise<void> {
    const dir = wireFrom === undefined ? undefined : await findKimiSessionDir(wireFrom.homeDir, wireFrom.sessionId).catch(() => undefined)
    if (wireFrom !== undefined && dir !== undefined) {
      const reading = readKimiCompaction(await readFile(wirePath(dir), 'utf8').catch(() => ''), wireFrom.line)
      if (reading.done && reading.source === 'auto') {
        childSession.append('local-agent/compaction', {
          source: 'auto', outcome: reading.outcome ?? 'completed', provider: 'kimi-cli',
          ...reading.model === undefined ? {} : { model: reading.model },
          ...reading.beforeTokens === undefined ? {} : { beforeTokens: reading.beforeTokens },
          ...reading.afterTokens === undefined ? {} : { afterTokens: reading.afterTokens },
          ...context?.size === undefined ? {} : { contextWindow: context.size },
          ...reading.usage === undefined ? {} : { usage: reading.usage },
          ...reading.summary === undefined ? {} : { summary: reading.summary },
          ...reading.contextSummary === undefined ? {} : { contextSummary: reading.contextSummary },
          ...reading.keptUserMessages === undefined ? {} : { keptUserMessages: reading.keptUserMessages },
          ...reading.error === undefined ? {} : { error: reading.error },
          startedAt, endedAt: Date.now(), boundarySeq: childSession.snapshotEvents().at(-1)?.seq ?? -1,
        })
      }
    }
    if (context === undefined) return
    recordContextOccupancy(childSession, { provider: 'kimi-cli', usedTokens: context.used, contextWindow: context.size })
  }

  /**
   * A compaction round: `/compact` on the member's session, then hold the
   * round until the wire records the compaction's end — kimi answers the
   * prompt at once and compacts in the background, silently dropping any
   * prompt sent before it finishes, so the member's queue (this round) must
   * outlast it. Writes no turn: one `local-agent/compaction` event.
   */
  private async compactLocked(request: SubagentStartRequest, spec: KimiLiveRoundSpec): Promise<SubagentRun> {
    if (request.signal.aborted) throw new Error('subagent-kimi: request was aborted before the compaction started')
    if (this.draining) throw new LiveChannelUnavailableError('the live driver is draining (a settings change retired this generation)')
    if (this.disposed) throw new Error('subagent-kimi: the live driver is disposed')
    const childSession = spec.childSession
    const key = String(childSession.id)
    const rt = await this.ensureRuntime(spec, request.signal)
    try {
      await this.configureSession(rt, spec)
    } catch (error) {
      await this.reclaim(key)
      throw thrown(error)
    }
    const sessionId = bareKimiSessionId(rt.sessionId as string)
    const dir = await findKimiSessionDir(spec.homeDir, sessionId)
    if (dir === undefined) throw new Error(`subagent-kimi: compaction cannot find session ${sessionId}'s wire`)
    const readWire = (): Promise<string> => readFile(wirePath(dir), 'utf8').catch(() => '')
    const fromLine = (await readWire()).split('\n').length - 1
    const startedAt = Date.now()
    const boundarySeq = childSession.snapshotEvents().at(-1)?.seq ?? -1
    const prompt = rt.turnChain.catch(() => {}).then(() => rt.peer.request<{ stopReason?: string }>('session/prompt', {
      sessionId: rt.sessionId as string,
      prompt: [{ type: 'text', text: '/compact' }],
    }, 0))
    rt.turnChain = prompt
    const result: Promise<SubagentResult> = (async () => {
      let reading = readKimiCompaction('', 0)
      try {
        await prompt
        const deadline = Date.now() + COMPACTION_TIMEOUT_MS
        for (;;) {
          reading = readKimiCompaction(await readWire(), fromLine)
          if (reading.done || Date.now() >= deadline) break
          await delay(COMPACTION_POLL_MS)
        }
      } catch (error) {
        reading = { done: true, outcome: 'failed', error: thrown(error).message }
      }
      const outcome = reading.done ? reading.outcome ?? 'completed' : 'failed'
      childSession.append('local-agent/compaction', {
        source: 'manual', outcome, provider: 'kimi-cli',
        ...reading.model === undefined ? {} : { model: reading.model },
        ...reading.beforeTokens === undefined ? {} : { beforeTokens: reading.beforeTokens },
        ...reading.afterTokens === undefined ? {} : { afterTokens: reading.afterTokens },
        ...reading.usage === undefined ? {} : { usage: reading.usage },
        ...reading.summary === undefined ? {} : { summary: reading.summary },
        ...reading.contextSummary === undefined ? {} : { contextSummary: reading.contextSummary },
        ...reading.keptUserMessages === undefined ? {} : { keptUserMessages: reading.keptUserMessages },
        ...outcome === 'completed' ? {} : { error: reading.error ?? (reading.done ? `compaction ${outcome}` : 'compaction did not finish in time') },
        startedAt, endedAt: Date.now(), boundarySeq,
      })
      await persistChildSession(this.ctx, childSession).catch((error: unknown) => {
        this.ctx.logger.warn(`subagent-kimi: compaction persistence failed: ${thrown(error).message}`)
      })
      this.armIdleTimer(key)
      return outcome === 'completed'
        ? { stopReason: 'completed', output: [{ type: 'text', text: reading.summary ?? '' }] }
        : { stopReason: 'error', output: [], diagnostic: reading.error ?? `compaction ${outcome}` }
    })()
    return subprocessRunHandle({
      id: SessionId(randomUUID()),
      result,
      signal: request.signal,
      // A compaction cannot be withdrawn once kimi runs it: the round
      // settles when the wire says it ended.
      onAbort: () => {},
      requestCancel: () => {},
      teardown: async () => {},
    })
  }

  /** The serialized round body. */
  private async startRoundLocked(request: SubagentStartRequest, spec: KimiLiveRoundSpec): Promise<SubagentRun> {
    const task = textTask(request.prompt)
    if (request.signal.aborted) {
      throw new Error('subagent-kimi: request was aborted before the run started')
    }
    // The drain race: the round chained before drain() but dequeued after it.
    // Refuse so the provider falls back to exec instead of reusing a runtime
    // the handoff is about to reclaim.
    if (this.draining) {
      throw new LiveChannelUnavailableError('the live driver is draining (a settings change retired this generation)')
    }
    if (this.disposed) {
      throw new Error('subagent-kimi: the live driver is disposed')
    }

    const turn = spec.resume?.turn ?? 1
    const childSession = spec.childSession
    const localAgent = this.ctx.get('localAgent')

    const runAbort = new AbortController()
    let roundSettled = false
    /**
     * Usage-attribution diagnostics (room 75844e33, 2026-10-29: a round's final
     * reply lost its usage although the wire held the record): one JSONL line
     * per message written from live text and per usage no fold carried, in the
     * kimi home (`usage-diag.jsonl`). Best-effort; never fails the round.
     */
    const usageDiag = (entry: Record<string, unknown>): void => {
      try {
        appendFileSync(join(spec.homeDir, 'usage-diag.jsonl'), `${JSON.stringify({ time: new Date().toISOString(), child: String(childSession.id), ...entry })}\n`)
      } catch { /* diagnostics never fail a round */ }
    }
    let runtime: KimiLiveRuntime | undefined
    /** True while this round's session/prompt is in flight (cancel targets it). */
    let promptInFlight = false
    let turnOpened = false
    /** The round's accumulated assistant text (the run output — chunks are the only source). */
    let roundText = ''
    /**
     * Something ended the current text segment (a thought chunk, a tool call
     * or its update): the next text chunk opens a new paragraph instead of
     * gluing onto the previous segment's last sentence.
     */
    let segmentEnded = false
    /**
     * The preview ledger: the provisional steps in-flight reservations hold
     * this round (live streams and ACP tool notifications). They key the
     * browser preview and the settle order, never a durable coordinate — the
     * log numbers its steps in write order (`nextWrittenKimiStep`). A stream's
     * reservation frees when its wire step's fold consumes it; one kimi never
     * completes (an unwired tool notification, a cut-off stream) stays held
     * until its settle-time finalize.
     */
    const reservedSteps: number[] = []
    /**
     * The streaming items seen this round. kimi's ACP
     * chunks carry no item id, so the stream key is synthetic per kind per
     * generation (the codex live driver's fallback shape): thought chunks
     * share one stream, message chunks another, and both streams of one
     * generation share ONE reserved step — the host's own live shape is
     * reasoning + text on one step, and a per-kind step would leave the
     * released reservation's frames pointing at a step that never
     * materializes (an empty trailing step breaks the host's answer
     * detection, folding the reply into the collapsed process block).
     * Deltas accumulate and publish
     * through the live-stream channel at the stream's reserved (turn, step) —
     * NEVER as durable mid-round messages. The wire step is the model call:
     * its fold writes the call's reasoning, text and tool calls as ONE step
     * (from the wire, usage once) and ends the streams that previewed it. Only
     * a stream the wire never logged (a cancelled or cut-off round) lands from
     * its live text, at settle — `sealed` marks it written.
     */
    interface StreamEntry {
      readonly kind: 'think' | 'text'
      /** The provisional preview key; moves above a step the log just wrote (`vacate`). */
      step: number
      /** The tool-call generation this stream belongs to (its step is shared per generation). */
      readonly generation: number
      text: string
      lastSnapshotLen: number
      /** The settle wrote its live text (or released it empty). */
      sealed?: boolean
      /** When its first chunk arrived (an abandoned attempt's streams are found by it). */
      readonly arrivedAt: number
    }
    const streams = new Map<string, StreamEntry>()
    /** The stream the latest delta accumulated into (a kind switch force-snapshots it). */
    let activeStream: string | undefined
    /**
     * The round's usage NOT carried by a folded line, summed across mirror
     * passes (each pass's window is disjoint). The settle's final snapshot
     * carries the remainder when no folded message did — host 0.1.5 has no
     * usage-backfill event.
     */
    let roundUsage: TokenUsage | undefined
    /**
     * The model identifier the wire named this round (a mirror pass's
     * `usage.record` / `llm.request` `model`, last one seen), reported as the
     * round's settled observation — the live drive's half of the exec path's
     * settle-mirror read-back.
     */
    let roundModel: string | undefined
    /** The context occupancy kimi's ACP `usage_update` reported this round (the last one wins). */
    let roundContext: { used: number; size?: number } | undefined
    /** The wire's line count when the prompt went out: a compaction kimi starts on its own lands after it. */
    let wireFrom: { homeDir: string; sessionId: string; line: number } | undefined
    /** The member's kimi session directory, once the accept phase found it (a first round's appears later). */
    let wireDir: string | undefined
    const turnStartedAt = Date.now()
    let lastMirrorAt = 0
    /** The member's own subagents (subagent-mirror.ts): their wires carry the content, every mirror pass tails them. */
    const subagents = this.subagentMirror(spec)
    let mirrorQueue: Promise<unknown> = Promise.resolve()
    let persistQueue: Promise<unknown> = Promise.resolve()
    const persist = (): void => {
      persistQueue = persistQueue.then(() => persistChildSession(this.ctx, childSession)).catch((error: unknown) => {
        this.ctx.logger.warn(`subagent-kimi: live persistence failed: ${thrown(error).message}`)
      })
    }

    /** A stream's synthetic key: kimi's ACP deltas carry no item id, so kind + turn pairs them. */
    let generation = 0
    /**
     * One step reservation per generation, shared by the think and text
     * streams of the same response segment: the host's own live shape is
     * reasoning + text on ONE step, and a per-kind step would leave the
     * consumed reservation's stream frames pointing at a step that never
     * materializes (an empty trailing step breaks the host's answer
     * detection, folding the reply into the collapsed process block).
     */
    const generationSteps = new Map<number, number>()
    const seenToolCalls = new Set<string>()
    /**
     * ACP tool_call notifications' chronological reservations (call id →
     * step, plus the notification's display title). No durable event lands at
     * notification time: the native lifecycle (advertisement, call, result in
     * one closed step) is written by the wire line's fold, or at settle with
     * an interrupted placeholder when kimi never logged the call.
     */
    const toolSteps = new Map<string, { step: number; title?: string; arrivedAt: number }>()
    const streamKey = (kind: 'think' | 'text'): string => `kimi-stream-${kind}-${turn}-${generation}`
    /** The plan stream's key: a snapshot stream beside the think/text delta streams. */
    const planKey = `kimi-stream-plan-${turn}`

    /**
     * Fold one non-text chunk as a placeholder: image/resource_link content
     * has no text channel, so the transcript keeps a visible marker (and the
     * run output notes the drop) instead of the chunk vanishing. Flows exactly
     * like a text delta from here.
     */
    const foldDelta = (chunk: string): void => {
      const text = segmentEnded ? textSegmentSeparator(roundText, chunk) + chunk : chunk
      segmentEnded = false
      roundText += text
      const key = streamKey('text')
      reserveStream(key, 'text')
      const stream = streams.get(key)
      if (stream !== undefined) {
        stream.text += text
        publishStreamSnapshot(stream, false)
      }
      localAgent?.reportRunProgress(childSession.id, { kind: 'delta', text })
    }

    /**
     * Render one ACP plan snapshot ({entries: [{content, status}]}) as
     * think-style lines. Each update carries the WHOLE plan, so the fold
     * replaces rather than appends.
     */
    /**
     * An ACP plan update is the member's todo list: written as the host's
     * `todo/write` whole-list snapshot (log-only UI state, Claude's TodoWrite
     * shape), only when it changed. Never a conversation step — a plan
     * folded as a step landed after the round's answer (it finalized at
     * settle) and the chat folded the answer into the process.
     */
    const foldPlan = (update: JsonObject): void => {
      const entries = Array.isArray(update['entries']) ? update['entries'] as JsonObject[] : []
      const todos: KimiTodoItem[] = []
      for (const entry of entries) {
        const content = typeof entry['content'] === 'string' ? entry['content'].trim() : ''
        if (content === '') continue
        const status = entry['status']
        todos.push({ content, status: status === 'in_progress' || status === 'completed' ? status : 'pending' })
      }
      if (todos.length === 0) return
      const last = childSession.snapshotEvents().filter(event => event.type === ('todo/write' as never)).at(-1)
      if (last !== undefined && JSON.stringify(last.data) === JSON.stringify({ todos })) return
      // `todo/write` is declared by the host's todo package (a type-only
      // dependency this package does not carry); the event itself is the host's.
      ;(childSession.append as unknown as (type: string, data: unknown) => unknown)('todo/write', { todos })
      persist()
    }

    /**
     * The live-output channel. Snapshots are browser-only previews (never
     * `local-agent/stream` log events) — durable step content lands once per
     * stream, at finalization, as the fold's atomic triple.
     */
    const streamPublisher = localAgent?.liveStreams === undefined ? undefined
      : new LiveStreamPublisher(localAgent.liveStreams, childSession, turn, persist,
        error => this.ctx.logger.warn(`live checkpoint failed: ${String(error)}`))
    const liveFlush = new LiveFlush(
      error => this.ctx.logger.warn(`live mirror flush failed: ${String(error)}`),
      this.config.snapshotMinIntervalMs ?? DEFAULT_SNAPSHOT_MIN_INTERVAL_MS,
    )

    const pendingStreamArrival = new Map<number, number>()
    /**
     * Publish one snapshot of a streaming item at its reserved (turn, step)
     * through the live channel. Batched per stream on a bounded deadline
     * unless `force`. Never writes durable content.
     */
    const publishStreamSnapshot = (stream: StreamEntry, force: boolean): void => {
      if (stream.text.trim() === '' || stream.sealed === true) return
      const now = Date.now()
      if (!force) {
        if (!pendingStreamArrival.has(stream.step)) pendingStreamArrival.set(stream.step, now)
        liveFlush.schedule(stream.step, () => publishStreamSnapshot(stream, true))
        return
      }
      liveFlush.cancel(stream.step)
      const receivedAt = pendingStreamArrival.get(stream.step) ?? now
      pendingStreamArrival.delete(stream.step)
      // The kind rides the item id so two kinds sharing one step never collide.
      // Browser-only (preview): the step is reserved, not yet open in the log,
      // and a durable checkpoint there would land before its step/start — a
      // replayed log then orders that step first and loses the turn's final
      // answer under the fold. The durable content is the fold's atomic triple.
      streamPublisher?.preview(stream.step, stream.kind, stream.text, { receivedAt, itemId: stream.kind })
      stream.lastSnapshotLen = stream.text.length
    }

    /**
     * Write the stream's durable content as ONE atomic
     * step/start→assistant/message→step/end triple at its reserved step and
     * seal the reservation (its completing wire line, when one exists, pairs
     * and drops). `interrupted` marks a non-completed round's partial (a
     * cancelled turn reads 已停止 legitimately); `withUsage` attaches the
     * round's uncarried usage.
     */
    /**
     * Write the durable content of every stream sharing one step as ONE atomic
     * step/start→assistant/message→step/end triple (a generation's think and
     * text merge into a single message — the host's own shape) and seal the
     * reservations. `interrupted` marks a non-completed round's partial (a
     * cancelled turn reads 已停止 legitimately); `withUsage` attaches the
     * round's uncarried usage.
     */
    const finalizeStep = (step: number, entries: readonly [string, StreamEntry][], interrupted: boolean, withUsage: boolean): void => {
      // A message written from live text carries no usage of its own step:
      // record when it happens, so the next lost usage names its path.
      usageDiag({ at: 'finalize-from-live', via: 'settle', turn, step, kinds: entries.map(([, stream]) => stream.kind), interrupted, withUsage, roundUsage: roundUsage ?? null, roundSettled })
      liveFlush.cancel(step)
      pendingStreamArrival.delete(step)
      const reasoning = entries.filter(([, stream]) => stream.kind === 'think').map(([, stream]) => stream.text).join('')
      const text = entries.filter(([, stream]) => stream.kind === 'text').map(([, stream]) => stream.text).join('')
      const blocks: MirrorBlock[] = []
      if (reasoning.trim() !== '') blocks.push({ kind: 'think', text: reasoning })
      if (text.trim() !== '') blocks.push({ kind: 'text', text })
      if (blocks.length === 0) {
        // Nothing durable to write: release the coordinate instead of pinning
        // it forever — a later fold landing above would otherwise strand a
        // permanent step gap the released-log reader rejects as corruption.
        streamPublisher?.finish(step)
        const keys = new Set(entries.map(([key]) => key))
        const held = new Set([...streams.entries()]
          .filter(([key, stream]) => !keys.has(key) && stream.sealed !== true)
          .map(([, stream]) => stream.step))
        if (!held.has(step)) {
          const index = reservedSteps.indexOf(step)
          if (index >= 0) reservedSteps.splice(index, 1)
        }
        for (const [key, stream] of entries) {
          stream.sealed = true
          generationSteps.delete(stream.generation)
          if (activeStream === key) activeStream = undefined
        }
        return
      }
      // The reservation keyed the preview; the log takes the next step in write order.
      const durable = nextWrittenKimiStep(childSession, turn)
      childSession.append('step/start', { turn, step: durable })
      // Written from live text: no wire timing, so no model stream.
      appendMirrorContent(childSession, turn, durable, {
        blocks,
        stream: [],
        ...withUsage && roundUsage !== undefined ? { usage: roundUsage } : {},
        interrupted,
      }, kimiMirrorSource(runtime?.modelConfiguration?.currentModel ?? roundModel))
      if (withUsage) roundUsage = undefined
      streamPublisher?.finish(step)
      childSession.append('step/end', { turn, step: durable })
      for (const [key, stream] of entries) {
        stream.sealed = true
        generationSteps.delete(stream.generation)
        if (activeStream === key) activeStream = undefined
      }
      persist()
    }

    /**
     * Write the durable step for an ACP tool call kimi never logged to the
     * wire (a crash between the notification and the wire flush): the
     * notification's title stands in for the name and the result is the
     * shared interrupted placeholder — the native lifecycle in one step.
     */
    /** Whether this turn's log already carries the tool call (folded from the wire). */
    const toolLogged = (id: string): boolean => childSession.snapshotEvents().some(event =>
      event.type === 'tool/call' && (event.data as { turn?: number; callId?: string }).turn === turn
      && (event.data as { callId?: string }).callId === id)

    const finalizeOrphanTool = (id: string, entry: { step: number; title?: string }): void => {
      const name = entry.title ?? 'tool'
      // The reservation keyed the preview; the log takes the next step in write order.
      const step = nextWrittenKimiStep(childSession, turn)
      appendMirrorStep(childSession, turn, step, {
        blocks: [{ kind: 'tool', id, name, args: '' }],
        stream: [],
      }, kimiMirrorSource(runtime?.modelConfiguration?.currentModel ?? roundModel))
    }

    /**
     * A fold is about to write `step`: every live stream previewed at or below
     * it moves to a fresh reservation above it (ascending, one per shared
     * step) and re-publishes there, so the browser never shows a later call's
     * stream at a coordinate the log just gave an earlier call. Nothing is
     * written — the stream's content lands with its own wire step's fold.
     */
    const vacate = (targetTurn: number, step: number): void => {
      if (targetTurn !== turn) return
      const byStep = new Map<number, StreamEntry[]>()
      for (const stream of streams.values()) {
        if (stream.sealed === true || stream.step > step) continue
        const group = byStep.get(stream.step) ?? []
        group.push(stream)
        byStep.set(stream.step, group)
      }
      let fresh = step
      for (const [old, group] of [...byStep.entries()].sort((a, b) => a[0] - b[0])) {
        liveFlush.cancel(old)
        pendingStreamArrival.delete(old)
        streamPublisher?.finish(old)
        const index = reservedSteps.indexOf(old)
        if (index >= 0) reservedSteps.splice(index, 1)
        fresh += 1
        while (reservedSteps.includes(fresh)) fresh += 1
        reservedSteps.push(fresh)
        for (const stream of group) {
          stream.step = fresh
          if (generationSteps.get(stream.generation) === old) generationSteps.set(stream.generation, fresh)
          stream.lastSnapshotLen = 0
          publishStreamSnapshot(stream, true)
        }
      }
    }

    /**
     * Reserve the step one streaming item will occupy — past every folded
     * line (the session's own event ledger: the file fold writes events
     * synchronously) and every earlier reservation. A kind switch publishes
     * one freshness snapshot of the current stream (skipped when its text has
     * not grown since the last one); its durable triple still lands at its
     * own reserved step when the wire line folds or the round settles.
     */
    const reserveStream = (key: string, kind: 'think' | 'text'): void => {
      if (activeStream !== undefined && activeStream !== key) {
        const previous = streams.get(activeStream)
        if (previous !== undefined && previous.text.length !== previous.lastSnapshotLen) {
          publishStreamSnapshot(previous, true)
        }
        activeStream = undefined
      }
      let stream = streams.get(key)
      if (stream === undefined) {
        // The think and text streams of one generation share ONE reserved
        // step; the plan stream keeps its own.
        let step = key === planKey ? undefined : generationSteps.get(generation)
        if (step === undefined) {
          step = nextKimiSessionStep(childSession, turn)
          while (reservedSteps.includes(step)) step += 1
          reservedSteps.push(step)
          if (key !== planKey) generationSteps.set(generation, step)
        }
        stream = { kind, step, generation: key === planKey ? -1 : generation, text: '', lastSnapshotLen: 0, arrivedAt: Date.now() }
        streams.set(key, stream)
      }
      activeStream = key
    }

    /**
     * The fold-pass coordination surface, scoped to THIS round's turn (an
     * earlier round's leftover lines never consume this round's stream): a
     * wire step's fold ends the streams that previewed its content and frees
     * its tool reservations; before writing, it vacates its coordinate.
     */
    const mirrorStreams: KimiMirrorStreams = {
      vacate,
      releaseTool: (line) => {
        if (line.turn !== turn) return
        const entry = toolSteps.get(line.id)
        if (entry === undefined) return
        toolSteps.delete(line.id)
        // The fold's step carries the whole lifecycle; the coordinate frees.
        const index = reservedSteps.indexOf(entry.step)
        if (index >= 0) reservedSteps.splice(index, 1)
      },
      completeStreams: (t, kinds) => {
        if (t !== turn) return
        // The call's streams: the earliest open stream of each kind (wire
        // steps fold in order, so earlier calls' streams are already gone).
        const picked: [string, StreamEntry][] = []
        for (const kind of kinds) {
          const entry = [...streams.entries()].find(([key, stream]) => key !== planKey && stream.kind === kind && stream.sealed !== true)
          if (entry !== undefined) picked.push(entry)
        }
        if (picked.length === 0) return
        // A stream of an EARLIER generation still open here previewed content
        // its own wire step did not carry (whitespace, or a kind the wire
        // dropped): the wire is the record, so it ends with this fold too —
        // left open it would be written from live text at settle as a step
        // of its own.
        const first = Math.min(...picked.map(([, stream]) => stream.generation))
        for (const entry of streams.entries()) {
          if (entry[0] !== planKey && entry[1].sealed !== true && entry[1].generation < first && !picked.includes(entry)) picked.push(entry)
        }
        for (const [key, stream] of picked) {
          streams.delete(key)
          generationSteps.delete(stream.generation)
          if (activeStream === key) activeStream = undefined
          liveFlush.cancel(stream.step)
          pendingStreamArrival.delete(stream.step)
          // The preview ends; the fold writes the same content from the wire.
          streamPublisher?.dropPreview?.(stream.step, stream.kind)
        }
        // The reservations whose content rides this fold free their own —
        // unless another open stream still holds the same (shared) step.
        const held = new Set([...streams.values()].filter(stream => stream.sealed !== true).map(stream => stream.step))
        for (const step of new Set(picked.map(([, stream]) => stream.step))) {
          if (held.has(step)) continue
          const index = reservedSteps.indexOf(step)
          if (index >= 0) reservedSteps.splice(index, 1)
        }
      },
      discardAttempt: (attempt) => {
        if (attempt.turn !== turn) return
        // kimi's ACP server forwards an attempt's deltas live and says nothing
        // when it retries the call: its thought chunks and the tool call it
        // lazily created from a streamed argument delta (`pending`, never
        // started) would otherwise be consumed by the retry's fold in place of
        // the retry's own streams, and written at settle as a reasoning-only
        // step plus an interrupted call (75844e33 round 149). Nothing that
        // arrived inside the attempt's window survives; the retry re-streams.
        const inside = (at: number): boolean => (attempt.from === undefined || at >= attempt.from) && at < attempt.until
        const freed = new Set<number>()
        for (const [key, stream] of [...streams.entries()]) {
          if (key === planKey || stream.sealed === true || !inside(stream.arrivedAt)) continue
          streams.delete(key)
          if (generationSteps.get(stream.generation) === stream.step) generationSteps.delete(stream.generation)
          if (activeStream === key) activeStream = undefined
          liveFlush.cancel(stream.step)
          pendingStreamArrival.delete(stream.step)
          streamPublisher?.dropPreview?.(stream.step, stream.kind)
          freed.add(stream.step)
        }
        for (const [id, entry] of [...toolSteps.entries()]) {
          if (!inside(entry.arrivedAt) || toolLogged(id)) continue
          toolSteps.delete(id)
          freed.add(entry.step)
        }
        const held = new Set([
          ...[...streams.values()].filter(stream => stream.sealed !== true).map(stream => stream.step),
          ...[...toolSteps.values()].map(entry => entry.step),
        ])
        for (const step of freed) {
          if (held.has(step)) continue
          const index = reservedSteps.indexOf(step)
          if (index >= 0) reservedSteps.splice(index, 1)
        }
      },
    }
    // A turn kimi opens on its own after this round's never folds into it:
    // that turn is the next round's, or a self-opened round's own.
    const mirrorOptions = (settle = false): KimiMirrorOptions => ({ streams: mirrorStreams, throughTurn: turn, ...settle ? { settle: true } : {} })

    /**
     * Observation accounting across mirror passes: a pass whose window
     * attached its usage to a folded message is already carried; anything else
     * sums into the round's uncarried remainder (the final snapshot's payload).
     * The wire's model rides every pass that saw one — the settle report reads
     * the latest.
     */
    const noteMirrorUsage = (delta: KimiMirrorDelta): void => {
      if (delta.usageUnattached !== undefined) {
        usageDiag({ at: 'unattached', turn, usage: delta.usageUnattached, mirroredLines: delta.total, roundSettled })
        roundUsage = addTokenUsage(roundUsage, delta.usageUnattached)
      }
      if (delta.model !== undefined) roundModel = delta.model
    }

    /** Throttled push-triggered mirror pass; the file fold stays the only transcript source. */
    const triggerMirror = (): void => {
      // Settlement owns the wire from here: a live pass started now would run
      // beside the settle polls, read the same offset and fold the same step
      // twice (75844e33 turn 14, an interrupted turn whose late updates kept
      // arriving while it settled).
      if (roundSettled) return
      const now = Date.now()
      if (now - lastMirrorAt < this.timeouts.mirrorThrottleMs) return
      lastMirrorAt = now
      mirrorQueue = mirrorQueue.then(() =>
        mirrorKimiDelta(this.ctx, childSession, spec.homeDir, runtime?.sessionId === undefined ? undefined : bareKimiSessionId(runtime.sessionId), mirrorOptions()).then((delta) => {
          noteMirrorUsage(delta)
          void subagents.tail()
        }).catch((error: unknown) => {
          this.ctx.logger.warn(`subagent-kimi: live mirror pass failed: ${thrown(error).message}`)
        }))
    }

    const requestCancel = (): void => {
      if (roundSettled || runAbort.signal.aborted) return
      runAbort.abort(new Error('subagent-kimi: run cancelled locally'))
      // The live driver's core win: a graceful runtime cancel instead of a
      // process kill. Best-effort; local settlement does not wait for it.
      if (promptInFlight && runtime?.sessionId !== undefined && !runtime.dead) {
        runtime.peer.notify('session/cancel', { sessionId: runtime.sessionId })
      }
    }
    const onAbort = (): void => { requestCancel() }
    request.signal.addEventListener('abort', onAbort, { once: true })

    const abortBranch = new Promise<never>((_, reject) => {
      runAbort.signal.addEventListener('abort', () => reject(new Error('subagent-kimi: run cancelled locally')), { once: true })
    })

    const collectOutput = (): ContentBlock[] => {
      const text = roundText.trim()
      return text === '' ? [] : [{ type: 'text', text: roundText }]
    }

    /** The round's update sink (installed on the runtime while it runs). */
    const onSessionUpdate = (update: JsonObject): void => {
      const kind = update['sessionUpdate']
      if (kind === 'agent_message_chunk') {
        const content = update['content'] as { type?: string; text?: string } | undefined
        if (content !== undefined && content.type !== undefined && content.type !== 'text') {
          // A non-text chunk (image, resource_link, …): no text channel exists,
          // so fold a visible placeholder instead of dropping it silently.
          foldDelta(`[未支持的内容类型 ${content.type}]`)
          triggerMirror()
          return
        }
        const text = content?.text ?? ''
        if (text !== '') foldDelta(text)
      } else if (kind === 'agent_thought_chunk') {
        const content = update['content'] as { type?: string; text?: string } | undefined
        const text = content?.text ?? ''
        if (text !== '') {
          segmentEnded = true
          const key = streamKey('think')
          reserveStream(key, 'think')
          const stream = streams.get(key)
          if (stream !== undefined) {
            stream.text += text
            publishStreamSnapshot(stream, false)
          }
        }
      } else if (kind === 'tool_call') {
        segmentEnded = true
        // ACP prefixes the call id with kimi's turn index ("1:tool_x") from the
        // second round on; the wire records the bare id. Unprefixed, the two
        // name one call — otherwise the fold never releases the reservation
        // and settle re-writes the call as an interrupted orphan after the
        // answer (the chat then folds the answer into the process).
        const id = typeof update['toolCallId'] === 'string' ? update['toolCallId'].replace(/^\d+:/, '') : undefined
        if (id === undefined || !seenToolCalls.has(id)) {
          // The wire flush can win the race: a call already folded into the
          // log (its notification arriving late) needs no reservation — one
          // would never be released and settle would write the call twice.
          if (id !== undefined && toolLogged(id)) seenToolCalls.add(id)
          else if (id !== undefined) {
            seenToolCalls.add(id)
            // Reserve the chronological step only — nothing durable lands at
            // notification time. The wire line's fold writes the whole native
            // lifecycle in one step; a call kimi never logs finalizes as an
            // interrupted placeholder at settle.
            let step = nextKimiSessionStep(childSession, turn)
            while (reservedSteps.includes(step)) step += 1
            reservedSteps.push(step)
            toolSteps.set(id, {
              step,
              ...typeof update['title'] === 'string' ? { title: update['title'] } : {},
              arrivedAt: Date.now(),
            })
          }
          // ACP has no text-item ids. A new tool call separates generation
          // segments; late file folds consume same-kind segments in order.
          generation++
        }
      } else if (kind === 'tool_call_update') {
        // The call's progress/result: still not text, so the segment stays ended.
        segmentEnded = true
      } else if (kind === 'usage_update') {
        const used = update['used']
        const size = update['size']
        if (typeof used === 'number' && Number.isFinite(used)) {
          roundContext = { used, ...typeof size === 'number' && size > 0 ? { size } : {} }
        }
        return
      } else if (kind === 'plan') {
        // ACP plan updates are full-plan snapshots; the wire.jsonl fold never
        // carries them (kimi records text/think parts only), so the driver
        // itself folds them — a snapshot stream in the token granularity, one
        // settle-time fold otherwise.
        foldPlan(update)
      }
      // Every update (chunks, tool calls, plans) triggers a throttled mirror
      // pass; the wire.jsonl fold owns the transcript content.
      triggerMirror()
    }

    const accepted: Promise<void> = (async () => {
      await this.retireIfToolsStale(String(childSession.id))
      const rt = await this.ensureRuntime(spec, request.signal)
      runtime = rt
      if (runAbort.signal.aborted) {
        await this.reclaim(String(childSession.id))
        throw new Error('subagent-kimi: run cancelled locally')
      }
      try {
        await this.configureSession(rt, spec)
      } catch (error) {
        // The accept failed: the runtime's session state is unknown, so do
        // not reuse it — reclaim and fail the round loudly. The turn never
        // opened parent-side, so no dangling turn/start. (An auth-shaped
        // failure here flows through settleRunResult's onError, which owns
        // the registry mark — reporting here too would double it.)
        if (!runAbort.signal.aborted) await this.reclaim(String(childSession.id))
        throw thrown(error)
      }
      // ACP session/load replays historical chunks and tools. Bind this round's
      // sink only after loading/configuration, so replay never becomes new output.
      rt.onSessionUpdate = onSessionUpdate
      // Before the prompt goes out: the subagents its round spawns are new,
      // everything the wire already holds is history.
      await subagents.attach(bareKimiSessionId(rt.sessionId as string))
      // A first round's wire does not exist yet: the settle finds it then, from line 0.
      wireFrom = { homeDir: spec.homeDir, sessionId: bareKimiSessionId(rt.sessionId as string), line: 0 }
      try {
        const dir = await findKimiSessionDir(spec.homeDir, wireFrom.sessionId)
        wireDir = dir
        if (dir !== undefined) wireFrom.line = Math.max(0, (await readFile(wirePath(dir), 'utf8').catch(() => '')).split('\n').length - 1)
      } catch { /* read from line 0 at settle */ }
      // The turn boundary opens before the prompt goes out (exec parity: the
      // exec path opens at spawn). session/prompt has no separate accept ack —
      // the request IS the turn. The prompt's user/message lands here too
      // (codex/claude live parity): immediately visible instead of waiting
      // for the wire flush + mirror pass — which would render the streamed
      // think/text ABOVE the question. The fold skips it (turn+text dedupe).
      openMirrorTurn(childSession, turn, 'live')
      childSession.append('user/message', createUserMessage({
        content: [{ type: 'text', text: task }],
        source: participantMessageSource(childSession),
      }), { surfaceOp: 'append' })
      turnOpened = true
    })()

    const attempt: Promise<SubagentResult> = accepted.then(async () => {
      if (runAbort.signal.aborted) throw new Error('subagent-kimi: run cancelled locally')
      const rt = runtime as KimiLiveRuntime
      const processFailure: Promise<never> = rt.child.done.then(
        outcome => Promise.reject(new Error(
          'subagent-kimi: the live runtime exited mid-round '
          + `(code ${String(outcome.exitCode)}, signal ${String(outcome.signal)})`,
        )),
        (error: unknown) => Promise.reject(thrown(error)),
      )
      processFailure.catch(() => {})
      const cancelled = (): Error => new Error('subagent-kimi: run cancelled locally')
      const readWire = async (): Promise<string> => {
        wireDir ??= await findKimiSessionDir(spec.homeDir, bareKimiSessionId(rt.sessionId as string)).catch(() => undefined)
        return wireDir === undefined ? '' : readFile(wirePath(wireDir), 'utf8').catch(() => '')
      }
      /** The same read, synchronous: the common no-self-turn path sends without yielding. */
      const readWireNow = (): string => {
        if (wireDir === undefined) return ''
        try { return readFileSync(wirePath(wireDir), 'utf8') } catch { return '' }
      }
      const pollMs = this.timeouts.selfTurnPollMs ?? SELF_TURN_POLL_MS
      const selfTurnWaitMs = this.timeouts.selfTurnWaitMs ?? SELF_TURN_WAIT_MS
      /** The wire's line count when the prompt went out, and whether a self-opened turn was still running then. */
      let sentAt = { line: 0, selfOpen: false }
      /**
       * Wait (bounded, cancellable) for a turn kimi opened on its own to end:
       * a prompt sent into it is queued by the engine and answered `end_turn`
       * at once (see self-turn.ts). The round is already open, so the room
       * shows the member busy meanwhile; the self turn's lines mirror as they
       * land. Past the bound the prompt goes out anyway and the collision
       * follow below picks it up.
       */
      const awaitSelfTurn = async (): Promise<void> => {
        const started = Date.now()
        let noted = false
        for (;;) {
          if (runAbort.signal.aborted) throw cancelled()
          if (rt.dead) throw new Error('subagent-kimi: the live runtime exited while waiting for kimi\'s own turn')
          const wire = await readWire()
          const open = findOpenSelfTurn(wire, rt.spawnedAt, rt.queuedTurnAbandoned)
          if (open === undefined) {
            rt.queuedTurnAbandoned = false
            sentAt = { line: wireLineCount(wire), selfOpen: false }
            return
          }
          if (Date.now() - started >= selfTurnWaitMs) {
            this.ctx.logger.warn(`subagent-kimi: kimi's own turn (origin ${open.origin}) outlasted ${selfTurnWaitMs}ms; sending the prompt behind it`)
            sentAt = { line: wireLineCount(wire), selfOpen: true }
            return
          }
          if (!noted) {
            noted = true
            this.ctx.logger.info(`subagent-kimi: kimi is running its own turn (origin ${open.origin}); the prompt waits for it to end`)
          }
          triggerMirror()
          await delay(pollMs)
        }
      }
      /**
       * An answerless `end_turn` may be a collision: kimi queued the prompt
       * behind a turn it opened itself. Never re-send (the engine already
       * holds it — a second send runs it twice); follow the wire until the
       * queued prompt's own turn ends and settle on that. The stop reason, or
       * undefined when the wire shows no collision (the empty answer stands).
       * A local cancel ends the round here, but cannot stop kimi's queued
       * turn: ACP's session/cancel only reaches a turn ACP itself drives.
       */
      const followQueuedPrompt = async (): Promise<SubagentStopReason | undefined> => {
        const answeredAt = Date.now()
        let noted = false
        for (;;) {
          if (runAbort.signal.aborted) throw cancelled()
          if (rt.dead) throw new Error('subagent-kimi: the live runtime exited while a queued prompt waited for its turn')
          const state = readQueuedPrompt(await readWire(), sentAt.line, sentAt.selfOpen)
          const waited = Date.now() - answeredAt
          if (state.phase === 'direct') return undefined
          if (state.phase === 'unknown' && waited >= (this.timeouts.collisionGraceMs ?? COLLISION_GRACE_MS)) return undefined
          if (state.phase !== 'unknown' && !noted) {
            noted = true
            this.ctx.logger.warn('subagent-kimi: kimi queued the prompt behind its own turn; following the wire to its end (not re-sending)')
          }
          if (state.phase === 'queued' && waited >= selfTurnWaitMs) {
            throw new Error('subagent-kimi live: kimi queued the prompt behind its own turn, which did not end in time')
          }
          if (state.phase === 'running' || state.phase === 'ended') {
            roundText = state.segments.reduce((text, segment) => text + textSegmentSeparator(text, segment) + segment, '')
          }
          if (state.phase === 'ended') return turnEndedStopReason(state.reason)
          if (state.phase !== 'unknown') triggerMirror()
          await delay(pollMs)
        }
      }
      // One prompt at a time per member: a cancelled turn converges (its
      // prompt settles 'cancelled') before the next prompt goes out — the
      // stop-then-rephrase gesture cannot interleave two turns' chunks.
      const sendPrompt = async (): Promise<{ stopReason?: string }> => {
        if (runAbort.signal.aborted) throw cancelled()
        // Checked synchronously first, so a prompt with no self turn ahead
        // of it goes out in the same tick as before this wait existed.
        const wire = readWireNow()
        if (findOpenSelfTurn(wire, rt.spawnedAt, rt.queuedTurnAbandoned) === undefined) {
          rt.queuedTurnAbandoned = false
          sentAt = { line: wireLineCount(wire), selfOpen: false }
        } else {
          await awaitSelfTurn()
          if (runAbort.signal.aborted) throw cancelled()
        }
        promptInFlight = true
        // Turn-length request: no wire timeout.
        return rt.peer.request<{ stopReason?: string }>('session/prompt', {
          sessionId: rt.sessionId as string,
          prompt: [{ type: 'text', text: task }],
        }, 0)
      }
      const promptPromise: Promise<{ stopReason?: string }> = rt.turnChain.catch(() => {}).then(sendPrompt)
      rt.turnChain = promptPromise
      const promptResult = await Promise.race([promptPromise, processFailure])
      let stopReason = acpStopReasonToHarness(String(promptResult?.stopReason ?? ''))
      if (stopReason === 'completed' && collectOutput().length === 0) {
        // The follow holds the member's turn chain: the next prompt must not
        // go out while kimi still runs this one.
        const following = followQueuedPrompt()
        following.catch(() => { rt.queuedTurnAbandoned = true })
        rt.turnChain = following.catch(() => {})
        stopReason = (await Promise.race([following, processFailure])) ?? stopReason
      }
      // The exec path's silent-failure guard: an end_turn with no answer is an
      // error, never a 'completed' success with empty output.
      if (stopReason === 'completed' && collectOutput().length === 0) {
        throw new Error('subagent-kimi live: the turn completed but produced no answer')
      }
      return { output: collectOutput(), stopReason }
    })

    /**
     * Settle reconciliation: the kimi wire flushes asynchronously past the
     * prompt response (prompt lines early, the answer by turn end), so the
     * final mirror folds until consecutive reads see no growth — bounded, so
     * a stuck flush cannot pin the round beyond the quiescence window.
     */
    /**
     * Run one mirror pass on the round's single mirror queue: a pass reads
     * the stored offset, folds, then writes it back, so two passes in flight
     * at once fold the same lines twice.
     */
    const serialMirror = <T,>(pass: () => Promise<T>): Promise<T> => {
      const next = mirrorQueue.then(pass)
      mirrorQueue = next.catch(() => {})
      return next
    }

    const settleMirror = async (completed: boolean): Promise<void> => {
      await mirrorQueue.catch(() => {})
      const sessionId = runtime?.sessionId === undefined ? undefined : bareKimiSessionId(runtime.sessionId)
      let lastTotal = -1
      let stableReads = 0
      const started = Date.now()
      // A completed round's live streams all have wire steps coming: a quiet
      // file is not done while one is still unfolded (only its fold carries
      // the step's usage). A stopped round's partial may never get one.
      const foldWait = this.timeouts.settleFoldWaitMs ?? SETTLE_MIRROR_FOLD_WAIT_MS
      const unfolded = (): boolean => completed && foldWait > 0 && [...streams.values()].some(stream => stream.sealed !== true)
      for (;;) {
        // Polls read the wire as live passes do: a step still flushing holds
        // (it never splits), and a usage record at the boundary waits for its
        // step — a settle pass takes it as the round's rest the moment it
        // lands, before the step's content, and the reply folds without
        // usage (75844e33 turn 15).
        const delta = await serialMirror(() => mirrorKimiDelta(this.ctx, childSession, spec.homeDir, sessionId, mirrorOptions()))
        noteMirrorUsage(delta)
        localAgent?.reportRunProgress(childSession.id, { kind: 'mirror', mirroredLines: delta.total })
        stableReads = delta.total === lastTotal ? stableReads + 1 : 0
        lastTotal = delta.total
        const waited = Date.now() - started
        if (stableReads >= SETTLE_MIRROR_STABLE_READS && !unfolded()) break
        if (waited >= (unfolded() ? foldWait : SETTLE_MIRROR_QUIESCE_MS)) break
        await delay(SETTLE_MIRROR_POLL_MS)
      }
      // The settle pass takes what the polls left: a step that never closed
      // folds as it stands, a tool result that never came is synthesized, and
      // a boundary usage record whose step never landed counts as the rest.
      const last = await serialMirror(() => mirrorKimiDelta(this.ctx, childSession, spec.homeDir, sessionId, mirrorOptions(true)))
      noteMirrorUsage(last)
    }

    let failureDiagnostic: string | undefined
    const result: Promise<SubagentResult> = settleRunResult({
      attempt: () => Promise.race([attempt, abortBranch]),
      collectOutput,
      collectDiagnostic: () => failureDiagnostic,
      cancelled: () => runAbort.signal.aborted,
      onError: (error: Error, stopReason: SubagentStopReason) => {
        failureDiagnostic = error.message
        const diagnostics = runtime?.diagnostics ?? ''
        const suffix = diagnostics === '' ? '' : `; ${diagnostics}`
        this.ctx.logger.warn(`subagent-kimi: live round failed (${stopReason}): ${error.message}${suffix}`)
        this.reportAuthIfShaped(error, spec.scope)
      },
      signal: request.signal,
      onAbort,
    }).then(async (settled) => {
      roundSettled = true
      liveFlush.dispose()
      promptInFlight = false
      if (turnOpened) {
        // Reconcile the file fold INSIDE the turn window
        // (bounded quiescence — the price of the wire flush race; a mirror
        // failure never fails the round), then finalize every reservation
        // the fold left behind in ASCENDING step order, so the stored log's
        // steps stay dense and strictly sequential — the contract the
        // released-log reader validates on every cold open:
        //   - a stream whose completing wire line never folded (abort, or a
        //     flush outlasting the quiescence window) finalizes from its
        //     accumulated text — interrupted on a non-completed round, the
        //     LAST stream carrying the round's uncarried usage;
        //   - a tool reservation kimi never logged to the wire finalizes as
        //     an interrupted placeholder step.
        try {
          await settleMirror(settled.stopReason === 'completed')
        } catch (error) {
          this.ctx.logger.warn(`subagent-kimi: live settle mirror failed: ${thrown(error).message}`)
        }
        // The member's subagents: a foreground one still open ends with the
        // round; a background one stays open (subagent-mirror.ts). Never fails the round.
        await subagents.settleRound({ processExited: false })
        const pending: (
          | { step: number; entries: [string, StreamEntry][] }
          | { step: number; toolId: string; tool: { step: number; title?: string } }
        )[] = [
          ...[...[...streams.entries()]
            .filter(([, stream]) => stream.sealed !== true)
            .reduce((byStep, entry) => {
              const group = byStep.get(entry[1].step) ?? []
              group.push(entry)
              byStep.set(entry[1].step, group)
              return byStep
            }, new Map<number, [string, StreamEntry][]>())
            .entries()].map(([step, entries]) => ({ step, entries })),
          ...[...toolSteps.entries()].map(([toolId, tool]) => ({ step: tool.step, toolId, tool })),
        ].sort((a, b) => a.step - b.step)
        const lastStream = pending.map((entry, index) => 'entries' in entry ? index : -1).filter(index => index >= 0).at(-1)
        pending.forEach((entry, index) => {
          if ('entries' in entry) finalizeStep(entry.step, entry.entries, settled.stopReason !== 'completed', index === lastStream)
          else if (!toolLogged(entry.toolId)) finalizeOrphanTool(entry.toolId, entry.tool)
        })
        streams.clear()
        toolSteps.clear()
        activeStream = undefined
        if (pending.length > 0) persist()
        closeMirrorTurn(childSession, turn, settled.stopReason, settled.diagnostic ?? 'the live round did not complete')
        await this.recordRoundContext(childSession, roundContext, wireFrom, turnStartedAt)
      }
      streamPublisher?.dispose()
      // Settlement clears the round's update sink.
      if (runtime !== undefined) runtime.onSessionUpdate = undefined
      // A completed answer is not a durable turn until its final boundary
      // and any closing stream checkpoints have reached the child store.
      if (turnOpened) {
        persist()
        await persistQueue
      }
      return settled
    })

    // Re-arm the reaper and publish observations after in-turn reconciliation.
    void result.then(async () => {
      // Re-armed first: the report below waits on a wire read.
      this.armIdleTimer(String(childSession.id))
      // Every settled round reports its observed model through the
      // registry's observation channel (record merge + `settled` event) —
      // the live drive's half of the exec path's onRoundSettled. A mirror
      // failure never drops an observation an earlier pass already saw, and
      // a round that never opened owns no span to observe.
      if (turnOpened) {
        // The round's spend for the room's usage chip: the usage every folded
        // step of this turn carries, plus the uncarried rest. The rest rides
        // the last message only when settle finalized that message itself;
        // when the file fold already wrote it, the final call's usage record
        // lands in a later pass with no message left to carry it (and there
        // is no backfill event) — without it a one-call round reported none.
        let usage: Parameters<typeof addTokenUsage>[0]
        for (const event of childSession.snapshotEvents()) {
          if (event.type !== 'assistant/message') continue
          const data = event.data as { turn?: number; usage?: Parameters<typeof addTokenUsage>[1] }
          if (data.turn === turn && data.usage !== undefined) usage = addTokenUsage(usage, data.usage)
        }
        if (roundUsage !== undefined) usage = addTokenUsage(usage, roundUsage)
        // Background tasks that ended while this round ran: kimi folded their
        // results into it (A④ 「轮内收到的结果」); the core keeps them on the
        // execution's end record and the room marks the reply.
        const taskResults = await this.foldedTaskResults(wireFrom).catch(() => [])
        const round = {
          ...roundModel === undefined ? {} : { observedModel: roundModel },
          ...usage === undefined ? {} : { usage },
          ...taskResults.length === 0 ? {} : { taskResults },
        }
        localAgent?.recordRoundSettled(childSession.id, round)
      }
    })

    // Publication gate: hold start() until the session is ready and the
    // boundary open (channel errors still throw for the provider's exec
    // fallback), but never hold it hostage — a cancel returns immediately.
    await Promise.race([accepted, abortBranch.catch(() => undefined)])

    return subprocessRunHandle({
      // Host 0.2.1: a fresh PER-EXECUTION run id — the activation manager
      // rejects a run id naming a live Session (this child session is live),
      // and resume rounds reuse the child session id. The family's durable
      // tracking key (the child session id) rides the staged intent instead.
      id: SessionId(randomUUID()),
      result,
      signal: request.signal,
      onAbort,
      requestCancel,
      // The live teardown contract: NEVER kill the runtime here. The graceful
      // cancel already went out; wait (bounded) for the turn to converge so
      // the next round's prompt starts clean.
      teardown: async () => {
        if (roundSettled) return
        const rt = runtime
        if (rt === undefined) return
        await Promise.race([rt.turnChain.catch(() => {}), delay(this.timeouts.convergeMs)])
      },
    })
  }
}

/** The member handle each runtime carries (for its session declarations). */
const runtimeMember = new WeakMap<KimiLiveRuntime, {
  mcpServers: JsonObject[]
  token: string
  release(): void
} | undefined>()
