/**
 * Settings-driven live-driver generations. Toggle OFF drains the retiring
 * generation; new rounds fall back to exec while in-flight rounds finish.
 * Legacy granularity settings are ignored.
 *
 * @module @khorsheed/dsh-local-agent-kimi — internal, unit-tested directly.
 */

import type { KimiNativeConfiguration } from './model-catalog.ts'
import type { Context } from '@deepseek-ai/cordis'
import { LiveDriverGenerations, type SettingsFace } from '@khorsheed/dsh-local-agent'
import type { KimiEndpointAuth } from './endpoint-auth.ts'
import { KimiAcpLiveDriver } from './live-driver.ts'
import type { KimiLiveMirrorGranularity } from './live-driver.ts'

/** The resolved live settings (schema defaults ← YAML base ← user layer). */
export interface KimiLiveSettings {
  live: boolean
  liveMirrorGranularity: KimiLiveMirrorGranularity
  /** The configured model, when the card or the YAML base names one. */
  model?: string
  /** Model identifiers the card has saved before (its input's suggestions). */
  recentModels?: readonly string[]
}

export class LiveDriverSwitch extends LiveDriverGenerations<KimiAcpLiveDriver> {
  /** Process-reclaimed tasks survive generation changes for the diagnostic read. */
  private readonly reclaimedTasks = new Map<string, Set<string>>()

  constructor(
    private readonly memberCtx: Context,
    face: SettingsFace<KimiLiveSettings>,
    liveIdleMs: number | undefined,
    /** Per-spawn member model resolver, handed to every driver generation. */
    model?: (childSessionId: string) => string | undefined,
    /** Per-spawn endpoint credential resolver, handed to every driver generation. */
    endpoint?: (scopeHome: string) => Promise<KimiEndpointAuth>,
  ) {
    super(memberCtx, face, () => new KimiAcpLiveDriver(memberCtx, {
      ...liveIdleMs === undefined ? {} : { liveIdleMs },
      ...model === undefined ? {} : { model },
      ...endpoint === undefined ? {} : { endpoint },
      onReclaimedWithTasks: (childSessionId, taskIds) => { this.noteReclaimed(childSessionId, taskIds) },
    }), 'local-agent-kimi')
  }

  /** Retire one member's active runtime so the next round uses its new model. */
  async retireMemberRuntime(childSessionId: string): Promise<void> {
    await this.activeGeneration()?.retireRuntime(childSessionId)
  }

  memberRuntimeModel(childSessionId: string): string | undefined {
    return this.activeGeneration()?.runtimeModel(childSessionId)
  }

  memberHasRuntime(childSessionId: string): boolean {
    return this.activeGeneration()?.hasRuntime(childSessionId) ?? false
  }

  memberRuntimeConfiguration(childSessionId: string): KimiNativeConfiguration | undefined {
    return this.hostingGeneration(childSessionId)?.runtimeConfiguration(childSessionId)
  }

  private noteReclaimed(childSessionId: string, taskIds: readonly string[]): void {
    const known = this.reclaimedTasks.get(childSessionId) ?? new Set<string>()
    for (const id of taskIds) known.add(id)
    this.reclaimedTasks.set(childSessionId, known)
    try {
      const registry = this.memberCtx.localAgent as { noteBackgroundTasksLost?: (child: string, ids: readonly string[], because: 'process-reclaimed') => void } | undefined
      if (typeof registry?.noteBackgroundTasksLost === 'function') registry.noteBackgroundTasksLost(childSessionId, taskIds, 'process-reclaimed')
    } catch (error) {
      this.memberCtx.logger.warn(`local-agent-kimi: reporting lost background tasks failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  wasReclaimedWith(childSessionId: string, taskId: string): boolean {
    return this.reclaimedTasks.get(childSessionId)?.has(taskId) ?? false
  }

  /** The resident process's task-activity deadline, when it has one. */
  observeBackgroundTasks(childSessionId: string, runningTaskIds: readonly string[]): number | undefined {
    return this.hostingGeneration(childSessionId)?.observeBackgroundTasks(childSessionId, runningTaskIds)
  }
}
