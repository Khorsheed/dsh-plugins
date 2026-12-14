/**
 * The codex harness's model broker: the member-aware model surface the core
 * gateway routes to (`harnessModel` for the settings card, `memberModel` /
 * `setMemberModel` for the composer picker). It owns the session-level
 * override map — shared with the exec provider (which consults it per round)
 * and the live driver (which binds it at runtime spawn) — and retires a
 * member's resident runtime when a switch leaves it bound to a different
 * model, so the NEXT round respawns onto the new one while the codex thread
 * itself carries over via thread/resume.
 *
 * Resolution order is the family's fixed one (first match wins): override →
 * the delegation's recorded model → the plugin-config `model` (settings) →
 * the scoped config.toml's own `model` (cliDefault) → the account catalog's
 * `isDefault` slug (catalogDefault) → the CLI's built-in default, which names
 * nothing. The catalogDefault layer is the ONE case source `cli-builtin`
 * carries an `effective` model: the app-server probe marks the account's
 * compiled default with `isDefault`, so "follow the CLI default" finally has
 * a name. The `cliDefault` FIELD stays scoped-config-only — the two layers
 * must stay distinguishable (the file is user-editable, the catalog answer is
 * the account's). The pickable vocabulary is what the instance actually
 * knows — settings + cliDefault + the identifiers the scoped config itself
 * carries (profiles) + the app-server `model/list` account catalog (probed,
 * cached, best-effort — see model-catalog.ts) + the card's recent-model
 * memory — never a hardcoded catalog.
 * @module @khorsheed/dsh-local-agent-codex/model-broker
 */

import type { Context } from '@deepseek-ai/cordis'
import { extendModelDirectory } from '@khorsheed/dsh-local-agent'
import { enrichWithOfficialCapabilities, officialHomePath } from './official-catalog.ts'
import type { MemberConfigurationAdapter } from '@khorsheed/dsh-local-agent'
import type { LocalAgentModelBroker, LocalAgentModelInfo, LocalAgentModelDirectory, LocalAgentMemberBinding, LocalAgentMemberConfiguration, LocalAgentResolvedConfiguration } from '@khorsheed/dsh-local-agent/types'
import { listCodexConfigModels, readCodexModel, readCodexReasoningEffort } from './provision.ts'

/** Everything the broker reads or drives, injected so the unit specs stay small. */
export interface CodexModelBrokerDeps {
  /** Host context carrying the family registry (in-flight reads, delegation records). */
  readonly ctx: Context
  /**
   * The settings-layer model for one scoped home: the curated model list's
   * FIRST entry (models.json, edited on the card), then the plugin-config
   * `model` key — blank reads unset.
   */
  readonly settingsModel: (homeDir: string) => string | undefined
  /** The card's per-model default effort, ahead of the scoped CLI configuration. */
  readonly settingsEffort?: (homeDir: string, model: string) => string | undefined
  /**
   * The scope's curated model list (models.json) for the choice vocabulary:
   * non-empty it is the COMPLETE vocabulary (nothing outside the endpoint's
   * served catalog sneaks in); empty falls back to the pre-list chain.
   */
  readonly modelList?: (homeDir: string) => readonly string[]
  /** The card's recent-model memory (the suggestion vocabulary's tail). */
  readonly recentModels: () => readonly string[]
  /**
   * The account catalog cache's SYNC read of the scoped home (see
   * model-catalog.ts): the last completed `model/list` probe's slugs, empty
   * on a cold cache, re-probing in the background when stale. Sits ahead of
   * the recent-model memory in the choice vocabulary.
   */
  readonly catalog: (homeDir: string, cwd?: string) => readonly string[]
  /**
   * The catalog cache's SYNC read of the account's built-in default slug (the
   * `isDefault` entry of the same probe {@link catalog} serves): the layer
   * between the scoped config's `model` and the CLI's unnamed default. When
   * this layer supplies the effective model the source stays `cli-builtin` —
   * it names the CLI's OWN default, not a configured one.
   */
  readonly catalogDefault: (homeDir: string, cwd?: string) => string | undefined
  /** The default scope's scoped home; config discovery reads it live. */
  readonly homeDir: (childSessionId?: string) => string
  readonly cwd?: (childSessionId?: string) => string | undefined
  readonly directory?: (homeDir: string, cwd?: string) => LocalAgentModelDirectory
  readonly refreshDirectory?: (homeDir: string, cwd?: string) => Promise<unknown>
  readonly followDirectory?: (homeDir: string, cwd: string | undefined, signal: AbortSignal) => AsyncIterable<LocalAgentModelDirectory>
  /** Explicit official Codex home whose cache fills only missing reasoning metadata. */
  readonly official?: () => string | undefined
  /** Whether the live driver is on (the member's rounds bind resident runtimes). */
  readonly live: () => boolean
  /**
   * The session-level overrides this broker owns. Shared by reference with the
   * exec provider's per-round resolution and the live driver's spawn binding,
   * so a switch reaches every path without a reload.
   */
  readonly overrides: Map<string, string>
  /**
   * The model the member's live runtime bound at spawn: the identifier,
   * undefined for "bound to no model", null for "no live runtime".
   */
  readonly liveBoundModel: (childSessionId: string) => string | undefined | null
  /** Retire the member's live runtime; the next round respawns onto the new model. */
  readonly retireRuntime: (childSessionId: string) => Promise<void>
}

