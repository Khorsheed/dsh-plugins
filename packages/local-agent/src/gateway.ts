/**
 * Read-only Remote channel for the local-agent family: roster, per-harness
 * auth status, and scoped session records. The web client polls these through
 * Typert Gateway instead of the slash-command channel, so UI refreshes never
 * leave `command/run`/`command/done` lifecycle nodes in the session log.
 * Sign-out and login stay on the command channel: they are user-initiated
 * actions whose visible command node is the expected feedback.
 * @module @khorsheed/dsh-local-agent/gateway
 */

import { scopeDirectoryToList } from './model-directory-scope.ts'
import { sessionWorkingDirectory } from './session-directory.ts'
import { executionAuthority } from './participant-authority.ts'
import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session'
import { TypertRemoteService, Remote } from '@deepseek-ai/dsh-typert-protocol'
import type {
  LocalAgentDelegationView,
  LocalAgentModelInfo,
  LocalAgentModelBroker,
  LocalAgentModelDirectory,
  LocalAgentModelDefaultEfforts,
  LocalAgentPromptResult,
  LocalAgentSessionRecord,
  LocalAgentStreamFrame,
  LocalAgentMemberControlState,
  LocalAgentMemberInbox,
  LocalAgentMemberConfiguration,
  LocalAgentControlReceipt,
  LocalAgentMemberFeedRequest,
  LocalAgentMemberFeedEvent,
  LocalAgentMemberToolsReload,
  LocalAgentMemberToolsReloadOptions,
  LocalAgentMemberToolsStatus,
  LocalAgentBackgroundTasks,
  LocalAgentSubagentCalls,
} from './types.ts'
import type { CardSettings, CardSettingValue, LocalAgentMemberContext, LocalAgentRosterRow, LocalAgentStatus, LocalAgentEndpointAuthFields, LocalAgentEndpointAuthState } from './types.ts'
import { extendModelDirectory } from './model-directory.ts'
import { readModelDefaultEfforts, writeModelDefaultEffort } from './model-list.ts'
import { mergeMemberFeeds } from './member-feed.ts'

/**
 * Remote-only projection of the local-agent registry, exposed to the browser
 * through Typert Gateway under the `localAgentGateway` service key.
 */

/**
 * Fold a model surface's `lastObserved` into its pick list: a member (or
 * harness) whose only named model is what it was observed running still gets
 * a one-item menu instead of an empty one. The observation appends LAST —
 * the broker's own choices keep their ranking — and an already-listed value
 * leaves the list untouched (choices arrive deduped from the broker).
 */
function withObservedChoice(info: LocalAgentModelInfo): LocalAgentModelInfo {
  const observed = info.lastObserved
  if (observed === undefined) return info
  return {
    ...info,
    choices: info.choices.includes(observed) ? info.choices : [...info.choices, observed],
    ...info.directory === undefined ? {} : { directory: extendModelDirectory(info.directory, [], [observed]) },
  }
}

export default class LocalAgentGateway extends TypertRemoteService {
  static inject = ['localAgent', 'sessions']

  constructor(ctx: Context) {
    super(ctx, 'localAgentGateway')
  }

  /**
   * Follow one member's transient output with a complete reconnect baseline.
   * @param childSessionId - mirrored session identity.
   * @param signal - Remote-owned cancellation, including browser disconnects.
   * @returns bounded incremental updates; final content remains in session history.
   */
  @Remote({ mode: 'stream', resources: { session: (childSessionId: string) => SessionId(childSessionId) } })
  followMemberOutput(childSessionId: string, signal: AbortSignal): AsyncIterable<LocalAgentStreamFrame> {
    return this.ctx.localAgent.liveStreams.follow(childSessionId, signal)
  }

  /** Shared browser stream: adding visible members does not consume more HTTP connections. */
  @Remote({ mode: 'stream', resources: { session: (requests: readonly LocalAgentMemberFeedRequest[]) => requests.map(request => SessionId(request.memberId)) } })
  followMembers(requests: readonly LocalAgentMemberFeedRequest[], signal: AbortSignal): AsyncIterable<LocalAgentMemberFeedEvent> {
    return mergeMemberFeeds(requests, (request, signal) => this.memberFeed(request, signal), signal)
  }

