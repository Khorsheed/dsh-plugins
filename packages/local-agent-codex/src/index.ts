/**
 * Codex harness instantiation of the local-agent family. Registers the
 * `codex` harness into the core registry: scoped home under the shared homes
 * root (`CODEX_HOME`), endpoint-key authentication (endpoint-auth.ts — no web
 * login anywhere), and rollout-file session records.
 * Delegation mounts through the `codex-local` provider (one-shot
 * `codex exec` under the scoped home); the bundle patch's
 * `tool-subagent-codex-local` row puts the tool on the profile root, so
 * every agent preset can delegate.
 *
 * @module @khorsheed/dsh-local-agent-codex
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import type {} from '@deepseek-ai/dsh-settings'
import { credentialHint, firstModelOf, readModelList, readModelListSync, settingsFace, vol, writeModelList } from '@khorsheed/dsh-local-agent'
import * as modelListStore from '@khorsheed/dsh-local-agent'
import type {} from '@khorsheed/dsh-local-agent'
import type { LocalAgentUnrecordedDeclaration } from '@khorsheed/dsh-local-agent'
import { endpointHost } from '@khorsheed/dsh-local-agent/types'
import { CodexCliProvider, codexCliVersion } from './codex-cli-provider.ts'
import {
  checkCodexEndpoint,
  clearEndpointAuth,
  endpointAuthFileExists,
  endpointAuthStamp,
  hasEndpointCredential,
  readEndpointAuthFile,
  resolveEndpointAuth,
  writeEndpointAuth,
  type CodexEndpointAuth,
} from './endpoint-auth.ts'
import { DEFAULT_LIVE_IDLE_MS } from './live-driver.ts'
import { LiveDriverSwitch } from './live-switch.ts'
import type { CodexLiveSettings } from './live-switch.ts'
import { CodexModelBroker } from './model-broker.ts'
import { CodexModelCatalog } from './model-catalog.ts'
import { listCodexSessions } from './records.ts'
import { readCodexModelTiming } from './timing.ts'
import { provisionCodexConfig, readCodexBaseUrl, readCodexModel, readCodexReasoningEffort } from './provision.ts'

/**
 * What codex never reports (batch 5 S1), copied onto every execution's
 * `local-agent/execution` end record:
 * - exec: `codex exec --json` marks no call boundary and carries usage only
 *   on `turn.completed`, which the mirror hangs on the round's last non-tool
 *   line (codex-cli-provider.ts `appendCodexResponse`) — `call-boundaries`
 *   and `per-call-usage`; its item types (`parseCodexJsonStream`) include no
 *   compaction item, so an auto-compaction's summary call is an
 *   `internal-calls`.
 * - live: an auto-compaction inside a round arrives as a `contextCompaction`
 *   item; its spend rides a linked usage-host step and the compaction fact,
 *   while other calls internal to the CLI remain `internal-calls`. Call
 *   boundaries ARE on the wire (`thread/tokenUsage/updated`).
 * - compact: `thread/compact/start` writes a `local-agent/compaction` with
 *   the call's usage — nothing declared.
 */
export const CODEX_UNRECORDED: LocalAgentUnrecordedDeclaration = {
  exec: ['call-boundaries', 'per-call-usage', 'internal-calls'],
  live: ['internal-calls'],
}

/** Stable Cordis plugin name; the bundle patch row id. */
export const name = 'local-agent-codex'

/**
 * Boot delay before the model catalog's eager warmup probe fires. The probe
 * fetches the endpoint's served model list AND spawns a `codex app-server`
 * (the native metadata side) — cheap, but not free — so it waits out the
 * boot storm instead of competing with it, and the FIRST settings-card open
 * usually hits a warm cache. A card opened before the timer fires simply
 * triggers the probe itself (the read path's lazy kick), so the delay never
 * costs correctness. Kept short: a setting visible within seconds of boot.
 */
export const CATALOG_WARMUP_DELAY_MS = 1_500

/** Services required before the harness can register. */
export const inject = ['localAgent', 'subagents', 'subprocess', 'settings']

