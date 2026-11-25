/**
 * Settings-driven live-driver generations. Toggle OFF drains the retiring
 * generation; new rounds fall back to exec while in-flight rounds finish.
 * Legacy granularity settings are ignored.
 *
 * @module @khorsheed/dsh-local-agent-dsh — internal, unit-tested directly.
 */

import type { Context } from '@deepseek-ai/cordis'
import { LiveDriverGenerations, type SettingsFace } from '@khorsheed/dsh-local-agent'
import type { LocalAgentDshConfig } from './index.ts'
import { DshLiveDriver } from './live-driver.ts'
import type { DshLiveMirrorGranularity } from './session-mirror.ts'

/** The resolved `local-agent-dsh` live settings (volatile row config plus card overrides). */
export interface DshLiveSettings {
  live: boolean
  liveMirrorGranularity: DshLiveMirrorGranularity
}

export class LiveDriverSwitch extends LiveDriverGenerations<DshLiveDriver> {
  constructor(
    ctx: Context,
    face: SettingsFace<DshLiveSettings>,
    config: LocalAgentDshConfig,
    extras: {
      /** Per-spawn model resolver, handed to every driver generation. */
      modelFor?: (childSessionId: string) => string | undefined
    } = {},
  ) {
    super(ctx, face, () => new DshLiveDriver(ctx, {
      ...config,
      ...extras.modelFor === undefined ? {} : { modelFor: extras.modelFor },
    }), 'local-agent-dsh')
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
