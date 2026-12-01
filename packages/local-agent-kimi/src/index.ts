/**
 * Kimi Code harness instantiation of the local-agent family. Registers the
 * `kimi` harness into the core registry: scoped home under the shared homes
 * root (`KIMI_CODE_HOME`), endpoint-key authentication (endpoint-auth.ts —
 * the managed provider reads the key from the `api_key_env` environment
 * indirection; no OAuth anywhere), and the `session_index.jsonl` records
 * adapter. Delegation mounts through the
 * `kimi-cli` provider (one-shot `kimi -p` under the scoped home); the
 * bundle patch's `tool-subagent-kimi` row puts the `subagent_kimi` tool on
 * the profile root, so every agent preset can delegate without variants.
 *
 * @module @khorsheed/dsh-local-agent-kimi
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import type {} from '@deepseek-ai/dsh-settings'
import { cliSubagentSessionId, credentialHint, firstModelOf, readModelList, readModelListSync, settingsFace, vol } from '@khorsheed/dsh-local-agent'
import * as modelListStore from '@khorsheed/dsh-local-agent'
import type {} from '@khorsheed/dsh-local-agent'
import type { LocalAgentUnrecordedDeclaration } from '@khorsheed/dsh-local-agent'
import { endpointHost } from '@khorsheed/dsh-local-agent/types'
import type { LocalAgentBackgroundTask } from '@khorsheed/dsh-local-agent/types'
import { readKimiBackgroundTasks, withKnownLoss } from './background-tasks.ts'
import { KimiCliProvider, kimiCliVersion } from './kimi-cli-provider.ts'
import { DEFAULT_LIVE_IDLE_MS } from './live-driver.ts'
import { LiveDriverSwitch } from './live-switch.ts'
import type { KimiLiveSettings } from './live-switch.ts'
import { KimiModelCatalog } from './model-catalog.ts'
import { KimiModelBroker } from './model-broker.ts'
import { writeKimiModelList } from './model-list.ts'
import { listKimiSessions } from './records.ts'
import { readKimiModelTiming } from './timing.ts'
import {
  DEFAULT_THINKING_EFFORT,
  ensureKimiEndpointProvider,
  ensureKimiPermissions,
  KIMI_MANAGED_BASE_URL,
  provisionKimiConfig,
  readKimiAutoApprove,
  readKimiBaseUrl,
  readKimiDefaultModel,
  readKimiReasoningEffort,
} from './provision.ts'
import {
  checkKimiEndpoint,
  clearEndpointAuth,
  endpointAuthFileExists,
  endpointAuthStamp,
  hasEndpointCredential,
  readEndpointAuthFile,
  resolveEndpointAuth,
  writeEndpointAuth,
  type KimiEndpointAuth,
} from './endpoint-auth.ts'
import { findKimiSessionDir, readKimiTranscript, renderTranscript } from './session-view.ts'

/**
 * What kimi's records leave out (batch 5 S1), copied onto every execution's
 * `local-agent/execution` end record:
 * - exec: the wire fold skips session-scoped `usage.record`s (a compaction
 *   call's spend, session-view.ts) because the compaction event carries them
 *   — but only the live driver writes that event (`readKimiCompaction`), so
 *   on `kimi -p` an auto-compaction's summary call is `internal-calls`.
 * - live and compact: compactions are read from the wire with their usage
 *   (live-driver.ts `recordRoundContext` / `compactLocked`) — nothing declared.
 */
export const KIMI_UNRECORDED: LocalAgentUnrecordedDeclaration = {
  exec: ['internal-calls'],
}

/** Stable Cordis plugin name; the bundle patch row id. */
export const name = 'local-agent-kimi'

/** Services required before the harness can register. */
export const inject = ['localAgent', 'subagents', 'subprocess', 'settings']