  private async *memberFeed(request: LocalAgentMemberFeedRequest, signal: AbortSignal): AsyncIterable<LocalAgentMemberFeedEvent> {
    const memberId = request.memberId
    switch (request.channel) {
      case 'output':
        for await (const value of this.followMemberOutput(memberId, signal)) yield { memberId, channel: 'output', value }
        break
      case 'configuration':
        for await (const value of this.followMemberConfiguration(memberId, signal)) yield { memberId, channel: 'configuration', value }
        break
      case 'directory':
        for await (const value of this.followMemberDirectory(memberId, signal)) yield { memberId, channel: 'directory', value }
        break
    }
  }

  /** The same provider directory and configured shortlist the invitation picker displays. */
  async inviteDirectory(name: string): Promise<LocalAgentModelDirectory | undefined> {
    const directory = await this.modelDirectory(name, undefined, false)
    if (!directory) return undefined
    return scopeDirectoryToList(directory, await this.modelList(name))
  }

  private directoryBroker(name: string, childSessionId: string | undefined): LocalAgentModelBroker | undefined {
    const harness = this.ctx.localAgent.get(name)
    if (childSessionId !== undefined) {
      const record = this.ctx.localAgent.getDelegation(childSessionId)
      if (record === undefined || record.provider !== harness?.delegationProvider) return undefined
    }
    return harness?.modelBroker
  }

  /**
   * Read or explicitly refresh native model discovery, without changing a member.
   * @param name - owning harness.
   * @param childSessionId - member context, or undefined for the harness default.
   * @param refresh - bypass the discovery TTL.
   * @returns source-labelled discovery state, or null for an unavailable broker.
   */
  @Remote({ name: 'modelDirectory', resources: { session: (_name: string, childSessionId: string | undefined) => childSessionId === undefined ? undefined : SessionId(childSessionId) } })
  async modelDirectory(name: string, childSessionId: string | undefined, refresh: boolean): Promise<LocalAgentModelDirectory | null> {
    const broker = this.directoryBroker(name, childSessionId)
    return await broker?.modelDirectory?.(childSessionId, refresh) ?? null
  }

  /**
   * Keep a currently open model picker synchronized with discovery completion.
   * @param name - owning harness.
   * @param childSessionId - member context, or undefined for the harness default.
   * @param signal - Remote-owned cancellation.
   * @returns directory baselines and subsequent snapshots.
   */
  @Remote({ mode: 'stream', resources: { session: (_name: string, childSessionId: string | undefined) => childSessionId === undefined ? undefined : SessionId(childSessionId) } })
  async *followModelDirectory(name: string, childSessionId: string | undefined, signal: AbortSignal): AsyncIterable<LocalAgentModelDirectory> {
    const broker = this.directoryBroker(name, childSessionId)
    if (broker?.followModelDirectory !== undefined) yield* broker.followModelDirectory(childSessionId, signal)
    else {
      const directory = await broker?.modelDirectory?.(childSessionId)
      if (directory !== undefined && !signal.aborted) yield directory
    }
  }

  /** Resolve directory ownership from the recorded member, never a UI provider guess. */
  @Remote({ name: 'memberDirectory', resources: { session: (childSessionId: string) => SessionId(childSessionId) } })
  async memberDirectory(childSessionId: string, refresh: boolean): Promise<LocalAgentModelDirectory | null> {
    const record = this.ctx.localAgent.getDelegation(childSessionId) ?? this.ctx.localAgent.memberBinding?.(childSessionId)
    const broker = record === undefined ? undefined : this.ctx.localAgent.harnessForProvider(record.provider)?.modelBroker
    return await broker?.modelDirectory?.(childSessionId, refresh) ?? null
  }

  @Remote({ mode: 'stream', resources: { session: (childSessionId: string) => SessionId(childSessionId) } })
  async *followMemberDirectory(childSessionId: string, signal: AbortSignal): AsyncIterable<LocalAgentModelDirectory> {
    const record = this.ctx.localAgent.getDelegation(childSessionId) ?? this.ctx.localAgent.memberBinding?.(childSessionId)
    const broker = record === undefined ? undefined : this.ctx.localAgent.harnessForProvider(record.provider)?.modelBroker
    if (broker?.followModelDirectory !== undefined) yield* broker.followModelDirectory(childSessionId, signal)
    else {
      const directory = await broker?.modelDirectory?.(childSessionId)
      if (directory !== undefined && !signal.aborted) yield directory
    }
  }

