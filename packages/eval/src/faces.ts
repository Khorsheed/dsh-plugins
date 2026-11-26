/**
 * Structural faces of the three upstream services the run loop drives
 * (`ctx.datasets`, `ctx.mission`, `ctx.localAgent`). Deliberately structural
 * and minimal: eval imports NOTHING from sibling @khorsheed packages — the
 * faces describe only what the orchestrator calls, resolved at run time with
 * `ctx.get` (degrade-don't-explode: a missing service is a refusal that names
 * it, never a boot failure).
 *
 * The delegation options carry T11's `cwd` (the per-cell working directory)
 * and `onProgress` (the settled read-back). Against a facade that predates
 * the option the cwd field is ignored and the child inherits the parent
 * session's cwd — the run loop detects that by the stage files' absence and
 * fails the cell honestly (submission-rejected), never silently
 * mis-attributes output. `delegationOf` is optional on the face: a facade
 * predating T11 leaves the observed model null.
 *
 * {@link ScopedHomeEvidenceFace} is the one face here that is NOT a host
 * service: it is injected at construction by whoever mounts this service, and
 * it carries the execution target's scoped-home evidence as plain data.
 * @module @khorsheed/dsh-eval
 */
import type { HomeHash } from './contract/hash.ts'
import type { PresetTreeHash } from './preset-snapshot.ts'

/**
 * The scope every datasets call carries. The run loop reads the player-facing
 * `visible` layer with the bare scope (the service's modelFacing floor is
 * exactly right there); the JUDGE path names its one sensitive layer
 * EXPLICITLY (`layers: ['grading']` / `['verify']`) — the narrowest thing that
 * reaches an answer key, and narrower than the operator bypass the
 * architecture table allows.
 */
export interface DatasetsScope {
  repo: string
  /** Explicit layer whitelist; absent means the service's modelFacing floor. */
  layers?: readonly string[]
}

/** The datasets verbs the run loop uses (all explicit-layer reads). */
export interface DatasetsFace {
  snapshot(scope: DatasetsScope, datasetId: string, commit?: string): Promise<{
    repoPath: string
    commit: string
    datasetId: string
  }>
  worktreePath(scope: DatasetsScope, datasetId: string, options?: {
    commit?: string
    layers?: readonly string[]
  }): Promise<{ path: string; commit: string; layers: string[]; reused: boolean }>
  show(scope: DatasetsScope, datasetId: string, itemId?: string, commit?: string): Promise<{
    items: Array<{
      id: string
      layers: Record<string, string[]>
      /**
       * The item's parsed `item.json`. OPTIONAL on the face: only the design
       * page's 用哪些题 table reads it (the title, the stage count), and a
       * facade that does not report it leaves those cells blank.
       */
      metadata?: Record<string, unknown>
    }>
    /**
     * Dataset-level (shared) layer content, layer name → layer-relative paths.
     * OPTIONAL on the face: a facade predating it simply materializes no
     * shared verify layer, and the item's own probes still run — degrade,
     * don't explode.
     */
    datasetLayers?: Record<string, string[]>
    /**
     * The dataset descriptor, verbatim. The judging side reads ONE thing out
     * of it: the `register` entries, which say which of an item's layer files
     * are re-homed (their display path is item-relative) and which follow the
     * convention (their display path is relative to `items/<id>/<layer>/`).
     * Without it the judging directory cannot reproduce the repository's real
     * relative layout, and a probe's `../../../..` to the dataset-level
     * library lands one level off. OPTIONAL on the face: a facade that does
     * not report it degrades to the convention layout, which is what every
     * caller got before.
     */
    descriptor?: Record<string, unknown>
  }>
  read(scope: DatasetsScope, query: {
    dataset: string
    item?: string
    layer: string
    path: string
    commit?: string
  }): Promise<{ content: string; commit: string }>
  /**
   * A set-root file outside every layer (`schemas/stage1.json`). OPTIONAL on
   * the face: only the design page's item drawer reads it (T84), and without
   * it that tab lists the stage prompts alone.
   */
  readPassthrough?(scope: DatasetsScope, datasetId: string, path: string, commit?: string): Promise<{ content: string; commit: string }>
}

/**
 * The capability catalog's read face — OPTIONAL, and only ever read for
 * provenance.
 *
 * The orchestrating instance has a capability face of its own (its planning
 * agent's tools and skills), and it is not a factor: the orchestrator does
 * not answer the dataset's questions, the players do. But it decides what the
 * apparatus could do while the run happened, so a bundle that cannot say what
 * the orchestrator was leaves a reader unable to reproduce the run's
 * conditions. It is recorded in `run.meta.orchestrator.capabilities` and
 * never compared.
 *
 * Structural, like every other face here: eval imports nothing from
 * `@khorsheed/dsh-capability-catalog`, and a composition without the catalog
 * simply records no capability line.
 */
export interface CapabilityCatalogFace {
  /**
   * The capability face of one preset, with its hash. `presetId` omitted
   * reads the deployment default — which is what the orchestrating instance
   * runs on. A named preset the roster cannot resolve REJECTS rather than
   * degrading to the global layer: a fingerprint that falls back is a false
   * one, not a weaker one.
   */
  snapshotFor(presetId?: string, workdir?: string): Promise<CapabilitySnapshotFace>
  /**
   * The digest of a snapshot the caller already holds. OPTIONAL, and the
   * fallback rather than the first choice: `snapshotFor` stamps `sha`
   * itself, so this is only reached against a catalog whose snapshot verb
   * predates the stamp. It is a module function on the catalog package and
   * may well be absent from the mounted service — probe, then degrade.
   */
  hashOf?(snapshot: CapabilitySnapshotFace): string
}

/** A capability snapshot as eval reads it — rows counted, never interpreted. */
export interface CapabilitySnapshotFace {
  /** The capability hash, stamped by the fingerprint verb. */
  sha?: string
  /** The preset the face was taken under; absent when the scope resolved to none. */
  preset?: string
  skills: readonly unknown[]
  tools: readonly unknown[]
}

/** One file of a mission submission. */
export interface MissionSubmitFile {
  path: string
  content: string
}

