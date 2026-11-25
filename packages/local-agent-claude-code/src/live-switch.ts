/**
 * Settings-driven live-driver generations. Toggle OFF drains the retiring
 * generation; new rounds fall back to exec while in-flight rounds finish.
 * Legacy granularity settings are ignored.
 *
 * @module @khorsheed/dsh-local-agent-claude-code — internal, unit-tested directly.
 */

import type { Context } from '@deepseek-ai/cordis'
import { LiveDriverGenerations, type SettingsFace } from '@khorsheed/dsh-local-agent'
import type { Config } from './index.ts'
import type { ClaudeEndpointAuth } from './endpoint-auth.ts'
import { ClaudeLiveDriver } from './live-driver.ts'
import type { ClaudeLiveMirrorGranularity } from './live-driver.ts'

/** The resolved live settings (schema defaults ← YAML base ← user layer). */
export interface ClaudeLiveSettings {
  live: boolean
  liveMirrorGranularity: ClaudeLiveMirrorGranularity
  /** The configured model, when the card or the YAML base names one. */
  model?: string
  /** Model identifiers the card has saved before (its input's suggestions). */
  recentModels?: readonly string[]
}

/** The Cordis-config inputs every driver generation shares. */
type DriverBase = Pick<Config, 'permissionMode'> & {
  liveIdleMs?: number
  /** Per-spawn endpoint credential resolver, handed to every driver generation. */
  endpoint?: (homeDir: string) => Promise<ClaudeEndpointAuth>
  /** Per-spawn member model resolver, handed to every driver generation. */
  model?: (childSessionId: string, delegationModel?: string) => string | undefined
  /** Pre-spawn scoped-settings.json model scratch (the shared memory). */
  provisionModel?: (homeDir: string, model: string | undefined) => Promise<void>
}

export class LiveDriverSwitch extends LiveDriverGenerations<ClaudeLiveDriver> {
  constructor(ctx: Context, face: SettingsFace<ClaudeLiveSettings>, driverBase: DriverBase) {
    super(ctx, face, () => new ClaudeLiveDriver(ctx, { ...driverBase }), 'local-agent-claude-code')
  }

  /** The generation currently hosting the member, active or draining. */
  hostingDriver(childSessionId: string): ClaudeLiveDriver | undefined {
    return this.hostingGeneration(childSessionId)
  }
}