  /**
   * Registered harnesses in registration order.
   * @returns the roster rows.
   */
  @Remote('roster')
  roster(): readonly LocalAgentRosterRow[] {
    return this.ctx.localAgent.roster()
  }

  /**
   * The child session ids with an in-flight delegation run (the
   * active-delegation registry's key set). Surfaces that render one-shot
   * subagent rows poll this to mark a row as actually running — the official
   * session summary's `running` flag is agent-based and stays false for
   * external CLI one-shots, which have no live agent — and to offer the
   * stop verb that dispatches `/local-agent stop <childSessionId>`.
   * @returns the in-flight child session ids.
   */
  @Remote('activeDelegations')
  activeDelegations(): readonly string[] {
    return this.ctx.localAgent.activeDelegations()
  }

  /**
   * A member's context occupancy (the ring and the compaction reminder read
   * it) and whether it is running or compacting.
   * @param childSessionId - the member's dsh child session.
   * @returns the occupancy, or null when the session is not a family member.
   */
  @Remote({ name: 'memberContext', resources: { session: (childSessionId: string) => SessionId(childSessionId) } })
  async memberContext(childSessionId: string): Promise<LocalAgentMemberContext | null> {
    return (await this.ctx.localAgent.memberContext(childSessionId)) ?? null
  }

  /**
   * One harness's auth status, in the default scope or in a named one.
   * @param name - the harness name.
   * @param scope - the named scope to report on; absent means the default
   *   scope, so a client written before scopes existed gets exactly the
   *   snapshot it always got.
   * @returns the status snapshot.
   */
  @Remote('status')
  status(name: string, scope?: string): Promise<LocalAgentStatus> {
    return this.ctx.localAgent.statusOf(name, scope)
  }

  /**
   * One harness's scoped session records, optionally narrowed to the sessions
   * whose working directory is a given dsh session's cwd — the delegations a
   * session's workspace actually produced, so one project's kimi sessions do
   * not surface in another project's session.
   * @param name - the harness name.
   * @param sessionId - optional dsh session whose cwd filters the records.
   * @returns the matching session records.
   */
  @Remote('sessions')
  async sessions(name: string, sessionId?: string): Promise<readonly LocalAgentSessionRecord[]> {
    const records = await this.ctx.localAgent.sessionsOf(name)
    if (sessionId === undefined) return records
    const session = this.ctx.get('sessions')?.get(SessionId(sessionId))
    const cwd = session === undefined ? undefined : sessionWorkingDirectory(this.ctx, session)
    if (cwd === undefined) return records
    return records.filter(record => record.workDir === cwd)
  }

  /**
   * The member channel's membership check: the delegation view for one dsh
   * child session, or null when the family never delegated it. The composer
   * chain elects on the session snapshot alone (one-shot subagent), then
   * confirms membership through this Remote — a null answer renders the same
   * read-only panel the official composer shows, never a writable box.
   * The CLI-session resume handle (`cliSessionId`) deliberately stays off the
   * wire: the resume facade resolves it host-side from the record.
   * @param childSessionId - the dsh child session id being viewed.
   * @returns the delegation view, or null for a non-member session.
   */
  @Remote({ name: 'memberOf', resources: { session: (childSessionId: string) => SessionId(childSessionId) } })
  memberOf(childSessionId: string): LocalAgentDelegationView | null {
    const registry = this.ctx.localAgent
    const record = registry.getDelegation(childSessionId)
    if (record === undefined) return null
    const harness = registry.harnessForProvider(record.provider)
    return {
      childSessionId: record.childSessionId,
      provider: record.provider,
      parentSessionId: record.parentSessionId,
      ...harness === undefined ? {} : { harnessDisplayName: harness.displayName },
    }
  }