/** The mission verbs the run loop uses (the run's ledger). */
export interface MissionFace {
  /**
   * One attempt's run-data directory, as mission lays it out — the loop writes
   * the materialization record, the populate manifest and the archive there.
   * Asked of mission (T89) rather than rebuilt from mission's data root.
   */
  attemptDataDir(runId: string, missionId: string, attempt: number): string
  runCreate(options: {
    templatePath?: string
    template?: unknown
    runId?: string
    meta?: Record<string, unknown>
    originSession?: string
    by?: string
    now?: number
  }): Promise<{ run: { id: string }; existed: boolean; lint: { errors: string[]; warnings: string[] } }>
  transition(missionId: string, to: string, options?: { runId?: string; by?: string; note?: string }): Promise<{ changed: boolean }>
  submit(missionId: string, options: {
    runId?: string
    by?: string
    to?: string
    json?: unknown
    files?: MissionSubmitFile[]
    checkpoint?: string
  }): Promise<{ written: string[]; artifacts: number; checkpoint: string }>
  annotate(missionId: string, ns: string, payload: unknown, options?: { runId?: string; by?: string }): Promise<{ added: boolean }>
  /** Run-level annotation (mission T89); optional — see {@link MissionAnnotateFace.annotateRun}. */
  annotateRun?(runId: string, ns: string, payload: unknown, options?: { by?: string }): Promise<{ added: boolean }>
  retry(missionId: string, options: { runId?: string; reason: string; category: string; by?: string }): Promise<{ attempt: number }>
  /**
   * Write the current attempt's refs. `sessions` is the delegation trail;
   * `resource` and `fingerprint` are the unit's, written by the orchestrator
   * right after `acquire` so the «环境一致» invariant has something to check
   * (pilot A left it blank and the invariant read `unverifiable` forever).
   */
  setRefs(missionId: string, refs: { sessions?: string[]; resource?: string; fingerprint?: string }, options?: { runId?: string; by?: string }): Promise<void>
  addArtifact(missionId: string, artifact: { path: string; kind: string }, options?: { runId?: string; by?: string }): Promise<{ added: boolean }>
  /** One mission's record as far as the loop needs it (current attempt state). */
  get(missionId: string, runId?: string): {
    mission: {
      currentAttempt: number
      attempts: Array<{ attempt: number; state: string }>
    }
  }
  exportRun(request: {
    runId: string
    outDir: string
    layers?: Array<{ name: string; guarded: boolean }>
    snapshotDir?: string
    snapshot?: { repo: string; commit: string; dataset?: string }
    now?: number
  }): { bundleDir: string; files: number }
}

/**
 * The terminal result of one delegation run (structural SubagentResult).
 * `usage` and `observedModel` are OPTIONAL supersets of today's result: a
 * facade that does not carry them leaves the judge's cost record null rather
 * than inventing one (the player path's read-back is T8b's).
 */
export interface DelegationResult {
  stopReason: string
  diagnostic?: string
  output?: unknown
  /** Normalized token usage, when the facade reports it. */
  usage?: unknown
  /** The model that actually served, when the facade reads it back. */
  observedModel?: string | null
  observedEffort?: string | null
}

/** One started delegation run (structural SubagentRun). */
export interface DelegationRun {
  /** The dsh child session id — the resume handle and the cancel key. */
  id: string
  result: Promise<DelegationResult>
}

/** Token usage as the settled event carries it (structural TokenUsage). */
export interface DelegationUsage {
  inputTokens: number
  outputTokens: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  reasoningTokens?: number
}

/**
 * One settled round's tool-call accounting as the facade reports it. `count`
 * is the only cross-harness comparable: `byName` keys are each CLI's own tool
 * vocabulary, recorded verbatim and never normalized (see the family's
 * `LocalAgentToolCalls`).
 */
export interface DelegationToolCalls {
  count: number
  byName?: Record<string, number>
}

/**
 * One progress event as the facade emits it. Only the `settled` kind carries
 * the read-back; every other kind (heartbeat / mirror / delta) is ignored
 * here, so `kind` stays open and the payload optional — a facade emitting
 * further variants stays assignable to this callback rather than failing to
 * type-check at the seam.
 */
export interface DelegationProgress {
  kind: string
  observedEffort?: string
  /** `settled` only: the model the provider observed for this round (T11). */
  observedModel?: string
  /** `settled` only: the CLI build the round actually ran, when read back. */
  cliVersion?: string
  /** `settled` only: the round's token usage, when the harness reported one. */
  usage?: DelegationUsage
  /** `settled` only: the round's tool calls, when the harness counted any. */
  toolCalls?: DelegationToolCalls
}

/**
 * A settled round's read-back (T11): the observed model and usage, either
 * optional — absence is recorded, never guessed.
 */
export interface DelegationSettled extends DelegationProgress {
  kind: 'settled'
}

/**
 * Delegation call options, including T11's `cwd` (the per-cell directory)
 * and `onProgress` (the settled read-back channel).
 */
/** Configuration admission evidence; never a substitute for native generation observation. */
export interface DelegationConfiguration {
  revision: number
  selection: { model: { mode: 'inherit' | 'default' } | { mode: 'value'; value: string }; effort: { mode: 'inherit' | 'default' } | { mode: 'value'; value: string } }
  resolved: { model?: string; effort?: string }
}