/** Dedupe the choice vocabulary, dropping unset layers and blanks. */
function dedupeChoices(layers: ReadonlyArray<string | undefined>): string[] {
  const seen = new Set<string>()
  const choices: string[] = []
  for (const layer of layers) {
    const value = layer?.trim()
    if (value === undefined || value === '' || seen.has(value)) continue
    seen.add(value)
    choices.push(value)
  }
  return choices
}

/**
 * Scope the served directory to the surface asking for it (the same helper
 * lives in each provider's broker — fold into the family core when the
 * directory faces next evolve):
 *
 * - memberless (the card's add-model dialog, the invite picker): the
 *   endpoint's served catalog only — the configuration/history extras the
 *   broker's info extension adds for STATUS display must never become add
 *   candidates;
 * - a member whose harness has a curated list: the list IS the vocabulary,
 *   in the list's own order (the same rule `choices` already follows) — a
 *   curated value the endpoint no longer serves stays as a bare row (the
 *   card shows it the same way), and the member's current effective model is
 *   kept visible as a bare entry when it sits outside the list, so a pre-list
 *   binding never renders blank;
 * - a member without a curated list: the legacy extended vocabulary.
 */
function scopeServedDirectory(
  directory: LocalAgentModelDirectory,
  opts: { member: boolean; curated: readonly string[]; current?: string | undefined },
): LocalAgentModelDirectory {
  if (opts.member && opts.curated.length === 0) return directory
  const served = directory.entries.filter(entry => entry.source === 'native')
  if (!opts.member) return { ...directory, entries: served }
  const byValue = new Map(directory.entries.flatMap(entry => entry.resolvedModel === undefined
    ? [[entry.value, entry]] as const
    : [[entry.value, entry] as const, [entry.resolvedModel, entry] as const]))
  // Curated ORDER leads (the card's first row is the default); a curated value
  // the endpoint no longer serves stays listed as a bare row, exactly like the
  // card shows it.
  const entries = opts.curated.map(value => byValue.get(value) ?? { value, label: value, source: 'configuration' as const })
  const current = opts.current?.trim()
  if (current !== undefined && current !== '' && !entries.some(entry => entry.value === current || entry.resolvedModel === current)) {
    entries.push({ value: current, label: current, source: 'configuration' as const })
  }
  return { ...directory, entries }
}

export class CodexModelBroker implements LocalAgentModelBroker {
  constructor(private readonly deps: CodexModelBrokerDeps) {}