  /**
   * The model surface of one harness without a member — the settings card's
   * "what would a round run with" read. Null when the harness is unknown or
   * exposes no model broker: the card then keeps its free-text field exactly
   * as before brokers existed. The core fills `lastObserved` from the
   * delegation records (the harness's own provider) when the broker's answer
   * carries none — display context for the cli-builtin layer, never a layer —
   * and appends it to `choices` when no broker choice lists it, so the card's
   * menu offers what last ran instead of staying empty.
   * @param name - the harness name.
   * @returns the layer-by-layer surface, or null.
   */
  @Remote('harnessModel')
  async harnessModel(name: string): Promise<LocalAgentModelInfo | null> {
    const harness = this.ctx.localAgent.get(name)
    if (harness?.modelBroker === undefined) return null
    const info = await harness.modelBroker.modelInfo()
    // A harness without a delegation provider has no records to observe from.
    const observed = harness.delegationProvider === undefined
      ? undefined
      : this.ctx.localAgent.latestObservedModel(harness.delegationProvider)
    return withObservedChoice(info.lastObserved !== undefined || observed === undefined
      ? info
      : { ...info, lastObserved: observed })
  }

  /**
   * Verify one harness's saved endpoint from the host — the settings card's
   * verify button. The answer is the harness's human-readable verdict text.
   * Session-less by design: the commands channel needs a main agent session,
   * which a settings card may not have. Null when the harness is unknown or
   * declares no probe (the card then hides the button — declare-and-degrade).
   * @param name - the harness name.
   * @returns the verdict text, or null.
   */
  @Remote('checkEndpoint')
  async checkEndpoint(name: string): Promise<string | null> {
    const harness = this.ctx.localAgent.get(name)
    if (typeof harness?.checkEndpoint !== 'function') return null
    return harness.checkEndpoint(this.ctx.localAgent.homeDir(name))
  }

  /**
   * The settings card's read of one harness's resolved endpoint state —
   * baseUrl verbatim, credentials as presence booleans (secrets never cross).
   * Session-less like the rest of the gateway. Null when the harness is
   * unknown or declares no endpoint face (the card then hides the form).
   * @param name - the harness name.
   * @returns the resolved per-field state, or null.
   */
  @Remote('endpointAuth')
  async endpointAuth(name: string): Promise<LocalAgentEndpointAuthState | null> {
    const harness = this.ctx.localAgent.get(name)
    if (harness?.endpointAuth === undefined) return null
    return harness.endpointAuth.read(this.ctx.localAgent.homeDir(name))
  }

  /**
   * Apply one endpoint-credential edit into the harness's own credential
   * store (a string sets, null clears, absent leaves), answering the
   * post-write resolved state so the card can flip immediately. The write
   * deliberately bypasses the volatile row-config channel — a credential
   * never lands in the profile patch document. Null when the harness is
   * unknown or declares no endpoint face.
   * @param name - the harness name.
   * @param fields - the field edits.
   * @returns the post-write resolved state, or null.
   */
  @Remote('configureEndpoint')
  async configureEndpoint(name: string, fields: LocalAgentEndpointAuthFields): Promise<LocalAgentEndpointAuthState | null> {
    const harness = this.ctx.localAgent.get(name)
    if (harness?.endpointAuth === undefined) return null
    await harness.endpointAuth.write(this.ctx.localAgent.homeDir(name), fields)
    return harness.endpointAuth.read(this.ctx.localAgent.homeDir(name))
  }

  /**
   * The settings card's read of one harness's curated model list — ordered
   * identifiers, first is the default. Null when the harness is unknown or
   * declares no list face (the card then hides the editor).
   * @param name - the harness name.
   * @returns the ordered list, or null.
   */
  /**
   * One harness's settings-card overrides (the card merges them over the row
   * config it reads from the host form). See card-settings.ts.
   * @param name - the harness name.
   * @returns the stored values.
   */
  @Remote('cardSettings')
  cardSettings(name: string): CardSettings {
    return this.ctx.localAgent.cardSettings(name)
  }

  /**
   * Write one harness's settings-card overrides; `null` removes a field.
   * @param name - the harness name.
   * @param patch - field → value, or null.
   * @returns the stored values after the write.
   */
  @Remote('setCardSettings')
  setCardSettings(name: string, patch: { readonly [field: string]: CardSettingValue | null }): CardSettings {
    return this.ctx.localAgent.setCardSettings(name, patch)
  }

  @Remote('modelList')
  async modelList(name: string): Promise<readonly string[] | null> {
    const harness = this.ctx.localAgent.get(name)
    if (harness?.modelList === undefined) return null
    return harness.modelList.read(this.ctx.localAgent.homeDir(name))
  }