export interface EvalDelegationOptions {
  effort?: string
  configurationLock?: string
  label?: string
  signal?: AbortSignal
  cwd?: string
  onProgress?: (event: DelegationProgress) => void
  /**
   * T17's container target: run this round's CLI inside an already-acquired
   * unit (`docker exec -w <workdir> [-e NAME…] <container> <the same argv>`).
   * `cwd` is NOT passed alongside it — inside the unit the host cwd means
   * nothing, and the workdir is the workspace the unit was populated into.
   *
   * `env` must name the harness's in-container scoped-home variable
   * (`CODEX_HOME` / `CLAUDE_CONFIG_DIR` / `KIMI_CODE_HOME` / `DSH_HOME`); the
   * provider refuses the round before any process when it is missing, because
   * forwarding its host path would start the CLI in a directory the unit does
   * not have. Values travel in the docker client's own environment, never on
   * the argv.
   */
  exec?: { container: string; workdir: string; env?: Record<string, string> }
  /**
   * T30b's per-delegation model: the condition's declared model, REQUESTED
   * rather than merely compared against. `start` only — the family refuses it
   * on `resume`, where the delegation re-requests what its first round
   * recorded. Absent (a condition that declares none) leaves the harness's own
   * configuration to decide, exactly as before.
   */
  model?: string
  /**
   * T29's scoped home: run this round against the harness's NAMED scoped home
   * (`<homesRoot>/<harness>@<scope>`) instead of its default one — the
   * condition's own `scope` field, so two conditions of the same harness can
   * be two accounts. Absent means the default scoped home, which is what
   * every condition without the field asks for.
   *
   * The scope must be the same on a cell's later rounds as on its first: the
   * family anchors it in the delegation record and refuses a resume that
   * names another (continuing a CLI session under another account's
   * credentials is not a thing that can be repaired later).
   */
  scope?: string
}

/** The read-only delegation projection T11's `delegationOf` returns. */
export interface DelegationInfo {
  childSessionId: string
  provider: string
  parentSessionId: string
  cwd?: string
  observedModel?: string
  /** The named scoped home the delegation ran against; absent means the default one. */
  scope?: string
}

/**
 * How much is known about one scoped home's credential, as the family grades
 * it. `absent` and `rejected` both mean "provision has nothing usable to
 * anchor": one has no record at all, the other has one the endpoint refused.
 */
export type LocalAgentCredentialGrade = 'absent' | 'present-unverified' | 'verified' | 'rejected'

/**
 * The fairness-relevant effective settings of ONE scoped home (structurally
 * the family's `LocalAgentEffectiveSettings`). Every knob is optional because
 * absence is a real answer — "this harness has no such knob" — and provision
 * records it as such rather than substituting a default.
 *
 * Credential-free by contract: an endpoint reports its HOSTNAME only, never a
 * URL whose path could carry a tenant or project id.
 */
export interface LocalAgentEffectiveSettingsFace {
  drive: string
  /** codex: the sandbox policy every round passes to `codex exec --sandbox`. */
  sandbox?: string
  /** claude-code: the `claude -p` permission handling (`skip` / `normal`). */
  permissionMode?: string
  /** kimi: whether the scoped config's rules auto-approve tool use. */
  autoApprove?: boolean
  /** The reasoning effort in force, when the harness has one. */
  reasoningEffort?: string
  /** Whether a non-default endpoint is in force. */
  baseUrlSet: boolean
  /** The endpoint's hostname, present exactly when `baseUrlSet`. */
  baseUrlHost?: string
  /** The CLI's own version, as the CLI itself reports it. */
  cliVersion?: string
  /** The configured model a round with no model of its own would run. */
  model?: string
}

/** One scoped home's status snapshot (structurally the family's `LocalAgentStatus`). */
export interface LocalAgentScopeStatus {
  name: string
  /** Absolute scoped home of the scope this status describes. */
  homeDir: string
  /** How much is actually known about the credential. */
  credentialState: LocalAgentCredentialGrade
  /** The named scope; absent means the default one. */
  scope?: string
  /** Whether the harness declares a device-code login flow (`/<name> login`). */
  loginable?: boolean
  /** The snapshot, when the harness declares one. */
  effectiveSettings?: LocalAgentEffectiveSettingsFace
}

export interface EvalExecutionRequest {
  readonly parentSessionId: string
  readonly provider: string
  readonly member: {
    readonly childSessionId: string
    readonly create?: EvalDelegationOptions
  }
  readonly input: readonly { type: 'text'; text: string }[]
  /** Continuation only: fail before launch unless the delegation recorded this exact container target. */
  readonly requiredExec?: { container: string; workdir: string; env?: Record<string, string> }
  readonly caller?: 'api'
  readonly label?: string
  readonly signal?: AbortSignal
  readonly on?: {
    progress?(event: DelegationProgress): void
  }
}

export interface EvalExecutionHandle {
  readonly executionId: string
  readonly started: Promise<DelegationRun>
  readonly settled: Promise<unknown>
}

/** The localAgent verbs the run loop uses. */
export interface LocalAgentFace {
  supportsMemberConfiguration?(provider: string): boolean
  runConfiguration?(run: object): DelegationConfiguration | undefined
  run(request: EvalExecutionRequest): Promise<EvalExecutionHandle>
  cancel(childSessionId: string): boolean
  /** Harness lookup (name → delegationProvider); absent harness = undefined. */
  get(name: string): { delegationProvider?: string } | undefined
  /** T11 read-back: the delegation record without the resume handle; absent when unknown. */
  delegationOf?(childSessionId: string): DelegationInfo | undefined
  /**
   * The host scoped home of one harness (`<homesRoot>/<name>`) — where that
   * harness's credentials live and where its CLI writes the rollout / session
   * log the read-back parses.
   *
   * The container path mounts exactly THIS directory into the unit. It has to
   * be the same one: a round inside a unit writes its rollout to the bound
   * directory, and the read-back looks for it under `homeDir(harness)`. Point
   * the two at different places and nothing errors — the read-back simply
   * finds nothing, forever, and `model.observed` is null on every round while
   * the readiness check reports `ready, model —` and «受试对象一致» never gets
   * past ⚠️. That is the bug T20 shipped by staging a separate credential
   * tree, and pilot B paid for it before anyone saw it.
   *
   * The second parameter names a SCOPE: with it the facade returns — and
   * materializes — `<homesRoot>/<harness>@<scope>`, the sibling directory
   * that condition's rounds read their credentials from, so two conditions of
   * one harness mount two different directories.
   *
   * OPTIONAL on the face: only the container path needs it, and a facade that
   * predates it makes that path a refusal naming the method, never a silent
   * mount of the wrong directory.
   */
  homeDir?(harness: string, scope?: string): string
  /**
   * One scoped home's auth status — the credential grade `conditions
   * provision` gates on. OPTIONAL on the face: a facade predating it makes
   * provision a refusal that names the method, never a lock written against
   * a credential nobody checked.
   */
  statusOf?(harness: string, scope?: string): Promise<LocalAgentScopeStatus>
  /**
   * One scoped home's fairness-relevant effective settings — the READ side of
   * the condition hash, and what `conditions provision` checks a condition
   * against field by field. OPTIONAL for the same reason as
   * {@link LocalAgentFace.statusOf}; `undefined` (rather than absent) means
   * the harness declares no snapshot at all, and provision then records that
   * it could compare nothing.
   */
  effectiveSettings?(harness: string, scope?: string): Promise<LocalAgentEffectiveSettingsFace | undefined>
  /**
   * Provision one scope deliberately, with the per-condition inputs the
   * condition document carries, and report what the scope now holds.
   *
   * The registry materializes a scope once per host process with no options
   * and swallows failures — right for "somebody named a scope", wrong for
   * "this condition's subject must compose preset X". This verb is the
   * deliberate one: it waits, it propagates the failure, and what it returns
   * is a read-back.
   *
   * OPTIONAL on the face for the same reason as the three above: a facade
   * that predates it leaves provision reading back whatever is already in
   * the scope, which is exactly the behaviour every preset condition had
   * before the verb existed.
   */
  provisionScope?(
    harness: string,
    scope?: string,
    options?: { preset?: string },
  ): Promise<LocalAgentScopeProvisionedFace>
}

