import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { GlobalStandardProps, InjectFace, PropsLocale, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@khorsheed/dsh-asset-manager/remote'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type { AssetAccount, AssetAccountDraft, AssetAttachmentRef, AssetCashflow, AssetDashboard, AssetDraftFxConversion, AssetDraftWarning, AssetImportDraft, AssetOperation, AssetOperationDetail, AssetOperationEvent, AssetOutcome, AssetPerformanceView, AssetPlan, AssetPortfolio, AssetProfile, AssetQuoteSettingsView, AssetSnapshot, AssetValuationDashboard } from '../types.ts'
import type { createAssetStore } from './store.ts'

export type Answer<T> = Promise<RemoteResult<T>>
export interface AssetPanelInjected {
  dashboard: (portfolioId?: string, institution?: string) => Answer<AssetDashboard>
  performance: (portfolioId: string) => Answer<AssetPerformanceView>
  valuation: (portfolioId?: string, institution?: string) => Answer<AssetValuationDashboard>
  refreshValuation: (portfolioId?: string, institution?: string) => Answer<AssetOutcome<AssetValuationDashboard>>
  quoteSettings: () => Answer<AssetQuoteSettingsView>
  saveQuoteSettings: (autoUpdate: boolean) => Answer<AssetQuoteSettingsView>
  saveStockApiKey: (request: { apiKey: string }) => Answer<AssetQuoteSettingsView>
  removeStockApiKey: () => Answer<AssetQuoteSettingsView>
  listSnapshots: (portfolioId?: string, limit?: number) => Answer<{ snapshots: AssetSnapshot[] }>
  getSnapshot: (id: string) => Answer<AssetOutcome<{ snapshot: AssetSnapshot }>>
  listOperations: (request?: { portfolioId?: string; accountId?: string; limit?: number }) => Answer<{ operations: AssetOperation[] }>
  getOperation: (id: string) => Answer<AssetOutcome<{ detail: AssetOperationDetail }>>
  editAccount: (request: {
    id: string
    expectedRevision: string
    asOf: string
    reason?: string | undefined
    patch: Partial<Pick<AssetAccountDraft, 'name' | 'accountHint' | 'institution' | 'totalValue' | 'valuationCurrency' | 'assetClass' | 'currencyExposure' | 'market' | 'liquidity' | 'cash' | 'positions'>>
  }) => Answer<AssetOutcome<{ event: AssetOperationEvent }>>
  undoAccountEdit: (request: { id: string; expectedRevision: string }) => Answer<AssetOutcome<{ event: AssetOperationEvent }>>
  listPortfolios: () => Answer<{ portfolios: AssetPortfolio[] }>
  createPortfolio: (request: { name: string; purpose?: string }) => Answer<AssetOutcome<{ portfolio: AssetPortfolio }>>
  listPlans: (portfolioId: string) => Answer<{ plans: AssetPlan[] }>
  adoptPlan: (id: string) => Answer<AssetOutcome<{ plan: AssetPlan; profile: AssetProfile }>>
  discardPlan: (id: string) => Answer<AssetOutcome<{ id: string }>>
  getDraft: (id: string) => Answer<AssetOutcome<{ draft: AssetImportDraft; warnings: AssetDraftWarning[] }>>
  previewDraftFx: (id: string) => Answer<AssetOutcome<{ draft: AssetImportDraft; conversions: AssetDraftFxConversion[] }>>
  applyDraftFx: (id: string) => Answer<AssetOutcome<{ draft: AssetImportDraft; conversions: AssetDraftFxConversion[] }>>
  listOpenDrafts: (sessionId?: string) => Answer<{ drafts: AssetImportDraft[] }>
  resolveDraft: (id: string, keys: readonly string[]) => Answer<AssetOutcome<{ draft: AssetImportDraft }>>
  updateDraftAccount: (id: string, key: string, patch: Partial<Pick<AssetAccountDraft, 'accountId' | 'totalValue' | 'valueInBase' | 'valuationCurrency' | 'assetClass' | 'currencyExposure' | 'institution' | 'needsReview' | 'unitUnknown' | 'includedInTotal' | 'ignoreReason'>>) => Answer<AssetOutcome<{ draft: AssetImportDraft }>>
  updateDraftPosition: (id: string, accountKey: string, positionKey: string, patch: Partial<Pick<NonNullable<AssetAccountDraft['positions']>[number], 'assetClass' | 'currencyExposure' | 'market' | 'liquidity' | 'needsReview' | 'code' | 'instrumentKey' | 'exchange' | 'quantity' | 'currency' | 'valuationMode' | 'value' | 'valueInBase' | 'includedInTotal' | 'ignoreReason'>>) => Answer<AssetOutcome<{ draft: AssetImportDraft }>>
  updateDraftCashflow: (id: string, cashflow: AssetCashflow) => Answer<AssetOutcome<{ draft: AssetImportDraft }>>
  confirmDraft: (id: string) => Answer<AssetOutcome<{ snapshot: AssetSnapshot }>>
  discardDraft: (id: string) => Answer<AssetOutcome<{ id: string }>>
  undoSnapshot: (id: string) => Answer<AssetOutcome<{ snapshot: AssetSnapshot; draft: AssetImportDraft }>>
  deleteAccount: (id: string) => Answer<AssetOutcome<{ account: AssetAccount }>>
  resetLedger: () => Answer<AssetOutcome<{ reset: true }>>
  saveProfile: (profile: Omit<AssetProfile, 'updatedAt'>) => Answer<AssetOutcome<{ profile: AssetProfile }>>
  readAttachment: (ref: AssetAttachmentRef) => Answer<AssetOutcome<{ data: string; mediaType: string }>>
  isSessionRunning: () => boolean
  watchSessionRunning: (listener: () => void) => () => void
  sendPhotos: (files: readonly File[], text: string) => boolean
  primeConversation: (text: string) => boolean
}

export type AssetPanelProps =
  & { sessionId: SessionId }
  & GlobalStandardProps
  & PropsStore<ReturnType<typeof createAssetStore>>
  & InjectFace<AssetPanelInjected>
  & PropsLocale<'asset-manager'>
