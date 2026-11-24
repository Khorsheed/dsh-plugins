import type { LocalAgentResolvedConfiguration } from '@khorsheed/dsh-local-agent/types'
import { claudeDirectory } from './model-catalog.ts'
/**
 * The claude provider's live driver: one resident Claude Code stream-json
 * process per member (child session), driven over the vendor's
 * `--input-format stream-json --output-format stream-json` realtime mode
 * (protocol-probed against claude 2.1.236; the Agent SDK's streaming-input
 * mode is this same channel, driven here directly so no SDK dependency
 * lands). A delegation round is one `user` message on the resident process's
 * stdin instead of a fresh `claude -p` — which buys what the process boundary
 * could not: runtime-level graceful interrupt (`control_request
 * {subtype:'interrupt'}`; the process survives and the session stays
 * continuable) and the same-shape push stream folded live per turn.
 *
 * Auth discipline (a hard requirement): the resident process runs under the
 * family's scoped `CLAUDE_CONFIG_DIR` plus the resolved endpoint credential's
 * `ANTHROPIC_*` variables (the scope's endpoint-auth.json over the plugin
 * config — resolved per round, with a changed fingerprint forcing a respawn). The driver
 * never touches the user's global `~/.claude` and never runs any `auth` verb.
 *
 * Protocol facts (all probed): the first stdin `user` message triggers
 * `system/init` carrying the server-assigned session id (EVERY turn emits a
 * fresh init — the delegation records the first one); each turn closes with
 * a `result` event (`is_error`, usage, session id); the interrupt control
 * request answers with a `control_response` success; a new process with
 * `--resume <session_id>` reattaches the on-disk session in the same mode
 * (crash recovery); stdin EOF quiesces the process (the reclaim ladder).
 *
 * Fold: the resident stream speaks the exec path's exact event vocabulary
 * (`system`/`assistant`/`user`/`result`), so each turn folds through the
 * shared `ClaudeStreamParser` with the exec live mirror's hold-back rule (the
 * volatile last line waits for `result`, which carries the round's usage, and
 * an unresulted tool line holds the fold until its result merges in place —
 * the native lifecycle folds as one closed step). Every line folds 1:1. The always-enabled
 * `--include-partial-messages` adds incremental output on top: each `stream_event` partial accumulates into its kind's
 * stream (native message id + block index, with ordered legacy fallback),
 * which reserves a (turn, step) at its first delta and
 * appends throttled snapshot `assistant/message`s there — the host folds
 * repeated settles at one coordinate into one live-updating chat node, the
 * only streaming channel left after 0.1.5 retired the durable per-chunk
 * event. A streamed line's completion folds at its stream's reserved step and
 * finalizes it (no duplicated content); a stream whose completion never
 * arrives is force-finalized at settle (interrupted on a non-completed round,
 * so a cancelled turn reads 已停止 legitimately), the last one carrying the
 * round's usage when no folded line did.
 *
 * Lifecycle mirrors M1–M3's discipline: lazy spawn, one in-flight spawn per
 * member, idle-timeout reclaim (stdin EOF → grace → SIGTERM ladder), crash
 * re-spawn with `--resume`, a channel breaker with cooldown, `disposeAll` on
 * unload, and cancellation honored in every window (abort listener before
 * any await; the init wait races the abort signal).
 *
 * Two member-aware additions on top: the spawn binds the member's EFFECTIVE
 * model (session-level override, then the round's delegation model, then the
 * settings key — resolved by the config callback per spawn, scratched into
 * the scoped settings.json because a `--resume` respawn honors the file over
 * the flag), and a runtime whose bound model no longer matches is retired so
 * the round respawns onto the right one; and server→client control requests
 * (a `permissionMode: 'normal'` spawn's `can_use_tool` approval surface) are
 * auto-answered so an unattended runtime never hangs on a permission prompt.
 * @module @khorsheed/dsh-local-agent-claude-code/live-driver
 */

import { ClaudeControlRequests } from './control-requests.ts'
import { ClaudeContextTracker } from './context-reading.ts'
import { StringDecoder } from 'node:string_decoder'
import { createHash, randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { ContentBlock, ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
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
  appendMirrorContent,
  appendRequestHeaderIfChanged,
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
import type { Config } from './index.ts'
import {
  CLAUDE_AUTH_FAILURE,
  claudeMirrorSource,
  claudeLineText,
  claudeSubagentParentId,
  ClaudeStreamParser,
  claudeVersionFromInit,
  DEFAULT_DISPOSE_GRACE_MS,
  registerClaudeMemberRun,
  MEMBER_TOOL_TIMEOUT_MS,
  textTask,
  toolCallsOf,
  usageFromClaude,
} from './claude-cli-provider.ts'
import type { ClaudeEndpointAuth } from './endpoint-auth.ts'
import { endpointAuthEnv } from './endpoint-auth.ts'
import { ClaudeSubagentMirror } from './subagent-mirror.ts'

/** Default idle lifetime of an unused resident runtime before reclaim. */
export const DEFAULT_LIVE_IDLE_MS = 30 * 60_000

/** Default timeout for the turn's system/init ack (a cold boot can be slow). */
export const DEFAULT_LIVE_INIT_TIMEOUT_MS = 60_000

/** Bounded wait for an interrupted turn to converge while a run disposes. */
export const DEFAULT_LIVE_DISPOSE_CONVERGE_MS = 5_000

/** How long a tripped channel breaker stays on the exec fallback. */
export const DEFAULT_LIVE_CHANNEL_RETRY_MS = 5 * 60_000

/** Grace between stdin EOF and SIGTERM when reclaiming a stream-json process. */
const RECLAIM_EOF_GRACE_MS = 1_000
/** How long a requested reload may take to spawn the fresh process and resume the session. */
const RELOAD_TIMEOUT_MS = 30_000

/** Default minimum interval between one streaming kind's snapshot messages. */
export const DEFAULT_SNAPSHOT_MIN_INTERVAL_MS = LIVE_FLUSH_INTERVAL_MS

/** Default minimum text growth between one streaming kind's snapshot messages. */
export const DEFAULT_SNAPSHOT_MIN_CHARS = 0

/**
 * The stream-json channel could not come up (spawn failure or the first
 * turn's init never arrived). The provider catches exactly this and falls
 * back to the exec one-shot; any other error is a real round failure.
 */

/** One streaming block of a round (see the round's step ledger). */
interface ClaudeStream {
  readonly itemId: string
  readonly kind: 'think' | 'text'
  /** Provisional key for the live flush and the preview — never a log step. */
  readonly step: number
  /** Lines completed before the block's first delta: it sorts before every later one. */
  readonly after: number
  text: string
  /** Arrival time of the block's first delta. */
  startedAt: number
  lastSnapshotAt: number
  lastSnapshotLen: number
  /** step/start written for this block (or it joined its call's open step). */
  opened: boolean
  /** The log step it occupies, once opened. */
  durable?: number
  /** The API call (native message id) it belongs to; its blocks share one step. */
  readonly call?: string
  /** It streams under a step an earlier block of its call opened (a sub-item of that step). */
  joined?: boolean
}
export class LiveChannelUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LiveChannelUnavailableError'
  }
}

/** Internal timeouts; tests inject small values. */
export interface ClaudeLiveDriverTimeouts {
  readonly initMs: number
  readonly convergeMs: number
  readonly channelRetryMs: number
  /** Coalescing delay for the member's subagent transcript tails (subagent-mirror.ts). */
  readonly subagentTailMs?: number
  /** Re-read interval for open background subagents between rounds. */
  readonly subagentPollMs?: number
}

const DEFAULT_TIMEOUTS: ClaudeLiveDriverTimeouts = {
  initMs: DEFAULT_LIVE_INIT_TIMEOUT_MS,
  convergeMs: DEFAULT_LIVE_DISPOSE_CONVERGE_MS,
  channelRetryMs: DEFAULT_LIVE_CHANNEL_RETRY_MS,
}

/** How much of the live event stream crosses into the child session. */
export type ClaudeLiveMirrorGranularity = 'event' | 'token'