/** What {@link LocalAgentFace.provisionScope} reports back. */
export interface LocalAgentScopeProvisionedFace {
  /** The scoped home that was provisioned. */
  homeDir: string
  /** The preset the scope's composition now rosters, when it rosters one. */
  preset?: string
  /**
   * The scope's own copy of that preset, when the harness keeps one.
   * `matchesSource` is the whole claim: the copy is byte-for-byte the
   * deployment's own preset directory — which is what lets a fingerprint
   * taken against the deployment's copy describe the scope's.
   */
  presetSnapshot?: { matchesSource: boolean }
}

/* ─────────────────── the execution target's evidence face ─────────────────── */

/**
 * The scoped home's content fingerprint, as evidence: exactly what
 * `hashHome(homeDir)` answers over the directory — plus the home's identity
 * ON THE PRODUCER, carried as data (recorded in the provision report and
 * handed to the capability probe's input; a consumer never resolves it
 * against its own filesystem).
 */
export interface ScopedHomeHashEvidence extends HomeHash {
  /** The scoped home as the producer knows it — a label, not a readable path. */
  homeDir: string
  /**
   * The identity token pinning this evidence to an execution-home port's
   * plan for the same (harness, scope) — see {@link ScopedHomePlan.homeIdentity}
   * for the comparison rule. Opaque and free-form; compared, never interpreted.
   */
  homeIdentity?: string
}

/**
 * The scope's own copy of one preset, as evidence: exactly what
 * `scopeKeepsOwnPreset`, `scopePresetProblem` and
 * `hashPresetTree(scopePresetDir(homeDir, preset))` answer over the directory.
 */
export interface PresetSnapshotEvidence {
  /**
   * Whether the scope keeps its own copy of the preset at all (`false` is the
   * instance-root arrangement: the scope defers to the deployment's preset
   * root, and there is nothing to fingerprint).
   */
  keepsCopy: boolean
  /**
   * Why the copy cannot be a measured subject — `scopePresetProblem`'s refusal
   * text, verbatim. Present only when `keepsCopy` is true.
   */
  problem?: string
  /**
   * The copy's digest — `hashPresetTree`'s answer (every file, `SKILL.md`
   * included). Absent when the copy is not a plain tree of regular files,
   * which is exactly the local read's `undefined`.
   */
  snapshot?: PresetTreeHash
}

/**
 * The execution target's evidence about one scoped home — the fairness
 * fingerprints provision and the readiness gate anchor, produced WHERE the
 * rounds run rather than read from this process's directories.
 *
 * The shape is the local reads', verbatim: each verb answers exactly the data
 * its local counterpart produces (`hashHome`, `statusOf`'s credential grade,
 * `effectiveSettings`, `readScopePreset`, the scope-preset trio), as plain
 * JSON-able data — the producer runs on the execution target, the consumer
 * here, and no filesystem handle crosses. Parity with the local reads is the
 * contract: two runs' evidence must stay comparable, so a target answers the
 * same digest functions over the same deny rules, not a reinterpretation.
 *
 * Every verb is OPTIONAL structurally (degrade-don't-explode), but a mounted
 * face is the WHOLE evidence source for its scopes: a verb the face lacks is
 * missing evidence — the same not-ready/refused outcome as today's missing or
 * unreadable local data — never a fallthrough to reading a same-named local
 * directory, which on this topology is a different environment. Unmounted,
 * nothing here is consulted and the local reads behave byte-identically.
 */
export interface ScopedHomeEvidenceFace {
  /**
   * The scoped home's content fingerprint — `hashHome`'s answer plus the
   * home's producer-side identity. `undefined` (or a throw) is the local
   * "home directory does not exist" outcome: provision refuses.
   */
  homeHash?(harness: string, scope?: string): Promise<ScopedHomeHashEvidence | undefined>
  /**
   * The credential grade — the `credentialState` of `statusOf(harness, scope)`.
   * `undefined`, a throw, or a word outside the four grades is the local
   * "facade cannot answer" outcome: provision refuses — a lock is never
   * written against a credential nobody graded.
   */
  credentialGrade?(harness: string, scope?: string): Promise<LocalAgentCredentialGrade | undefined>
  /**
   * The fairness-relevant effective settings — `effectiveSettings(harness,
 * scope)`'s answer. `undefined` keeps today's exact meaning ("the harness
   * declares no snapshot": every field reads uncomparable, and provision
   * records that rather than guessing); a throw is the facade's refusal.
   */
  effectiveSettings?(harness: string, scope?: string): Promise<LocalAgentEffectiveSettingsFace | undefined>
  /**
   * The preset the scope's sub-profile rosters — `readScopePreset`'s answer.
   * `undefined` is the local "no roster read back" outcome: the capability
   * probe declines the measurement (which the readiness gate refuses later).
   */
  rosteredPreset?(harness: string, scope?: string): Promise<string | undefined>
  /**
   * The scope's own copy of one preset — the `scopeKeepsOwnPreset` /
   * `scopePresetProblem` / `hashPresetTree` trio as one answer. `undefined`
   * and every invalid shape read as the local "nothing to re-hash": the
   * locked record stands unchallenged, never a guessed digest.
   */
  presetSnapshot?(harness: string, scope: string | undefined, preset: string): Promise<PresetSnapshotEvidence | undefined>
  /**
   * The bound member's capability composition — one measurement of the
   * composition an already-bound member of this scope actually runs, as
   * {@link CapabilityCompositionEvidence} (plain data, producer-shaped).
   *
   * PRESENT, this verb replaces the management-instance measurement for the
   * scope's preset conditions at all three consumption points (provision's
   * capability admission, validation/display's lock record, the readiness
   * gate's freshness): the home's roster read and the management catalog are
   * never consulted for them. ABSENT, the local path applies byte-identically
   * (roster read-back + the instance's catalog). An answer that is missing or
   * not the evidence shape is a coded refusal — never a local fallback.
   */
  capabilityComposition?(harness: string, scope?: string): Promise<CapabilityCompositionEvidence | undefined>
}

