import { installBootCache, type BootScope } from './boot-cache.ts'

export const name = 'mobile'
export function apply(ctx: { inject(keys: string[], callback: (scope: BootScope) => void): unknown }): void {
  ctx.inject(['clientModules', 'webServer'], installBootCache)
}
