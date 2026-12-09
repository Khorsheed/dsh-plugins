export type AssetClass = 'cash' | 'fixed-income' | 'equity' | 'mixed' | 'other' | 'unknown'
export type AssetDimension = 'class' | 'currency' | 'market' | 'liquidity' | 'institution'
export type Liquidity = 'immediate' | 'short' | 'restricted' | 'long' | 'unknown'

export interface AssetAttachmentRef {
  readonly attachmentId: string
  readonly mediaType: string
  readonly bytes: number
  readonly width: number
  readonly height: number
}

export type AssetEntryKind = 'account' | 'position' | 'summary'
export type AssetIgnoreReason = 'missing-amount' | 'zero-amount' | 'small-amount' | 'manual'

export interface AssetClassification {
  readonly classificationConfidence?: 'high' | 'medium' | 'low' | undefined
  readonly classificationReason?: string | undefined
  readonly classificationSource?: { readonly title: string; readonly url?: string | undefined; readonly asOf?: string | undefined } | undefined
  readonly riskRating?: 'R1' | 'R2' | 'R3' | 'R4' | 'R5' | 'unknown' | undefined
  readonly riskBasis?: 'official' | 'estimated' | 'unknown' | undefined
}

export interface AssetFxConversion {
  readonly pair: string
  readonly rate: number
  readonly asOf: string
  readonly source: string
}

export interface AssetPositionDraft extends AssetClassification {
  readonly key: string
  readonly name: string
  readonly code?: string | undefined
  readonly instrumentKey?: string | undefined
  readonly exchange?: string | undefined
  readonly quantity?: number | undefined
  readonly valuationMode?: 'balance' | 'market' | undefined
  readonly marketPrice?: number | undefined
  readonly marketPriceAsOf?: string | undefined
  readonly marketPriceSource?: string | undefined
  readonly marketValue?: number | undefined
  readonly value?: number | undefined
  readonly valueInBase?: number | undefined
  readonly currency?: string | undefined
  readonly currencyExposure?: string | undefined
  readonly assetClass?: AssetClass | undefined
  readonly market?: string | undefined
  readonly liquidity?: Liquidity | undefined
  readonly holdingProfit?: number | undefined
  readonly needsReview?: boolean | undefined
  readonly includedInTotal?: boolean | undefined
  readonly ignoreReason?: AssetIgnoreReason | undefined
  readonly note?: string | undefined
  readonly sourceAttachments?: readonly AssetAttachmentRef[] | undefined
  readonly fxConversion?: AssetFxConversion | undefined
}

export interface AssetAccountDraft extends AssetClassification {
  readonly key: string
  readonly accountId?: string | undefined
  readonly portfolioId?: string | undefined
  readonly parentKey?: string | undefined
  readonly parentAccountId?: string | undefined
  readonly entryKind?: AssetEntryKind | undefined
  readonly includedInTotal?: boolean | undefined
  readonly ignoreReason?: AssetIgnoreReason | undefined
  readonly amountMissing?: boolean | undefined
  readonly name: string
  readonly accountHint?: string | undefined
  readonly institution?: string | undefined
  readonly sourceTotalValue?: number | undefined
  readonly totalValue: number
  readonly valuationCurrency: string
  readonly valueInBase?: number | undefined
  readonly cash?: number | undefined
  readonly assetClass?: AssetClass | undefined
  readonly currencyExposure?: string | undefined
  readonly market?: string | undefined
  readonly liquidity?: Liquidity | undefined
  readonly positions?: readonly AssetPositionDraft[] | undefined
  readonly sourceAttachments?: readonly AssetAttachmentRef[] | undefined
  readonly needsReview?: boolean | undefined
  readonly unitUnknown?: boolean | undefined
  readonly fxConversion?: AssetFxConversion | undefined
}

export type AssetDraftAccountPatch = Partial<Pick<AssetAccountDraft, 'accountId' | 'totalValue' | 'valueInBase' | 'valuationCurrency' | 'assetClass' | 'currencyExposure' | 'institution' | 'needsReview' | 'unitUnknown' | 'includedInTotal' | 'ignoreReason' | 'sourceAttachments' | 'fxConversion'>>
export type AssetDraftPositionPatch = Partial<Pick<AssetPositionDraft, 'assetClass' | 'currencyExposure' | 'market' | 'liquidity' | 'needsReview' | 'code' | 'instrumentKey' | 'exchange' | 'quantity' | 'currency' | 'valuationMode' | 'value' | 'valueInBase' | 'includedInTotal' | 'ignoreReason' | 'sourceAttachments' | 'fxConversion' | 'marketPrice' | 'marketPriceAsOf' | 'marketPriceSource'>>