/* ─────────────── the bound member's capability composition ─────────────── */

/**
 * The producer-format token eval accepts for {@link CapabilityCompositionEvidence}.
 * Declared on the answer so a future producer can never collide with the
 * catalog's: any other value is invalid evidence, not a dialect.
 */
export const CAPABILITY_COMPOSITION_FORMAT = 'capability-catalog/evidence@1'

/** One measured section's completeness, as the producer declares it. `partial`/`unavailable` is "not verified" — never read as complete. */
export interface CapabilitySectionCompleteness {
  readonly state: 'complete' | 'partial' | 'unavailable'
  /** Why the section is not complete; absent when it is. */
  readonly reason?: string
}

/**
 * The bound member's capability-composition evidence: one measurement of the
 * composition an already-bound member actually runs, produced WHERE the member
 * runs (structurally the catalog family's `ProducedCapabilityEvidence`, carried
 * as data — eval imports no producer package), plus the identity pair eval
 * pins it with.
 *
 * Consumption rules, all structural:
 *
 * - The `sha` is compared, never recomputed from rows — the producer's own
 *   algorithm made it.
 * - Every completeness section must be `complete` to verify anything. A
 *   `complete` section includes the measured-zero case (empty, measured);
 *   `partial`/`unavailable` is "not verified" and refuses coded, never an
 *   admission.
 * - `measurement.presetId` when present must equal the condition's declared
 *   preset — otherwise the measurement describes another subject.
 */
export interface CapabilityCompositionEvidence {
  /** What claims to have been measured — the descriptor freshness compares verbatim. */
  readonly measurement: { readonly kind: 'preset-composition'; readonly presetId?: string; readonly workdir?: string; readonly revision?: string }
  /** The composition digest over the fingerprinted snapshot (rows never cross). */
  readonly sha: string
  /** Per-section completeness — all four, always. */
  readonly completeness: {
    readonly skills: CapabilitySectionCompleteness
    readonly tools: CapabilitySectionCompleteness
    readonly mcpServers: CapabilitySectionCompleteness
    readonly channels: CapabilitySectionCompleteness
  }
  /** What the measurement read (directories, services), echoed for expectation checks. */
  readonly coverage?: { readonly directories?: readonly string[]; readonly services?: readonly string[] }
  /** {@link CAPABILITY_COMPOSITION_FORMAT} — anything else is invalid evidence. */
  readonly providerFormat: string
  /** The home-identity token (the E3 pin vocabulary) this evidence belongs to. */
  readonly homeIdentity?: string
  /**
   * The execution binding the evidence is about — the member whose composition
   * was measured. Opaque to eval; the caller vouches for it, and a change
   * refuses distinguishably (`CAPABILITY_COMPOSITION_BINDING_MISMATCH`).
   */
  readonly binding: string
}

/* ─────────────── the execution-home port (the unit path) ─────────────── */

/**
 * What the execution-home port is asked about: ONE condition's registered
 * identity — the harness and scope its (reviewed) condition document declares,
 * never a caller-supplied volume name or local directory — plus the
 * in-container mount declaration that document carries and the unit's uid
 * context for the availability check.
 */
export interface ScopedHomePlanRequest {
  /** The condition id, as registered in the condition library. */
  conditionId: string
  /** The condition's `harness.name`. */
  harness: string
  /** The condition's named scope; absent for the harness's default scope. */
  scope?: string
  /** The condition's `unit.scopedHome.container` — the reviewed in-container mount point. */
  container: string
  /** The condition's `unit.scopedHome.var` — the variable naming that mount point. */
  var: string
  /** The unit's numeric uid when the plan declares one (the availability check's ownership context); null otherwise. */
  unitUid: number | null
}

/**
 * What the port answers with: the mount plan the acquire spec consumes, and
 * the identity token that pins it to the evidence face.
 *
 * NO credential content crosses in either direction — the answer is a mount
 * plan and an identity string, and the request carries names, never bytes.
 */
export interface ScopedHomePlan {
  /**
   * The mount the acquire spec consumes in place of the hardcoded bind.
   * `source` is opaque to the orchestrator: a target-side path for `bind`, a
   * volume name for `volume` — it is handed to lab verbatim and NEVER
   * resolved or stat'ed against this filesystem.
   */
  mount: { source: string; type: 'bind' | 'volume'; readonly?: boolean }
  /**
   * The identity token pinning this plan to the evidence face's answer for
   * the same (harness, scope). When the service mounts BOTH seams, both
   * answers must carry the token and the tokens must be equal — a missing or
   * mismatching token refuses the run before any unit is acquired, because
   * evidence measured on one target must never pair with a mount planned for
   * another. Opaque and free-form (a target id, a generation marker); the
   * orchestrator compares, never interprets.
   */
  homeIdentity?: string
}