  configurationAdapter(binding: LocalAgentMemberBinding): MemberConfigurationAdapter {
    const home = this.deps.ctx.localAgent.homeDir('codex', binding.scope)
    const resolve = async (selection: LocalAgentMemberConfiguration): Promise<LocalAgentResolvedConfiguration> => {
      let directory = this.deps.directory?.(home, binding.cwd)
      if (directory?.status === 'loading') {
        await this.deps.refreshDirectory?.(home, binding.cwd)
        directory = this.deps.directory?.(home, binding.cwd)
      }
      const model = selection.model.mode === 'value' ? selection.model.value
        : (selection.model.mode === 'inherit' ? binding.model : undefined)
          ?? this.deps.settingsModel(home) ?? await readCodexModel(home)
          ?? this.deps.catalogDefault(home, binding.cwd)
      const entry = directory?.entries.find(entry => entry.value === model)
      const explicitEffort = selection.effort.mode === 'value' ? selection.effort.value
        : selection.effort.mode === 'inherit' ? binding.effort : undefined
      const selectedEffort = explicitEffort ?? (model === undefined ? undefined : this.deps.settingsEffort?.(home, model))
      const effort = selectedEffort ?? await readCodexReasoningEffort(home) ?? entry?.reasoning?.default
      // Only a directory that lists the model's efforts can refuse one: a relay
      // whose /models answers 403 (openproxy's codex route) leaves the
      // directory empty while serving the model and its efforts fine, and the
      // member was refused before its turn (5d4f, 10-28).
      if (selectedEffort !== undefined && entry?.reasoning !== undefined && !entry.reasoning.options.some(option => option.value === selectedEffort)) {
        throw new Error('Codex has not advertised this reasoning effort for the selected model; refresh its native directory')
      }
      return { ...model === undefined ? {} : { model }, ...effort === undefined ? {} : { effort } }
    }
    return {
      validate: async selection => { await resolve(selection) },
      prepare: resolve,
      apply: async selection => {
        const resolved = await resolve(selection)
        await this.deps.retireRuntime(binding.childSessionId)
        return resolved
      },
      reconcile: async state => {
        if (this.activeDelegations().includes(binding.childSessionId)) return { active: true, matches: 'unknown', resolved: {} }
        // No request is replayed: retire any idle process, then arm the
        // persisted current selection for the next thread/resume + turn/start.
        await this.deps.retireRuntime(binding.childSessionId)
        return { active: false, matches: 'current', resolved: await resolve(state.current.selection) }
      },
    }
  }

  async modelDirectory(childSessionId?: string, refresh = false): Promise<LocalAgentModelDirectory> {
    const home = this.deps.homeDir(childSessionId)
    if (refresh) await this.deps.refreshDirectory?.(home, this.deps.cwd?.(childSessionId))
    const info = await this.modelInfo(childSessionId, childSessionId === undefined ? undefined : this.deps.ctx.localAgent.getDelegation(childSessionId)?.model)
    const directory = info.directory ?? { entries: [], complete: false, customInput: true, status: 'unsupported', refreshing: false, revision: 0 }
    return scopeServedDirectory(directory, {
      member: childSessionId !== undefined,
      curated: this.deps.modelList?.(home) ?? [],
      current: info.effective,
    })
  }

  async *followModelDirectory(childSessionId: string | undefined, signal: AbortSignal): AsyncIterable<LocalAgentModelDirectory> {
    if (this.deps.followDirectory === undefined) { yield await this.modelDirectory(childSessionId); return }
    for await (const _snapshot of this.deps.followDirectory(this.deps.homeDir(childSessionId), this.deps.cwd?.(childSessionId), signal)) {
      yield await this.modelDirectory(childSessionId)
    }
  }

  /** The member's in-flight rounds. */
  private activeDelegations(): readonly string[] {
    return this.deps.ctx.localAgent.activeDelegations()
  }

  /** The model the member's NEXT spawn binds explicitly: override → recorded → settings. */
  private boundLayer(childSessionId: string): string | undefined {
    const override = this.deps.overrides.get(childSessionId)
    if (override !== undefined) return override
    const record = this.deps.ctx.localAgent.getDelegation(childSessionId)
    const recorded = record?.model?.trim()
    if (recorded !== undefined && recorded !== '') return recorded
    return this.deps.settingsModel(this.deps.homeDir(childSessionId))
  }

