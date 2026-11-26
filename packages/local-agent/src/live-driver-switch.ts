import type { Context } from '@deepseek-ai/cordis'
import type { SettingsFace } from './settings-face.ts'

/** The generation lifecycle the core can own without knowing a provider's transport. */
export interface LiveDriverGeneration {
  hasRuntime(childSessionId: string): boolean
  drain(): Promise<void>
  disposeAll(): Promise<void>
}

export interface LiveDriverSettings {
  readonly live: boolean
}

/** One active driver generation and the generations draining behind it. */
export class LiveDriverGenerations<G extends LiveDriverGeneration> {
  private liveOn = false
  private active: G | undefined
  private readonly draining = new Set<G>()
  private readonly unwatch: () => void

  constructor(
    private readonly ctx: Context,
    face: SettingsFace<LiveDriverSettings>,
    private readonly create: () => G,
    private readonly owner: string,
  ) {
    this.apply(face.get())
    this.unwatch = face.watch((next) => { this.apply(next) })
  }

  protected activeGeneration(): G | undefined { return this.active }

  protected hostingGeneration(childSessionId: string): G | undefined {
    if (this.active?.hasRuntime(childSessionId) === true) return this.active
    for (const retiring of this.draining) {
      if (retiring.hasRuntime(childSessionId)) return retiring
    }
    return undefined
  }

  /** A draining generation still hosting the member blocks the next one from double-loading it. */
  readonly resolve = (childSessionId: string): G | undefined => {
    if (this.active === undefined) return undefined
    for (const retiring of this.draining) {
      if (retiring.hasRuntime(childSessionId)) return undefined
    }
    return this.active
  }

  private apply(next: LiveDriverSettings): void {
    if (next.live === this.liveOn) return
    this.liveOn = next.live
    const retiring = this.active
    this.active = next.live ? this.create() : undefined
    if (retiring === undefined) return
    this.draining.add(retiring)
    void retiring.drain().then(
      () => { this.draining.delete(retiring) },
      (error: unknown) => {
        this.draining.delete(retiring)
        this.ctx.logger.warn(`${this.owner}: live driver drain failed: ${error instanceof Error ? error.message : String(error)}`)
      },
    )
  }

  dispose(): void {
    this.unwatch()
    void this.active?.disposeAll()
    for (const retiring of this.draining) void retiring.disposeAll()
    this.draining.clear()
  }
}