/**
 * The execution-home port: the unit path's three decisions — scoped-home
 * RESOLUTION, AVAILABILITY verification, and MOUNT planning — answered where
 * the rounds run, for topologies where the verified scoped home is not a
 * management-process-local directory (a named volume, a target-side path).
 *
 * Injected per instance (the constructor config's `executionHome`), like
 * {@link ScopedHomeEvidenceFace} and independent of it; when both are
 * mounted, the identity pin ({@link ScopedHomePlan.homeIdentity} versus the
 * evidence answer's `homeIdentity`) is enforced at unit-planning time.
 *
 * The contract, in both directions:
 *
 * - `undefined` back means the port knows no home for that registered
 *   identity — the run refuses it coded (`EXECUTION_HOME_UNKNOWN`) rather
 *   than planning from a guess.
 * - A throw means the target could not verify or plan — the run refuses
 *   coded (`EXECUTION_HOME_UNAVAILABLE`) with the message.
 * - An answer whose shape is not a mount plan refuses coded
 *   (`EXECUTION_HOME_INVALID`).
 *
 * Unmounted, nothing here is consulted: the unit path resolves through
 * `localAgent.homeDir`, verifies with the local `checkCredentialsDir`, and
 * mounts `type: 'bind'` — byte-identical to before.
 */
export interface ExecutionHomePort {
  planScopedHome?(request: ScopedHomePlanRequest): Promise<ScopedHomePlan | undefined>
}


/**
 * The datasets service's REGISTRY reads, as eval's experiment layer calls them
 * (T73). An experiment pins its dataset as `{registry, set, commit}` and every
 * contract file is read from that pin — through git objects or the
 * content-addressed full view, never through a working copy, so the shared
 * checkout's HEAD and worktree list are never touched from here.
 *
 * Structural and in-process: none of these are model tools or Remote verbs on
 * the datasets side. A composition without them simply has no experiments to
 * draft or import, and says so.
 */
export interface DatasetsRegistryFace {
  registration(id: string): Promise<{ id: string; commonDir: string; trackedRef: string; latest: { commit: string; date: string } }>
  resolveRegistryCommit(id: string, ref: string): Promise<string>
  registryObjectId(id: string, commit: string, path: string): Promise<string | null>
  registryListFiles(id: string, commit: string, prefix: string): Promise<string[]>
  registryShowFile(id: string, commit: string, path: string): Promise<Buffer | undefined>
  datasetView(id: string, set: string, commit: string): Promise<{ path: string; commit: string }>
  registry: {
    /** Resolve `<id>/<set>` — or refuse with the datasets side's own agent-facing sentences. */
    resolveRef(ref: string): Promise<{ entry: { id: string; commonDir: string; trackedRef: string }; set: string; latest: { commit: string; date: string } }>
    rows(): Promise<Array<{
      entry: { id: string; commonDir: string; trackedRef: string }
      latest?: { commit: string; date: string }
      sets: Array<{ ref: string; set: string }>
      problem?: string
    }>>
  }
}

/** Whether a host's `datasets` service carries the registry reads (a pre-T73 build does not). */
export function isDatasetsRegistryFace(value: unknown): value is DatasetsRegistryFace {
  if (typeof value !== 'object' || value === null) return false
  const face = value as Partial<DatasetsRegistryFace>
  return typeof face.registration === 'function'
    && typeof face.datasetView === 'function'
    && typeof face.registryShowFile === 'function'
    && typeof face.registry?.resolveRef === 'function'
}

/** One mission row of a run's projection (mission's `MissionView`, structurally). */
export interface MissionStatusRow {
  id: string
  labels: Record<string, string>
  state: string
  bucket: string
  currentAttempt: number
  /**
   * Epoch ms the current state was entered — the duration column of the cell
   * list. OPTIONAL on the face: a projection predating it leaves the duration
   * null, and the cell projection then falls back to the attempt's own
   * `enteredAt` map before giving up. Absence is reported, never guessed.
   */
  enteredCurrentAt?: number
}

/**
 * One attempt of a mission as the CELL projection reads it (mission's
 * `AttemptRecord`, structurally). Every field past the attempt number is
 * optional: the face this widened already existed for annotations only, and
 * a ledger that answers less must degrade to nulls rather than throw.
 */
export interface MissionAttemptFace {
  attempt: number
  state?: string
  /** The unit this attempt holds: container name and environment fingerprint. */
  refs?: { resource?: string; fingerprint?: string; sessions?: readonly string[] }
  /** state → first entry timestamp (epoch ms), the duration fallback. */
  enteredAt?: Record<string, number>
  /** Progress points inside the attempt, in the order they were reached. */
  checkpoints?: ReadonlyArray<{ name: string; at?: number; ref?: string; artifacts?: readonly string[] }>
  /**
   * Files the attempt registered (`materialization.json`, the archive, the
   * populate manifest). OPTIONAL like everything else here: a ledger that
   * answers less reports an empty list, never a throw. Widened for the cell
   * drawer (I5·T35b), which lists them.
   */
  artifacts?: ReadonlyArray<{ path: string; kind: string; addedAt?: number }>
  /** Present only on attempts a retry opened — the auditable reason for THIS attempt. */
  retry?: { reason?: string; category?: string; at?: number; by?: string }
  /** Applied transitions, oldest first; the drawer shows the last few. */
  history?: ReadonlyArray<{ from: string; to: string; at?: number; by?: string }>
}

/**
 * The mission READ verbs the two read projections go through —
 * `eval_run_status` (the run's digest) and `eval_cells` (a row per cell).
 * Separate from {@link MissionFace} because the run loop and the read tools
 * need different slices: the loop needs the current attempt's state, the
 * readers need the annotations, refs and checkpoints the loop wrote.
 */