  /**
   * Read the model surface. The cliDefault and the discovered identifiers come
   * from the scoped config.toml LIVE (a person-edited file is authoritative);
   * a read failure degrades that layer to absent, never to a guessed value.
   * The account catalog comes from the probe cache SYNCHRONOUSLY (a cold
   * cache reads empty and re-probes in the background — the settings card
   * re-fetches on open, so it never blocks on a CLI boot).
   */
  async modelInfo(childSessionId?: string, delegationModel?: string): Promise<LocalAgentModelInfo> {
    const homeDir = this.deps.homeDir(childSessionId)
    const settings = this.deps.settingsModel(homeDir)
    const [cliDefault, discovered] = await Promise.all([
      readCodexModel(homeDir).catch(() => undefined),
      listCodexConfigModels(homeDir).catch(() => [] as string[]),
    ])
    const override = childSessionId === undefined ? undefined : this.deps.overrides.get(childSessionId)
    const delegation = delegationModel?.trim() === '' ? undefined : delegationModel
    const catalogDefaultRaw = this.deps.catalogDefault(homeDir, this.deps.cwd?.(childSessionId))?.trim()
    const catalogDefault = catalogDefaultRaw === undefined || catalogDefaultRaw === '' ? undefined : catalogDefaultRaw
    const effective = override ?? delegation ?? settings ?? cliDefault ?? catalogDefault
    // The catalogDefault layer keeps source `cli-builtin`: it names the CLI's
    // OWN compiled default (the account's `isDefault` slug), the one case
    // cli-builtin names a model. `cliDefault` stays scoped-config-only, so
    // the two layers stay distinguishable downstream.
    const source = override !== undefined ? 'override'
      : delegation !== undefined ? 'delegation'
        : settings !== undefined ? 'settings'
          : cliDefault !== undefined ? 'cli-config' : 'cli-builtin'
    const inFlight = childSessionId !== undefined && this.activeDelegations().includes(childSessionId)
    // The curated list is the whole vocabulary when non-empty — nothing from
    // outside the endpoint's served catalog sneaks in. Empty falls back to
    // the pre-list chain (native candidates plus configuration and history).
    const curated = this.deps.modelList?.(homeDir) ?? []
    const directory = this.deps.directory === undefined ? undefined : extendModelDirectory(this.deps.directory(homeDir, this.deps.cwd?.(childSessionId)), [settings, cliDefault, ...discovered], curated.length > 0 ? [] : this.deps.recentModels())
    const officialHome = officialHomePath(this.deps.official?.())
    const enriched = directory !== undefined && officialHome !== undefined
      ? { ...directory, entries: await enrichWithOfficialCapabilities(directory.entries, officialHome) }
      : directory
    return {
      ...effective === undefined ? {} : { effective },
      source,
      ...override === undefined ? {} : { override },
      ...delegation === undefined ? {} : { delegation },
      ...settings === undefined ? {} : { settings },
      ...cliDefault === undefined ? {} : { cliDefault },
      ...enriched === undefined ? {} : { directory: enriched },
      choices: curated.length > 0 ? [...curated] : dedupeChoices([settings, cliDefault, ...discovered, ...this.deps.catalog(homeDir, this.deps.cwd?.(childSessionId)), ...this.deps.recentModels()]),
      live: this.deps.live(),
      switchable: !inFlight,
      ...inFlight ? { reason: '成员有进行中的委派轮次，等其完成后再切换模型' } : {},
    }
  }

  /**
   * Set (or clear) the member's session-level override. Same-model is a
   * no-op; a different model with a live runtime bound elsewhere retires the
   * runtime so the next round respawns (the codex thread resumes). Throws
   * while a round is in flight — retiring mid-round would kill the run.
   */
  async setMemberModel(childSessionId: string, model: string | undefined): Promise<void> {
    if (typeof this.deps.ctx.localAgent.setMemberModel === 'function') {
      return this.deps.ctx.localAgent.setMemberModel(childSessionId, model)
    }
    if (this.activeDelegations().includes(childSessionId)) {
      throw new Error(`subagent-codex: 成员有进行中的委派轮次，等其完成后再切换模型 (child session ${childSessionId})`)
    }
    const trimmed = model?.trim()
    const next = trimmed === undefined || trimmed === '' ? undefined : trimmed
    if (this.deps.overrides.get(childSessionId) === next) return
    if (next === undefined) this.deps.overrides.delete(childSessionId)
    else this.deps.overrides.set(childSessionId, next)
    const bound = this.deps.liveBoundModel(childSessionId)
    if (bound !== null && bound !== this.boundLayer(childSessionId)) {
      await this.deps.retireRuntime(childSessionId)
    }
  }
}