/** Fully resolved inputs for one live round. */
export interface ClaudeLiveRoundSpec {
  /** Parent Session workspace; also the runtime process cwd. */
  readonly cwd: string
  /** The `claude-code` harness's scoped home, injected as `CLAUDE_CONFIG_DIR`. */
  readonly homeDir: string
  /** The named credential scope this round belongs to; absent means the default scope. */
  readonly scope?: string | undefined
  /** dsh subagent session recording this delegation (always live on this path). */
  readonly childSession: Session
  /** The delegating session (member-channel registration). */
  readonly parentSessionId: string
  /** The core execution this live round serves; presence enables mid-turn steering. */
  readonly executionId?: string | undefined
  /**
   * Resume round: continue the session recorded as `cliSessionId` (also the
   * reattach path after a runtime crash — the respawn passes `--resume`).
   */
  readonly resume?: { readonly cliSessionId: string; readonly turn: number } | undefined
  /**
   * The delegation layer's model: the model this DELEGATION requested on its
   * first round, re-requested by every resume round from the record. The
   * spawn binds it when no session-level override outranks it — a delegation
   * naming a model is no longer exec-only; its model binds at spawn like any
   * other layer.
   */
  readonly model?: string | undefined
  readonly configuration?: LocalAgentResolvedConfiguration
  /** Fresh round: called with the session id from the turn's system/init. */
  readonly onSessionId?: ((sessionId: string) => void) | undefined
}

type JsonObject = Record<string, unknown>

function thrown(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value))
}