export interface MissionReadFace {
  runStatus(runId: string): {
    run: {
      id: string
      state: string
      createdAt: number
      templateName?: string
      meta: Record<string, unknown>
      /**
       * The session that started the run — and, by decision 1, the PARENT of
       * every delegation it made. The drawer needs it to open a child
       * session at all: the host refuses a subagent session addressed on its
       * own («subagent Sessions require their durable parent address»), so a
       * child id without its parent is a navigation that lands on an error.
       */
      originSession?: string
    }
    rows: MissionStatusRow[]
    buckets: Record<string, string[]>
    unreleased: string[]
  }
  get(missionId: string, runId?: string): {
    mission: {
      /** The attempt every per-attempt field below is read from. */
      currentAttempt?: number
      attempts?: readonly MissionAttemptFace[]
      annotations: ReadonlyArray<{ ns: string; attempt: number; payload: unknown; createdAt: number; by?: string }>
      /** The cell's human title, when the template gave it one. */
      title?: string
      /** The matrix coordinates as labels; the row carries them too. */
      labels?: Record<string, string>
    }
  }
  /**
   * One attempt's run-data directory — where the orchestrator wrote
   * `materialization.json`, the archive, the probe verdicts. Mission's own
   * verb (T89): the layout is mission's, eval never rebuilds the path.
   * OPTIONAL: a face without it (mission absent or older) makes the matrix
   * report the per-task hash as UNVERIFIABLE rather than guessing.
   */
  attemptDataDir?(runId: string, missionId: string, attempt: number): string
  /**
   * The run's own annotations (mission T89), read beside every cell's list so
   * marks written on a cell before T89 stay found. OPTIONAL — absent reads as
   * an empty list.
   */
  runAnnotations?(runId: string, ns?: string): ReadonlyArray<{ ns: string; payload: unknown; createdAt: number; by?: string }>
}

/**
 * The two mission WRITES the cell drawer forwards, and the release question it
 * asks before offering to destroy anything. Separate from {@link MissionFace}
 * because the run loop and the drawer need different slices: the loop writes
 * the ledger, the drawer only re-opens an attempt and asks whether a unit may
 * go.
 *
 * Both are HUMAN gestures from the tab — never the model's. eval forwards them
 * and adds no policy of its own: `retry` still demands an auditable reason,
 * and `isReleasable` still answers about the state machine's own
 * `releasableStates`.
 */
export interface MissionActionFace {
  retry(missionId: string, options: { runId?: string; reason: string; category: string; by?: string }): Promise<{ attempt: number }>
  isReleasable(missionId: string, runId?: string): boolean
}

/**
 * The ONE mission write the JUDGE BENCH makes: append a `human-final`
 * annotation (I5·T37). Separate from {@link MissionActionFace} because the
 * drawer's two gestures and the bench's one are granted independently — a
 * composition may mount a ledger that can be read and annotated but whose
 * retry path is absent — and separate from {@link MissionFace} because the
 * bench is not the run loop and must not be able to transition, submit, or
 * set refs.
 *
 * Narrow on purpose: this interface is the entire surface through which
 * `human-final` can be written in this family, and keeping it to one verb is
 * how ui-spec R1 (终评是人的) stays a structural fact rather than a rule
 * someone has to remember.
 */
export interface MissionAnnotateFace {
  annotate(missionId: string, ns: string, payload: unknown, options?: { runId?: string; by?: string }): Promise<{ added: boolean }>
  /**
   * Run-level annotation (mission T89): the export note, closure and archive
   * marks land here. OPTIONAL — an older mission without it gets those marks
   * on the run's first cell, the pre-T89 layout (see run-notes.ts).
   */
  annotateRun?(runId: string, ns: string, payload: unknown, options?: { by?: string }): Promise<{ added: boolean }>
}

/**
 * mission's GATED export verbs on its service face (`ctx.mission`, T89) — the
 * ONE place the bundle export's leak gate lives.
 *
 * eval forwards `exportPlanGated` / `exportRunGated` rather than re-deriving
 * the guarded-layer set from mission's `planExport`, and that is the whole
 * point: the gate (every `modelFacing: false` layer confirmed against a FRESH
 * plan, fail-closed) plus the datasets probe that decides WHICH layers are
 * guarded are mission's, and a second implementation of a leak gate is a
 * second place for it to be wrong. eval only relays the caller's
 * confirmations; it can narrow nothing and widen nothing.
 *
 * Until T89 these were reached through mission's Remote service with the
 * calling `agent` threaded through; the service face needs no agent and does
 * not depend on a Typert gateway being mounted.
 *
 * Structural and optional: a mission without the verbs (absent, or older than
 * them) makes the export verbs refuse naming it.
 */
export interface MissionExportFace {
  exportPlanGated(request: {
    runId: string
    outDir: string
    layers?: string[]
    snapshotDir?: string
    snapshot?: { repo: string; commit: string; dataset?: string }
    guarded?: string[]
  }): Promise<{ bundleDir: string; guardedLayers: string[]; expectedNs: string[] | null; missions: number; attempts: number }>
  exportRunGated(request: {
    runId: string
    outDir: string
    layers?: string[]
    snapshotDir?: string
    snapshot?: { repo: string; commit: string; dataset?: string }
    guarded?: string[]
    confirmed: string[]
  }): Promise<{ bundleDir: string; files: number }>
}

/**
 * The mission verb the LAB LIST needs on top of {@link MissionReadFace}: every
 * run the ledger holds, so the listing can pick out the ones eval started
 * (their `meta.evalVersion`). OPTIONAL on the face for the same reason every
 * widening here is — a ledger that cannot list runs degrades to "drafts only"
 * with a note saying so, never a throw.
 */
export interface MissionRunListFace extends MissionReadFace {
  runList?(): ReadonlyArray<{ id: string }>
}

/**
 * The mission slice `finalize` drives: the run projection it walks, and the
 * two writes it makes. Structural and narrower than {@link MissionFace} on
 * purpose — the in-host `ctx.mission` satisfies it, and so does a face backed
 * by the `dsh-mission` CLI (the process-external form, which has no mission
 * service to call and must not import the package either).
 */
export interface MissionFinalizeFace {
  /** The run's cells with their current state; anything else in the row is ignored. */
  runStatus(runId: string): { rows: ReadonlyArray<{ id: string; state: string }> }
  transition(missionId: string, to: string, options?: { runId?: string; by?: string; note?: string }): Promise<{ changed: boolean }>
  annotate(missionId: string, ns: string, payload: unknown, options?: { runId?: string; by?: string }): Promise<{ added: boolean }>
}

/* ─────────────────────────── the lab face (I3) ────────────────────────── */

