import { installBootCache, type BootScope } from './boot-cache.ts'
import { installRecent } from './recent.ts'

export const name = 'mobile'
export function apply(ctx: { inject<T>(keys: string[], callback: (scope: T) => void): unknown }): void {
  ctx.inject<BootScope>(['clientModules', 'webServer'], installBootCache)
  ctx.inject(['sessionQuery', 'sessionProjections', 'workspaceRegistry', 'webServer'], installRecent)
}