function endpointFingerprint(endpoint: ClaudeEndpointAuth | undefined): string {
  return createHash('sha256').update(JSON.stringify([
    endpoint?.baseUrl,
    endpoint?.apiKey,
    endpoint?.authToken,
  ])).digest('hex')
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/**
 * One resident stream-json process: the NDJSON frame pump, the session id it
 * carries, the per-session turn chain (one turn at a time — claude queues
 * stdin user messages, but the cancelled turn's result must land before the
 * next turn's message goes out, keeping the stop-then-rephrase gesture's
 * streams unambiguous), and the reclaim ladder (stdin EOF → grace → SIGTERM).
 */
class ClaudeLiveRuntime {
  dead = false
  private reclaimed = false
  /** The member's claude session id (first turn's system/init). */
  sessionId: string | undefined
  /** The model this runtime's process was spawned with (undefined = no flag). */
  configurationKey: string | undefined
  model: string | undefined
  /** In-memory only: the endpoint and key material this process was spawned with. */
  endpointFingerprint: string | undefined
  /** Serializes turns per member (converge-before-next-message). */
  turnChain: Promise<unknown> = Promise.resolve()
  /** The active round's event sink; installed per round, cleared at settle. */
  onEvent: ((event: JsonObject) => void) | undefined
  private readonly controls = new ClaudeControlRequests(message => this.send(message))
  onDead: (() => void) | undefined
  private buffer = ''
  private readonly decoder = new StringDecoder('utf8')
  private stderrTail = ''
  private readonly stderrDecoder = new StringDecoder('utf8')

  constructor(
    readonly child: SubprocessHandle,
    private readonly warn: (message: string) => void,
  ) {
    child.stdout?.on('data', (chunk: Buffer) => { this.feed(this.decoder.write(chunk)) })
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

  private feed(text: string): void {
    this.buffer += text
    let index = this.buffer.indexOf('\n')
    while (index >= 0) {
      const line = this.buffer.slice(0, index)
      this.buffer = this.buffer.slice(index + 1)
      index = this.buffer.indexOf('\n')
      if (line.trim() === '') continue
      let event: JsonObject
      try {
        event = JSON.parse(line) as JsonObject
      } catch {
        this.warn('subagent-claude live: ignored a malformed stream line')
        continue
      }
      try {
        this.dispatchEvent(event)
      } catch (error) {
        this.warn(`subagent-claude live: stream handler failed: ${thrown(error).message}`)
      }
    }
  }

  private dispatchEvent(event: JsonObject): void {
    if (this.controls.accept(event)) return
    if (event['type'] === 'control_request') {
      this.answerControlRequest(event)
      return
    }
    this.onEvent?.(event)
  }

  /**
   * Answer a server→client control request so the runtime never hangs on
   * one. A `permissionMode: 'normal'` spawn omits
   * `--dangerously-skip-permissions`, so the CLI routes its approval surface
   * (`can_use_tool`) here — and a subagent has no human to approve. The
   * auto-allow mirrors the exec path's effective behavior (its one-shot
   * spawns pre-allow the member bridge tool and otherwise run the same
   * unattended policy) and the kimi live driver's auto-allow of
   * `session/request_permission`. Any other subtype answers with an error so
   * the CLI's own fallback path runs instead of waiting forever.
   */
  private answerControlRequest(event: JsonObject): void {
    const requestId = event['request_id']
    if (typeof requestId !== 'string') return
    const request = event['request'] as JsonObject | undefined
    const subtype = request?.['subtype']
    if (subtype === 'can_use_tool') {
      const input = request?.['input']
      this.send({
        type: 'control_response',
        response: {
          subtype: 'success',
          request_id: requestId,
          response: {
            behavior: 'allow',
            updatedInput: typeof input === 'object' && input !== null ? input : {},
          },
        },
      })
      return
    }
    this.send({
      type: 'control_response',
      response: {
        subtype: 'error',
        request_id: requestId,
        error: `subagent-claude live: unsupported control request ${String(subtype)}`,
      },
    })
  }

  /** Write one stdin frame. */
  send(message: JsonObject): void {
    this.child.stdin?.write(JSON.stringify(message) + '\n')
  }

  /** Native initialization and model binding precede any user prompt. */
  async configure(configuration: LocalAgentResolvedConfiguration, signal: AbortSignal): Promise<void> {
    const initialized = await this.controls.request({ subtype: 'initialize', hooks: {} }, signal)
    const directory = claudeDirectory(initialized)
    const entry = directory.entries.find(entry => entry.value === configuration.model || entry.resolvedModel === configuration.model)
    if (configuration.effort !== undefined && !entry?.reasoning?.options.some(option => option.value === configuration.effort)) {
      throw new Error('The running Claude CLI does not advertise the requested model/effort combination')
    }
    if (configuration.model !== undefined) await this.controls.request({ subtype: 'set_model', model: configuration.model }, signal)
  }

  /** The graceful runtime interrupt, bounded and checked for an actual success ack. */
  async interrupt(): Promise<void> {
    if (this.dead) return
    await this.controls.request({ subtype: 'interrupt' })
  }

  private markDead(): void {
    if (this.dead) return
    this.dead = true
    this.controls.close()
    this.onDead?.()
  }

  /** Graceful teardown: EOF stdin, grace, then the terminate ladder. */
  async reclaim(): Promise<void> {
    if (this.reclaimed) return
    this.reclaimed = true
    if (!this.dead) {
      this.child.stdin?.end()
      await Promise.race([this.child.done.catch(() => {}), delay(RECLAIM_EOF_GRACE_MS)])
    }
    if (!this.dead) {
      // Host 0.1.5 hides the child pid; terminate() is an idempotent no-op
      // once the managed range is gone.
      this.child.terminate()
      await this.child.waitForExit()
    }
    await this.child.done.catch(() => {})
    this.markDead()
  }
}

/**
 * The claude live driver owns every resident stream-json runtime of this
 * provider generation. Created only when `live: true`; disposed with the
 * plugin.
 */
export class ClaudeLiveDriver {
  private readonly runtimes = new Map<string, ClaudeLiveRuntime>()
  private readonly ensuring = new Map<string, Promise<ClaudeLiveRuntime>>()
  private readonly idleTimers = new Map<string, NodeJS.Timeout>()
  /** Per-member round serialization (the resume lock covers resume-vs-resume only). */
  private readonly roundChains = new Map<string, Promise<unknown>>()
  /** Rounds accepted and not yet settled, per member (a reload asked meanwhile waits for them). */
  private readonly roundsInFlight = new Map<string, number>()
  /** The spec each member's runtime was last ensured with: a reload respawns from it. */
  private readonly lastSpecs = new Map<string, ClaudeLiveRoundSpec>()
  /**
   * Each member's subagent mirror: it outlives a round (a background subagent
   * keeps running after the member's turn) and ends with the member's
   * process (see subagent-mirror.ts).
   */
  private readonly subagentMirrors = new Map<string, ClaudeSubagentMirror>()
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
    private readonly config: Pick<Config, 'permissionMode'> & {
      /**
       * Resolver for the round's endpoint credential (endpoint-auth.ts: the
       * member's scoped endpoint-auth.json over the plugin config triple),
       * read per ROUND — a changed fingerprint retires the resident process
       * before this round. Absent, no `ANTHROPIC_*` variables are set.
       */
      endpoint?: (homeDir: string) => Promise<ClaudeEndpointAuth>
      liveIdleMs?: number
      /** Maximum batching wait for incremental streaming messages. */
      snapshotMinIntervalMs?: number
      /** @deprecated Character growth no longer gates live publication. */
      snapshotMinChars?: number
      /**
       * Resolver for the member's effective model, read at each RUNTIME SPAWN
       * (the resident process is where a live round's CLI starts). Receives
       * the member and the round's delegation-layer model (the delegation's
       * own request, re-requested on resume from the record) and answers in
       * the family's order — session-level override, delegation, settings.
       * Absent, or resolving to nothing, leaves the spawn argv unchanged.
       */
      model?: (childSessionId: string, delegationModel?: string) => string | undefined
      /**
       * Scratch the spawn's effective model into the scoped settings.json
       * before the process starts (a `--resume` respawn restores the
       * session's stored model over the `--model` flag). index.ts wires the
       * shared {@link ClaudeScopedModelMemory}; absent, the file is untouched.
       */
      provisionModel?: (homeDir: string, model: string | undefined) => Promise<void>
    },
    private readonly timeouts: ClaudeLiveDriverTimeouts = DEFAULT_TIMEOUTS,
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

  /**
   * True while the member's runtime exists or is being spawned. The settings
   * controller gates a new generation on this: a fresh driver must not serve
   * a member whose retiring generation still hosts the (same) claude session.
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

  private clearIdleTimer(key: string): void {
    const timer = this.idleTimers.get(key)
    if (timer !== undefined) clearTimeout(timer)
    this.idleTimers.delete(key)
  }

  private armIdleTimer(key: string): void {
    this.clearIdleTimer(key)
    const idleMs = this.config.liveIdleMs ?? DEFAULT_LIVE_IDLE_MS
    const timer = setTimeout(() => { void this.reclaim(key) }, idleMs)
    timer.unref()
    this.idleTimers.set(key, timer)
  }

  private async reclaim(key: string): Promise<void> {
    const runtime = this.runtimes.get(key)
    this.clearIdleTimer(key)
    if (runtime === undefined) return
    this.runtimes.delete(key)
    await runtime.reclaim()
  }

  /** Reclaim every runtime (plugin unload); no process survives the profile. */
  async disposeAll(): Promise<void> {
    this.disposed = true
    this.disposeController.abort()
    await Promise.all([...this.ensuring.values()].map(pending => pending.catch(() => undefined)))
    for (const key of [...this.runtimes.keys()]) {
      await this.reclaim(key)
    }
    for (const mirror of this.subagentMirrors.values()) {
      await mirror.idle()
      mirror.dispose()
    }
    this.subagentMirrors.clear()
  }

  /** The member's subagent mirror (created on its first live round). */
  private subagentMirror(spec: ClaudeLiveRoundSpec): ClaudeSubagentMirror {
    const key = String(spec.childSession.id)
    let mirror = this.subagentMirrors.get(key)
    if (mirror === undefined) {
      mirror = new ClaudeSubagentMirror({
        ctx: this.ctx,
        member: spec.childSession,
        homeDir: spec.homeDir,
        transport: 'live',
        ...this.timeouts.subagentTailMs === undefined ? {} : { tailDelayMs: this.timeouts.subagentTailMs },
        ...this.timeouts.subagentPollMs === undefined ? {} : { pollMs: this.timeouts.subagentPollMs },
      })
      this.subagentMirrors.set(key, mirror)
    }
    mirror.setCliSession(spec.resume?.cliSessionId)
    return mirror
  }

  /** The member's subagent mirror, if it has one (tests and diagnostics). */
  subagentsOf(childSessionId: string): ClaudeSubagentMirror | undefined {
    return this.subagentMirrors.get(childSessionId)
  }

  private async ensureRuntime(spec: ClaudeLiveRoundSpec, signal: AbortSignal): Promise<ClaudeLiveRuntime> {
    const key = String(spec.childSession.id)
    this.lastSpecs.set(key, spec)
    const endpoint = await this.config.endpoint?.(spec.homeDir)
    const endpointKey = endpointFingerprint(endpoint)
    const existing = this.runtimes.get(key)
    if (existing !== undefined && !existing.dead && existing.model === this.spawnModel(key, spec)
      && existing.configurationKey === (spec.configuration === undefined ? undefined : JSON.stringify(spec.configuration))
      && existing.endpointFingerprint === endpointKey) {
      this.clearIdleTimer(key)
      return existing
    }
    if (existing !== undefined) this.runtimes.delete(key)
    const pending = this.ensuring.get(key)
    if (pending !== undefined) {
      return pending.then(runtime => runtime.endpointFingerprint === endpointKey
        ? runtime
        : this.ensureRuntime(spec, signal))
    }
    // A live runtime bound to a DIFFERENT model than this round would spawn
    // with (a composer switch the broker did not retire eagerly, or a
    // delegation naming its own model) is retired first — the respawn resumes
    // the same CLI session from disk, so the conversation carries over.
    const retire = existing !== undefined && !existing.dead ? existing.reclaim() : Promise.resolve()
    const spawn = retire
      .then(() => this.spawnRuntime(spec, signal, endpoint, endpointKey))
      .finally(() => { this.ensuring.delete(key) })
    this.ensuring.set(key, spawn)
    return spawn
  }

  /** The model a spawn for this round would bind (the argv `--model` value). */
  private spawnModel(key: string, spec: ClaudeLiveRoundSpec): string | undefined {
    if (spec.configuration !== undefined) return spec.configuration.model
    const model = this.config.model?.(key, spec.model)?.trim()
    return model === undefined || model === '' ? undefined : model
  }

  /**
   * The model the member's resident runtime was spawned with, or undefined
   * when the member has no live runtime (or it binds none). The model broker
   * compares this against a switch's new effective model.
   */
  runtimeModel(childSessionId: string): string | undefined {
    return this.runtimes.get(childSessionId)?.model
  }

  /**
   * Round-start self-heal: a resident process whose CLI lacks the member's
   * mode tools (its bridge served the placeholder, or an empty list while the
   * mode has tools) is retired here, between rounds, so this round respawns
   * a fresh `claude -p` stream-json process that resumes the same CLI session and lists again.
   * claude registers a `notifications/tools/list_changed` handler, but a placeholder it was served is still replaced here so the round never depends on the notification. The registry decides (`memberToolsStale`); an older core
   * without it keeps the process.
   */
  private async retireIfToolsStale(key: string): Promise<void> {
    const runtime = this.runtimes.get(key)
    const token = runtime === undefined || runtime.dead ? undefined : runtimeTokens.get(runtime)
    const registry = this.ctx.localAgent
    if (token === undefined || typeof registry.memberToolsStale !== 'function') return
    const reason = await registry.memberToolsStale(token).catch(() => undefined)
    if (reason === undefined || this.runtimes.get(key) !== runtime) return
    this.ctx.logger.warn(`local-agent-claude-code: respawning member ${key}'s claude process before its round: ${reason}`)
    await this.retireRuntime(key)
    // The edit dialog and the room show that it happened (an older core lacks the hook).
    if (typeof registry.noteMemberToolsRespawn === 'function') registry.noteMemberToolsRespawn(key, token)
  }

  /**
   * Reload a member's process on request (the room's edit dialog): retire the
   * resident runtime and spawn a fresh one that resumes the same CLI session,
   * without a prompt. Whether `claude -p` lists the
   * bridge before its first input is not verified; a process that has not
   * listed reads as a pending reload until its next round.
   * Chained on the member's round queue, so a running round finishes first
   * (`after-round`) and the next round waits for the reload. Undefined when
   * this driver hosts no process for the member.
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
    const { onSessionId: _fresh, ...base } = spec
    try {
      await this.prepare({ ...base, ...cliSessionId === undefined ? {} : { resume: { cliSessionId, turn: spec.resume?.turn ?? 0 } } }, AbortSignal.timeout(RELOAD_TIMEOUT_MS))
      return 'respawned'
    } catch (error) {
      this.ctx.logger.warn(`local-agent-claude-code: reloading member ${key}'s claude process failed: ${thrown(error).message}`)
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
   * `claude -p` connects the bridge and lists its tools at startup, before any input (measured on claude 2.1.317), with no prompt and no model call.
   * Chained on the member's round queue; `no-process` when a process or a
   * round appeared meanwhile.
   */
  startMember(spec: ClaudeLiveRoundSpec): Promise<'respawned' | 'no-process' | 'failed'> {
    const key = String(spec.childSession.id)
    if (!this.canStartMember(key)) return Promise.resolve('no-process')
    const previous = this.roundChains.get(key) ?? Promise.resolve()
    const done = previous.catch(() => {}).then(async (): Promise<'respawned' | 'no-process' | 'failed'> => {
      if (!this.canStartMember(key)) return 'no-process'
      try {
        await this.prepare(spec, AbortSignal.timeout(RELOAD_TIMEOUT_MS))
        return 'respawned'
      } catch (error) {
        this.ctx.logger.warn(`local-agent-claude-code: starting member ${key}'s claude process failed: ${thrown(error).message}`)
        return 'failed'
      }
    })
    this.roundChains.set(key, done.catch(() => ({})))
    return done
  }

  /**
   * Retire the member's resident runtime so the next round respawns with its
   * new effective model (the model broker's switch path). The caller refuses
   * switches while a round is in flight, so the reclaim never kills a run;
   * the CLI session survives on disk and the respawn resumes it.
   */
  async retireRuntime(childSessionId: string): Promise<void> {
    await (this.ensuring.get(childSessionId) ?? Promise.resolve()).catch(() => undefined)
    await this.reclaim(childSessionId)
  }

  /**
   * Spawn the member's resident stream-json process. There is no handshake
   * message — the channel proves itself with the first turn's system/init —
   * so spawn failure is the only breaker trip here; the init wait lives in
   * the round's accept window.
   */
  private async spawnRuntime(
    spec: ClaudeLiveRoundSpec,
    signal: AbortSignal,
    endpoint: ClaudeEndpointAuth | undefined,
    endpointKey: string,
  ): Promise<ClaudeLiveRuntime> {
    const key = String(spec.childSession.id)
    if (this.disposed) {
      throw new LiveChannelUnavailableError('the live driver is disposed')
    }
    // The member bridge rides the spawn argv (`--mcp-config` + `--allowedTools`),
    // exactly as in the exec path; the resident process serves one member, so
    // its token lives with the process.
    const member = registerClaudeMemberRun(this.ctx, String(spec.childSession.id), spec.parentSessionId)
    // The resident process serves one member, so the model resolved here binds
    // that member's runtime; a later change reaches it when the runtime is next
    // respawned (idle reclaim, crash, a broker-initiated retire, or the
    // model-aware retire in ensureRuntime above).
    const model = this.spawnModel(key, spec)
    // The settings.json scratch: a --resume respawn restores the session's
    // stored model over the --model flag, so the effective model also goes
    // into the scoped file (best-effort — the argv flag still applies).
    if (spec.configuration === undefined && this.config.provisionModel !== undefined) {
      await this.config.provisionModel(spec.homeDir, model).catch(() => undefined)
    }
    const argv = [
      'claude', '-p', '--verbose',
      ...model === undefined ? [] : ['--model', model],
      '--input-format', 'stream-json',
      '--output-format', 'stream-json',
      '--include-partial-messages',
      ...(this.config.permissionMode ?? 'skip') === 'skip' ? ['--dangerously-skip-permissions'] : [],
      ...spec.resume === undefined ? [] : ['--resume', spec.resume.cliSessionId],
      // `--allowedTools` is variadic: without the `--` terminator it swallows
      // every following flag (the exec path's e191e27 lesson, same shape here).
      ...member === undefined ? [] : ['--mcp-config', member.mcpConfig, '--allowedTools', member.allowedTool, '--'],
    ]
    const spawnSpec: SubprocessSpawnSpec = {
      argv,
      cwd: spec.cwd,
      stdio: { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' },
      graceMs: DEFAULT_DISPOSE_GRACE_MS,
      // The auth discipline: exactly the exec path's env — the scoped config
      // dir plus the resolved endpoint credential's `ANTHROPIC_*` variables.
      env: delegationEnv({
        CLAUDE_CONFIG_DIR: spec.homeDir,
        // A bridge call may wait for the human (ask_user_question, a mode
        // tool's approval); give MCP calls the bridge's own 30-minute bound.
        ...member === undefined ? {} : { MCP_TOOL_TIMEOUT: MEMBER_TOOL_TIMEOUT_MS },
        ...spec.configuration === undefined ? {} : { CLAUDE_CODE_EFFORT_LEVEL: spec.configuration.effort ?? 'auto' },
        ...endpointAuthEnv(endpoint),
      }),
    }
    let child: SubprocessHandle
    try {
      child = this.ctx.subprocess.spawn(spawnSpec)
    } catch (error) {
      member?.release()
      this.markChannelBroken()
      throw new LiveChannelUnavailableError(`the stream-json process failed to spawn: ${thrown(error).message}`)
    }
    const runtime = new ClaudeLiveRuntime(child, message => { this.ctx.logger.warn(message) })
    runtime.model = model
    runtime.configurationKey = spec.configuration === undefined ? undefined : JSON.stringify(spec.configuration)
    runtime.endpointFingerprint = endpointKey
    runtime.onDead = () => {
      // Delete only OUR registration (crash-then-respawn interleave safety).
      if (this.runtimes.get(key) === runtime) this.runtimes.delete(key)
      this.clearIdleTimer(key)
      member?.release()
      // The process ran the member's subagents too: one still open can no
      // longer finish.
      void this.subagentMirrors.get(key)?.lost()
    }
    if (member !== undefined) runtimeTokens.set(runtime, member.token)
    if (signal.aborted || this.disposeController.signal.aborted) {
      await runtime.reclaim()
      if (signal.aborted) throw new Error('subagent-claude: run cancelled locally')
      throw new LiveChannelUnavailableError('the live driver was disposed during spawn')
    }
    if (spec.configuration !== undefined) {
      try { await runtime.configure(spec.configuration, signal) }
      catch (error) { await runtime.reclaim(); throw error }
    }
    this.channelBrokenAt = undefined
    this.runtimes.set(key, runtime)
    return runtime
  }

  private markChannelBroken(): void {
    this.channelBrokenAt = Date.now()
  }

  /**
   * Drive one delegation round on the member's resident stream-json process.
   * Mirrors the exec run's settlement contract exactly (settleRunResult +
   * turn/end bookkeeping); cancel is the interrupt control request and the
   * process survives.
   */
  /** Initialize native controls without sending a user prompt. Native history starts on its first real turn. */
  async prepare(spec: ClaudeLiveRoundSpec, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    if (this.draining || this.disabled) throw new LiveChannelUnavailableError('the live driver is unavailable for preparation')
    try {
      await this.ensureRuntime(spec, signal)
      signal.throwIfAborted()
      this.armIdleTimer(String(spec.childSession.id))
    } catch (error) {
      await this.reclaim(String(spec.childSession.id))
      throw error
    }
  }

  async startRound(request: SubagentStartRequest, spec: ClaudeLiveRoundSpec): Promise<SubagentRun> {
    // A draining generation refuses new rounds BEFORE chaining so the
    // provider's exec fallback does not queue behind an in-flight round.
    if (this.draining) {
      throw new LiveChannelUnavailableError('the live driver is draining (a settings change retired this generation)')
    }
    const key = String(spec.childSession.id)
    const previous = this.roundChains.get(key) ?? Promise.resolve()
    const round = previous.catch(() => {}).then(() => this.startRoundLocked(request, spec))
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

  /** The serialized round body. */
  private async startRoundLocked(request: SubagentStartRequest, spec: ClaudeLiveRoundSpec): Promise<SubagentRun> {
    const task = textTask(request.prompt)
    if (request.signal.aborted) {
      throw new Error('subagent-claude: request was aborted before the run started')
    }
    // The drain race: the round chained before drain() but dequeued after it.
    // Refuse so the provider falls back to exec instead of reusing a runtime
    // the handoff is about to reclaim.
    if (this.draining) {
      throw new LiveChannelUnavailableError('the live driver is draining (a settings change retired this generation)')
    }
    if (this.disposed) {
      throw new Error('subagent-claude: the live driver is disposed')
    }

    const turn = spec.resume?.turn ?? 1
    const childSession = spec.childSession
    const localAgent = this.ctx.get('localAgent')

    const runAbort = new AbortController()
    let roundSettled = false
    let runtime: ClaudeLiveRuntime | undefined
    /** True while this round's turn is in flight (interrupt targets it). */
    let turnInFlight = false
    /** True from the message going out until its result lands — the sink must
     *  survive settlement in that window so the chain can converge. */
    let awaitingResult = false
    let turnOpened = false
    /** This turn's fold (the exec live mirror's exact parser). */
    const parser = new ClaudeStreamParser()
    /** The member's own subagents (subagent-mirror.ts): the stream only signals, the CLI's records carry the content. */
    const subagents = this.subagentMirror(spec)
    /** The round's context occupancy (last top-level request + the result's window). */
    const contextTracker = new ClaudeContextTracker()
    let mirrored = 0
    /**
     * The model and CLI build this turn's system/init named — the live
     * drive's half of the exec settle parse's read-back, reported as the
     * round's settled observation. EVERY turn re-emits its init, so a round
     * always observes its own.
     */
    let roundModel: string | undefined
    let roundCliVersion: string | undefined
    /** Whether a folded line already carried usage (per-call inline, or the round's total as the fallback — no backfill event exists). */
    let usageCarried = false
    /**
     * The streaming blocks seen this round by stream key: deltas accumulate
     * into throttled snapshots at the block's step once it may open in the
     * log (previewed live before that) — the host folds repeated settles at
     * one coordinate into one live-updating chat node. The block's completed
     * line folds at the same step and finalizes it; an entry whose
     * completion never arrives is force-finalized at settle. A tool that
     * completes mid-stream folds after the stream (chronological order).
     */
    const streams = new Map<string, ClaudeStream>()
    /** Provisional stream keys (live flush and preview identity), never log steps. */
    let streamKeys = 0
    /** Line indexes already written (a line may fold ahead of one it chronologically precedes). */
    const folded = new Set<number>()
    /** The stream deltas currently accumulate into (kinds stream sequentially). */
    let activeStream: string | undefined
    let persistQueue: Promise<unknown> = Promise.resolve()
    const persist = (): void => {
      // Live sessions sync through the core's cached write handle, standalone
      // ones through a one-shot handle — the suffix append is idempotent on
      // both paths (the kimi session-mirror root cause).
      persistQueue = persistQueue.then(() => persistChildSession(this.ctx, childSession)).catch((error: unknown) => {
        this.ctx.logger.warn(`subagent-claude: live persistence failed: ${thrown(error).message}`)
      })
    }

    const requestCancel = (): void => {
      if (roundSettled || runAbort.signal.aborted) return
      runAbort.abort(new Error('subagent-claude: run cancelled locally'))
      // The live driver's core win: a graceful runtime interrupt instead of a
      // process kill. Best-effort; local settlement does not wait for it.
      if (turnInFlight && runtime !== undefined && !runtime.dead) {
        void runtime.interrupt().catch(() => {})
      }
    }
    const onAbort = (): void => { requestCancel() }
    request.signal.addEventListener('abort', onAbort, { once: true })

    const abortBranch = new Promise<never>((_, reject) => {
      runAbort.signal.addEventListener('abort', () => reject(new Error('subagent-claude: run cancelled locally')), { once: true })
    })

    const collectOutput = (): ContentBlock[] => {
      const text = parser.text?.trim()
      return text === undefined || text === '' ? [] : [{ type: 'text', text: parser.text as string }]
    }

    // Native message identity plus content-block index separates same-kind
    // blocks. Older partials without those fields use a message-generation
    // key, paired with their completion in arrival order.
    let messageKey: string | undefined
    let legacyMessage = 0

    // One API call per native message id. Claude emits an `assistant` event
    // per content block, each repeating the usage snapshot taken at
    // message_start (output counted only that far); the call's final count
    // arrives in its message_delta. A call's lines therefore fold only once
    // the call ended (or the round settles), and its usage — the start
    // snapshot completed by the delta — rides its last line alone.
    const callUsage = new Map<string, Record<string, unknown>>()
    const openCalls = new Set<string>()
    let currentCall: string | undefined
    const endCall = (usage: unknown): void => {
      if (currentCall === undefined) return
      if (typeof usage === 'object' && usage !== null) {
        const merged = { ...callUsage.get(currentCall) }
        for (const [key, value] of Object.entries(usage)) if (value !== null && value !== undefined) merged[key] = value
        callUsage.set(currentCall, merged)
      }
      openCalls.delete(currentCall)
    }
    /**
     * A line's usage when its call is known: `skip` on every line but the
     * call's last, the call's final usage (or, without stream events, the
     * line's own report) on the last; `null` for an id-less line.
     */
    const callLineUsage = (index: number): { skip: true } | { usage: ReturnType<typeof usageFromClaude> | undefined } | null => {
      const id = parser.lines[index]?.messageId
      if (id === undefined) return null
      let last = -1
      parser.lines.forEach((line, position) => { if (line.messageId === id) last = position })
      if (index !== last) return { skip: true }
      const raw = callUsage.get(id)
      return { usage: raw !== undefined ? usageFromClaude(raw) : parser.lines[index]!.usage }
    }
    const streamKey = (kind: 'think' | 'text', index: unknown): string =>
      `${messageKey ?? `legacy-${turn}-${legacyMessage}`}:${typeof index === 'number' ? index : kind}`

    /**
     * Append one snapshot of a streaming kind at its reserved (turn, step).
     * Batched per stream on a bounded deadline unless `force`; the forced
     * final snapshot carries `interrupted` (a cancelled turn reads 已停止
     * legitimately) and, when `withUsage` and no folded line carried it, the
     * round's usage.
     */
    const streamPublisher = localAgent?.liveStreams === undefined ? undefined
      : new LiveStreamPublisher(localAgent.liveStreams, childSession, turn, persist,
        error => this.ctx.logger.warn(`live checkpoint failed: ${String(error)}`))
    const liveFlush = new LiveFlush(
      error => this.ctx.logger.warn(`live mirror flush failed: ${String(error)}`),
      this.config.snapshotMinIntervalMs ?? DEFAULT_SNAPSHOT_MIN_INTERVAL_MS,
    )

    // The step ledger. The log admits steps strictly in sequence — one open
    // at a time, numbered when WRITTEN (`lastStep`) — and one API call (a
    // native message id) is ONE step, the exec path's grouping: its reasoning,
    // text and tool blocks land in one assistant/message, then each tool's
    // lifecycle, then step/end. Chronology is kept by start order: a stream
    // sorts before every line that completed after its first delta (`after`).
    // A call's step opens in the log once its first stream is the oldest
    // unfinished stream and everything before it is written (until then the
    // browser previews it); the call's later streams join that open step.
    // Lines without a message id stay one step each.
    let lastStep = 0
    let openStep: number | undefined
    /** call → the step it holds open while its blocks stream. */
    const callSteps = new Map<string, number>()
    const mirrorSource = () => claudeMirrorSource(roundModel ?? spec.configuration?.model)
    const callOwnsOpenStep = (call: string | undefined): boolean =>
      call !== undefined && openStep !== undefined && callSteps.get(call) === openStep
    const openStreamStep = (stream: ClaudeStream): void => {
      if (callOwnsOpenStep(stream.call)) {
        stream.durable = openStep!
        stream.joined = true
      } else {
        lastStep += 1
        childSession.append('step/start', { turn, step: lastStep })
        stream.durable = lastStep
        openStep = lastStep
        if (stream.call !== undefined) callSteps.set(stream.call, lastStep)
      }
      stream.opened = true
      // From here it streams under its durable step: the preview goes
      // (a core predating dropPreview keeps it until the item finishes).
      streamPublisher?.dropPreview?.(stream.step, stream.itemId)
    }
    const closeOpenStep = (): void => {
      if (openStep === undefined) return
      childSession.append('step/end', { turn, step: openStep })
      for (const [call, step] of callSteps) if (step === openStep) callSteps.delete(call)
      openStep = undefined
    }
    const canOpenStream = (stream: ClaudeStream): boolean => callOwnsOpenStep(stream.call)
      || (openStep === undefined && mirrored >= stream.after && streams.keys().next().value === stream.itemId)
    /** The streams one call (or, for an id-less stream, the stream alone) owns, in start order. */
    const callStreams = (stream: ClaudeStream): ClaudeStream[] => stream.call === undefined
      ? [stream]
      : [...streams.values()].filter(candidate => candidate.call === stream.call)
    const streamBlock = (stream: ClaudeStream, now: number): MirrorBlock =>
      ({ kind: stream.kind, text: stream.text, generation: { startedAt: stream.startedAt, endedAt: now } })

    const pendingStreamArrival = new Map<number, number>()
    /**
     * Append one live snapshot of a stream at its call's step. Batched per
     * stream on a bounded deadline unless `force`. With live streams the text
     * goes to the publisher (a joined block as a sub-item of the call's
     * step); without them the snapshot is a durable assistant/message at the
     * step carrying every opened block of the call so far.
     */
    const appendStreamSnapshot = (stream: ClaudeStream, force: boolean): void => {
      if (stream.text.trim() === '') return
      const now = Date.now()
      if (!force) {
        if (!pendingStreamArrival.has(stream.step)) pendingStreamArrival.set(stream.step, now)
        liveFlush.schedule(stream.step, () => appendStreamSnapshot(stream, true))
        return
      }
      liveFlush.cancel(stream.step)
      const receivedAt = pendingStreamArrival.get(stream.step) ?? now
      pendingStreamArrival.delete(stream.step)
      if (!stream.opened) {
        if (!canOpenStream(stream)) {
          // Not its turn in the log yet: show it live, write it later.
          streamPublisher?.preview(stream.step, stream.kind, stream.text, { itemId: stream.itemId, receivedAt })
          return
        }
        openStreamStep(stream)
      }
      stream.lastSnapshotAt = now
      stream.lastSnapshotLen = stream.text.length
      if (streamPublisher !== undefined) {
        streamPublisher.update(stream.durable!, stream.kind, stream.text, { receivedAt, ...stream.joined === true ? { itemId: stream.itemId } : {} })
        return
      }
      const blocks = callStreams(stream).filter(candidate => candidate.opened && candidate.text.trim() !== '').map(candidate => streamBlock(candidate, now))
      appendMirrorContent(childSession, turn, stream.durable!, { blocks }, mirrorSource())
      persist()
    }

    /** Close a stream's live presentation once its final text is in the log. */
    const finishStream = (stream: ClaudeStream): void => {
      liveFlush.cancel(stream.step)
      streams.delete(stream.itemId)
      if (activeStream === stream.itemId) activeStream = undefined
      streamPublisher?.finish(stream.step)
      if (stream.durable !== undefined) streamPublisher?.finish(stream.durable)
    }

    /** Take the step a call writes at: its open step, else a fresh one. */
    const takeStep = (owned: readonly ClaudeStream[]): number => {
      const opened = owned.find(stream => stream.opened)
      if (opened?.durable !== undefined && opened.durable === openStep) return opened.durable
      closeOpenStep()
      lastStep += 1
      childSession.append('step/start', { turn, step: lastStep })
      openStep = lastStep
      return lastStep
    }

    /**
     * Finalize the streams of a call whose lines never came (an abort, or the
     * turn ended mid-message) from their live text, as one step — the
     * non-completed round's partial reads 已停止 legitimately; `withUsage`
     * back-fills the round total when no folded line carried any.
     */
    const finalizeStreams = (stream: ClaudeStream, interrupted: boolean, withUsage: boolean): void => {
      const owned = callStreams(stream)
      const now = Date.now()
      const blocks = owned.filter(candidate => candidate.text.trim() !== '').map(candidate => streamBlock(candidate, now))
      if (blocks.length > 0) {
        const step = takeStep(owned)
        const usage = parser.usage
        // Per-call folds carry the accounting; the round total only ever
        // back-fills a stream that named none (a sum would double count).
        const totalFallback = withUsage && !usageCarried && usage !== undefined && !parser.lines.some(line => line.usage !== undefined)
        appendMirrorContent(childSession, turn, step, { blocks, ...totalFallback ? { usage } : {}, interrupted }, mirrorSource())
        if (totalFallback) usageCarried = true
        persist()
      }
      for (const candidate of owned) finishStream(candidate)
      closeOpenStep()
    }

    /**
     * Track one new streaming block: its provisional key, its call, and how
     * many lines had completed when it began. A different block's deltas
     * force one freshness snapshot of the current stream.
     */
    const reserveStream = (itemId: string, kind: 'think' | 'text'): void => {
      if (activeStream !== undefined && activeStream !== itemId) {
        const previous = streams.get(activeStream)
        // A freshness snapshot on the kind switch, skipped when the text has
        // not grown since the last one (the settle force always lands).
        if (previous !== undefined && previous.text.length !== previous.lastSnapshotLen) {
          appendStreamSnapshot(previous, true)
        }
        activeStream = undefined
      }
      let stream = streams.get(itemId)
      if (stream === undefined) {
        streamKeys += 1
        const call = currentCall !== undefined && openCalls.has(currentCall) ? currentCall : undefined
        stream = { itemId, kind, step: streamKeys, after: parser.lines.length, text: '', startedAt: Date.now(), lastSnapshotAt: 0, lastSnapshotLen: 0, opened: false, ...call === undefined ? {} : { call } }
        streams.set(itemId, stream)
      }
      activeStream = itemId
    }

    /** The lines of each call (consecutive lines sharing a message id), as line indexes. */
    const lineGroups = (): number[][] => {
      const groups: number[][] = []
      parser.lines.forEach((line, index) => {
        const last = groups.at(-1)
        if (line.messageId !== undefined && last !== undefined && parser.lines[last[0]!]?.messageId === line.messageId) last.push(index)
        else groups.push([index])
      })
      return groups
    }

    /**
     * The streams a group of lines finalizes: every stream of its call, or —
     * for an id-less line — the stream it completes (its stream id, else the
     * oldest legacy-keyed stream of its kind).
     */
    const groupStreams = (group: readonly number[]): ClaudeStream[] => {
      const head = parser.lines[group[0]!]!
      if (head.messageId !== undefined) {
        return [...streams.values()].filter(stream => stream.call === head.messageId
          // A partial-message stream keyed before its call id was known.
          || (stream.call === undefined && group.some(index => (parser.lines[index] as { streamId?: string } | undefined)?.streamId === stream.itemId)))
      }
      if (head.kind === 'tool') return []
      const own = (head.streamId === undefined ? undefined : streams.get(head.streamId))
        ?? [...streams.values()].find(candidate => candidate.kind === head.kind && (head.streamId === undefined || candidate.itemId.startsWith('legacy-')))
      return own === undefined ? [] : [own]
    }

    /** Whether a group may fold now: its call ended and every tool resolved (settle never holds). */
    const groupReady = (group: readonly number[], settle: boolean): boolean => {
      if (settle) return true
      const call = parser.lines[group[0]!]?.messageId
      if (call !== undefined && openCalls.has(call)) return false
      return group.every(index => { const line = parser.lines[index]!; return line.kind !== 'tool' || line.result !== undefined })
    }

    /**
     * Write one group (one API call) at its step: one assistant/message with
     * the call's blocks (a block whose stream never completed rides from its
     * live text), each tool's lifecycle, step/end. The call's usage — the
     * start snapshot completed by its message_delta — rides it once.
     */
    const foldGroup = (group: readonly number[], fallback: (index: number) => typeof parser.usage, interrupted: boolean): void => {
      const lines = group.map(index => parser.lines[index]!)
      const owned = groupStreams(group)
      const lastIndex = group[group.length - 1]!
      const perCall = callLineUsage(lastIndex)
      const fallbackUsage = group.map(fallback).find(value => value !== undefined)
      const usage = perCall === null ? lines.find(line => line.usage !== undefined)?.usage ?? fallbackUsage
        : 'skip' in perCall ? undefined : perCall.usage ?? fallbackUsage
      if (usage !== undefined) usageCarried = true
      // A stream with no completed line of its kind left (the call was cut
      // off mid-block) still lands, from its live text.
      const unpaired = [...owned]
      for (const line of lines) {
        if (line.kind === 'tool') continue
        const at = unpaired.findIndex(stream => stream.itemId === line.streamId && stream.kind === line.kind)
        const match = at >= 0 ? at : unpaired.findIndex(stream => stream.kind === line.kind)
        if (match >= 0) unpaired.splice(match, 1)
      }
      const now = Date.now()
      const partial = unpaired.filter(stream => stream.text.trim() !== '').map(stream => streamBlock(stream, now))
      const step = takeStep(owned)
      appendMirrorContent(childSession, turn, step, {
        blocks: [...lines, ...partial],
        ...usage === undefined ? {} : { usage },
        interrupted: interrupted && partial.length > 0,
      }, mirrorSource())
      for (const stream of owned) finishStream(stream)
      closeOpenStep()
      for (const index of group) folded.add(index)
      for (const line of lines) localAgent?.reportRunProgress(childSession.id, { kind: 'delta', text: claudeLineText(line) })
    }

    /**
     * Mirror the completed calls before `upto` in chronological order; the
     * last line is held back until `result`. A call folds once it ended (its
     * usage is final then) and every tool line in it has its result — the
     * released-log reader resolves every advertised call before step/end, and
     * the result merges into the call's line in place, so a later pass
     * retries from here. A call waits behind every other stream that began
     * before it (that stream's call folds first, or the mirror stops while it
     * still streams). The settle flushes (`settle: true` — the turn's result
     * event, or the final flush after a cancel/failure) never hold: a result
     * that will never arrive folds as the interrupted placeholder, and
     * `interrupted` marks a call's cut-off block on a non-completed round.
     */
    const mirrorUpTo = (upto: number, withUsage: boolean, settle = false, interrupted = false): void => {
      // Fallback carrier only: when the fold stamped per-call usage onto any
      // line, the round total never joins the log (a sum would double count);
      // otherwise it rides the last NON-tool line's call (tool/call and
      // tool/result events carry no usage slot, and a kill mid-command ends
      // the transcript with a tool line). A carrier mirrored in an earlier
      // flush (before the usage was knowable) loses the accounting to the
      // settle's final snapshot — there is no usage-backfill event.
      let usageIndex = -1
      if (withUsage && !parser.lines.some(line => line.usage !== undefined)) {
        for (let index = 0; index < parser.lines.length; index += 1) {
          if (parser.lines[index]?.kind !== 'tool') usageIndex = index
        }
      }
      const usageFor = (index: number): typeof parser.usage => (withUsage && index === usageIndex ? parser.usage : undefined)
      const groups = lineGroups().filter(group => !group.every(index => folded.has(index)))
      outer: for (const group of groups) {
        if (group.every(index => folded.has(index))) continue
        if (group.some(index => index >= upto) || !groupReady(group, settle)) break
        // Streams order among themselves by start; a call follows every
        // other stream that began before its first line completed.
        const owned = groupStreams(group)
        const all = [...streams.values()]
        const firstOwned = owned.length === 0 ? -1 : Math.min(...owned.map(stream => all.indexOf(stream)))
        const before = all.filter((stream, position) => !owned.includes(stream)
          && (firstOwned >= 0 ? position < firstOwned : stream.after <= group[0]!))
        for (const earlier of before) {
          if (!streams.has(earlier.itemId)) continue
          const holder = groups.find(candidate => !candidate.every(index => folded.has(index)) && groupStreams(candidate).includes(earlier))
          if (holder === undefined || holder.some(index => index >= upto) || !groupReady(holder, settle)) break outer
          foldGroup(holder, usageFor, interrupted)
        }
        foldGroup(group, usageFor, interrupted)
      }
      while (folded.has(mirrored)) mirrored += 1
      if (upto > 0) persist()
    }

    let resolveResult!: (event: JsonObject) => void
    const resultEvent = new Promise<JsonObject>((resolve) => { resolveResult = resolve })
    let resolveInit!: (sessionId: string) => void
    let rejectInit!: (error: Error) => void
    const initArrived = new Promise<string>((resolve, reject) => { resolveInit = resolve; rejectInit = reject })

    /** The round's event sink (installed on the runtime while it runs). */
    const onEvent = (event: JsonObject): void => {
      const type = event['type']
      // Once settled, the turn/end is written: the sink stays only so a late
      // result converges the chain. Anything else (the CLI's interrupt notice
      // after a cancel) would land after the turn closed and corrupt the log.
      if (roundSettled) {
        if (type === 'result') { awaitingResult = false; resolveResult(event) }
        return
      }
      if (claudeSubagentParentId(event) !== undefined) {
        // A subagent's event (its partials, messages, tool results): never the
        // member's step, stream, call usage, or answer. The parser records it
        // as that call's liveness signal and folds nothing; the subagent
        // mirror takes it as the cue to tail the subagent's transcript.
        parser.push(JSON.stringify(event) + '\n')
        if (subagents.observe(event)) subagents.schedule()
        return
      }
      if (type === 'system' && typeof event['session_id'] === 'string') {
        subagents.observe(event)
        // EVERY turn emits an init; the first one mints the delegation id.
        // Its model/build fields are this round's settled observation (the
        // exec settle parse reads the same fields off the same event).
        if (runtime !== undefined && runtime.sessionId === undefined) {
          runtime.sessionId = event['session_id']
          resolveInit(runtime.sessionId)
        }
        if (typeof event['model'] === 'string' && event['model'] !== '') roundModel = event['model']
        roundCliVersion = claudeVersionFromInit(event['claude_code_version']) ?? roundCliVersion
        return
      }
      if (type === 'result') {
        // The turn closes: fold the result event itself (it carries the
        // round's usage — the fold's usage carrier rule needs it in both
        // granularities), then flush the held-back last line WITH the usage.
        // Settle semantics: a tool call whose result never arrived folds with
        // the interrupted placeholder — the turn is over, so it never will.
        awaitingResult = false
        contextTracker.observe(event)
        parser.push(JSON.stringify(event) + '\n')
        mirrorUpTo(parser.lines.length, true, true)
        resolveResult(event)
        return
      }
      if (type === 'stream_event') {
        const inner = event['event'] as JsonObject | undefined
        if (inner?.['type'] === 'message_start') {
          const message = inner['message'] as JsonObject | undefined
          messageKey = typeof message?.['id'] === 'string' ? message['id'] : `legacy-${turn}-${++legacyMessage}`
          currentCall = typeof message?.['id'] === 'string' ? message['id'] : undefined
          if (currentCall !== undefined) {
            openCalls.add(currentCall)
            const usage = message?.['usage']
            if (typeof usage === 'object' && usage !== null) callUsage.set(currentCall, { ...usage as Record<string, unknown> })
          }
          return
        }
        if (inner?.['type'] === 'message_delta' || inner?.['type'] === 'message_stop') {
          endCall(inner['usage'])
          mirrorUpTo(parser.lines.length - 1, false)
          return
        }
        const delta = inner?.['delta'] as JsonObject | undefined
        const deltaType = delta?.['type']
        const text = delta?.['text'] ?? delta?.['thinking']
        if ((deltaType === 'text_delta' || deltaType === 'thinking_delta') && typeof text === 'string' && text !== '') {
          const kind = deltaType === 'thinking_delta' ? 'think' as const : 'text' as const
          reserveStream(streamKey(kind, inner?.['index']), kind)
          const stream = activeStream === undefined ? undefined : streams.get(activeStream)
          if (stream !== undefined) {
            stream.text += text
            appendStreamSnapshot(stream, false)
          }
          // The delta still rides the run-progress channel live.
          localAgent?.reportRunProgress(childSession.id, { kind: 'delta', text })
        }
        return
      }
      if (type !== 'assistant' && type !== 'user') return
      contextTracker.observe(event)
      // Feed the exec path's exact parser: one line per event, as the exec
      // stdout carried them.
      parser.push(JSON.stringify(event) + '\n')
      // An `Agent`/`Task` call or its result: the subagent mirror pairs and tails.
      if (subagents.observe(event)) subagents.schedule()
      mirrorUpTo(parser.lines.length - 1, false)
      if (type === 'assistant') { messageKey = undefined; legacyMessage++ }
    }

    const sendAndInit = async (): Promise<void> => {
      if (runAbort.signal.aborted) throw new Error('subagent-claude: run cancelled locally')
      const rt = runtime as ClaudeLiveRuntime
      // The sink installs only when this turn actually starts: an earlier
      // turn's result must land in ITS OWN round's sink, never in this one
      // (the chain below guarantees the previous result already landed).
      rt.onEvent = onEvent
      turnInFlight = true
      awaitingResult = true
      rt.send({
        type: 'user',
        message: { role: 'user', content: [{ type: 'text', text: task }] },
      })
      if (rt.sessionId === undefined) {
        const initWatchdog = setTimeout(() => {
          // The channel's only proof: without an init the runtime cannot
          // serve — trip the breaker and reclaim it.
          void (async () => {
            this.markChannelBroken()
            await this.reclaim(String(childSession.id))
            rejectInit(new LiveChannelUnavailableError('the stream-json init never arrived'))
          })()
        }, this.timeouts.initMs)
        initWatchdog.unref()
        try {
          const cancelled = new Promise<never>((_, reject) => {
            runAbort.signal.addEventListener('abort', () => reject(new Error('subagent-claude: run cancelled locally')), { once: true })
          })
          const sessionId = await Promise.race([initArrived, cancelled]).catch(async (error: unknown) => {
            // A cancel inside the init window reclaims the never-proven
            // runtime (the turn was sent but never acknowledged).
            if (runAbort.signal.aborted && !(error instanceof LiveChannelUnavailableError)) {
              await this.reclaim(String(childSession.id))
            }
            throw error
          })
          spec.onSessionId?.(sessionId)
        } finally {
          clearTimeout(initWatchdog)
        }
      }
    }

    const accepted: Promise<void> = (async () => {
      await this.retireIfToolsStale(String(childSession.id))
      const rt = await this.ensureRuntime(spec, request.signal)
      runtime = rt
      if (runAbort.signal.aborted) {
        await this.reclaim(String(childSession.id))
        throw new Error('subagent-claude: run cancelled locally')
      }
      // The turn boundary opens before the message goes out (exec parity: the
      // exec path opens at spawn).
      openMirrorTurn(childSession, turn, 'live')
      // The provider's own launch facts are the child log's request config —
      // claude's wire never carries effort, so the env the provider sets is
      // the authoritative source. The header contract requires a model: an
      // unconfigured round records nothing rather than inventing one.
      if (spec.configuration?.model !== undefined) {
        appendRequestHeaderIfChanged(childSession, {
          provider: 'claude-local',
          model: spec.configuration.model,
          reasoningEffort: (spec.configuration.effort ?? 'auto') as ReasoningEffortId,
        })
      }
      childSession.append('user/message', createUserMessage({
        content: [{ type: 'text', text: task }],
        source: { kind: 'user' },
      }), { surfaceOp: 'append' })
      turnOpened = true
      persist()
      localAgent?.reportRunProgress(childSession.id, { kind: 'delta', text: task })
      // One turn at a time per member: this message goes out only after the
      // previous turn's result landed (claude would queue the stdin frame,
      // but its result must never land in this round's sink).
      rt.turnChain = rt.turnChain.catch(() => {}).then(sendAndInit)
      await rt.turnChain
    })()

    const attempt: Promise<SubagentResult> = accepted.then(async () => {
      if (runAbort.signal.aborted) throw new Error('subagent-claude: run cancelled locally')
      const rt = runtime as ClaudeLiveRuntime
      const processFailure: Promise<never> = rt.child.done.then(
        outcome => Promise.reject(new Error(
          'subagent-claude: the live runtime exited mid-round '
          + `(code ${String(outcome.exitCode)}, signal ${String(outcome.signal)})`,
        )),
        (error: unknown) => Promise.reject(thrown(error)),
      )
      processFailure.catch(() => {})
      const resultPromise = Promise.race([resultEvent, processFailure])
      // Hold the chain until THIS turn's result lands, so the next round's
      // message never starts mid-turn.
      rt.turnChain = resultPromise
      const event = await resultPromise
      if (event['is_error'] === true) {
        const message = typeof event['error'] === 'string' ? event['error'] : 'claude reported an error'
        throw new Error(`subagent-claude live: ${message}`)
      }
      const output = collectOutput()
      if (output.length === 0) {
        throw new Error('subagent-claude live: the turn completed but produced no answer')
      }
      return { output, stopReason: 'completed' as const }
    })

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
        this.ctx.logger.warn(`subagent-claude: live round failed (${stopReason}): ${error.message}${suffix}`)
        if (CLAUDE_AUTH_FAILURE.test(error.message)) {
          this.ctx.localAgent.reportAuthFailure('claude-code', error.message.split('\n').find(line => line.trim() !== '') ?? error.message, spec.scope)
        }
      },
      signal: request.signal,
      onAbort,
    }).then(async (settled) => {
      roundSettled = true
      liveFlush.dispose()
      turnInFlight = false
      if (turnOpened) {
        // An aborted or failed turn never sees the result event, so its
        // held-back line (and the usage already observed) would be lost —
        // flush it now (the exec settle-mirror's partial-work contract).
        const cutOff = settled.stopReason !== 'completed'
        if (mirrored < parser.lines.length) mirrorUpTo(parser.lines.length, true, true, cutOff)
        // A call still waiting behind a stream whose completion never came:
        // finalize that stream's call from its live text, then keep folding.
        while (mirrored < parser.lines.length && streams.size > 0) {
          const oldest = streams.values().next().value!
          finalizeStreams(oldest, cutOff, false)
          mirrorUpTo(parser.lines.length, true, true, cutOff)
        }
        // Streams whose completion never arrived (abort, or the turn ended
        // mid-message) still finalize INSIDE the turn window: one step per
        // call from its live text — interrupted on a non-completed round, the
        // LAST call carrying the round total when no folded line did.
        while (streams.size > 0) {
          const oldest = streams.values().next().value!
          const last = [...streams.values()].every(stream => callStreams(oldest).includes(stream))
          finalizeStreams(oldest, cutOff, last)
        }
        activeStream = undefined
        closeMirrorTurn(childSession, turn, settled.stopReason, settled.diagnostic ?? 'the live round did not complete')
        // The member's occupancy, so the room's and the composer's ring read
        // Claude Code like the other CLIs.
        const reading = contextTracker.reading()
        if (reading !== undefined) recordContextOccupancy(childSession, { provider: 'claude-local', ...reading })
      }
      // Settlement clears the round's event sink — by identity, and only once
      // the turn's result landed: an in-flight turn's late result must still
      // reach this round's resolver so the chain can converge.
      if (runtime !== undefined && runtime.onEvent === onEvent && !awaitingResult) {
        runtime.onEvent = undefined
      }
      streamPublisher?.dispose()
      // A completed answer is not a durable turn until its final boundary
      // and any closing stream checkpoints have reached the child store.
      if (turnOpened) {
        persist()
        await persistQueue
        // The member's subagents: a foreground one still without its answer
        // ends with the round; a background one stays open (subagent-mirror.ts).
        await subagents.settleRound({ processExited: false })
      }
      return settled
    })

    // Final mirror report + reaper re-arm, mirroring the exec settle pass's
    // progress contract. A round that never opened owns no span — skip it.
    void result.then(async () => {
      try {
        if (turnOpened) {
          await persistQueue.catch(() => {})
          localAgent?.reportRunProgress(childSession.id, { kind: 'mirror', mirroredLines: mirrored })
        }
      } finally {
        // Every settled round reports its observation through the registry's
        // channel (record merge + `settled` event) — the live drive's half of
        // the exec path's onRoundSettled: the init event's model and build,
        // the result event's usage, and the round's tool-call accounting, each
        // absent when the stream never yielded it.
        if (turnOpened) {
          const toolCalls = toolCallsOf(parser.toolCalls)
          const round = {
            ...roundModel === undefined ? {} : { observedModel: roundModel },
            ...roundCliVersion === undefined ? {} : { cliVersion: roundCliVersion },
            ...parser.usage === undefined ? {} : { usage: parser.usage },
            // The `result` event's usage: claude's own round total (batch 5 S1).
            ...parser.usage === undefined ? {} : { providerReportedUsage: parser.usage },
            ...toolCalls === undefined ? {} : { toolCalls },
          }
          localAgent?.recordRoundSettled(childSession.id, round)
        }
        this.armIdleTimer(String(childSession.id))
      }
    })

    // Publication gate: hold start() until the session is known and the turn
    // is in flight (channel errors still throw for the exec fallback), but
    // never hold it hostage — a cancel returns immediately.
    await Promise.race([accepted, abortBranch.catch(() => undefined)])

    const handle = subprocessRunHandle({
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
      // interrupt already went out; wait (bounded) for the turn's result to
      // land so the next round starts clean.
      teardown: async () => {
        if (roundSettled) return
        await Promise.race([resultEvent.catch(() => ({})), delay(this.timeouts.convergeMs)])
      },
    })
    if (spec.executionId !== undefined && typeof localAgent?.registerExecutionSteer === 'function') {
      const steeredKeys = new Set<string>()
      const unregister = localAgent.registerExecutionSteer(spec.executionId, String(childSession.id), async ({ key, input }) => {
        if (steeredKeys.has(key)) return 'accepted'
        if (roundSettled || !turnOpened || !turnInFlight || runtime === undefined || runtime.dead) return 'not-running'
        const text = textTask(input)
        runtime.send({
          type: 'user',
          message: { role: 'user', content: [{ type: 'text', text }] },
          priority: 'next',
          origin: { kind: 'human' },
          uuid: key,
        })
        steeredKeys.add(key)
        childSession.append('user/message', createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }), { surfaceOp: 'append' })
        persist()
        return 'accepted'
      })
      void handle.result.then(unregister, unregister)
    }
    return handle
  }
}

/** Each resident runtime's member-bridge token (the round-start tool check asks by it). */
const runtimeTokens = new WeakMap<ClaudeLiveRuntime, string>()