/** Plugin config: the sandbox mode fresh delegations default to, plus the live driver. */
export interface Config {
  /**
   * An explicit Codex sandbox policy for `codex exec` / app-server threads.
   * Unset (the default), each member runs under its own session's sandbox
   * mode — the access the session shows.
   */
  sandbox?: 'read-only' | 'workspace-write' | 'danger-full-access'
  /**
   * Deployment-level endpoint credential: the relay's base URL (an
   * OpenAI-compatible `/v1` root, e.g. a proxy relay). Merged per field UNDER
   * the scope's own `endpoint-auth.json` (the settings card writes that file
   * through the endpointAuth face). A scope with an endpoint key
   * authenticates by endpoint — the round's argv routes at the relay; a scope
   * without one is unauthenticated (there is no login flow).
   */
  baseUrl?: string
  /**
   * Deployment-level endpoint key (the custom provider's `env_key` value,
   * sent as `Authorization: Bearer`). See {@link baseUrl} for the merge
   * order. Absent everywhere = unauthenticated.
   */
  apiKey?: string
  /**
   * The model every delegation round starts the CLI with (`codex exec -m
   * <model>`, and `-c model=…` for the resident app-server). Absent — the
   * default — passes NO model flag at all: the scoped `config.toml`'s own
   * `model`, or codex's built-in default with none, decides exactly as it did
   * before this key existed. The settings card writes the same key, so a
   * change applies to the next round without a reload.
   */
  model?: string
  /**
   * Live driver: keep one resident `codex app-server` process per member and
   * drive turns over the app-server wire (runtime-level interrupt, push-mode
   * mirroring) instead of one `codex exec` process per round. Default off;
   * the exec one-shot stays the fallback whenever the channel cannot come up.
   */
  live?: boolean
  /** Idle lifetime of an unused resident runtime before reclaim. */
  liveIdleMs?: number
  /** @deprecated Accepted for old profiles; live output is always incremental. */
  liveMirrorGranularity?: 'event' | 'token'
  /** Model identifiers the settings card saved before (settings field). */
  recentModels?: readonly string[]
  /** Execution endpoint only, or an explicit official Codex home for missing capabilities. */
  capabilitySource?: 'execution' | 'official-cache'
  /** The official home's models_cache.json, used only when capabilitySource is official-cache. */
  officialHomeDir?: string
}

/** The settings row id: the namespace `settings/document-updated` emits for this provider. */
const SETTINGS_NAMESPACE = 'local-agent-codex'

// The settings fields (`live`, `liveMirrorGranularity`, `model`,
// `recentModels`) ride the plugin Config marked `.volatile()`: the
// SettingsForms writes hot-track the running fiber's Volatile references
// without a remount. `model` deliberately carries NO default: an unset key
// must resolve to undefined, which is what keeps the pre-key behavior
// byte-identical.
// Bare `z` annotation: `z<Config>` fails schemastery 3.18.4's variance under
// exactOptionalPropertyTypes (TS2375) and dropping the annotation trips
// TS2742; the interface stays the apply signature's contract.
export const Config: z = z.object({
  sandbox: z.union([
    z.const('read-only'),
    z.const('workspace-write'),
    z.const('danger-full-access'),
  ]),
  // The deployment-level endpoint pair is plain config (never volatile): it
  // is the profile row's business, and the card writes the scope's own file.
  baseUrl: z.string(),
  apiKey: z.string(),
  model: z.string().volatile(),
  live: z.boolean().default(true).volatile(),
  liveIdleMs: z.number().default(DEFAULT_LIVE_IDLE_MS),
  liveMirrorGranularity: z.union([z.const('event'), z.const('token')]).default('token').volatile(),
  recentModels: z.array(z.string()).default([]).volatile(),
  capabilitySource: z.union([z.const('execution'), z.const('official-cache')]).default('execution').volatile(),
  officialHomeDir: z.string().default('~/.codex').volatile(),
})

/** The sandbox policy a fresh delegation defaults to. */
export const DEFAULT_SANDBOX: NonNullable<Config['sandbox']> = 'workspace-write'

/**
 * Register the Codex harness into the local-agent registry.
 * @param ctx - plugin context carrying the registry.
 * @param config - plugin config; `sandbox` selects the `codex exec` policy.
 */
