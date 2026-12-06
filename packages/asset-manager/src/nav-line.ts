import type { AssetDimension } from './types.ts'

export const ASSET_NAV_MARK = '⟦dsh-nav⟧'

export type AssetNavParams =
  | { readonly view: 'overview'; readonly tab?: 'records'; readonly dimension?: AssetDimension; readonly group?: string }
  | { readonly view: 'draft'; readonly draftId: string }
  | { readonly view: 'snapshot'; readonly snapshotId: string }
  | { readonly view: 'account'; readonly accountId: string }
  | { readonly view: 'operation'; readonly operationId: string }
  | { readonly view: 'portfolio'; readonly portfolioId: string; readonly tab?: 'current' | 'plans' }

export interface AssetDestination {
  readonly id: string
  readonly params: AssetNavParams
  readonly label: string
  readonly follow?: 'always'
  readonly card?: { readonly status?: string; readonly awaiting?: boolean; readonly door?: string }
}

export function assetDestinationLine(destination: AssetDestination): string {
  return `${ASSET_NAV_MARK}${JSON.stringify({
    id: destination.id,
    kind: 'asset-manager',
    params: destination.params,
    label: destination.label,
    ...(destination.follow === undefined ? {} : { follow: destination.follow }),
    ...(destination.card === undefined ? {} : { card: destination.card }),
  })}`
}