export interface AssetCashflow {
  readonly kind: 'none' | 'net' | 'unknown'
  readonly amount: number
  readonly portfolioId?: string | undefined
}

export interface AssetDraftInput {
  readonly draftId?: string | undefined
  readonly sessionId: string
  readonly asOf: string
  readonly accounts: readonly (Omit<AssetAccountDraft, 'key'> & { readonly key?: string | undefined })[]
  readonly cashflow?: AssetCashflow | undefined
}

export interface AssetImportDraft {
  readonly id: string
  readonly snapshotId?: string | undefined
  readonly sessionId: string
  readonly asOf: string
  readonly accounts: readonly AssetAccountDraft[]
  readonly cashflow: AssetCashflow
  readonly resolved: readonly string[]
  readonly status: 'open' | 'confirmed' | 'discarded'
  readonly createdAt: string
  readonly updatedAt: string
}

export interface AssetDraftValuationResult {
  readonly draft: AssetImportDraft
  readonly errors: readonly string[]
  readonly refreshedAt: string
}

export interface AssetSnapshotAccount extends AssetAccountDraft {
  readonly accountId: string
  readonly portfolioId: string
}

export interface AssetSnapshot {
  readonly id: string
  readonly asOf: string
  readonly accounts: readonly AssetSnapshotAccount[]
  readonly cashflow: AssetCashflow
  readonly sourceAttachments: readonly AssetAttachmentRef[]
  readonly createdAt: string
  readonly undoneAt?: string | undefined
}

export interface AssetPortfolio {
  readonly id: string
  readonly name: string
  readonly purpose: string
  readonly createdAt: string
}

export interface AssetAccount {
  readonly id: string
  readonly portfolioId: string
  readonly name: string
  readonly accountHint?: string | undefined
  readonly institution?: string | undefined
  readonly entryKind?: AssetEntryKind | undefined
  readonly deletedAt?: string | undefined
  readonly createdAt: string
}

export interface AssetTarget {
  readonly dimension: 'class' | 'currency' | 'liquidity' | 'single'
  readonly key: string
  readonly min: number
  readonly max: number
}

export interface AssetProfile {
  readonly portfolioId: string
  readonly purpose: string
  readonly horizonMonths?: number | undefined
  readonly targetAnnualReturn?: { readonly min?: number | undefined; readonly max?: number | undefined } | undefined
  readonly maxDrawdown?: number | undefined
  readonly liquidityNeeds?: string | undefined
  readonly baseCurrency: string
  readonly currencyNeeds?: string | undefined
  readonly targets: readonly AssetTarget[]
  readonly returnAssumptions?: readonly AssetReturnAssumption[] | undefined
  readonly source: 'user' | 'acceptedProposal'
  readonly updatedAt: string
}

export interface AssetPlan {
  readonly id: string
  readonly batchId?: string | undefined
  readonly portfolioId: string
  readonly purpose: string
  readonly title: string
  readonly summary: string
  readonly targets: readonly AssetTarget[]
  readonly returnAssumptions?: readonly AssetReturnAssumption[] | undefined
  readonly transition: readonly string[]
  readonly assumptions: readonly string[]
  readonly risks: readonly string[]
  readonly horizonMonths?: number | undefined
  readonly expectedAnnualReturn?: { readonly min?: number | undefined; readonly max?: number | undefined } | undefined
  readonly maxDrawdown?: number | undefined
  readonly baseCurrency: string
  readonly currencyNeeds?: string | undefined
  readonly status: 'proposed' | 'adopted' | 'discarded'
  readonly createdAt: string
  readonly adoptedAt?: string | undefined
}

export interface AssetQuote {
  readonly instrumentKey: string
  readonly price: number
  readonly currency: string
  readonly asOf: string
  readonly fetchedAt: string
  readonly source: string
  readonly priceKind: 'unadjusted'
}