export function apply(ctx: Context, config: Config): void {
  ctx.effect(() => {
    const sandbox = config.sandbox ?? DEFAULT_SANDBOX
    const homeDir = ctx.localAgent.homeDir('codex')
    // Provision the scoped config (and sweep the web-login era's leftover
    // auth.json — the harness no longer consults it).
    void provisionCodexConfig(homeDir).catch((error: unknown) => {
      ctx.logger.warn(`local-agent-codex: config.toml provisioning failed: ${error instanceof Error ? error.message : String(error)}`)
    })
    // The live driver is settings-driven: the settings card's toggle (user
    // layer over the YAML composition base) swaps driver generations without
    // a reload. Toggling OFF drains the retiring generation — new rounds fall
    // back to exec, in-flight rounds finish on their runtime, idle runtimes
    // are reclaimed at once. Legacy granularity settings are accepted but ignored.
    // The settings face reads the row config's volatile fields and re-reads
    // on `settings/document-updated`, hot-applying the card's writes without
    // a reload.
    const readSettings = (): CodexLiveSettings => {
      const model = vol(config.model)
      const recentModels = vol(config.recentModels)
      return {
        live: vol(config.live) ?? true,
        liveMirrorGranularity: vol(config.liveMirrorGranularity) ?? 'token',
        ...model === undefined ? {} : { model },
        ...recentModels === undefined ? {} : { recentModels },
        capabilitySource: vol(config.capabilitySource) ?? 'execution',
        officialHomeDir: vol(config.officialHomeDir) ?? '~/.codex',
      }
    }
    const face = settingsFace<CodexLiveSettings>(ctx, {
      namespace: SETTINGS_NAMESPACE,
      // Card writes live in the harness's own store (card-settings.ts), never the profile patch.
      harness: 'codex',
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
      resolveModelFor(ctx.localAgent.homeDir('codex', scope))
    // The member-level model surface: the composer picker's session-level
    // overrides (in-memory, deliberately lost on a host restart), shared by
    // reference with the broker (which writes them), the exec provider (which
    // consults them per round), and the live driver (which binds them at
    // runtime spawn). A switch on a member with a live runtime bound to a
    // different model retires that runtime — the next round respawns onto the
    // new model while the codex thread itself resumes.
    const memberModelOverrides = new Map<string, string>()
    // The endpoint credential's deployment level: the plugin config pair,
    // merged per field UNDER the scope's own endpoint-auth.json at resolve
    // time. Resolved PER READ against the scope's home — a card write (which
    // lands in the file through the endpointAuth face) takes effect on the
    // next round with no reload.
    const endpointConfig: CodexEndpointAuth = {
      ...config.baseUrl === undefined ? {} : { baseUrl: config.baseUrl },
      ...config.apiKey === undefined ? {} : { apiKey: config.apiKey },
    }
    const resolveEndpoint = (scopeHome: string): Promise<CodexEndpointAuth> =>
      resolveEndpointAuth(scopeHome, endpointConfig)
    const modelCatalog = new CodexModelCatalog({
      spawn: spec => ctx.subprocess.spawn(spec),
      warn: message => ctx.logger.warn(message),
      endpoint: resolveEndpoint,
      official: () => face.get().capabilitySource === 'official-cache' ? face.get().officialHomeDir : undefined,
    })
    // Eager warmup: kick one background probe of the DEFAULT scoped home
    // shortly after apply completes (never blocking it — read() is the
    // synchronous cache read whose only side effect is the background
    // re-probe), so the first settings-card open usually serves the warm
    // cache instead of reading an empty one and waiting a TTL window. Named
    // scopes keep the lazy path: their first modelInfo read probes on demand.
    // The timer is unref'd (it must not hold the host process open) and
    // cleared on dispose (an unloaded plugin spawns nothing).
    const warmup = setTimeout(() => {
      void modelCatalog.read(homeDir)
    }, CATALOG_WARMUP_DELAY_MS)
    warmup.unref()
    const liveSwitch = new LiveDriverSwitch(ctx, face, {
      // Only an explicit policy overrides the member's session mode.
      sandbox: config.sandbox,
      // The member's scope decides whose list answers: a named scope's
      // rounds read that scope's models.json, exactly like its endpoint
      // credential.
      model: childSessionId => memberModelOverrides.get(childSessionId)
        ?? resolveModel((ctx.localAgent.memberBinding?.(childSessionId) ?? ctx.localAgent.getDelegation(childSessionId))?.scope),
      endpoint: resolveEndpoint,
      ...config.liveIdleMs === undefined ? {} : { liveIdleMs: config.liveIdleMs },
    })
    const modelBroker = new CodexModelBroker({
      ctx,
      settingsModel: resolveModelFor,
      settingsEffort: readDefaultEffort,
      modelList: homeDir => readModelListSync(homeDir),
      recentModels: () => face.get().recentModels ?? [],
      homeDir: childSessionId => ctx.localAgent.homeDir('codex', childSessionId === undefined ? undefined : (ctx.localAgent.memberBinding?.(childSessionId) ?? ctx.localAgent.getDelegation(childSessionId))?.scope),
      cwd: childSessionId => childSessionId === undefined ? undefined : (ctx.localAgent.memberBinding?.(childSessionId) ?? ctx.localAgent.getDelegation(childSessionId))?.cwd,
      directory: (home, cwd) => modelCatalog.directory(home, cwd),
      refreshDirectory: (home, cwd) => modelCatalog.refresh(home, cwd),
      followDirectory: (home, cwd, signal) => modelCatalog.follow(home, signal, cwd),
      official: () => face.get().capabilitySource === 'official-cache' ? face.get().officialHomeDir : undefined,
      live: () => face.get().live,
      overrides: memberModelOverrides,
      liveBoundModel: childSessionId => liveSwitch.boundModel(childSessionId),
      retireRuntime: childSessionId => liveSwitch.retireRuntime(childSessionId),
      // The account catalog probe is LAZY per read: read() serves the cache
      // and kicks a background probe when stale; the apply above warms the
      // default scope's cache so the first card open usually hits it.
      catalog: (scopedHome, cwd) => modelCatalog.read(scopedHome, cwd),
      // The account's built-in default slug (the probe's isDefault entry) —
      // the layer that names the CLI's compiled default, read off the same
      // cache.
      catalogDefault: (scopedHome, cwd) => modelCatalog.readDefault(scopedHome, cwd),
    })
    const provider = new CodexCliProvider(ctx, config.sandbox, liveSwitch.resolve, resolveModel, childSessionId => memberModelOverrides.get(childSessionId), resolveEndpoint)
    const disposeProvider = ctx.subagents.registerProvider(provider)
    const disposeHarness = ctx.localAgent.register({
      prepareMember: async ({ binding, childSession, configuration, signal }) => {
        const driver = liveSwitch.resolve(binding.childSessionId)
        if (driver === undefined || driver.disabled) throw new Error('Enable the native live harness before preparing a coordinator')
        await driver.prepare({ cwd: binding.cwd, homeDir: ctx.localAgent.homeDir('codex', binding.scope), childSession,
          parentSessionId: binding.parentSessionId, configuration: configuration.resolved,  }, signal)
      },
      // The room's 重新载入: a fresh process on the same CLI session, no prompt.
      reloadMember: (childSessionId, hooks) => liveSwitch.resolve(childSessionId)?.reloadMember(childSessionId, hooks),
      // The room's 立即载入 (no process yet): a fresh `codex app-server` on
      // the recorded thread (thread/resume), no turn — the spec a resume
      // round would build (sandbox, start model), from the durable record.
      canStartMember: childSessionId => liveSwitch.resolve(childSessionId)?.canStartMember(childSessionId) ?? false,
      startMember: async ({ binding, childSession, resume, configuration }) => {
        const driver = liveSwitch.resolve(binding.childSessionId)
        if (driver === undefined || driver.disabled) return 'no-process'
        const startModel = configuration === undefined ? memberModelOverrides.get(binding.childSessionId) ?? binding.model : configuration.resolved.model
        return await driver.startMember({ cwd: binding.cwd, homeDir: ctx.localAgent.homeDir('codex', binding.scope), childSession,
          parentSessionId: binding.parentSessionId, sandbox: provider.sandboxFor(childSession, binding.parentSessionId), resume,
          ...startModel === undefined ? {} : { startModel },
          ...configuration === undefined ? {} : { configuration: configuration.resolved } })
      },
      name: 'codex',
      displayName: 'Codex',
      homeEnvVar: 'CODEX_HOME',
      unrecorded: CODEX_UNRECORDED,
      delegationProvider: 'codex-local',
      modelBroker,
      // The settings card's curated model list (the default scope's
      // models.json; named scopes carry their own, read per round).
      modelList: {
        read: home => readModelList(home),
        write: (home, models) => writeModelList(home, models),
      },
      // No `login` declaration: the harness authenticates by endpoint key
      // (endpoint-auth.ts), so the core reports the harness as not loginable
      // and `/codex login` answers that there is no login flow — no browser,
      // no device code, nothing to authorize inside a container.
      records: { listSessions: homeDir => listCodexSessions(homeDir) },
      timing: { read: readCodexModelTiming },
      // A NAMED scope's directory is provisioned through this hook when the
      // registry materializes it — the same `config.toml` storage pin the
      // default scope gets from the apply above.
      provision: scopedHome => provisionCodexConfig(scopedHome).then(() => {}),
      // Endpoint-key only: a scope is authenticated when its resolved
      // endpoint (scope file over plugin config) carries a non-empty key.
      // The web login is gone — provisioning sweeps its leftover auth.json,
      // so a stale grant can never keep a round alive past the upgrade.
      // The verdict rides the family's credential grades untouched — a
      // completed round grades `verified`, a round's 401 grades `rejected`
      // until the credential marker's mtime moves past the mark.
      isAuthenticated: async (home) => hasEndpointCredential(await resolveEndpoint(home)),
      // The settings card's verify button: a cheap token-free probe of the
      // SAVED endpoint (the reply tells the user to save first when a
      // credential is missing). Session-less via the gateway Remote.
      checkEndpoint: home => resolveEndpoint(home).then(endpoint => checkCodexEndpoint(endpoint)),
      // The settings card's credential form: read the resolved per-field
      // state (presence plus a masked key hint), write edits into the scope's own
      // endpoint-auth.json — the harness's 0600 store, never the profile
      // patch document. A cleared field falls back to the config pair; the
      // file-only `wireApi` survives card writes through the merge.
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
          // applies to codex's Bearer key and is refused loudly by the merge
          // below (ignored here so the shared face stays usable).
          for (const [field, value] of Object.entries(fields)) {
            if (field !== 'baseUrl' && field !== 'apiKey') continue
            if (value === undefined) continue
            const trimmed = typeof value === 'string' ? value.trim() : ''
            if (value === null || trimmed === '') delete next[field]
            else next[field] = trimmed
          }
          if (Object.keys(next).length === 0) await clearEndpointAuth(home)
          else await writeEndpointAuth(home, next)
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
        throw new Error('codex has no scoped endpoint-auth.json to clear — the credential comes from the settings card or the profile row (baseUrl/apiKey); clear it there instead')
      },
      // The eval snapshot: the sandbox policy comes from the plugin config
      // (it rides every spawn argv); effort and endpoint are read live from
      // the scoped config, which codex itself reads — a person-edited value
      // is exactly what the rounds run with. The model follows the family's
      // fixed order: the scope's curated list (its first entry) before the
      // plugin config key before the scoped config's own `model`, absent
      // when none names one.
      // The directory is a PARAMETER, not the apply-time capture: a status
      // read (or an evaluation snapshot) of a named scope must report the
      // config that scope's rounds would run with, which is the config in
      // that scope's own directory.
      effectiveSettings: async (scopedHome) => {
        const [reasoningEffort, endpoint, scopedModel, cliVersion] = await Promise.all([
          readCodexReasoningEffort(scopedHome).catch(() => undefined),
          resolveEndpoint(scopedHome).catch(() => undefined),
          readCodexModel(scopedHome).catch(() => undefined),
          codexCliVersion(ctx, scopedHome).catch(() => undefined),
        ])
        // The endpoint in effect: an endpoint credential's own baseUrl (the
        // relay the rounds route at) wins; with no credential the scoped
        // config.toml's custom provider answers, as it always did.
        const baseUrl = hasEndpointCredential(endpoint)
          ? endpoint.baseUrl
          : await readCodexBaseUrl(scopedHome).catch(() => undefined)
        const model = resolveModelFor(scopedHome) ?? scopedModel
        const defaultEffort = model === undefined ? undefined : readDefaultEffort(scopedHome, model)
        const effectiveEffort = defaultEffort ?? reasoningEffort
        const baseUrlHost = baseUrl !== undefined ? endpointHost(baseUrl) : undefined
        return {
          drive: face.get().live ? 'live' : 'exec',
          sandbox,
          ...effectiveEffort !== undefined ? { reasoningEffort: effectiveEffort } : {},
          baseUrlSet: baseUrl !== undefined,
          ...baseUrlHost !== undefined ? { baseUrlHost } : {},
          ...model !== undefined ? { model } : {},
          ...cliVersion !== undefined ? { cliVersion } : {},
        }
      },
      subcommand: (input: string, invocation: CommandInvocation): Promise<CommandResult> | undefined => {
        const [verb] = input.split(/\s+/)
        if (verb === 'sessions') {
          return listCodexSessions(invocation.agent.ctx.localAgent.homeDir('codex'))
            .then(records => ({
              kind: 'success',
              text: records.length === 0
                ? 'No codex sessions in the scoped home yet.'
                : records.map(r => `${r.id} ${r.workDir}`).join('\n'),
            }))
        }
        return undefined
      },
    })
    return () => {
      clearTimeout(warmup)
      modelCatalog.dispose()
      disposeProvider()
      disposeHarness()
      liveSwitch.dispose()
    }
  }, 'local-agent-codex: harness')
}
