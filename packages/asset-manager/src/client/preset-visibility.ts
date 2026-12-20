import { readVisibilityInventory } from '@khorsheed/dsh-client-ui-panel-kit/src/visibility-inventory.ts'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'

export const ASSET_TOOL_ROW_MODULE = '@khorsheed/dsh-asset-manager/tool'

export interface AssetPluginInventorySnapshot {
  readonly entries?: readonly { readonly moduleName: string; readonly enabled?: boolean }[]
  readonly agentPresets?: readonly { readonly id: string; readonly broken?: string; readonly rows: readonly { readonly moduleName: string; readonly enabled?: boolean }[] }[]
}
interface RoomModesLike { presetsOf(sessionId: string): readonly string[] | undefined; subscribe(listener: () => void): () => void }
function grantsRow(group: { readonly rows: readonly { readonly moduleName: string; readonly enabled?: boolean }[] }): boolean {
  return group.rows.some(row => row.moduleName === ASSET_TOOL_ROW_MODULE && row.enabled !== false)
}
function presetOf(row: unknown): string | undefined {
  const value = (row as { projectionValues?: { agentPreset?: unknown }; agentPreset?: unknown } | undefined)?.projectionValues?.agentPreset ?? (row as { agentPreset?: unknown } | undefined)?.agentPreset
  return typeof value === 'string' ? value : undefined
}

export class AssetTabVisibility {
  private composition: AssetPluginInventorySnapshot | null = null
  private readonly listeners = new Set<() => void>()

  constructor(private readonly ctx: Context, pluginInventory: { list: () => Promise<RemoteResult<AssetPluginInventorySnapshot>> } | undefined) {
    if (pluginInventory !== undefined) void readVisibilityInventory(ctx, pluginInventory).then(result => {
      if (!result.ok) return
      this.composition = result.value ?? null
      this.notify()
    }).catch(() => {})
    ctx.effect(() => ctx.sessions.list.subscribe(() => { this.notify() }), 'asset-manager: visibility sessions')
    ;(ctx.inject as (deps: string[], callback: (scoped: Context) => void) => void)(['roomModes'], scoped => {
      const modes = (scoped as unknown as { roomModes: RoomModesLike }).roomModes
      scoped.effect(() => modes.subscribe(() => { this.notify() }), 'asset-manager: visibility room')
    })
  }

  private roomGrants(sessionId: SessionId): boolean {
    let members: readonly string[] = []
    try { members = (this.ctx.get as (name: string) => RoomModesLike | undefined).call(this.ctx, 'roomModes')?.presetsOf(String(sessionId)) ?? [] } catch { members = [] }
    return members.some(id => {
      const member = this.composition?.agentPresets?.find(candidate => candidate.id === id)
      return member !== undefined && member.broken === undefined && grantsRow(member)
    })
  }

  show(sessionId: SessionId | undefined): boolean {
    if (this.composition === null) return true
    if (this.composition.entries?.some(row => row.moduleName === ASSET_TOOL_ROW_MODULE && row.enabled === true) === true) return true
    if (sessionId === undefined) return true
    const preset = presetOf(this.ctx.sessions.list.getSnapshot().byId[sessionId])
    if (preset === undefined) return true
    const group = this.composition.agentPresets?.find(candidate => candidate.id === preset)
    if (group === undefined || group.broken !== undefined) return true
    if (grantsRow(group)) return true
    return this.roomGrants(sessionId)
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  private notify(): void { for (const listener of this.listeners) listener() }
}

export class RegistrationToggle {
  private dispose: (() => void) | undefined
  private ready = false
  constructor(private readonly register: () => () => void, private readonly show: () => boolean) {}
  setReady(ready: boolean): void {
    this.ready = ready
    if (!ready && this.dispose !== undefined) { this.dispose(); this.dispose = undefined }
    this.sync()
  }
  sync(): void {
    if (!this.ready) return
    if (this.show()) this.dispose ??= this.register()
    else if (this.dispose !== undefined) { this.dispose(); this.dispose = undefined }
  }
}