export interface AssetFxRate {
  readonly pair: string
  readonly base: string
  readonly quote: string
  readonly rate: number
  readonly asOf: string
  readonly fetchedAt: string
  readonly source: string
}

export interface AssetQuoteFailure {
  readonly at: string
  readonly message: string
}

export interface AssetQuoteSettings {
  readonly autoUpdate: boolean
  readonly updatedAt?: string | undefined
  readonly lastManualRefreshAt?: string | undefined
  readonly lastScheduledRefreshAt?: string | undefined
}

export interface AssetPositionValuation {
  readonly key: string
  readonly accountId: string
  readonly name: string
  readonly institution: string
  readonly instrumentKey?: string | undefined
  readonly currency: string
  readonly quantity?: number | undefined
  readonly price?: number | undefined
  readonly nativeValue?: number | undefined
  readonly baseValue?: number | undefined
  readonly status: 'valued' | 'stale' | 'manual' | 'unavailable'
  readonly holdingAsOf: string
  readonly quoteAsOf?: string | undefined
  readonly fxAsOf?: string | undefined
  readonly source?: string | undefined
  readonly error?: string | undefined
}

export interface AssetAccountValuation {
  readonly accountId: string
  readonly name: string
  readonly institution: string
  readonly currency: string
  readonly nativeValue?: number | undefined
  readonly baseValue?: number | undefined
  readonly status: 'valued' | 'partial' | 'stale' | 'manual'
  readonly holdingAsOf: string
  readonly positions: readonly AssetPositionValuation[]
}

export interface AssetValuationDashboard {
  readonly baseCurrency: string
  readonly totalValue: number
  readonly unconvertedAccounts: number
  readonly accounts: readonly AssetAccountValuation[]
  readonly positions: readonly AssetPositionValuation[]
  readonly quotes: readonly AssetQuote[]
  readonly fxRates: readonly AssetFxRate[]
  readonly errors: Readonly<Record<string, AssetQuoteFailure>>
  readonly settings: AssetQuoteSettings
  readonly holdingAsOf?: string | undefined
  readonly refreshedAt?: string | undefined
}

export interface AssetQuoteProviderStatus {
  readonly id: string
  readonly available: boolean
  readonly reason?: string | undefined
  readonly credential?: { readonly configured: boolean; readonly writable: boolean; readonly masked?: string | undefined } | undefined
}

export interface AssetQuoteSettingsView {
  readonly settings: AssetQuoteSettings
  readonly providers: { readonly stocks: AssetQuoteProviderStatus; readonly fx: AssetQuoteProviderStatus }
}

export type AssetOperationKind = 'import' | 'edit' | 'undo-edit' | 'remove' | 'profile' | 'plan-adopt'

export type AssetFieldValue = string | number | boolean | null | AssetSnapshotAccount | AssetProfile | readonly AssetPositionDraft[]

export interface AssetFieldChange {
  readonly accountId?: string | undefined
  readonly field: string
  readonly before?: AssetFieldValue | undefined
  readonly after?: AssetFieldValue | undefined
}

export interface AssetOperationEvent {
  readonly id: string
  readonly kind: 'edit' | 'undo-edit' | 'remove' | 'profile'
  readonly portfolioId: string
  readonly accountIds: readonly string[]
  readonly asOf: string
  readonly previousAsOf?: string | undefined
  readonly createdAt: string
  readonly sourceSnapshotId?: string | undefined
  readonly revertsEventId?: string | undefined
  readonly reason?: string | undefined
  readonly changes: readonly AssetFieldChange[]
  readonly before?: AssetSnapshotAccount | undefined
  readonly after?: AssetSnapshotAccount | undefined
  readonly profileBefore?: AssetProfile | undefined
  readonly profileAfter?: AssetProfile | undefined
}

export interface AssetOperation {
  readonly id: string
  readonly kind: AssetOperationKind
  readonly portfolioId: string
  readonly accountIds: readonly string[]
  readonly asOf: string
  readonly createdAt: string
  readonly title: string
  readonly summary: string
}

export interface AssetOperationDetail {
  readonly operation: AssetOperation
  readonly changes: readonly AssetFieldChange[]
  readonly snapshot?: AssetSnapshot | undefined
  readonly event?: AssetOperationEvent | undefined
}

