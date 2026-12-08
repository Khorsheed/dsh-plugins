import type { Context } from '@deepseek-ai/cordis'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { AssetService } from './service.ts'
import type { AssetAccount, AssetAccountDraft, AssetAttachmentRef, AssetCapabilities, AssetCashflow, AssetDashboard, AssetDraftInput, AssetDraftResult, AssetDraftWarning, AssetImportDraft, AssetOperation, AssetOperationDetail, AssetOperationEvent, AssetOutcome, AssetPlan, AssetPortfolio, AssetProfile, AssetSnapshot } from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context { assetManagerRemote: AssetRemoteService }
}

export interface AssetRemoteConfig {}

export class AssetRemoteService extends TypertRemoteService<AssetRemoteConfig> {
  static inject = ['assetManager']

  constructor(ctx: Context, _config: AssetRemoteConfig = {}) {
    super(ctx, 'assetManagerRemote', { namespace: 'assetManager' })
  }

  private get core(): AssetService { return this.ctx.assetManager }

  @Remote('capabilities')
  capabilities(): Promise<AssetCapabilities> { return this.core.capabilities() }

  @Remote('dashboard')
  dashboard(request: { portfolioId?: string; institution?: string }): AssetDashboard { return this.core.dashboard(request) }

  @Remote('performance')
  performance(request: { portfolioId: string }): import('./types.ts').AssetPerformanceView { return this.core.performance(request) }

  @Remote('valuation')
  valuation(request: { portfolioId?: string; institution?: string }): import('./types.ts').AssetValuationDashboard { return this.core.valuation(request) }

  @Remote('refreshValuation')
  refreshValuation(request: { portfolioId?: string; institution?: string }): Promise<AssetOutcome<import('./types.ts').AssetValuationDashboard>> { return this.core.refreshValuation(request) }

  @Remote('quoteSettings')
  quoteSettings(): Promise<import('./types.ts').AssetQuoteSettingsView> { return this.core.quoteSettings() }

  @Remote('saveQuoteSettings')
  saveQuoteSettings(request: { autoUpdate: boolean }): Promise<import('./types.ts').AssetQuoteSettingsView> { return this.core.saveQuoteSettings(request) }

  @Remote('saveStockApiKey')
  saveStockApiKey(request: { apiKey: string }): Promise<import('./types.ts').AssetQuoteSettingsView> { return this.core.saveStockApiKey(request) }

  @Remote('removeStockApiKey')
  removeStockApiKey(): Promise<import('./types.ts').AssetQuoteSettingsView> { return this.core.removeStockApiKey() }

  @Remote('listSnapshots')
  listSnapshots(request: { portfolioId?: string; limit?: number }): { snapshots: AssetSnapshot[] } { return this.core.listSnapshots(request) }

  @Remote('getSnapshot')
  getSnapshot(request: { id: string }): AssetOutcome<{ snapshot: AssetSnapshot }> { return this.core.getSnapshot(request) }

  @Remote('listOperations')
  listOperations(request: { portfolioId?: string; accountId?: string; limit?: number }): { operations: AssetOperation[] } { return this.core.listOperations(request) }

  @Remote('getOperation')
  getOperation(request: { id: string }): AssetOutcome<{ detail: AssetOperationDetail }> { return this.core.getOperation(request) }

  @Remote('editAccount')
  editAccount(request: {
    id: string
    expectedRevision: string
    asOf: string
    reason?: string | undefined
    patch: Partial<Pick<AssetAccountDraft, 'name' | 'accountHint' | 'institution' | 'totalValue' | 'valuationCurrency' | 'assetClass' | 'currencyExposure' | 'market' | 'liquidity' | 'cash' | 'positions'>>
  }): Promise<AssetOutcome<{ event: AssetOperationEvent }>> { return this.core.editAccount(request) }

  @Remote('undoAccountEdit')
  undoAccountEdit(request: { id: string; expectedRevision: string }): Promise<AssetOutcome<{ event: AssetOperationEvent }>> { return this.core.undoAccountEdit(request) }

  @Remote('listPortfolios')
  listPortfolios(): { portfolios: AssetPortfolio[] } { return this.core.listPortfolios() }

  @Remote('createPortfolio')
  createPortfolio(request: { name: string; purpose?: string }): Promise<AssetOutcome<{ portfolio: AssetPortfolio }>> { return this.core.createPortfolio(request) }

  @Remote('listPlans')
  listPlans(request: { portfolioId: string }): { plans: AssetPlan[] } { return this.core.listPlans(request) }

