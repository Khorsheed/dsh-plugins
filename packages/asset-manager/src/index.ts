import type { Context } from '@deepseek-ai/cordis'
import { AssetService } from './service.ts'
import { AssetRemoteService } from './remote.ts'

export { AssetService } from './service.ts'
export { AssetRemoteService } from './remote.ts'
export { AssetStore, emptyAssetState, mintAssetId, resolveAssetStateRoot } from './store.ts'
export { buildAssetDashboard, assetDraftWarnings } from './analysis.ts'
export { buildAssetValuation } from './valuation.ts'
export { assetDraftFxConversions, assetDraftFxProjectedTotal } from './draft-fx.ts'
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
  ctx.plugin(AssetRemoteService, {})
  service.start()
}