  /**
   * Replace one harness's curated model list wholesale (reorders, removals
   * and additions all ride the same write), answering the list as persisted.
   * Null when the harness is unknown or declares no list face.
   * @param name - the harness name.
   * @param models - the new ordered list.
   * @returns the persisted list, or null.
   */
  @Remote('configureModelList')
  async configureModelList(name: string, models: readonly string[]): Promise<readonly string[] | null> {
    const harness = this.ctx.localAgent.get(name)
    if (harness?.modelList === undefined) return null
    return harness.modelList.write(this.ctx.localAgent.homeDir(name), models)
  }

  @Remote('modelDefaultEfforts')
  async modelDefaultEfforts(name: string): Promise<LocalAgentModelDefaultEfforts | null> {
    const harness = this.ctx.localAgent.get(name)
    if (harness?.modelList === undefined) return null
    return readModelDefaultEfforts(this.ctx.localAgent.homeDir(name))
  }

  @Remote('configureModelDefaultEffort')
  async configureModelDefaultEffort(name: string, model: string, effort?: string): Promise<LocalAgentModelDefaultEfforts | null> {
    const harness = this.ctx.localAgent.get(name)
    if (harness?.modelList === undefined) return null
    const normalized = effort?.trim() || undefined
    if (normalized !== undefined) {
      const directory = await harness.modelBroker?.modelDirectory?.(undefined, false)
      const entry = directory?.entries.find(candidate => candidate.value === model || candidate.resolvedModel === model)
      if (!entry?.reasoning?.options.some(option => option.value === normalized)) {
        throw new Error(`The model directory does not advertise effort "${normalized}" for ${model}`)
      }
    }
    return writeModelDefaultEffort(this.ctx.localAgent.homeDir(name), model, normalized)
  }

  /**
   * The model surface of one member — the composer's picker read. The
   * delegation record's requested model rides in from the core so the broker
   * can rank it between the override and the settings layer; the record's
   * OBSERVED model fills `lastObserved` when the broker's answer carries none
   * (a broker that names one itself always wins — spread order: the broker's
   * answer first, the core's fill only over an absent field) and joins
   * `choices` as the last entry when no broker choice lists it, so a member
   * that ran once has a one-item pick list instead of an empty menu. Null for a
   * non-member session or a brokerless harness.
   * @param childSessionId - the dsh child session id of the member.
   * @returns the layer-by-layer surface, or null.
   */
  /**
   * What a member's current process holds of its mode tools (the room's edit
   * dialog, 模式工具). Null for a member without a mode, an unknown member,
   * or a core without a member channel.
   * @param childSessionId - the dsh child session id of the member.
   * @returns the status, or null.
   */
  @Remote({ name: 'memberTools', resources: { session: (childSessionId: string) => SessionId(childSessionId) } })
  async memberTools(childSessionId: string): Promise<LocalAgentMemberToolsStatus | null> {
    const registry = this.ctx.localAgent
    return typeof registry.memberToolsStatus === 'function' ? await registry.memberToolsStatus(childSessionId) : null
  }

  /**
   * A member's CLI background tasks (the room's 后台 tray and member line),
   * read from the CLI's own task state. Null for an unknown member or a
   * core without the read; `supported: false` for a harness (or way of
   * running) without background tasks — show nothing, not "0".
   * @param childSessionId - the dsh child session id of the member.
   * @returns the tasks, or null.
   */
  @Remote({ name: 'memberBackgroundTasks', resources: { session: (childSessionId: string) => SessionId(childSessionId) } })
  async memberBackgroundTasks(childSessionId: string): Promise<LocalAgentBackgroundTasks | null> {
    const registry = this.ctx.localAgent
    return typeof registry.memberBackgroundTasks === 'function' ? await registry.memberBackgroundTasks(childSessionId) : null
  }

  /**
   * A member's CLI subagent calls (the member session's subagent cards),
   * read back from its grandchild sessions. Null for an unknown member or a
   * core without the read.
   * @param childSessionId - the dsh child session id of the member.
   * @returns the calls, or null.
   */
  @Remote({ name: 'memberSubagentCalls', resources: { session: (childSessionId: string) => SessionId(childSessionId) } })
  async memberSubagentCalls(childSessionId: string): Promise<LocalAgentSubagentCalls | null> {
    const registry = this.ctx.localAgent
    return typeof registry.memberSubagentCalls === 'function' ? await registry.memberSubagentCalls(childSessionId) : null
  }