export interface AssetReturnAssumption {
  readonly key: string
  readonly min: number
  readonly max: number
  readonly asOf: string
  readonly source?: string | undefined
  readonly note?: string | undefined
}

export interface AssetCategoryPerformance {
  readonly key: string
  readonly expected?: AssetReturnAssumption | undefined
  readonly actualAnnualized?: number | undefined
  readonly contribution?: number | undefined
  readonly status: 'ready' | 'insufficient'
  readonly reason?: string | undefined
}

export interface AssetPerformanceView {
  readonly status: 'ready' | 'insufficient'
  readonly reason?: string | undefined
  readonly estimated: boolean
  readonly period?: { readonly start: string; readonly end: string; readonly days: number } | undefined
  readonly cumulativeEstimatedReturn?: number | undefined
  readonly twr?: number | undefined
  readonly xirr?: number | undefined
  readonly maxDrawdown?: number | undefined
  readonly categories: readonly AssetCategoryPerformance[]
  readonly expectedPortfolio: { readonly status: 'ready' | 'partial' | 'insufficient'; readonly coveredWeight: number; readonly min?: number | undefined; readonly max?: number | undefined }
  readonly notes: readonly string[]
}

export interface AssetState {
  readonly version: 1
  readonly portfolios: AssetPortfolio[]
  readonly accounts: AssetAccount[]
  readonly snapshots: AssetSnapshot[]
  readonly drafts: AssetImportDraft[]
  readonly profiles: Record<string, AssetProfile>
  readonly plans: AssetPlan[]
  readonly operationEvents: AssetOperationEvent[]
  readonly quotes: Record<string, AssetQuote>
  readonly quoteErrors: Record<string, AssetQuoteFailure>
  readonly fxRates: Record<string, AssetFxRate>
  readonly fxErrors: Record<string, AssetQuoteFailure>
  readonly quoteSettings: AssetQuoteSettings
}

export interface AssetDraftWarning {
  readonly key: string
  readonly kind: 'amount' | 'unit' | 'classification' | 'instrument'
  readonly label: string
  readonly resolved: boolean
}

export interface AssetAllocationSlice {
  readonly key: string
  readonly value: number
  readonly percent: number
  readonly native?: readonly { readonly currency: string; readonly value: number }[] | undefined
}

export interface AssetDrift {
  readonly dimension: AssetTarget['dimension']
  readonly key: string
  readonly current: number
  readonly min: number
  readonly max: number
  readonly status: 'below' | 'within' | 'above' | 'unknown'
}

export interface AssetAccountView {
  readonly account: AssetAccount
  readonly latest: AssetSnapshotAccount
  readonly snapshotId: string
  readonly asOf: string
  readonly revision: string
}

export interface AssetTrendPoint {
  readonly id: string
  readonly asOf: string
  readonly totalValue: number
}

export interface AssetDashboard {
  readonly baseCurrency: string
  readonly totalValue: number
  readonly previousValue: number
  readonly periodChange: number
  readonly netCashflow: number | null
  readonly estimatedReturn: number | null
  readonly asOf?: string | undefined
  readonly marketAsOf?: string | undefined
  readonly accounts: readonly AssetAccountView[]
  readonly allocation: Record<AssetDimension, readonly AssetAllocationSlice[]>
  readonly drift: readonly AssetDrift[]
  readonly profile?: AssetProfile | undefined
  readonly quality: {
    readonly coverage: number
    readonly staleAccounts: number
    readonly pendingWarnings: number
    readonly unconvertedAccounts: number
  }
  readonly trend: readonly AssetTrendPoint[]
  readonly scope?: { readonly institution?: string | undefined } | undefined
}

export interface AssetCapabilities {
  readonly protocolVersion: 1
  readonly hasStorage: boolean
  readonly storageUnavailableReason?: string | undefined
  readonly hasAttachments: boolean
  readonly quotes?: AssetQuoteSettingsView['providers'] | undefined
}

export type AssetErrorCode = 'invalid' | 'not-found' | 'unresolved' | 'duplicate' | 'unavailable' | 'io'
export type AssetOutcome<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: AssetErrorCode; readonly message: string }

export interface AssetDraftResult {
  readonly draft: AssetImportDraft
  readonly duplicateOf?: string | undefined
}

export function assetErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
