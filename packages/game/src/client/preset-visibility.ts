/**
 * The preset-composition visibility of the game right-Sidebar tab type (the
 * canvas dual check, docs/plugin-visibility.md). The tab renders the current
 * session's bound project, so it shows exactly where the session reaches the
 * game tools, by either grant path of the `./agent` entry:
 *
 * 1. **Profile-root mount** — the inventory's `entries` carry an ENABLED
 *   `@khorsheed/dsh-game/agent` row → visible for every session.
 * 2. **Preset mount** (the shipped shape: the root row disabled, the game
 *   preset names the entry) → visible exactly when the CURRENT session's
 *   preset composition names that row.
 * 3. **Room union** — in a room, any member's mode that names the row counts
 *   too (the room's own mode may be 开发 while a member builds the game;
 *   room's `ctx.roomModes`, read structurally — no room dependency).
 *
 * Every unreadable path fails OPEN (visible): no pluginInventory namespace, a
 * pending/failed RPC, a missing or `broken` preset group, a session with no
 * preset, and the no-session home state. Hidden means NOT registered (the
 * guide enumerates the tab-type registry; an opened tab of an unregistered
 * kind renders the host's `tab.unavailable` fallback).
 * @module @khorsheed/dsh-game/client/preset-visibility
 */
import { readVisibilityInventory } from '@khorsheed/dsh-client-ui-panel-kit/src/visibility-inventory.ts'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
// Type-only: pulls the ctx.sessions service merge (ISessions).
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'

/** The criterion's row: the game tools/prompt composition entry. */
export const GAME_AGENT_ROW_MODULE = '@khorsheed/dsh-game/agent'

/**
 * Minimal structural mirror of the official pluginInventory snapshot — the
 * entries slice (root grants) plus the agentPresets slice (preset grants),
 * duck-typed and host-version tolerant.
 */
export interface GamePluginInventorySnapshot {
  readonly entries?: readonly {
    readonly moduleName: string
    readonly enabled?: boolean
  }[]
  readonly agentPresets?: readonly {
    readonly id: string
    readonly broken?: string
    readonly rows: readonly {
      readonly moduleName: string
      readonly enabled?: boolean
    }[]
  }[]
}

/** The room plugin's `ctx.roomModes`, structurally (no dependency on the room package). */
interface RoomModesLike {
  presetsOf: (sessionId: string) => readonly string[] | undefined
  subscribe: (listener: () => void) => () => void
}

/** Whether one preset group mounts any of `modules`. */
function grants(group: { readonly rows: readonly { readonly moduleName: string; readonly enabled?: boolean }[] }, modules: readonly string[]): boolean {
  return group.rows.some(row => modules.includes(row.moduleName) && row.enabled !== false)
}

/** The current session's agent preset, the dual read per host line. */
function presetOf(row: unknown): string | undefined {
  const value = (row as { projectionValues?: { agentPreset?: unknown }; agentPreset?: unknown } | undefined)
    ?.projectionValues?.agentPreset
    ?? (row as { agentPreset?: unknown } | undefined)?.agentPreset
  return typeof value === 'string' ? value : undefined
}

/**
 * The tab's visibility controller: one inventory fetch per page (composition
 * data changes only with preset files, which a reload re-reads anyway),
 * re-evaluated by the toggle on every session switch.
 */
export class GameTabVisibility {
  /** The inventory answer; null while pending/failed and on namespace-less hosts. */
  private composition: GamePluginInventorySnapshot | null = null
  private readonly listeners = new Set<() => void>()

  /**
   * @param ctx - client root context.
   * @param pluginInventory - the OFFICIAL namespace, probed through ctx.get
   *   (never injected — declaring it would pend the whole client on a host
   *   without it, and the criterion must fail open there).
   */
  constructor(
    private readonly ctx: Context,
    pluginInventory: { list: () => Promise<RemoteResult<GamePluginInventorySnapshot>> } | undefined,
  ) {
    if (pluginInventory !== undefined) {
      void readVisibilityInventory(ctx, pluginInventory).then(result => {
        if (!result.ok) return
        this.composition = result.value ?? null
        this.notify()
      }).catch(() => { /* an unreachable inventory reads as no data (fail-open) */ })
    }
    // Session switches re-decide the tab type's registration (the guide
    // enumerates registrations, not components).
    ctx.effect(
      () => ctx.sessions.list.subscribe(() => { this.notify() }),
      'game: tab visibility session follower',
    )
    // A room's roster moves the union (path 3). The deferred arm never fires
    // without the room plugin, and the criterion is then exactly paths 1–2.
    ;(ctx.inject as (deps: string[], callback: (scoped: Context) => void) => void)(['roomModes'], (scoped) => {
      const modes = (scoped as unknown as { roomModes: RoomModesLike }).roomModes
      scoped.effect(() => modes.subscribe(() => { this.notify() }), 'game: tab visibility room follower')
    })
  }

  show(sessionId: SessionId | undefined): boolean {
    return this.grantsAny(sessionId, [GAME_AGENT_ROW_MODULE])
  }

  /**
   * Whether the session reaches any of `modules` by either grant path — the
   * tab's criterion over the game agent row. Every unreadable path fails open, as above.
   */
  grantsAny(sessionId: SessionId | undefined, modules: readonly string[]): boolean {
    if (this.composition === null) return true
    // Path 1: a root-mounted agent row grants the tools to every session —
    // a deployment-level constant, checked before any per-session question.
    if (this.composition.entries?.some(row => modules.includes(row.moduleName) && row.enabled === true) === true) return true
    if (sessionId === undefined) return true
    const preset = presetOf(this.ctx.sessions.list.getSnapshot().byId[sessionId])
    if (preset === undefined) return true
    const group = this.composition.agentPresets?.find(candidate => candidate.id === preset)
    if (group === undefined || group.broken !== undefined) return true
    // Path 2: the preset-mounted row grants this session.
    if (grants(group, modules)) return true
    // Path 3: a room shows what any member's mode reaches. Only readable
    // member modes count: an unknown one leaves the verdict to the room's own.
    const members = (this.ctx.get as (name: string) => RoomModesLike | undefined).call(this.ctx, 'roomModes')?.presetsOf(sessionId) ?? []
    return members.some(id => {
      const member = this.composition?.agentPresets?.find(candidate => candidate.id === id)
      return member !== undefined && member.broken === undefined && grants(member, modules)
    })
  }

  /** Subscribe to criterion-input changes (session switches, the inventory answer). */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private notify(): void {
    for (const listener of this.listeners) listener()
  }
}

/**
 * The tab type's registration toggle (the room template): registers exactly
 * while the criterion passes for the current session and disposes otherwise.
 * Unlike the keyed-slot consumers, the sidebarRightTabs registry is a direct
 * inject — no slot-declaration wait, so the toggle is ready immediately.
 */
export class RegistrationToggle {
  private dispose: (() => void) | undefined
  private ready = false

  /**
   * @param register - mounts the entry and returns its disposer.
   * @param show - the current decision (re-read on every sync).
   */
  constructor(
    private readonly register: () => () => void,
    private readonly show: () => boolean,
  ) {}

  /** The registry is reachable — decisions may register now. */
  setReady(ready: boolean): void {
    this.ready = ready
    if (!ready && this.dispose !== undefined) {
      this.dispose()
      this.dispose = undefined
    }
    this.sync()
  }

  /** Re-evaluate: register while shown and ready, dispose otherwise. */
  sync(): void {
    if (!this.ready) return
    if (this.show()) {
      this.dispose ??= this.register()
    } else if (this.dispose !== undefined) {
      this.dispose()
      this.dispose = undefined
    }
  }
}