  /**
   * Reload a member's mode tools: replace its resident process with one that
   * resumes the same CLI session, now when idle, right after its round when
   * running (no round is interrupted, no model is called).
   * A member running CLI background tasks is refused (`background-tasks`)
   * until the caller confirms with `confirmBackgroundTasks: true`.
   * @param childSessionId - the dsh child session id of the member.
   * @param options - the user's confirmation, when given.
   * @returns when it happens, or why it cannot.
   */
  @Remote({ name: 'reloadMemberTools', resources: { session: (childSessionId: string) => SessionId(childSessionId) } })
  async reloadMemberTools(childSessionId: string, options?: LocalAgentMemberToolsReloadOptions): Promise<LocalAgentMemberToolsReload> {
    const registry = this.ctx.localAgent
    return typeof registry.reloadMemberTools === 'function' ? registry.reloadMemberTools(childSessionId, options) : { ok: false, reason: 'unsupported' }
  }

  @Remote({ name: 'memberModel', resources: { session: (childSessionId: string) => SessionId(childSessionId) } })
  async memberModel(childSessionId: string): Promise<LocalAgentModelInfo | null> {
    const registry = this.ctx.localAgent
    const observed = registry.getDelegation(childSessionId)
    const record = observed ?? registry.memberBinding?.(childSessionId)
    if (record === undefined) return null
    const broker = registry.harnessForProvider(record.provider)?.modelBroker
    if (broker === undefined) return null
    let info = await broker.modelInfo(childSessionId, record.model)
    if (broker.configurationAdapter !== undefined) {
      const configuration = registry.memberConfiguration(childSessionId)
      info = { ...info, configuration, switchable: configuration.lockedReason === undefined }
      delete info.reason
      if (configuration.lockedReason !== undefined) info.reason = configuration.lockedReason
      if (configuration.current.resolved.model !== undefined) info.effective = configuration.current.resolved.model
    }
    return withObservedChoice(info.lastObserved !== undefined || observed?.observedModel === undefined
      ? info
      : { ...info, lastObserved: observed?.observedModel })
  }

  /**
   * Switch a member's session-level model (the composer's picker write). The
   * override outranks the delegation's recorded model and the settings
   * layer; with the live driver on it retires the member's resident runtime
   * so the NEXT round respawns onto the new model — the CLI session itself
   * (its rollout) carries over. Failures arrive structured, never raw.
   * @param childSessionId - the dsh child session id of the member.
   * @param model - the model identifier, or undefined to clear the override
   *   (the member then follows the settings layer again).
   * @returns `{ ok: true }` once applied, or a structured error.
   */
  @Remote({ name: 'setMemberModel', resources: { session: (childSessionId: string) => SessionId(childSessionId) } })
  async setMemberModel(childSessionId: string, model?: string): Promise<LocalAgentPromptResult> {
    const registry = this.ctx.localAgent
    const record = registry.getDelegation(childSessionId)
    if (record === undefined) {
      return { ok: false, error: `localAgent: no delegation recorded for child session ${childSessionId}` }
    }
    const broker = registry.harnessForProvider(record.provider)?.modelBroker
    if (broker === undefined) {
      return { ok: false, error: `localAgent: ${record.provider} exposes no model broker` }
    }
    try {
      if (broker.configurationAdapter === undefined) await broker.setMemberModel(childSessionId, model)
      else await registry.setMemberModel(childSessionId, model)
    } catch (error: unknown) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
    return { ok: true }
  }

  @Remote({ name: 'memberConfiguration', resources: { session: (childSessionId: string) => SessionId(childSessionId) } })
  async memberConfiguration(childSessionId: string): Promise<LocalAgentMemberControlState> {
    return this.ctx.localAgent.memberConfiguration(childSessionId)
  }

  @Remote({ name: 'selectMemberConfiguration', resources: { session: (childSessionId: string) => SessionId(childSessionId) } })
  async selectMemberConfiguration(childSessionId: string, requestId: string, expectedRevision: number, selection: LocalAgentMemberConfiguration): Promise<LocalAgentControlReceipt> {
    return this.ctx.localAgent.selectMemberConfiguration(childSessionId, requestId, expectedRevision, selection)
  }