/** Plugin config: the model every round runs, plus the live driver. */
export interface Config {
  /**
   * The model every delegation round starts the CLI with (`kimi -m <model>`;
   * the resident `kimi acp`, which takes no model flag, gets the scoped
   * config's `default_model` rewritten before each spawn instead). The value
   * must name a model the scoped config.toml defines (a `[models."…"]` key).
   *
   * Absent — the default — passes no model at all: `default_model` decides,
   * exactly as it did before this key rode every round. The settings card
   * writes the same key, so a change applies to the next round without a
   * reload.
   *
   * This key ALSO still seeds a FRESH scoped home's `default_model` when
   * there is no user config to mirror, which is all it used to do.
   */
  model?: string
  /**
   * Reasoning effort a FRESH scoped home's config.toml pins (`[thinking]
   * effort` and the model's `default_effort`). Provision-time only: an
   * existing config is respected untouched, exactly like the mirrored model.
   * Default 'high' — the value the pre-config-item provisioning hardcoded,
   * so the default changes nothing.
   */
  thinkingEffort?: 'low' | 'high' | 'max'
  /**
   * Deployment-level endpoint credential: the managed provider's base URL
   * (kimi's own coding service is the default; a kimi-protocol relay goes
   * here). Merged per field UNDER the scope's own `endpoint-auth.json` (the
   * settings card writes that file through the endpointAuth face). A scope
   * without a key anywhere is unauthenticated — there is no login flow.
   */
  baseUrl?: string
  /**
   * Deployment-level endpoint key (a kimi-for-coding platform key). Rides
   * the child process's environment through the managed provider's
   * `api_key_env` indirection — `config.toml` never holds the secret. See
   * {@link baseUrl} for the merge order.
   */
  apiKey?: string
  /**
   * Live driver: keep one resident `kimi acp` process per member and drive
   * turns over ACP (runtime-level graceful cancel, push-triggered mirroring)
   * instead of one `kimi -p` process per round. Default off; the exec
   * one-shot stays the fallback whenever the channel cannot come up.
   */
  live?: boolean
  /** Idle lifetime of an unused resident runtime before reclaim. */
  liveIdleMs?: number
  /** @deprecated Accepted for old profiles; live output is always incremental. */
  liveMirrorGranularity?: 'event' | 'token'
  /** Model identifiers the settings card saved before (settings field). */
  recentModels?: readonly string[]
}

/** The settings row id: the namespace `settings/document-updated` emits for this provider. */
const SETTINGS_NAMESPACE = 'local-agent-kimi'

// The settings fields (`live`, `liveMirrorGranularity`, `model`,
// `recentModels`) ride the plugin Config marked `.volatile()`: the
// SettingsForms writes hot-track the running fiber's Volatile references
// without a remount.
// Bare `z` annotation: `z<Config>` fails schemastery 3.18.4's variance under
// exactOptionalPropertyTypes (TS2375) and dropping the annotation trips
// TS2742; the interface stays the apply signature's contract.
export const Config: z = z.object({
  // `model` deliberately carries NO default: an unset key must resolve to
  // undefined, which is what keeps the pre-key behavior byte-identical.
  model: z.string().volatile(),
  thinkingEffort: z.union([z.const('low'), z.const('high'), z.const('max')]),
  // The deployment-level endpoint pair is plain config (never volatile): it
  // is the profile row's business, and the card writes the scope's own file.
  baseUrl: z.string(),
  apiKey: z.string(),
  live: z.boolean().default(true).volatile(),
  liveIdleMs: z.number().default(DEFAULT_LIVE_IDLE_MS),
  liveMirrorGranularity: z.union([z.const('event'), z.const('token')]).default('token').volatile(),
  recentModels: z.array(z.string()).default([]).volatile(),
})

/**
 * Handle the harness's extra subcommands: `session <id>` renders a kimi
 * session transcript. Returns synchronously with undefined for any input
 * that is not this harness's own.
 * @param input - the trimmed subcommand input.
 * @param invocation - the full command invocation.
 * @returns the command result promise, or undefined when not this harness's.
 */
