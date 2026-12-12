/**
 * One-shot and resumable Kimi CLI subagent lifecycle: spawn `kimi -p "<task>"`
 * through the subprocess seam, capture its printed response as the run output,
 * and dispose to whole-tree quiescence. Mirrors the official one-shot Codex
 * provider, and adds the family's own resume: a later round calls the tool with
 * the first round's dsh child session id, the family registry maps it back to
 * the kimi session, and the provider spawns `kimi -S session_<id> -p` so the
 * SAME kimi conversation continues inside the SAME dsh child session.
 * @module @khorsheed/dsh-local-agent-kimi/kimi-cli-provider
 */

import { randomUUID } from 'node:crypto'
import type { ContentBlock, TokenUsage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import {
  NO_START_CAPABILITIES,
  SUBAGENT_DESCRIPTOR_VERSION,
  settleRunResult,
  subprocessRunHandle,
  type ResolvedSubagentStartRequest,
  type SubagentCapabilities,
  type SubagentProvider,
  type SubagentResult,
  type SubagentRun,
  type SubagentStartRequest,
  type SubagentStopReason,
} from '@deepseek-ai/dsh-subagent'
import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import type { SubprocessHandle, SubprocessSpawnSpec } from '@deepseek-ai/dsh-subprocess'
import {
  assertResumeCwdUnchanged,
  assertResumeScopeUnchanged,
  resolveRoundModel,
  containerExecSpawn,
  containerScopedHome,
  delegationEnv,
  establishSubagentCatalogChild,
  persistChildSession,
  probeCliVersion,
  resolveChildCwd,
  sessionWorkingDirectory,
  subagentDelegationLabel,
  closeMirrorTurn,
  openMirrorTurn,
  createMemberSession,
} from '@khorsheed/dsh-local-agent'
import type { DelegationExecTarget, LocalAgentToolCalls, LocalAgentAppliedConfiguration, RoomMemberMessageGate } from '@khorsheed/dsh-local-agent/types'
import { MEMBER_BRIDGE_SOCKET_ENV, MEMBER_BRIDGE_TOKEN_ENV } from '@khorsheed/dsh-local-agent/types'
import { LiveChannelUnavailableError } from './live-driver.ts'
import type { KimiAcpLiveDriver } from './live-driver.ts'
import type { KimiModelBroker } from './model-broker.ts'
import { injectMemberBridge, MEMBER_BRIDGE_SERVER_KEY } from './member-bridge-config.ts'
import { ensureKimiEndpointProvider, KIMI_MANAGED_BASE_URL, readKimiBaseUrl } from './provision.ts'
import { endpointAuthEnv, hasEndpointCredential, type KimiEndpointAuth } from './endpoint-auth.ts'
import { kimiExecConfiguration } from './model-configuration.ts'
import { addTokenUsage } from './session-view.ts'
import { mirrorKimiSessionDelta, type KimiMirrorDelta, type KimiMirrorOptions } from './session-mirror.ts'
import { KimiSubagentMirror } from './subagent-mirror.ts'

/** Default POSIX grace between subprocess termination tiers. */
export const DEFAULT_DISPOSE_GRACE_MS = 3_000

/**
 * Auth-shaped failure signatures in kimi's stderr or output: the endpoint
 * rejected the credential. Narrow on purpose — matched against
 * provider-controlled error output only.
 */
export const KIMI_AUTH_FAILURE = /401|unauthorized|invalid api key|not authenticated/i

/** Default interval between live transcript-mirror polls during a run. */
export const DEFAULT_LIVE_MIRROR_INTERVAL_MS = 2_000

/**
 * One-shot Kimi CLI subagent provider: every accepted fresh run starts a
 * fresh `kimi -p` process in the delegating Session's workspace, under the
 * harness scoped home; a resume round (the family tool's staged resume intent)
 * continues the SAME kimi session with `kimi -S session_<id> -p` inside the
 * SAME dsh child session. Mirrors the official one-shot Codex provider for the
 * fresh path, including `NO_START_CAPABILITIES` — continuation is the family's
 * own resume mechanism, not the official Agent-type continuable seam.
 */
/**
 * Mark the harness credential verified after a completed round, degrading
 * silently on a core that predates the mark (the family's companion-pair
 * rule: a provider paired with an older core loses the grade, never the run).
 * @param ctx - host context carrying the family registry.
 */
function markCredentialVerified(ctx: Context, scope?: string): void {
  const registry = ctx.get('localAgent')
  if (registry === undefined || typeof registry.reportAuthSuccess !== 'function') return
  // The grade belongs to the scope the round ran against: each scoped home
  // holds its own account.
  registry.reportAuthSuccess('kimi', scope)
}

/**
 * The version `kimi --version` reports, probed through the shared subprocess
 * seam inside the SCOPED home (never the user's own installation) and cached
 * by the family probe against the executable's identity. Kimi's wire log names
 * no build, so this is the only version channel the harness has — both the
 * effective-settings snapshot and a settled round's read-back read it.
 * @param ctx - host context carrying the subprocess seam.
 * @param homeDir - the harness's scoped home.
 * @returns the version, or undefined when the CLI cannot be asked.
 */
export function kimiCliVersion(ctx: Context, homeDir: string): Promise<string | undefined> {
  // Degrade, don't explode: a composition without the subprocess seam simply
  // reports no version, exactly as an unaskable CLI does.
  const subprocess = ctx.get('subprocess')
  if (subprocess === undefined) return Promise.resolve(undefined)
  return probeCliVersion({
    argv: ['kimi', '--version'],
    cwd: homeDir,
    spawn: spec => subprocess.spawn(spec),
    env: delegationEnv({ KIMI_CODE_HOME: homeDir }),
  })
}

export class KimiCliProvider implements SubagentProvider {
  readonly name = 'kimi-cli'
  readonly capabilities: SubagentCapabilities = NO_START_CAPABILITIES
  readonly inheritsParentContext = false

  /**
   * @param live - the live driver, or a resolver returning the current
   *   generation's driver per member (the settings toggle swaps generations;
   *   a resolver may return undefined to steer one member's round to exec
   *   while a retiring generation still hosts it).
   * @param model - resolver for the configured model, read PER ROUND so a
   *   settings-card write takes effect on the next delegation without a
   *   reload; it receives the round's scope (a named scope's curated list
   *   answers first). Undefined (the resolver absent, or returning
   *   undefined) leaves the argv exactly as it was before the key rode every
   *   round — the scoped config.toml's `default_model` then decides, as it
   *   always did.
   * @param memberModels - the broker's member-model ledger: the provider
   *   records each delegation's start model here (the live driver's spawn
   *   resolver binds it) and reads the session-level override as the exec
   *   path's top layer. Absent (older wiring), both drop out.
   */
  constructor(
    private readonly ctx: Context,
    private readonly live?: KimiAcpLiveDriver | ((childSessionId: string) => KimiAcpLiveDriver | undefined),
    private readonly model?: (scope?: string) => string | undefined,
    private readonly memberModels?: KimiModelBroker,
    /**
     * Resolver for the scope's endpoint credential, read PER ROUND so a
     * settings-card write takes effect on the next delegation without a
     * reload. A resolution carrying a key authenticates the round through the
     * managed provider's `api_key_env` indirection (the key rides the child
     * process's environment); the same resolution's baseUrl is pinned onto
     * the managed provider by the pre-spawn config surgery.
     */
    private readonly endpoint?: (scopeHome: string) => Promise<KimiEndpointAuth>,
    /** Version probe used only when this composition serves member tools. */
    private readonly memberCliVersion?: (scopeHome: string) => Promise<string | undefined>,
  ) {}

  /**
   * Resolve the scope's endpoint for this round and land its baseUrl on the
   * managed provider (the surgery writes only on drift), so a hand-edited
   * endpoint-auth.json applies without a restart.
   */
  private async prepareEndpoint(homeDir: string): Promise<KimiEndpointAuth | undefined> {
    if (this.endpoint === undefined) return undefined
    const endpoint = await this.endpoint(homeDir).catch(() => undefined)
    await ensureKimiEndpointProvider(homeDir, hasEndpointCredential(endpoint) ? endpoint.baseUrl ?? KIMI_MANAGED_BASE_URL : undefined).catch(() => false)
    return endpoint
  }

  /** Resolve the live driver for one round's member, if live is on for it. */
  private liveDriver(childSessionId: string): KimiAcpLiveDriver | undefined {
    const live = this.live
    if (live === undefined) return undefined
    return typeof live === 'function' ? live(childSessionId) : live
  }

  /**
   * Register one run with the member channel and declare the bridge's static
   * coordinates in the scoped home's mcp.json. The run's token travels in the
   * CLI process environment, so concurrent runs cannot overwrite each other's
   * identity in the shared file. Returns that environment and the token's
   * release handle, or undefined when the mounted core predates the channel.
   */
  private memberRun(
    childSessionId: string,
    parentSessionId: string,
    homeDir: string,
  ): { env: Record<string, string>; release(): void } | undefined {
    const registry = this.ctx.localAgent
    if (
      typeof registry.registerMemberRun !== 'function'
      || typeof registry.memberBridgeSocketPath !== 'function'
      || typeof registry.memberBridgeCommand !== 'function'
    ) return undefined
    const token = registry.registerMemberRun({ childSessionId, parentSessionId, provider: this.name })
    const env = {
      [MEMBER_BRIDGE_SOCKET_ENV]: registry.memberBridgeSocketPath(),
      [MEMBER_BRIDGE_TOKEN_ENV]: token,
    }
    try {
      injectMemberBridge(homeDir, MEMBER_BRIDGE_SERVER_KEY, registry.memberBridgeCommand(), {
        [MEMBER_BRIDGE_SOCKET_ENV]: env[MEMBER_BRIDGE_SOCKET_ENV],
      })
    } catch (error: unknown) {
      registry.unregisterMemberRun(token)
      this.ctx.logger.warn(`subagent-kimi: member bridge config injection failed: ${error instanceof Error ? error.message : String(error)}`)
      return undefined
    }
    let released = false
    return {
      env,
      release: () => {
        if (released) return
        released = true
        registry.unregisterMemberRun(token)
      },
    }
  }

  async start(request: ResolvedSubagentStartRequest): Promise<SubagentRun> {
    // The family tool stages exactly one intent per delegation call; the
    // provider consumes exactly one per start. A resume intent continues the
    // recorded kimi session inside the existing child session.
    const intent = this.ctx.localAgent.takeDelegationIntent(request.parent.session.id, this.name)
    // The scoped home this round runs against: the staged intent's scope
    // names a sibling directory under the homes root, absent means the
    // default one — the directory every round used before scopes existed.
    const scope = intent?.scope
    const homeDir = this.ctx.localAgent.homeDir('kimi', scope)
    // The effective cwd: the caller's override (the staged intent's `cwd`,
    // riding member.create.cwd) when present, else the parent
    // session's workspace — the behavior before overrides existed.
    const cwd = resolveChildCwd(sessionWorkingDirectory(this.ctx, request.parent.session), intent?.cwd)
    if (cwd === undefined) {
      throw new Error('subagent-kimi: the parent session has no working directory to run the CLI in')
    }
    // Container exec target: the same round, spawned through `docker exec`
    // inside a unit the caller acquired. Validated here so a target missing
    // the in-container scoped home fails before any session record is made.
    const exec = intent?.exec
    if (exec !== undefined) containerScopedHome(exec, 'KIMI_CODE_HOME', 'subagent-kimi')
    const room = this.ctx.get('room') as RoomMemberMessageGate | undefined
    const inRoom = await room?.isRoom?.({ sessionId: request.parent.session.id }) === true
    if (exec === undefined && scope === undefined && inRoom && this.memberCliVersion !== undefined && typeof this.ctx.localAgent.memberBridgeCommand === 'function') {
      const version = await this.memberCliVersion(homeDir)
      const match = version === undefined ? null : /^(\d+)\.(\d+)\.(\d+)(?:-|$)/.exec(version.trim())
      if (match !== null) {
        const major = Number(match[1])
        const minor = Number(match[2])
        const patch = Number(match[3])
        if (major < 2 || major === 2 && (minor < 8 || minor === 8 && patch < 1)) {
          throw new Error(`subagent-kimi: member tools require Kimi Code CLI 2.8.1 or later on the first turn (found ${version}); upgrade the CLI and retry`)
        }
      }
    }
    if (intent !== undefined && intent.kind === 'resume') {
      // A CLI session continues in the directory its first round ran in; a
      // round resolving elsewhere is rejected before any process spawns.
      const record = this.ctx.localAgent.getDelegation(intent.childSessionId)
      assertResumeCwdUnchanged(record, cwd, 'subagent-kimi')
      // …and in the scoped home its first round ran in.
      assertResumeScopeUnchanged(record, scope, 'subagent-kimi')
      // A resume re-requests the model the FIRST round recorded — the caller
      // cannot name one (the facade refuses it), and a record without one is
      // a delegation that named none, which this round repeats.
      if (typeof this.ctx.localAgent.withMemberConfigurationRound !== 'function') return this.startKimiResume(request, intent, cwd, homeDir, exec, scope, record?.model)
      return this.ctx.localAgent.withMemberConfigurationRound({
        childSessionId: intent.childSessionId, provider: this.name, parentSessionId: request.parent.session.id, cwd,
        ...scope === undefined ? {} : { scope },
        ...record?.model === undefined ? {} : { model: record.model },
        ...record?.effort === undefined ? {} : { effort: record.effort },
        ...record?.configurationLock === undefined ? {} : { configurationLock: record.configurationLock },
      }, configuration => this.startKimiResume(request, intent, cwd, homeDir, exec, scope, record?.model, configuration), request.signal, intent?.onAdmitted, intent?.execution)
    }
    const childSessionId = SessionId(intent?.preparedMemberId ?? intent?.childSessionId ?? randomUUID())
    if (typeof this.ctx.localAgent.withMemberConfigurationRound !== 'function') {
      if (intent?.effort !== undefined) throw new Error('Kimi effort requires the configuration admission core')
      return this.startKimiFresh(request, cwd, homeDir, exec, scope, intent?.model, childSessionId)
    }
    return this.ctx.localAgent.withMemberConfigurationRound({
      childSessionId, provider: this.name, parentSessionId: request.parent.session.id, cwd,
      ...scope === undefined ? {} : { scope },
      ...intent?.model === undefined ? {} : { model: intent.model },
      ...intent?.effort === undefined ? {} : { effort: intent.effort },
      ...intent?.configurationLock === undefined ? {} : { configurationLock: intent.configurationLock },
    }, configuration => this.startKimiFresh(request, cwd, homeDir, exec, scope, intent?.model, childSessionId, configuration), request.signal, intent?.onAdmitted, intent?.execution)
  }

  /** Fresh round: record the child session, spawn `kimi -p`, mirror after settle. */
  private async startKimiFresh(
    request: ResolvedSubagentStartRequest,
    cwd: string,
    homeDir: string,
    exec: DelegationExecTarget | undefined,
    scope: string | undefined,
    /** The model this DELEGATION requested, when the caller named one. */
    requestedModel: string | undefined,
    runId: ReturnType<typeof SessionId>,
    configuration?: LocalAgentAppliedConfiguration,
  ): Promise<SubagentRun> {
    let childSession: Session | undefined
    try {
      // Strict global read, never the caller-scope `ctx.sessions` proxy: the
      // bundle does not inject `sessions`, and the proxy would throw on access.
      const sessions = this.ctx.get('sessions')
      if (sessions === undefined) {
        throw new Error('the sessions service is not mounted')
      }
      childSession = sessions.get(runId) ?? await createMemberSession(this.ctx, sessions, runId, {
        cwd,
        parentSession: request.parent.session.id,
        origin: 'subagent',
        delegationDepth: (request.parent.session.header.delegationDepth ?? 0) + 1,
      })
      // The durable one-shot descriptor marks this child as session-backed;
      // without it the 子代理 projection cannot classify the session and the
      // delegation stays invisible. Host 0.2.1 no longer resolves a descriptor
      // onto the request (the runtime's one-shot snapshot is gone), so the
      // provider stamps the same payload itself. The label carries the harness
      // display name as the source marker so the dropdown shows which local
      // agent produced the conversation; the activation spec's required label
      // arrives as the empty string when the caller named none.
      const harness = this.ctx.localAgent.get('kimi')
      const label = subagentDelegationLabel(harness?.displayName ?? 'kimi', request.label || undefined)
      childSession.append('subagent/descriptor', {
        version: SUBAGENT_DESCRIPTOR_VERSION,
        mode: 'one-shot',
        provider: this.name,
        label,
      })
      // The 0.2.1 manager appends the parent-side subagent/catalog discovery
      // row only for parent-delivered children; the family runs caller
      // delivery, so the provider appends it here — once per child, where
      // the descriptor lands. A failure degrades to the warn below; a missing
      // row never blocks the delegation.
      establishSubagentCatalogChild(request.parent.session, childSession.header, label)
      // No persistence create here: the stored session is materialized by the
      // first persistChildSession sync through the CORE's cached write handle.
      // A fire-and-forget create from the provider used to hold (and leak) a
      // second write handle, which blocks the core's claim with
      // SessionAlreadyOwnedError.
    } catch (error) {
      this.ctx.logger.warn(`subagent-kimi: subagent session record failed: ${error instanceof Error ? error.message : String(error)}`)
    }
    // Resolve the effective endpoint from the scoped config.toml for
    // diagnostics: the CLI reads it directly, and a user-edited value is
    // authoritative. Log it so a failing delegation reports which endpoint
    // it actually used.
    // The round's endpoint credential: resolved per round (a card write
    // applies to the next delegation) and pinned onto the managed provider
    // by the surgery above; the key rides the spawn env under api_key_env.
    const endpoint = await this.prepareEndpoint(homeDir)
    const baseUrl = hasEndpointCredential(endpoint)
      ? endpoint.baseUrl
      : await readKimiBaseUrl(homeDir).catch(() => undefined)
    this.ctx.logger.info(`subagent-kimi: delegating via ${baseUrl ?? 'kimi default endpoint'}`)
    // Live driver: the round goes to the member's resident `kimi acp` process.
    // A channel that fails at spawn/handshake falls through to the exec
    // one-shot below — and stays there until the breaker cools down.
    // A container target always takes the exec one-shot: the live driver runs
    // a resident `kimi acp` process on the HOST, which is the transport the
    // target exists to replace.
    const live = exec === undefined ? this.liveDriver(runId) : undefined
    if (live !== undefined && childSession !== undefined && !live.disabled) {
      // The member-bound live driver receives this exact scoped home.
      // A delegation naming its own model is NOT refused anymore: the model
      // becomes the member's start model, which the live driver's spawn
      // resolver binds (rewriting the scoped `default_model` before spawn; a
      // runtime already bound to another model is retired and respawned).
      if (requestedModel !== undefined) this.memberModels?.noteStartModel(runId, requestedModel)
      try {
        return await live.startRound(request, {
          cwd,
          homeDir,
          childSession,
          ...scope === undefined ? {} : { scope },
          ...configuration === undefined ? {} : { configuration: configuration.resolved },
          parentSessionId: request.parent.session.id,
          // The ACP session id arrives with session/new (server-assigned), far
          // earlier than the exec path's settle-time stderr parse.
          onCliSessionId: (cliSessionId) => {
            this.ctx.localAgent.recordDelegation({
              childSessionId: runId,
              provider: this.name,
              parentSessionId: request.parent.session.id,
              cliSessionId,
              // The round's resolved working directory anchors the
              // resume-consistency check.
              cwd,
              ...exec === undefined ? {} : { exec },
              // …and its scoped home anchors the resume-scope check.
              ...scope === undefined ? {} : { scope },
              // The model this delegation asked for: every resume round reads
              // it back from here instead of the caller restating it.
              ...requestedModel === undefined ? {} : { model: requestedModel },
            })
          },
        })
      } catch (error) {
        if (!(error instanceof LiveChannelUnavailableError) || request.signal.aborted) throw error
        this.ctx.logger.warn(`subagent-kimi: live driver unavailable, using the exec one-shot: ${error.message}`)
      }
    }
    // Member channel: register this run and declare the bridge MCP before the
    // spawn, so the CLI session starts with member_message available.
    // The member bridge is a host unix socket the container cannot reach, and
    // its declaration is written INTO the scoped home's mcp.json naming a host
    // node path — a containerized round therefore runs WITHOUT the member
    // channel rather than leaving a broken server in a shared config file.
    // A scoped round also runs without it: the bridge declaration is written
    // INTO a scoped home's `mcp.json`, and the member channel's socket and
    // roster are the default scope's — the family binds one member bridge per
    // homes root, not one per scope. A named absence beats a half-wired one.
    const member = exec === undefined && scope === undefined
      ? this.memberRun(runId, request.parent.session.id, homeDir)
      : undefined
    try {
      const run = await startKimiCliRun(request, {
        cwd,
        env: delegationEnv({ KIMI_CODE_HOME: homeDir, ...member?.env, ...endpointAuthEnv(endpoint) }),
        ...exec === undefined ? {} : { exec },
        endpointLabel: baseUrl,
        // The session-level override (the composer picker) outranks even the
        // delegation's own model — the family order puts it first.
        ...(configuration?.resolved ?? resolveRoundModel(this.memberModels?.overrideFor(runId) ?? requestedModel, () => this.model?.(scope))),
        ...configuration === undefined ? {} : { controlled: true },
        disposeGraceMs: DEFAULT_DISPOSE_GRACE_MS,
        spawn: spec => this.ctx.subprocess.spawn(spec),
        onError: (error: unknown, stopReason) => {
          this.ctx.logger.warn(`subagent-kimi: child run failed (${stopReason}) via ${baseUrl ?? 'kimi default endpoint'}: ${error instanceof Error ? error.message : String(error)}`)
        },
        onAuthFailure: (detail) => {
          this.ctx.localAgent.reportAuthFailure('kimi', detail, scope)
        },
        onAuthSuccess: () => { markCredentialVerified(this.ctx, scope) },
        cliVersion: () => kimiCliVersion(this.ctx, homeDir),
        childSession,
        homeDir,
        ctx: this.ctx,
        // The first round records the kimi session id so a later resume round
        // can continue it; the mirror offset starts at zero.
        onCliSessionId: (cliSessionId) => {
          if (cliSessionId === undefined) return
          this.ctx.localAgent.recordDelegation({
            childSessionId: runId,
            provider: this.name,
            parentSessionId: request.parent.session.id,
            cliSessionId,
            // The round's resolved working directory anchors the
            // resume-consistency check.
            cwd,
            ...exec === undefined ? {} : { exec },
            // …and its scoped home anchors the resume-scope check.
            ...scope === undefined ? {} : { scope },
            // The model this delegation asked for (see the live branch).
            ...requestedModel === undefined ? {} : { model: requestedModel },
          })
        },
        // Every settled round reports its observed model and usage through the
        // registry's observation channel (record merge + `settled` event).
        onRoundSettled: (round) => {
          this.ctx.localAgent.recordRoundSettled(runId, round)
        },
      })
      // The member-channel token dies with the run, whatever its stop reason.
      if (member !== undefined) void run.result.then(member.release, member.release)
      return run
    } catch (error) {
      member?.release()
      throw error
    }
  }

  /** Resume round: continue the recorded kimi session inside the existing child session. */
  private async startKimiResume(
    request: ResolvedSubagentStartRequest,
    intent: { readonly kind: 'resume'; readonly childSessionId: string; readonly cliSessionId: string; readonly operation?: 'compact' },
    cwd: string,
    homeDir: string,
    exec: DelegationExecTarget | undefined,
    scope: string | undefined,
    /** The model the delegation's FIRST round recorded, re-requested here. */
    requestedModel: string | undefined,
    configuration?: LocalAgentAppliedConfiguration,
  ): Promise<SubagentRun> {
    // One in-flight resume per child session: a second resume of the same
    // child fails loud instead of racing the first process. The lock releases
    // on every settle path (the run.result handler below) and on the error
    // path, so a deadlock never strands a later resume.
    if (!this.ctx.localAgent.acquireResumeLock(intent.childSessionId)) {
      throw new Error(
        `subagent-kimi: 该子会话有进行中的委派，等其完成后再追问 (child session ${intent.childSessionId})`,
      )
    }
    try {
      const sessions = this.ctx.get('sessions')
      const childSession = sessions?.get(SessionId(intent.childSessionId))
      if (childSession === undefined) {
        throw new Error(
          `subagent-kimi: resume target child session ${intent.childSessionId} is not live — start a fresh delegation instead`,
        )
      }
      // The next turn follows the rounds already recorded in the child session.
      const nextTurn = childSession.snapshotEvents().filter(event => event.type === 'turn/start').length + 1
      // Live driver: continue the member's resident ACP session. Channel
      // spawn/handshake failure falls through to the exec one-shot below.
      // See the fresh path: a container target is exec-only.
      const live = exec === undefined ? this.liveDriver(intent.childSessionId) : undefined
      if (live !== undefined && !live.disabled) {
        // Resume retains the recorded scope and its native session.
        // See the fresh path: the recorded model is the member's start model,
        // which the spawn resolver binds (retiring a mismatched runtime).
        if (requestedModel !== undefined) this.memberModels?.noteStartModel(intent.childSessionId, requestedModel)
        try {
          const liveRun = await live.startRound(request, {
            cwd,
            homeDir,
            childSession,
            ...scope === undefined ? {} : { scope },
            ...configuration === undefined ? {} : { configuration: configuration.resolved },
            parentSessionId: request.parent.session.id,
            resume: { cliSessionId: intent.cliSessionId, turn: nextTurn },
            ...intent.operation === undefined ? {} : { operation: intent.operation },
          })
          void liveRun.result.then(
            () => { this.ctx.localAgent.releaseResumeLock(intent.childSessionId) },
            () => { this.ctx.localAgent.releaseResumeLock(intent.childSessionId) },
          )
          return liveRun
        } catch (error) {
          if (!(error instanceof LiveChannelUnavailableError) || request.signal.aborted) throw error
          this.ctx.logger.warn(`subagent-kimi: live driver unavailable, using the exec one-shot: ${error.message}`)
        }
      }
      // Compaction rides the resident ACP session only: a one-shot `kimi -p`
      // cannot hold the member's queue through kimi's background compaction.
      if (intent.operation === 'compact') throw new Error('subagent-kimi: compaction needs the live driver (the member runs on the exec path)')
      // Member channel: register the resume round (same child session, fresh
      // per-run token) and declare the bridge MCP before the spawn.
      // See the fresh path: no member channel across the container boundary.
      // See the fresh path: a scoped round carries no member channel either.
      const member = exec === undefined && scope === undefined
        ? this.memberRun(intent.childSessionId, request.parent.session.id, homeDir)
        : undefined
      // Same endpoint handling as the fresh path: resolve per round, pin
      // the managed provider, inject the key under api_key_env.
      const endpoint = await this.prepareEndpoint(homeDir)
      const baseUrl = hasEndpointCredential(endpoint)
        ? endpoint.baseUrl
        : await readKimiBaseUrl(homeDir).catch(() => undefined)
      this.ctx.logger.info(`subagent-kimi: resuming via ${baseUrl ?? 'kimi default endpoint'}`)
      let run: SubagentRun
      try {
        run = await startKimiCliRun(request, {
          cwd,
          env: delegationEnv({ KIMI_CODE_HOME: homeDir, ...member?.env, ...endpointAuthEnv(endpoint) }),
          ...exec === undefined ? {} : { exec },
          endpointLabel: baseUrl,
          // See the fresh path: the session-level override outranks the
          // delegation's recorded model on the exec path too.
          ...(configuration?.resolved ?? resolveRoundModel(this.memberModels?.overrideFor(intent.childSessionId) ?? requestedModel, () => this.model?.(scope))),
        ...configuration === undefined ? {} : { controlled: true },
          disposeGraceMs: DEFAULT_DISPOSE_GRACE_MS,
          spawn: spec => this.ctx.subprocess.spawn(spec),
          onError: (error: unknown, stopReason) => {
            this.ctx.logger.warn(`subagent-kimi: child run failed (${stopReason}) via ${baseUrl ?? 'kimi default endpoint'}: ${error instanceof Error ? error.message : String(error)}`)
          },
          onAuthFailure: (detail) => {
            this.ctx.localAgent.reportAuthFailure('kimi', detail, scope)
          },
            onAuthSuccess: () => { markCredentialVerified(this.ctx, scope) },
          cliVersion: () => kimiCliVersion(this.ctx, homeDir),
          childSession,
          homeDir,
          ctx: this.ctx,
          resume: { cliSessionId: intent.cliSessionId, turn: nextTurn },
          // Every settled round reports its observed model and usage through
          // the registry's observation channel.
          onRoundSettled: (round) => {
            this.ctx.localAgent.recordRoundSettled(intent.childSessionId, round)
          },
        })
      } catch (error) {
        member?.release()
        throw error
      }
      void run.result.then(
        () => {
          this.ctx.localAgent.releaseResumeLock(intent.childSessionId)
          member?.release()
        },
        () => {
          this.ctx.localAgent.releaseResumeLock(intent.childSessionId)
          member?.release()
        },
      )
      return run
    } catch (error) {
      this.ctx.localAgent.releaseResumeLock(intent.childSessionId)
      throw error
    }
  }
}

/** Fully resolved inputs for one Kimi CLI run. */
export interface KimiCliRunSpec {
  /** Parent Session workspace; also the kimi process cwd. */
  readonly cwd: string
  /** Explicit environment layered after the shared credential scrub. */
  readonly env: Readonly<NodeJS.ProcessEnv>
  /**
   * Run the CLI inside this container instead of on the host: the argv below
   * is wrapped in `docker exec` and {@link env} is forwarded through NAME-only
   * `-e` flags. Absent means the host spawn, unchanged.
   */
  readonly exec?: DelegationExecTarget | undefined
  /** Resolved endpoint label for diagnostics; absent means the CLI default. */
  readonly endpointLabel?: string | undefined
  /**
   * Model this round runs with, passed as `kimi -m <model>`. The value must
   * name a model the scoped `config.toml` defines (a `[models."…"]` key) —
   * kimi resolves the flag against its own model table. Absent means no `-m`
   * on the argv at all: `default_model` decides, exactly as before the key
   * rode every round.
   */
  readonly model?: string | undefined
  readonly effort?: string | undefined
  readonly controlled?: boolean
  /** Subprocess termination grace passed to the shared process-tree owner. */
  readonly disposeGraceMs: number
  /** Shared subprocess service spawn operation. */
  readonly spawn: (spec: SubprocessSpawnSpec) => SubprocessHandle
  /** Diagnostic sink for a post-publication error flattened into a result. */
  readonly onError?: (error: Error, stopReason: SubagentStopReason) => void
  /**
   * Called when the settled failure is auth-shaped (the endpoint rejected the
   * credential — a 401 a presence probe cannot see). The provider wires this
   * to the family registry's auth-failure mark.
   */
  readonly onAuthFailure?: ((detail: string) => void) | undefined
  /** dsh subagent session recording this delegation; its transcript is mirrored after settle. */
  readonly childSession?: Session | undefined
  /** The `kimi` harness's scoped home, read for the transcript to mirror. */
  readonly homeDir?: string | undefined
  /** Host context carrying session persistence for the transcript mirror. */
  readonly ctx?: Context | undefined
  /**
   * Resume round: continue the CLI session named by `cliSessionId` with
   * `kimi -S session_<id> -p` instead of a fresh `kimi -p`, appending this
   * round into the same child session under the given turn number.
   */
  readonly resume?: { readonly cliSessionId: string; readonly turn: number } | undefined
  /**
   * Called after the run settles with the kimi session id parsed from stderr
   * (absent when the hint is missing). The fresh path uses it to record the
   * delegation so a later resume round can continue the session.
   */
  readonly onCliSessionId?: ((cliSessionId: string | undefined) => void) | undefined
  /**
   * Called once per settled round, after the wire log has been fully mirrored:
   * the round's observed model identifier (the wire's `usage.record` /
   * `llm.request` `model`) and token usage (the round's mirror windows summed),
   * each absent when the wire yielded none. The provider wires this to the
   * registry's observation channel (`recordRoundSettled` — the delegation
   * record's `observedModel` merge and the `settled` run-progress event).
   * Fires for fresh and resume rounds alike, on every terminal state.
   */
  readonly onRoundSettled?: ((round: {
    readonly observedModel?: string
    readonly cliVersion?: string
    readonly usage?: TokenUsage
    readonly toolCalls?: LocalAgentToolCalls
  }) => void) | undefined
  /**
   * Called when the round SETTLED COMPLETED — the CLI reached its endpoint and
   * produced an answer, which is the only evidence a host has that the scoped
   * credential is live. The provider wires this to the family registry's
   * auth-success mark (the `verified` credential grade).
   */
  readonly onAuthSuccess?: (() => void) | undefined
  /**
   * The version the executable reports, resolved lazily and cached by the
   * family probe. Kimi's wire log names no CLI version, so this is the only
   * channel the round's read-back has.
   */
  readonly cliVersion?: (() => Promise<string | undefined>) | undefined
  /**
   * Live-mirror poll interval during the run; absent disables nothing — the
   * default ({@link DEFAULT_LIVE_MIRROR_INTERVAL_MS}) applies. Tests inject a
   * small value.
   */
  readonly liveMirrorIntervalMs?: number | undefined
}

function thrown(value: unknown): Error {
  /* v8 ignore next -- typed subprocess failures reject with Error. */
  return value instanceof Error ? value : new Error(String(value))
}

/**
 * Extract the kimi session id from the CLI's printed response. `kimi -p`
 * prints a resume hint (`To resume this session: kimi -r session_<id>`) on
 * stdout after a run; mirroring that exact session instead of the newest-by-
 * mtime keeps concurrent delegations from cross-mirroring.
 * @param output - the collected CLI stdout.
 * @returns the session id, or undefined when the hint is absent.
 */
export function kimiSessionIdFromOutput(output: string): string | undefined {
  const match = /kimi -r session_([0-9a-fA-F-]+)/.exec(output)
  return match?.[1]
}

/**
 * Validate and join the one-shot task before crossing the process boundary.
 * @param prompt - task content accepted from the shared subagent service.
 * @returns the joined non-empty text.
 */
export function textTask(prompt: readonly ContentBlock[]): string {
  if (prompt.length === 0) {
    throw new Error('subagent-kimi: the one-shot task must contain only text blocks')
  }
  const texts: string[] = []
  for (const block of prompt) {
    if (block.type !== 'text') {
      throw new Error('subagent-kimi: the one-shot task must contain only text blocks')
    }
    texts.push(block.text)
  }
  if (texts.every(text => text.trim().length === 0)) {
    throw new Error('subagent-kimi: the one-shot task must not be empty')
  }
  return texts.join('\n')
}

/** A recorded Kimi session id without the ACP directory prefix. */
function bareSessionId(id: string): string {
  return id.startsWith('session_') ? id.slice('session_'.length) : id
}

/**
 * Mirror the transcript delta after the recorded offset, advance the offset,
 * and report one `delta` progress per newly mirrored line. Shared by the live
 * poll and the settle-time mirror so the two paths cannot drift. The offset
 * read (`kimiMirroredLines`) and write (`setKimiMirroredLines`) are the same
 * bookkeeping the settle path used before live mirroring existed.
 * @param ctx - host context carrying localAgent and session persistence.
 * @param childSession - the dsh child session being mirrored into.
 * @param homeDir - the `kimi` harness's scoped home.
 * @param kimiSessionId - the kimi session to mirror.
 * @returns the mirror delta (new total + newly mirrored line texts).
 */
export async function mirrorKimiDelta(
  ctx: Context,
  childSession: Session,
  homeDir: string,
  kimiSessionId: string | undefined,
  options?: KimiMirrorOptions,
): Promise<KimiMirrorDelta> {
  // Degrade without the localAgent service: the transcript still mirrors (the
  // pre-live-mirror behavior for a bare context), only the offset bookkeeping
  // and progress reporting drop out.
  const localAgent = ctx.get('localAgent')
  const fromLines = localAgent?.kimiMirroredLines(childSession.id) ?? 0
  const delta = await mirrorKimiSessionDelta(ctx, childSession, homeDir, kimiSessionId, fromLines, options)
  if (delta.texts.length === 0) return delta
  localAgent?.setKimiMirroredLines(childSession.id, delta.total)
  for (const text of delta.texts) {
    localAgent?.reportRunProgress(childSession.id, { kind: 'delta', text })
  }
  return delta
}

/**
 * Mirror the kimi session's transcript into the child session AFTER the CLI
 * process has exited, whatever its stop reason. A cancelled or failed round
 * still preserves whatever the wire already recorded (partial answer, tool
 * activity, usage) instead of leaving the child blank — the run result
 * settles 'aborted'/'error' at the cancel moment, but the CLI may have
 * produced content before the kill landed, and that content belongs in the
 * 子代理 surface with its real token accounting. Also records the delegation
 * (fresh rounds) so a later resume can continue the session.
 * @param spec - the run spec carrying the child session, home, and context.
 * @param stderr - the collected CLI stderr (the resume hint lives here).
 * @returns this pass's observation — the wire's model identifier and the
 *   window's usage — or undefined when nothing was mirrored; the caller sums
 *   the window usage into the round total and reports the round's settled
 *   observation.
 */
async function mirrorKimiAfterExit(
  spec: KimiCliRunSpec,
  stderr: string,
): Promise<{ model?: string; usage?: TokenUsage; toolCalls?: LocalAgentToolCalls } | undefined> {
  if (spec.childSession === undefined || spec.homeDir === undefined || spec.ctx === undefined) return undefined
  try {
    const kimiSessionId = spec.resume?.cliSessionId ?? kimiSessionIdFromOutput(stderr)
    if (spec.resume === undefined) spec.onCliSessionId?.(kimiSessionId)
    // The round's turn selects which transcript lines the tool-call accounting
    // belongs to — the mirror window would under-count a settle pass a live
    // poll already drained, and over-count a resume round's earlier turns.
    // Settle mode: calls whose result never reached the wire fold with a
    // synthesized interrupted result instead of holding the offset forever.
    const delta = await mirrorKimiDelta(spec.ctx, spec.childSession, spec.homeDir, kimiSessionId, {
      turn: spec.resume?.turn ?? 1,
      settle: true,
    })
    // Report the final mirrored-line count even when the live mirror already
    // advanced the offset (empty delta): the settle report is authoritative.
    spec.ctx.get('localAgent')?.reportRunProgress(spec.childSession.id, { kind: 'mirror', mirroredLines: delta.total })
    return {
      ...delta.model === undefined ? {} : { model: delta.model },
      ...delta.usage === undefined ? {} : { usage: delta.usage },
      ...delta.toolCalls === undefined ? {} : { toolCalls: delta.toolCalls },
    }
  } catch (error) {
    spec.onError?.(thrown(error), 'error')
    return undefined
  }
}

/**
 * Start the real `kimi -p` (fresh) or `kimi -S session_<id> -p` (resume)
 * child and publish its run. The kimi response is printed to stdout; stderr
 * is inherited for diagnostics. The run id is the child session id for a
 * session-backed run, so the tool's `resume="<id>"` self-description names
 * the same handle the registry records.
 * @param request - resolved shared subagent request.
 * @param spec - workspace, environment, process service, and diagnostic policy.
 * @returns the published run after the child starts.
 */
export async function startKimiCliRun(
  request: SubagentStartRequest,
  spec: KimiCliRunSpec,
): Promise<SubagentRun> {
  const task = textTask(request.prompt)
  if (request.signal.aborted) {
    throw new Error('subagent-kimi: request was aborted before the CLI started')
  }
  const turn = spec.resume?.turn ?? 1
  // The turn opens at the real spawn moment so the timing projection
  // measures actual CLI runtime, not the post-hoc mirror time.
  if (spec.childSession !== undefined) openMirrorTurn(spec.childSession, turn, 'exec')

  // -S must precede -p: after -p, kimi parses the id as a command. The
  // recorded id may already carry the ACP directory prefix (a record
  // written by a live round): never double-prefix.
  // The configured model rides `-m`, placed immediately before `-p` on both
  // variants — after `-p` the CLI reads the next token as its prompt, and the
  // resume id must still lead. Nothing configured appends nothing: the argv
  // is then byte-for-byte the shape that shipped before the key rode rounds.
  const modelArgv = spec.model === undefined ? [] : ['-m', spec.model]
  const argv = spec.resume === undefined
    ? ['kimi', ...modelArgv, '-p', task]
    : ['kimi', '-S', spec.resume.cliSessionId.startsWith('session_') ? spec.resume.cliSessionId : `session_${spec.resume.cliSessionId}`, ...modelArgv, '-p', task]
  // Container target: the same argv, wrapped in `docker exec`. The host cwd
  // still applies — it is the docker CLIENT's working directory now, while
  // the CLI's own is the target's in-container workdir.
  const configurationHome = spec.homeDir ?? spec.env['KIMI_CODE_HOME']
  if (spec.controlled && spec.effort !== undefined && !configurationHome) throw new Error('Kimi effort requires an explicit scoped configuration home')
  const configEnv = spec.controlled && spec.effort !== undefined
    ? await kimiExecConfiguration(configurationHome!, spec.model, spec.effort) : {}
  const env = { ...spec.env, ...configEnv }
  const launch = spec.exec === undefined
    ? { argv, env }
    : containerExecSpawn(spec.exec, { argv, env }, 'subagent-kimi')

  // The member's own subagents (subagent-mirror.ts), mirrored while the
  // round runs and closed at settle. A resumed session's earlier subagents
  // are history: the baseline is taken before the process starts.
  const subagents = spec.childSession !== undefined && spec.homeDir !== undefined && spec.ctx !== undefined
    ? new KimiSubagentMirror({ ctx: spec.ctx, member: spec.childSession, homeDir: spec.homeDir, transport: 'exec', pollMs: 60 * 60_000 })
    : undefined
  if (subagents !== undefined && spec.resume !== undefined) await subagents.attach(bareSessionId(spec.resume.cliSessionId))

  const child = spec.spawn({
    argv: launch.argv,
    cwd: spec.cwd,
    stdio: { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' },
    graceMs: spec.disposeGraceMs,
    env: launch.env,
  })
  let output = ''
  child.stdout?.on('data', (chunk: Buffer) => { output += chunk.toString() })
  // stderr carries diagnostics plus the resume hint naming this run's session;
  // parsed for the mirror and the delegation record, never folded into output.
  let stderr = ''
  child.stderr?.on('data', (chunk: Buffer) => { stderr += chunk.toString() })

  // The round's usage accumulates across mirror passes: each pass (live poll,
  // settle) folds a disjoint transcript window and reports that window's
  // accounting, so the disjoint windows sum to the round's total — exactly
  // once, whatever the poll/settle split turned out to be.
  let roundUsage: TokenUsage | undefined
  const addRoundUsage = (usage: TokenUsage | undefined): void => {
    roundUsage = addTokenUsage(roundUsage, usage)
  }

  // Live transcript mirroring: poll the kimi wire log while the run is in
  // flight and mirror the delta through the SAME folding path the settle-time
  // mirror uses, so a caller watching the child session sees progress instead
  // of silence. The offset is the shared kimiMirroredLines bookkeeping, so the
  // settle-time final mirror is a no-op when polling kept up. A poll failure
  // never kills the run: it logs, and the settle mirror remains the fallback.
  // All mirror passes (polls and the settle mirror) serialize through
  // mirrorQueue so concurrent passes cannot fold overlapping ranges.
  let mirrorQueue: Promise<void> = Promise.resolve()
  const enqueueMirror = (task: () => Promise<void>): void => {
    mirrorQueue = mirrorQueue.then(task)
  }
  if (spec.childSession !== undefined && spec.homeDir !== undefined && spec.ctx !== undefined) {
    const childSession = spec.childSession
    const homeDir = spec.homeDir
    const mirrorCtx = spec.ctx
    const poll = async (): Promise<void> => {
      // A fresh run's session id arrives on stderr with the resume hint; skip
      // the tick until it is known (the newest-session heuristic would risk
      // cross-mirroring a concurrent delegation).
      const kimiSessionId = spec.resume?.cliSessionId ?? kimiSessionIdFromOutput(stderr)
      if (kimiSessionId === undefined) return
      const delta = await mirrorKimiDelta(mirrorCtx, childSession, homeDir, kimiSessionId)
      addRoundUsage(delta.usage)
      // A fresh run's session is new: everything it spawned is this round's.
      if (spec.resume === undefined) await subagents?.attach(bareSessionId(kimiSessionId), { baseline: 0 })
      await subagents?.tail()
      if (delta.texts.length > 0) {
        mirrorCtx.get('localAgent')?.reportRunProgress(childSession.id, { kind: 'mirror', mirroredLines: delta.total })
      }
    }
    const liveMirror = setInterval(() => {
      enqueueMirror(async () => {
        try {
          await poll()
        } catch (error: unknown) {
          mirrorCtx.logger.warn(`subagent-kimi: live mirror poll failed: ${thrown(error).message}`)
        }
      })
    }, spec.liveMirrorIntervalMs ?? DEFAULT_LIVE_MIRROR_INTERVAL_MS)
    liveMirror.unref()
    // Polling stops when the process exits; the settle mirror (enqueued below)
    // runs the final fold afterwards through the same queue.
    void child.done.then(
      () => { clearInterval(liveMirror) },
      () => { clearInterval(liveMirror) },
    )
  }

  const disposeProcess = async (): Promise<void> => {
    // Host 0.1.5 hides the child pid (the managed range owns termination):
    // terminate() is an idempotent no-op once the range is gone, so a failed
    // spawn needs no guard; done rejects there, which dispose must swallow.
    child.terminate()
    await child.waitForExit().catch(() => false)
    await child.done.catch(() => {})
  }

  const runAbort = new AbortController()
  const requestCancel = (): void => {
    if (runAbort.signal.aborted) return
    runAbort.abort(new Error('subagent-kimi: run cancelled locally'))
  }
  const onAbort = (): void => { requestCancel() }
  request.signal.addEventListener('abort', onAbort, { once: true })

  // Abort branch: the moment the run is cancelled locally, the attempt settles
  // immediately — settleRunResult observes `cancelled()` and resolves the
  // result with 'aborted' WITHOUT waiting for the child to exit. The actual
  // process kill is dispose's job (SIGTERM → grace → SIGKILL teardown ladder),
  // per the subprocessRunHandle contract: requestCancel settles the result,
  // teardown reaps the process. Without this branch the result would only
  // settle after the child exits, and dispose (which runs after the result)
  // would never fire — a dead wait on a long-running CLI.
  const abortBranch = new Promise<never>((_, reject) => {
    runAbort.signal.addEventListener('abort', () => reject(new Error('subagent-kimi: run cancelled locally')), { once: true })
  })

  const processFailure: Promise<never> = child.done.then(
    outcome => Promise.reject(new Error(
      'subagent-kimi: CLI exited before the run settled '
      + `(code ${String(outcome.exitCode)}, signal ${String(outcome.signal)})`,
    )),
    (error: unknown) => Promise.reject(thrown(error)),
  )
  // A normal post-result dispose also closes the process; keep the expected
  // late rejection observed after the result race has already settled.
  processFailure.catch(() => {})

  const collectOutput = (): ContentBlock[] => {
    // Post-exit the seam's collected buffer is authoritative — a fast-exiting
    // process can settle `done` before the streamed data events land.
    const drained = child.collected.stdout?.readFrom(0).text
    const text = (drained !== undefined && drained !== '' ? drained : output).trim()
    return text === '' ? [] : [{ type: 'text', text }]
  }

  const result: Promise<SubagentResult> = settleRunResult({
    attempt: () => Promise.race([
      child.done.then((outcome) => {
        if (outcome.exitCode !== 0) {
          const via = spec.endpointLabel ?? 'kimi default endpoint'
          throw new Error(`subagent-kimi: kimi -p exited with code ${String(outcome.exitCode)} via ${via}`)
        }
        // A zero exit with no printed answer is a silent failure, not a
        // success: the CLI produced nothing, so the delegation did not
        // deliver a result. Throwing here settles 'error' through the seam
        // instead of reporting an empty 'completed' (which the upstream
        // settleRunResult does not re-check).
        const output = collectOutput()
        if (output.length === 0) {
          throw new Error('subagent-kimi: kimi -p exited 0 but produced no answer')
        }
        return { output, stopReason: 'completed' as const }
      }),
      processFailure,
      abortBranch,
    ]),
    collectOutput,
    cancelled: () => runAbort.signal.aborted,
    onError: spec.onError,
    signal: request.signal,
    onAbort,
  }).then((settled) => {
    // A completed round proves the scoped credential is live — the endpoint
    // answered. Reported here rather than from the mirror so it lands whether
    // or not the round is session-backed.
    if (settled.stopReason === 'completed') spec.onAuthSuccess?.()
    return settled
  })

  // After the child EXITS — however it ended (completed, killed by dispose, or
  // crashed) — mirror whatever the kimi session already produced into the dsh
  // subagent session, so a cancelled round still preserves its partial work
  // and real token usage instead of leaving the child blank. The mirror reads
  // the wire file, so it only reflects what kimi flushed before the kill.
  // Waits for the settle chain first AND for the process to actually exit (so
  // the wire file is complete) before reading it. Enqueued behind any
  // in-flight live poll on the mirror queue. The turn closes AFTER the settle
  // mirror, still inside the mirror queue: every mirrored step must land
  // before turn/end — the released-log reader rejects a step outside an open
  // turn on every cold read.
  void result.then(() => child.done).then(
    () => {
      // Auth detection runs post-exit: streams are drained by then, so a fast
      // failure's stderr is complete (a settle-time read could race the flush).
      if (spec.onAuthFailure !== undefined) {
        // The seam's collected buffers are complete at process exit; the
        // streamed variables can lag `done` by a tick.
        const drainedStderr = child.collected.stderr?.readFrom(0).text || stderr
        const drainedStdout = child.collected.stdout?.readFrom(0).text || output
        const authDetail = `${drainedStderr}\n${drainedStdout}`
        if (KIMI_AUTH_FAILURE.test(authDetail)) {
          spec.onAuthFailure(authDetail.split('\n').find(line => line.trim() !== '') ?? 'auth failure')
        }
      }
      // The settle pass runs last on the mirror queue: it sums its window's
      // usage into the round total, then reports the round's settled
      // observation — the wire's model plus the round's accumulated usage.
      enqueueMirror(async () => {
        const settled = await result
        const mirrored = await mirrorKimiAfterExit(spec, stderr)
        addRoundUsage(mirrored?.usage)
        // The process exited: every subagent still open ends with the round
        // (a background one cannot outlive `kimi -p`).
        if (subagents !== undefined) {
          const kimiSessionId = spec.resume?.cliSessionId ?? kimiSessionIdFromOutput(stderr)
          if (spec.resume === undefined && kimiSessionId !== undefined) await subagents.attach(bareSessionId(kimiSessionId), { baseline: 0 })
          await subagents.settleRound({ processExited: true })
          subagents.dispose()
        }
        // The turn closes at the real settle moment, so the timing
        // projection's duration equals the actual CLI runtime (plus the
        // settle-mirror quiescence). Every terminal path closes the window —
        // a failed or cancelled run settles 'error'/'aborted' instead of
        // leaving the turn open with a distorted tiny duration.
        if (spec.childSession !== undefined) {
          closeMirrorTurn(spec.childSession, turn, settled.stopReason, 'kimi -p exited before the run completed')
          if (spec.ctx !== undefined) {
            await persistChildSession(spec.ctx, spec.childSession).catch((error: unknown) => {
              spec.ctx?.logger.warn(`subagent-kimi: turn/end persistence failed: ${thrown(error).message}`)
            })
          }
        }
        // The wire log names the model but never the CLI build, so the version
        // is the executable's own answer, probed once per binary.
        const cliVersion = await spec.cliVersion?.()
        spec.onRoundSettled?.({
          ...mirrored?.model === undefined ? {} : { observedModel: mirrored.model },
          ...cliVersion === undefined ? {} : { cliVersion },
          ...roundUsage === undefined ? {} : { usage: roundUsage },
          ...mirrored?.toolCalls === undefined ? {} : { toolCalls: mirrored.toolCalls },
        })
      })
    },
    () => { /* child.done rejects only on infra faults; nothing to mirror */ },
  )

  return Promise.resolve(subprocessRunHandle({
    // Host 0.2.1: the published run id is a fresh PER-EXECUTION identity —
    // the activation manager rejects a run id naming a live Session (the
    // mirrored child session is exactly that), and resume rounds reuse the
    // child session id. The durable child identity the family tracks rides
    // the staged intent instead (spec.childSession.id == its childSessionId).
    id: SessionId(randomUUID()),
    result,
    signal: request.signal,
    onAbort,
    requestCancel,
    teardown: disposeProcess,
  }))
}
