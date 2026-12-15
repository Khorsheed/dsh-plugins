/**
 * Settings-driven live-driver generations. Toggle OFF drains the retiring
 * generation; new rounds fall back to exec while in-flight rounds finish.
 * Legacy granularity settings are ignored.
 *
 * @module @khorsheed/dsh-local-agent-codex — internal, unit-tested directly.
 */

import type { Context } from '@deepseek-ai/cordis'
import { LiveDriverGenerations, type SettingsFace } from '@khorsheed/dsh-local-agent'
import type { Config } from './index.ts'
import type { CodexEndpointAuth } from './endpoint-auth.ts'
import { CodexLiveDriver } from './live-driver.ts'
import type { CodexLiveMirrorGranularity } from './live-driver.ts'

/** The resolved live settings (schema defaults ← YAML base ← user layer). */
export interface CodexLiveSettings {
  live: boolean
  liveMirrorGranularity: CodexLiveMirrorGranularity
  /** The configured model, when the card or the YAML base names one. */
  model?: string
  /** Model identifiers the card has saved before (its input's suggestions). */
  recentModels?: readonly string[]
  /** Execution endpoint only, or an explicit official Codex home for missing capabilities. */
  capabilitySource?: 'execution' | 'official-cache'
  /** The official home's models_cache.json, used only when capabilitySource is official-cache. */
  officialHomeDir?: string
}

export class LiveDriverSwitch extends LiveDriverGenerations<CodexLiveDriver> {
  constructor(
    ctx: Context,
    face: SettingsFace<CodexLiveSettings>,
    options: {
      sandbox: Config['sandbox']
      liveIdleMs?: number
      /** Per-spawn model resolver, handed to every driver generation. */
      model?: (childSessionId: string) => string | undefined
      /** Per-spawn endpoint credential resolver, handed to every driver generation. */
      endpoint?: (scopeHome: string) => Promise<CodexEndpointAuth>
    },
  ) {
    super(ctx, face, () => new CodexLiveDriver(ctx, {
      ...options.sandbox === undefined ? {} : { sandbox: options.sandbox },
      ...options.liveIdleMs === undefined ? {} : { liveIdleMs: options.liveIdleMs },
      ...options.model === undefined ? {} : { model: options.model },
      ...options.endpoint === undefined ? {} : { endpoint: options.endpoint },
    }), 'local-agent-codex')
  }

  /** The active runtime's model: undefined for none, null for no active runtime. */
  boundModel(childSessionId: string): string | undefined | null {
    return this.activeGeneration()?.boundModelOf(childSessionId) ?? null
  }

  /** Retire one member's runtime so the next round uses its new model. */
  async retireRuntime(childSessionId: string): Promise<void> {
    await this.activeGeneration()?.retireRuntime(childSessionId)
  }
}
