import type { Context } from '@deepseek-ai/cordis'
import { AssetService } from './service.ts'
import { AssetRemoteService } from './remote.ts'

export { AssetService } from './service.ts'
export { AssetRemoteService } from './remote.ts'
export { AssetStore, emptyAssetState, mintAssetId, resolveAssetStateRoot } from './store.ts'
export { buildAssetDashboard, assetDraftWarnings } from './analysis.ts'
export { buildAssetValuation } from './valuation.ts'
export { applyDraftValuation } from './draft-valuation.ts'
export { AssetQuotes, quoteRefreshDue, DEFAULT_STOCK_KEY_REF } from './quotes.ts'
export { AssetImageRefCache, asAssetAttachmentRef } from './image-refs.ts'
export { assetDestinationLine } from './nav-line.ts'
export type { AssetNavParams } from './nav-line.ts'
export * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context { assetManager: AssetService }
}

export const name = 'asset-manager'

export type AssetConfig = import('./service.ts').AssetServiceConfig

export function apply(ctx: Context, config: AssetConfig = {}): void {
  const service = new AssetService(ctx, config)
  ctx.provide('assetManager', service)
  const source = {
    mode: 'assets',
    async list(sessions: readonly { id: string, preset?: string }[]) {
      const sessionIds = sessions.filter(row => row.preset === 'dsh-assets').map(row => row.id)
      return [{ id: 'ledger', title: '资产账本 · Ledger', sessionIds }]
    },
  }
  ctx.inject?.(['personalProjects' as never], scope => {
    const catalog = scope.get('personalProjects' as never) as { register(entry: typeof source): () => void } | undefined
    if (catalog?.register) scope.effect(() => catalog.register(source), 'assets: project discovery')
  })
  ctx.plugin(AssetRemoteService, {})
  service.start()
}