function handleSubcommand(input: string, invocation: CommandInvocation): Promise<CommandResult> | undefined {
  const [verb] = input.split(/\s+/)
  if (verb === 'session') return handleSessionSubcommand(input, invocation)
  return undefined
}

/** Run one `session` subcommand: render the transcript of a kimi session. */
async function handleSessionSubcommand(input: string, invocation: CommandInvocation): Promise<CommandResult> {
  const id = input.split(/\s+/)[1]
  if (id === undefined) {
    return { kind: 'error', text: 'Usage: /kimi session <session-id> (see /kimi sessions for ids)' }
  }
  const homeDir = invocation.agent.ctx.localAgent.homeDir('kimi')
  const sessionDir = await findKimiSessionDir(homeDir, id)
  if (sessionDir === undefined) {
    return { kind: 'error', text: `no kimi session "${id}" in the scoped home` }
  }
  try {
    const transcript = await readKimiTranscript(sessionDir)
    return { kind: 'success', text: renderTranscript(transcript) }
  } catch (error) {
    return { kind: 'error', text: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * Register the Kimi harness into the local-agent registry.
 * @param ctx - plugin context carrying the registry.
 */
export function apply(ctx: Context, config: Config): void {
  // When this host process's Kimi plugin started: a background task that
  // started earlier lost its process with the previous host process (M6).
  const bootedAt = Date.now()
  ctx.effect(() => {
    const homeDir = ctx.localAgent.homeDir('kimi')
    // The ACP server refuses to authenticate without provider/model config;
    // provision a redacted config once so the scoped home stands alone. The
    // reasoning effort rides the same provisioning (fresh homes only).
    const thinkingEffort = config.thinkingEffort ?? DEFAULT_THINKING_EFFORT
    // The endpoint credential's deployment level: the plugin config pair,
    // merged per field UNDER the scope's own endpoint-auth.json at resolve
    // time. Resolved PER READ against the scope's home — a card write (which
    // lands in the file through the endpointAuth face) takes effect on the
    // next round with no reload.
    const endpointConfig: KimiEndpointAuth = {
      ...config.baseUrl === undefined ? {} : { baseUrl: config.baseUrl },
      ...config.apiKey === undefined ? {} : { apiKey: config.apiKey },
    }
    const resolveEndpoint = (scopeHome: string): Promise<KimiEndpointAuth> =>
      resolveEndpointAuth(scopeHome, endpointConfig)
    // The one-shot CLI provider delegates through `kimi -p` in the scoped
    // home; ensure the scoped config allows the subagent's tool use. Chained
    // AFTER provisioning: both used to fire concurrently and the permission
    // bootstrap raced the config write — on a fresh home it could read
    // ENOENT and return early, leaving the Bash(*) allow rule unwritten
    // until the next boot (first-boot delegations answered without tools).
    void provisionKimiConfig(homeDir, vol(config.model) ?? 'kimi-code/k3', thinkingEffort, config.baseUrl)
      .then(() => ensureKimiPermissions(homeDir))
      .catch((error: unknown) => {
        ctx.logger.warn(`local-agent-kimi: config provisioning failed: ${error instanceof Error ? error.message : String(error)}`)
      })
    // The live driver is settings-driven: the settings card's toggle (user
    // layer over the YAML composition base) swaps driver generations without
    // a reload. Toggling OFF drains the retiring generation — new rounds fall
    // back to exec, in-flight rounds finish on their runtime, idle runtimes
    // are reclaimed at once. Legacy granularity settings are accepted but ignored.
    // The settings face reads the row config's volatile fields and re-reads
    // on `settings/document-updated`, hot-applying the card's writes without
    // a reload.
    const readSettings = (): KimiLiveSettings => {
      const model = vol(config.model)
      const recentModels = vol(config.recentModels)
      return {
        live: vol(config.live) ?? true,
        liveMirrorGranularity: vol(config.liveMirrorGranularity) ?? 'token',
        ...model === undefined ? {} : { model },
        ...recentModels === undefined ? {} : { recentModels },
      }
    }
    const face = settingsFace<KimiLiveSettings>(ctx, {
      namespace: SETTINGS_NAMESPACE,
      // Card writes live in the harness's own store (card-settings.ts), never the profile patch.
      harness: 'kimi',
      read: readSettings,
    })
    // The model is read PER ROUND, not captured at apply: the settings card
    // writes the same namespace field, so a change has to reach the next
    // delegation without a plugin reload — exactly like the live toggle.
    // Blank is not a model: a whitespace-only value means "unset", which is
    // the pre-key argv.
    const resolveModelKey = (): string | undefined => {
      const model = face.get().model?.trim()
      return model === undefined || model === '' ? undefined : model
    }
    // The settings layer for one scoped home: the curated model list's FIRST
    // entry (models.json, edited on the card), ahead of the settings key; an
    // empty list leaves the pre-existing chain untouched. Read sync per call
    // — one small file, and a card write always reaches the next round.
    const readDefaultEffort = (homeDir: string, model: string): string | undefined => modelListStore.readModelDefaultEffortSync?.(homeDir, model)
    const resolveModelFor = (homeDir: string): string | undefined =>
      firstModelOf(readModelListSync(homeDir)) ?? resolveModelKey()
    const resolveModel = (scope?: string): string | undefined =>
      resolveModelFor(ctx.localAgent.homeDir('kimi', scope))
    // The model broker owns the per-member state (session-level overrides,
    // start models) and the gateway-facing surface. The live driver's spawn
    // resolver defers to it through a closure because the broker itself needs
    // the switch (a switch retires runtimes through it) — the circularity is
    // construction-order only, and no round can run before both exist.
    let broker: KimiModelBroker
    const liveSwitch = new LiveDriverSwitch(ctx, face, config.liveIdleMs, child => broker.spawnModel(child), resolveEndpoint)
    const modelCatalog = new KimiModelCatalog(
      childSessionId => {
        const record = childSessionId === undefined ? undefined : ctx.localAgent.memberBinding?.(childSessionId) ?? ctx.localAgent.getDelegation(childSessionId)
        const native = childSessionId === undefined ? undefined : liveSwitch.memberRuntimeConfiguration(childSessionId)
        return {
          homeDir: ctx.localAgent.homeDir('kimi', record?.scope),
          ...record?.cwd === undefined ? {} : { cwd: record.cwd },
          ...native === undefined ? {} : { native },
        }
      },
      // The catalog's vocabulary comes from the endpoint (never the scoped
      // config alone); a degraded probe warns once, never throws.
      { endpoint: resolveEndpoint, warn: message => ctx.logger.warn(message) },
    )
    broker = new KimiModelBroker(ctx, {
      homeDir: childSessionId => ctx.localAgent.homeDir('kimi', childSessionId === undefined ? undefined : (ctx.localAgent.memberBinding?.(childSessionId) ?? ctx.localAgent.getDelegation(childSessionId))?.scope),
      catalog: modelCatalog,
      settingsModel: resolveModelFor,
      settingsEffort: readDefaultEffort,
      modelList: homeDir => readModelListSync(homeDir),
      recentModels: () => face.get().recentModels ?? [],
      isLive: () => face.get().live,
      liveSwitch,
    })
    const disposeProvider = ctx.subagents.registerProvider(new KimiCliProvider(ctx, liveSwitch.resolve, resolveModel, broker, resolveEndpoint,
      homeDir => kimiCliVersion(ctx, homeDir)))
    const disposeHarness = ctx.localAgent.register({
      prepareMember: async ({ binding, childSession, configuration, signal }) => {
        const driver = liveSwitch.resolve(binding.childSessionId)
        if (driver === undefined || driver.disabled) throw new Error('Enable the native live harness before preparing a coordinator')
        await driver.prepare({ cwd: binding.cwd, homeDir: ctx.localAgent.homeDir('kimi', binding.scope), childSession,
          parentSessionId: binding.parentSessionId, configuration: configuration.resolved,  }, signal)
      },
      // The room's 重新载入: a fresh `kimi acp` on the same kimi session, no prompt.
      reloadMember: (childSessionId, hooks) => liveSwitch.resolve(childSessionId)?.reloadMember(childSessionId, hooks),
      // The room's 立即载入 (no process yet): a fresh `kimi acp` that
      // session/loads the recorded session, no prompt — the spec a resume
      // round would build, from the member's durable record.
      canStartMember: childSessionId => liveSwitch.resolve(childSessionId)?.canStartMember(childSessionId) ?? false,
      startMember: async ({ binding, childSession, resume, configuration }) => {
        const driver = liveSwitch.resolve(binding.childSessionId)
        if (driver === undefined || driver.disabled) return 'no-process'
        if (binding.model !== undefined) broker.noteStartModel(binding.childSessionId, binding.model)
        return await driver.startMember({ cwd: binding.cwd, homeDir: ctx.localAgent.homeDir('kimi', binding.scope), childSession,
          parentSessionId: binding.parentSessionId, resume, ...configuration === undefined ? {} : { configuration: configuration.resolved } })
      },
      // The room's 后台 tray: Kimi's own task state, read-only. Only the
      // resident process keeps background tasks past a round (`kimi -p`
      // exits with it), so exec answers unsupported.
      backgroundTasks: async ({ childSessionId, homeDir, cliSessionId, executionOfCall, selfExecutionOf }) => {
        if (!face.get().live) return { supported: false, tasks: [], processAlive: false }
        const processAlive = liveSwitch.resolve(childSessionId)?.hasRuntime(childSessionId) ?? false
        const dir = cliSessionId === undefined ? undefined : await findKimiSessionDir(homeDir, cliSessionId)
        // A background subagent's grandchild (subagent-mirror.ts), when the
        // member's log holds its catalog row: a recorded fact, never assumed.
        const subagentSessionOf = (subagentId: string): string | undefined => {
          const id = cliSubagentSessionId(childSessionId, subagentId)
          const member = ctx.get('sessions')?.get(SessionId(childSessionId))
          return member?.snapshotEvents().some(event => event.type === 'subagent/catalog' && String((event.data as { childId?: unknown }).childId) === id) === true ? id : undefined
        }
        const read = dir === undefined ? [] : await readKimiBackgroundTasks(dir, { executionOfCall, selfExecutionOf, subagentSessionOf })
        // A task whose process we reclaimed while it ran: lost, and we know
        // why. Kimi's file may still say `running` (no process rewrote it
        // yet) or already `lost` (a later session/load did).
        // A task that started before this host process did (M6): its process
        // went with the previous one — `host-restart`, read-only, no pid probe.
        const tasks = read.map((task): LocalAgentBackgroundTask =>
          withKnownLoss(task, { bootedAt, processAlive, reclaimed: liveSwitch.wasReclaimedWith(childSessionId, task.id) }))
        const running = tasks.filter(task => task.state === 'running').map(task => task.id)
        const keepAliveUntil = processAlive ? liveSwitch.observeBackgroundTasks(childSessionId, running) : undefined
        return { supported: true, tasks, processAlive, ...keepAliveUntil === undefined ? {} : { keepAliveUntil } }
      },
      name: 'kimi',
      displayName: 'Kimi Code',
      homeEnvVar: 'KIMI_CODE_HOME',
      unrecorded: KIMI_UNRECORDED,
      delegationProvider: 'kimi-cli',
      // No `login` declaration: the harness authenticates by endpoint key
      // (endpoint-auth.ts), so the core reports the harness as not loginable
      // and `/kimi login` answers that there is no login flow — no browser,
      // no device code, nothing to authorize inside a container.
      records: { listSessions: homeDir => listKimiSessions(homeDir) },
      timing: { read: readKimiModelTiming },
      // A NAMED scope's directory is provisioned through this hook when the
      // registry materializes it — the same provider/model config and
      // permission bootstrap the default scope gets from the apply above, in
      // the same order (the permission write reads the config file).
      provision: async (scopedHome) => {
        await provisionKimiConfig(scopedHome, vol(config.model) ?? 'kimi-code/k3', thinkingEffort, config.baseUrl)
        await ensureKimiPermissions(scopedHome)
      },
      // Endpoint-key presence: the scope's endpoint-auth.json merged over the
      // plugin config must carry a non-empty key. The verdict rides the
      // family's credential grades untouched: presence grades
      // `present-unverified`, a completed round grades `verified`, a round's
      // 401 grades `rejected` until the endpoint file's mtime moves past the
      // mark (editing the file IS the re-login gesture).
      isAuthenticated: async (home) => hasEndpointCredential(await resolveEndpoint(home)),
      // The settings card's verify button: a cheap token-free probe of the
      // SAVED endpoint (the reply tells the user to save first when a
      // credential is missing). Session-less via the gateway Remote.
      checkEndpoint: home => resolveEndpoint(home).then(endpoint => checkKimiEndpoint(endpoint)),
      // The settings card's credential form: read the resolved per-field
      // state (presence plus a masked key hint), write edits into the scope's own
      // endpoint-auth.json — the harness's 0600 store, never the profile
      // patch document. A cleared field falls back to the config pair. The
      // managed provider's base_url follows the resolved endpoint through the
      // config surgery, so a baseUrl edit re-points the CLI at once.
      endpointAuth: {
        read: async (home) => {
          const endpoint = await resolveEndpoint(home)
          const apiKeyHint = credentialHint(endpoint.apiKey)
          return {
            ...endpoint.baseUrl === undefined ? {} : { baseUrl: endpoint.baseUrl },
            apiKeySet: endpoint.apiKey !== undefined,
            authTokenSet: false,
            ...apiKeyHint === undefined ? {} : { apiKeyHint },
          }
        },
        write: async (home, fields) => {
          const current = await readEndpointAuthFile(home) ?? {}
          const next: Record<string, string> = { ...current }
          // The card's vocabulary is baseUrl/apiKey; an authToken field never
          // applies to kimi's key and is ignored here so the shared face
          // stays usable.
          for (const [field, value] of Object.entries(fields)) {
            if (field !== 'baseUrl' && field !== 'apiKey') continue
            if (value === undefined) continue
            const trimmed = typeof value === 'string' ? value.trim() : ''
            if (value === null || trimmed === '') delete next[field]
            else next[field] = trimmed
          }
          if (Object.keys(next).length === 0) await clearEndpointAuth(home)
          else await writeEndpointAuth(home, next)
          // Re-point the managed provider immediately: with a key in force
          // the resolved baseUrl (absent = kimi's own service) is
          // authoritative; without one the file is left alone.
          const resolved = await resolveEndpoint(home)
          await ensureKimiEndpointProvider(home, hasEndpointCredential(resolved) ? resolved.baseUrl ?? KIMI_MANAGED_BASE_URL : undefined)
        },
      },
      // The grade marker is the endpoint file's mtime (editing it IS the
      // re-login gesture); a config-sourced credential has no marker, and a
      // host restart clears the in-memory `rejected` mark.
      credentialStamp: endpointAuthStamp,
      // Logout clears the scope's OWN endpoint file. A config-sourced
      // credential outlives it — said out loud, or the status would flip
      // right back and read as a failed logout.
      logout: async (home) => {
        if (await endpointAuthFileExists(home)) {
          await clearEndpointAuth(home)
          return
        }
        throw new Error('kimi has no scoped endpoint-auth.json to clear — the credential comes from the settings card or the profile row (baseUrl/apiKey); clear it there instead')
      },
      subcommand: handleSubcommand,
      // The model surface: the settings card reads the memberless info, the
      // member composer reads/switches per member. Registered unconditionally —
      // the gateway answers null only for harnesses WITHOUT one.
      modelBroker: broker,
      // The settings card's curated model list (the default scope's
      // models.json; named scopes carry their own, read per round). Writes
      // resolve endpoint ids to existing aliases, provision missing tables
      // before publishing the list, and persist the runnable table keys. The
      // table's metadata rides the catalog's home-keyed read — sync and warm
      // by then (the add dialog's read probed first); a cold read yields
      // metadata-less minimal tables, still runnable.
      modelList: {
        read: home => readModelList(home),
        write: (home, models) => writeKimiModelList(home, models, (value) => {
          const entry = modelCatalog.readHome(home).entries.find(candidate => candidate.value === value || candidate.resolvedModel === value)
          return entry === undefined ? undefined : {
            label: entry.label,
            ...entry.reasoning === undefined ? {} : {
              efforts: entry.reasoning.options.map(option => option.value),
              ...entry.reasoning.default === undefined ? {} : { defaultEffort: entry.reasoning.default },
            },
          }
        }),
      },
      // The eval snapshot reads the scoped config as-is — it is authoritative
      // once provisioned, so a person-edited (or user-mirrored) effort and
      // endpoint report what actually applies, not what the config item
      // would have written. The MODEL is the one exception, and the family's
      // fixed order says why: a set `model` key rides every round's launch,
      // so it beats the file it is about to overrule; with no key, the
      // scoped `default_model` is what runs.
      // The directory is a PARAMETER, not the apply-time capture: a status
      // read (or an evaluation snapshot) of a named scope must report the
      // config that scope's rounds would run with.
      effectiveSettings: async (scopedHome) => {
        const [reasoningEffort, endpoint, autoApprove, defaultModel, cliVersion] = await Promise.all([
          readKimiReasoningEffort(scopedHome).catch(() => undefined),
          resolveEndpoint(scopedHome).catch(() => undefined),
          readKimiAutoApprove(scopedHome).catch(() => false),
          readKimiDefaultModel(scopedHome).catch(() => undefined),
          kimiCliVersion(ctx, scopedHome).catch(() => undefined),
        ])
        // The endpoint in effect: an endpoint credential's own baseUrl (the
        // relay the rounds route at) wins; otherwise the scoped config's
        // managed provider answers, exactly as it always did.
        const baseUrl = hasEndpointCredential(endpoint)
          ? endpoint.baseUrl ?? KIMI_MANAGED_BASE_URL
          : await readKimiBaseUrl(scopedHome).catch(() => undefined)
        // The managed endpoint IS kimi's own service — routing through it is
        // the default, not a pinned custom route.
        const custom = baseUrl !== undefined && baseUrl !== KIMI_MANAGED_BASE_URL
        const baseUrlHost = custom ? endpointHost(baseUrl) : undefined
        const model = resolveModelFor(scopedHome) ?? defaultModel
        const defaultEffort = model === undefined ? undefined : readDefaultEffort(scopedHome, model)
        const effectiveEffort = defaultEffort ?? reasoningEffort
        return {
          drive: face.get().live ? 'live' : 'exec',
          autoApprove,
          ...effectiveEffort !== undefined ? { reasoningEffort: effectiveEffort } : {},
          baseUrlSet: custom,
          ...baseUrlHost !== undefined ? { baseUrlHost } : {},
          ...model !== undefined ? { model } : {},
          ...cliVersion !== undefined ? { cliVersion } : {},
        }
      },
    })
    return () => {
      modelCatalog.dispose()
      disposeProvider()
      disposeHarness()
      liveSwitch.dispose()
    }
  }, 'local-agent-kimi: harness')
}