  @Remote('proposePlan')
  proposePlan(request: Omit<AssetPlan, 'id' | 'status' | 'createdAt' | 'adoptedAt'>): Promise<AssetOutcome<{ plan: AssetPlan }>> { return this.core.proposePlan(request) }

  @Remote('adoptPlan')
  adoptPlan(request: { id: string }): Promise<AssetOutcome<{ plan: AssetPlan; profile: AssetProfile }>> { return this.core.adoptPlan(request) }

  @Remote('discardPlan')
  discardPlan(request: { id: string }): Promise<AssetOutcome<{ id: string }>> { return this.core.discardPlan(request) }

  @Remote('getDraft')
  getDraft(request: { id: string }): AssetOutcome<{ draft: AssetImportDraft; warnings: AssetDraftWarning[] }> { return this.core.getDraft(request) }

  @Remote('previewDraftFx')
  previewDraftFx(request: { id: string }): Promise<AssetOutcome<{ draft: AssetImportDraft; conversions: import('./types.ts').AssetDraftFxConversion[] }>> { return this.core.previewDraftFx(request) }

  @Remote('applyDraftFx')
  applyDraftFx(request: { id: string }): Promise<AssetOutcome<{ draft: AssetImportDraft; conversions: import('./types.ts').AssetDraftFxConversion[] }>> { return this.core.applyDraftFx(request) }

  @Remote('listOpenDrafts')
  listOpenDrafts(request: { sessionId?: string }): { drafts: AssetImportDraft[] } { return this.core.listOpenDrafts(request) }

  @Remote('upsertDraft')
  upsertDraft(request: AssetDraftInput): Promise<AssetOutcome<AssetDraftResult>> { return this.core.upsertDraft(request) }

  @Remote('resolveDraft')
  resolveDraft(request: { id: string; keys: readonly string[] }): Promise<AssetOutcome<{ draft: AssetImportDraft }>> { return this.core.resolveDraft(request) }

  @Remote('updateDraftAccount')
  updateDraftAccount(request: { id: string; key: string; patch: Partial<Pick<AssetAccountDraft, 'accountId' | 'totalValue' | 'valueInBase' | 'valuationCurrency' | 'assetClass' | 'currencyExposure' | 'institution' | 'needsReview' | 'unitUnknown' | 'includedInTotal' | 'ignoreReason'>> }): Promise<AssetOutcome<{ draft: AssetImportDraft }>> { return this.core.updateDraftAccount(request) }

  @Remote('updateDraftPosition')
  updateDraftPosition(request: { id: string; accountKey: string; positionKey: string; patch: Partial<Pick<NonNullable<AssetAccountDraft['positions']>[number], 'assetClass' | 'currencyExposure' | 'market' | 'liquidity' | 'needsReview' | 'code' | 'instrumentKey' | 'exchange' | 'quantity' | 'currency' | 'valuationMode' | 'value' | 'valueInBase' | 'includedInTotal' | 'ignoreReason'>> }): Promise<AssetOutcome<{ draft: AssetImportDraft }>> { return this.core.updateDraftPosition(request) }

  @Remote('updateDraftCashflow')
  updateDraftCashflow(request: { id: string; cashflow: AssetCashflow }): Promise<AssetOutcome<{ draft: AssetImportDraft }>> { return this.core.updateDraftCashflow(request) }

  @Remote('confirmDraft')
  confirmDraft(request: { id: string }): Promise<AssetOutcome<{ snapshot: AssetSnapshot }>> { return this.core.confirmDraft(request) }

  @Remote('discardDraft')
  discardDraft(request: { id: string }): Promise<AssetOutcome<{ id: string }>> { return this.core.discardDraft(request) }

  @Remote('undoSnapshot')
  undoSnapshot(request: { id: string }): Promise<AssetOutcome<{ snapshot: AssetSnapshot; draft: AssetImportDraft }>> { return this.core.undoSnapshot(request) }

  @Remote('deleteAccount')
  deleteAccount(request: { id: string }): Promise<AssetOutcome<{ account: AssetAccount }>> { return this.core.deleteAccount(request) }

  @Remote('resetLedger')
  resetLedger(): Promise<AssetOutcome<{ reset: true }>> { return this.core.resetLedger() }

  @Remote('saveProfile')
  saveProfile(request: Omit<AssetProfile, 'updatedAt'>): Promise<AssetOutcome<{ profile: AssetProfile }>> { return this.core.saveProfile(request) }

  @Remote('readAttachment')
  readAttachment(request: AssetAttachmentRef): Promise<AssetOutcome<{ data: string; mediaType: string }>> { return this.core.readAttachment(request) }
}

export default AssetRemoteService