/**
 * One mount declared at acquire time. The container path declares exactly
 * ONE: the condition's scoped credential directory, bound read-write so the
 * CLI's own credential refresh lands back on the host (T17's decision — a
 * named volume would put `docker cp` in every read-back path).
 */
export interface LabMountSpec {
  /** Host directory for `bind`, a volume NAME for `volume`. */
  source: string
  /** Absolute path inside the unit. */
  target: string
  readonly?: boolean
  type?: 'bind' | 'volume'
}

/** CPU and memory ceilings; applied to the unit AND hashed into its fingerprint. */
export interface LabResourceLimits {
  cpus?: string | number
  memory?: string | number
}

/** What one unit is acquired with (structural `AcquireSpec`). */
export interface LabAcquireSpec {
  image: string
  mounts?: LabMountSpec[]
  resources?: LabResourceLimits
  /** Docker network; undeclared is docker's default bridge, which HAS egress. */
  network?: string
  /** In-container user (`uid[:gid]`); undeclared is the image's own USER. */
  user?: string
  /** Environment entries inside the unit — NAMES enter the fingerprint, values never do. */
  env?: Record<string, string>
  /** In-unit working directory. */
  workdir?: string
  /**
   * Create `workdir` and hand it to the unit's user before any other verb.
   * The container path always asks for it: a missing `--workdir` is created
   * root-owned, and a unit declaring a non-root `user` then cannot write the
   * directory its own work is supposed to happen in.
   */
  ownWorkdir?: boolean
  /** Mission this unit serves; its refs receive the resource id and fingerprint. */
  missionId?: string
  runId?: string
}

/**
 * The components a lab fingerprint is computed from (structural
 * `FingerprintComponents`). The shape never varies: an undeclared scalar is
 * `null`, an undeclared list empty. Host paths and env VALUES never appear.
 */
export interface LabFingerprintComponents {
  version: number
  image: string | null
  resources: { cpus: string | null; memory: string | null }
  mounts: Array<{ target: string; type: string; readonly: boolean }>
  envKeys: string[]
  network: string | null
  user: string | null
}

/** One acquired unit (structural `UnitInfo`). */
export interface LabUnitInfo {
  id: string
  provider: string
  /** Provider-side resource handle — the container the delegation execs into. */
  resource: string
  /** Composite environment fingerprint (`lab-env:<hex>`) of the UNIT — every component, this condition's included. */
  fingerprint: string
  /**
   * What that fingerprint was computed from. The orchestrator needs the
   * components, not just the digest: the run's «环境一致» invariant compares
   * the environment the PLAN declared, which is these components minus the
   * ones each condition contributes. Absent for a legacy bare-digest unit,
   * and then no environment class can be derived — recorded as absent, never
   * guessed.
   */
  fingerprintComponents?: LabFingerprintComponents
  /** In-unit working directory. */
  workspace: string
  missionId?: string
  runId?: string
  createdAt: number
}

/** What one in-unit command factually produced (structural `VerifyResult`). */
export interface LabVerifyResult {
  /** Exit code; -1 when the client was terminated before one existed. */
  exitCode: number
  stdout: string
  stderr: string
  durationMs: number
  timedOut: boolean
}

/** The materialization manifest `populate` returns (structural `PopulateResult`). */
export interface LabPopulateResult {
  sha: string
  count: number
  files: Array<{ path: string; sha: string }>
}

/**
 * The lab verbs the container path drives (`ctx.lab`). Structural like every
 * other face here: eval imports nothing from the lab package, and a
 * composition without lab is a refusal that names it.
 *
 * All eight verbs are declared even though the run loop drives seven —
 * `status` is a human/CLI surface, and the loop reads the mission ledger
 * rather than asking the provider what state a cell is in.
 */
/**
 * One row of {@link LabFace.status} — a unit lab is holding right now. This is
 * the LIVE truth about containers, as opposed to mission's `unreleased`, which
 * is the ledger's belief about which cells hold a resource. The two disagree
 * in exactly the case worth reporting: a cell the ledger has already released
 * whose container is still up.
 */
export interface LabUnitRow {
  id: string
  resource: string
  running: boolean
  /** The mission this unit was acquired for; absent for a unit bound to none. */
  missionId?: string
  /** The run this unit was acquired for; absent for a unit bound to none. */
  runId?: string
}

export interface LabFace {
  acquire(spec: LabAcquireSpec): Promise<LabUnitInfo>
  populate(unitId: string, options: {
    source: string
    target?: string
    /** Host file the materialization manifest is written to (and registered from). */
    manifestPath?: string
    /** Artifact path registered with mission, relative to the attempt's run-data directory. */
    artifactPath?: string
  }): Promise<LabPopulateResult>
  collect(unitId: string, options: { source: string; target: string; kind?: string; artifactPath?: string }): Promise<void>
  checkpoint(unitId: string, options: { name: string }): Promise<{ ref: string }>
  verify(unitId: string, options: { command: string[]; source?: string; timeoutMs?: number }): Promise<LabVerifyResult>
  archive(unitId: string, options: { target: string; kind?: string; artifactPath?: string }): Promise<void>
  /**
   * Destroy the unit. With a mission binding this is the gate's enforcement
   * point and no option bypasses it; `force` is only for a unit no gate
   * protects (the readiness probe unit, which is bound to no mission).
   */
  release(unitId: string, options?: { force?: boolean }): Promise<void>
  /**
   * Every unit lab currently holds. The two BINDING fields are what make this
   * answer usable from here: `runId` and `missionId` are what the orchestrator
   * wrote at acquire, so a caller can ask "which of these are mine" without
   * lab having to know what a run is. Both stay optional — a unit acquired
   * outside a run (the readiness probe's) carries neither.
   */
  status(unitId?: string): Promise<LabUnitRow[]>
  /**
   * Hash a component set — the same rule `acquire` uses, as a pure function.
   * The orchestrator asks it what the ENVIRONMENT CLASS hashes to: the unit's
   * components with each condition's own contributions removed. Deriving that
   * here rather than re-implementing lab's canonicalization is deliberate —
   * two copies of a hashing rule drift the first time a component is added.
   */
  fingerprintOf(components: LabFingerprintComponents): string
}