  @Remote({ name: 'cancelMemberConfiguration', resources: { session: (childSessionId: string) => SessionId(childSessionId) } })
  async cancelMemberConfiguration(childSessionId: string, requestId: string, expectedRevision: number): Promise<LocalAgentControlReceipt> {
    return this.ctx.localAgent.cancelMemberConfiguration(childSessionId, requestId, expectedRevision)
  }

  @Remote({ name: 'retryMemberConfiguration', resources: { session: (childSessionId: string) => SessionId(childSessionId) } })
  async retryMemberConfiguration(childSessionId: string, expectedRevision: number): Promise<void> {
    await this.ctx.localAgent.retryMemberConfiguration(childSessionId, expectedRevision)
  }

  @Remote({ mode: 'stream', resources: { session: (childSessionId: string) => SessionId(childSessionId) } })
  followMemberConfiguration(childSessionId: string, signal: AbortSignal): AsyncIterable<LocalAgentMemberControlState> {
    return this.ctx.localAgent.followMemberConfiguration(childSessionId, signal)
  }

  /**
   * Send one human-authored follow-up to a family member: continue the
   * member's SAME CLI session inside the SAME dsh child session. The child
   * session id is the membership proof — the user opened the real child
   * session, and the recorded delegation is the authorization source — so
   * there is no model-forged handle surface; the resume handle never enters
   * the prompt text. The prompt goes through the member inbox and its shared
   * {@link LocalAgentRegistry.run} execution path: ownership check, resume
   * lock, reattach, and run tracking all apply.
   * @param childSessionId - the dsh child session id of the member.
   * @param text - the human's follow-up message.
   * @returns `{ ok: true }` once the run started, or a structured error
   *   (unknown member, parent not live, resume in flight) for the composer to
   *   render inline — raw exceptions never cross the wire.
   */
  @Remote({ name: 'promptMember', resources: { session: (childSessionId: string) => SessionId(childSessionId) } })
  async promptMember(childSessionId: string, text: string, requestId?: string): Promise<LocalAgentPromptResult> {
    try {
      const parentSessionId = this.ctx.localAgent.memberParentSession(childSessionId)
      await this.ctx.localAgent.ensureParentLive(parentSessionId)
      return { ok: true, requestId: this.ctx.localAgent.enqueueMemberInput(childSessionId, text, requestId ?? randomUUID(), executionAuthority(this.ctx.invocation, childSessionId, 'localAgentGateway/promptMember', { childSessionId, text, ...requestId === undefined ? {} : { requestId } })) }
    } catch (error) { return { ok: false, error: String(error) } }
  }

  @Remote({ name: 'memberInbox', resources: { session: (childSessionId: string) => SessionId(childSessionId) } })
  memberInbox(childSessionId: string): LocalAgentMemberInbox { return this.ctx.localAgent.readMemberInbox(childSessionId) }

  @Remote({ name: 'controlMemberInbox', resources: { session: (childSessionId: string) => SessionId(childSessionId) } })
  async controlMemberInbox(childSessionId: string, action: 'pause' | 'resume' | 'cancel', requestId?: string): Promise<LocalAgentPromptResult> {
    try {
      if (action === 'resume') await this.ctx.localAgent.ensureParentLive(this.ctx.localAgent.memberParentSession(childSessionId))
      this.ctx.localAgent.readMemberInbox(childSessionId)
      const inbox = this.ctx.localAgent.memberInbox
      if (action === 'pause') inbox.pause(childSessionId)
      else if (action === 'resume') this.ctx.localAgent.resumeMemberInbox(childSessionId)
      else if (action === 'cancel' && requestId !== undefined) inbox.cancel(childSessionId, requestId)
      else throw new Error('Invalid member inbox control')
      return { ok: true }
    } catch (error) { return { ok: false, error: String(error) } }
  }

  /**
   * Interrupt a member's in-flight run (the composer's Stop).
   * @param childSessionId - the dsh child session id of the member.
   * @returns whether an in-flight run was found and signalled.
   */
  @Remote({ name: 'stopMember', resources: { session: (childSessionId: string) => SessionId(childSessionId) } })
  stopMember(childSessionId: string): boolean {
    return this.ctx.localAgent.cancel(childSessionId)
  }
}
