import type { Context } from '@deepseek-ai/cordis'
import { buildAssetDashboard, assetDraftWarnings, assetIncludedPositions, assetPositionNativeValue } from './analysis.ts'
import { AssetStore, emptyAssetState, mintAssetId } from './store.ts'
import { AssetQuotes, type AssetQuoteConfig } from './quotes.ts'
import { buildAssetValuation } from './valuation.ts'
import { applyDraftValuation, convertDraftPosition, draftQuoteAccounts, MANUAL_VALUATION_SOURCE, repriceDraftAccount } from './draft-valuation.ts'
import { buildAssetPerformance } from './performance.ts'
import type {
  AssetAccount,
  AssetAccountDraft,
  AssetAttachmentRef,
  AssetCapabilities,
  AssetCashflow,
  AssetDashboard,
  AssetDraftAccountPatch,
  AssetDraftPositionPatch,
  AssetDraftValuationResult,
  AssetQuoteSettingsView,
  AssetValuationDashboard,
  AssetDraftInput,
  AssetDraftResult,
  AssetImportDraft,
  AssetIgnoreReason,
  AssetOperation,
  AssetOperationDetail,
  AssetOperationEvent,
  AssetOutcome,
  AssetPerformanceView,
  AssetPositionDraft,
  AssetPlan,
  AssetPortfolio,
  AssetProfile,
  AssetSnapshot,
  AssetState,
  AssetTarget,
} from './types.ts'
import { assetErrorMessage } from './types.ts'
import { diffAssetAccounts, getAssetOperation, listAssetOperations } from './operations.ts'
import { isReconciliationAccount, isReconciliationPosition, normalizeDraftAccount, normalizeOpenDraft } from './draft-entries.ts'

interface AttachmentsSlice {
  readImage(ref: AssetAttachmentRef): Promise<{ data: Uint8Array; ref: { mediaType: string } }>
}

function ok<T>(value: T): AssetOutcome<T> { return { ok: true, value } }
function fail<T>(error: 'invalid' | 'not-found' | 'unresolved' | 'duplicate' | 'unavailable' | 'io', message: string): AssetOutcome<T> { return { ok: false, error, message } }
function now(): string { return new Date().toISOString() }
function validDate(value: string): boolean { return /^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(value) && Number.isFinite(Date.parse(value)) }
function validAssetTarget(target: AssetTarget): boolean {
  if (!Number.isFinite(target.min) || !Number.isFinite(target.max) || target.min < 0 || target.max > 100 || target.min > target.max || target.key.trim() === '') return false
  if (target.dimension === 'class') return ['cash', 'fixed-income', 'equity', 'mixed', 'other'].includes(target.key)
  if (target.dimension === 'liquidity') return ['immediate', 'short', 'restricted', 'long'].includes(target.key)
  if (target.dimension === 'currency') return /^[A-Z]{3}$/.test(target.key)
  return target.dimension === 'single'
}
function uniqueAttachments(accounts: readonly { readonly sourceAttachments?: readonly AssetAttachmentRef[] | undefined }[]): AssetAttachmentRef[] {
  const seen = new Set<string>()
  const refs: AssetAttachmentRef[] = []
  for (const account of accounts) for (const ref of account.sourceAttachments ?? []) {
    const id = ref.attachmentId.replace(/^sha256:/, '')
    if (seen.has(id)) continue
    seen.add(id)
    refs.push(ref)
  }
  return refs
}

function sameAccount(input: AssetDraftInput['accounts'][number], previous: AssetAccountDraft): boolean {
  if (input.key !== undefined && input.key === previous.key) return true
  if (input.accountId !== undefined && input.accountId === previous.accountId) return true
  const inputHint = normalizedHint(input.accountHint)
  const previousHint = normalizedHint(previous.accountHint)
  if (inputHint !== '' && previousHint !== '') return inputHint === previousHint
  return input.name === previous.name && input.institution === previous.institution && input.valuationCurrency === previous.valuationCurrency
}

const SMALL_BALANCE_CNY = 1

function hasMarketValuation(position: NonNullable<AssetAccountDraft['positions']>[number]): boolean {
  const key = position.instrumentKey ?? position.code
  return position.valuationMode === 'market' && key !== undefined && key.trim() !== '' && position.quantity !== undefined && Number.isFinite(position.quantity) && position.quantity >= 0
}

function accountIgnoreReason(account: AssetAccountDraft): AssetIgnoreReason | undefined {
  if (account.amountMissing === true) return 'missing-amount'
  if (account.totalValue === 0 || account.valueInBase === 0) return 'zero-amount'
  const value = account.valueInBase ?? (account.valuationCurrency === 'CNY' ? account.totalValue : undefined)
  return value !== undefined && value > 0 && value < SMALL_BALANCE_CNY ? 'small-amount' : undefined
}

function positionIgnoreReason(position: NonNullable<AssetAccountDraft['positions']>[number], accountCurrency: string): AssetIgnoreReason | undefined {
  if (position.value === undefined && position.valueInBase === undefined && !hasMarketValuation(position)) return 'missing-amount'
  if (position.value === 0 || position.valueInBase === 0 || position.quantity === 0) return 'zero-amount'
  const currency = position.currency ?? accountCurrency
  const value = position.valueInBase ?? (currency === 'CNY' ? position.value : undefined)
  return value !== undefined && value > 0 && value < SMALL_BALANCE_CNY ? 'small-amount' : undefined
}

function ignored(reason: AssetIgnoreReason | undefined): { readonly includedInTotal?: false; readonly ignoreReason?: AssetIgnoreReason } {
  return reason === undefined ? {} : { includedInTotal: false, ignoreReason: reason }
}

function draftPosition(position: AssetPositionDraft, previousPositions: readonly AssetPositionDraft[] | undefined, accountCurrency: string): AssetPositionDraft {
  const key = position.key || mintAssetId('position')
  const previous = previousPositions?.find(candidate => candidate.key === key || candidate.name === position.name)
  const value = assetPositionNativeValue(position, accountCurrency)
  const normalized = { ...position, ...(position.value === undefined && value !== undefined ? { value } : {}), key }
  const withSources = normalized.sourceAttachments === undefined
    ? { ...normalized, ...(previous?.sourceAttachments === undefined ? {} : { sourceAttachments: previous.sourceAttachments }) }
    : { ...normalized, sourceAttachments: uniqueAttachments(previous === undefined ? [normalized] : [previous, normalized]) }
  if (previous !== undefined) return {
    ...withSources,
    ...(position.includedInTotal === undefined && previous.includedInTotal !== undefined ? { includedInTotal: previous.includedInTotal } : {}),
    ...(position.ignoreReason === undefined && previous.ignoreReason !== undefined ? { ignoreReason: previous.ignoreReason } : {}),
  }
  return withSources.includedInTotal === undefined ? { ...withSources, ...ignored(positionIgnoreReason(withSources, accountCurrency)) } : withSources
}

function draftAccounts(request: AssetDraftInput, existing: AssetImportDraft | undefined, hasExistingAccounts: boolean): AssetAccountDraft[] {
  const matched = new Set<number>()
  const added: number[] = []
  const accounts = request.accounts.map((input, index) => {
    const account = hasExistingAccounts || input.accountId === undefined ? input : { ...input, accountId: undefined, accountHint: input.accountHint ?? input.accountId }
    const previousIndex = existing?.accounts.findIndex((previous, previousIndex) => !matched.has(previousIndex) && sameAccount(account, previous)) ?? -1
    const previous = previousIndex < 0 ? undefined : existing?.accounts[previousIndex]
    if (previousIndex < 0) added.push(index)
    else matched.add(previousIndex)
    const sourceAttachments = uniqueAttachments(previous === undefined ? [account] : [previous, account])
    const positions = account.positions?.map(position => draftPosition(position, previous?.positions, account.valuationCurrency))
    const normalized: AssetAccountDraft = {
      ...account,
      key: account.key ?? previous?.key ?? mintAssetId('item'),
      sourceTotalValue: account.sourceTotalValue ?? account.totalValue,
      ...(account.totalValue > 0 ? { amountMissing: undefined } : { amountMissing: account.amountMissing ?? previous?.amountMissing }),
      ...(sourceAttachments.length === 0 ? {} : { sourceAttachments }),
      positions,
    }
    const merged = previous !== undefined ? {
      ...normalized,
      ...(account.includedInTotal === undefined && previous.includedInTotal !== undefined ? { includedInTotal: previous.includedInTotal } : {}),
      ...(account.ignoreReason === undefined && previous.ignoreReason !== undefined ? { ignoreReason: previous.ignoreReason } : {}),
    } : normalized.includedInTotal === undefined ? { ...normalized, ...ignored(accountIgnoreReason(normalized)) } : normalized
    return normalizeDraftAccount(merged)
  })
  if (existing !== undefined) {
    const previousIds = new Set(uniqueAttachments(existing.accounts).map(ref => ref.attachmentId.replace(/^sha256:/, '')))
    const incoming = uniqueAttachments(request.accounts).filter(ref => !previousIds.has(ref.attachmentId.replace(/^sha256:/, '')))
    const target = added.find(index => (accounts[index]?.sourceAttachments?.length ?? 0) === 0) ?? (added.length === 1 ? added[0] : undefined)
    if (incoming.length > 0 && target !== undefined) {
      const account = accounts[target]!
      accounts[target] = { ...account, sourceAttachments: uniqueAttachments([account, { sourceAttachments: incoming }]) }
    }
  }
  return accounts
}

function normalizedHint(value: string | undefined): string {
  return (value ?? '').replace(/\s/g, '').toUpperCase()
}

function latestAccountSnapshot(state: AssetState, accountId: string): AssetAccountDraft | undefined {
  return state.snapshots.filter(snapshot => snapshot.undoneAt === undefined)
    .sort((a, b) => `${a.asOf}\0${a.createdAt}`.localeCompare(`${b.asOf}\0${b.createdAt}`))
    .flatMap(snapshot => snapshot.accounts)
    .filter(account => account.accountId === accountId).at(-1)
}

function matchExistingAccount(state: AssetState, input: AssetAccountDraft, portfolioId: string): { account?: AssetAccount; ambiguous: boolean; invalidId: boolean } {
  const candidates = state.accounts.filter(account => account.portfolioId === portfolioId).map(account => ({ account, latest: latestAccountSnapshot(state, account.id) }))
  if (input.accountId !== undefined) {
    const match = candidates.find(candidate => candidate.account.id === input.accountId)
    if (match !== undefined) return { account: match.account, ambiguous: false, invalidId: false }
    if (state.accounts.length > 0) return { ambiguous: false, invalidId: true }
  }
  const hint = normalizedHint(input.accountHint)
  if (hint !== '') {
    const matches = candidates.filter(candidate => normalizedHint(candidate.latest?.accountHint ?? candidate.account.accountHint) === hint)
    if (matches.length === 1) return { account: matches[0]!.account, ambiguous: false, invalidId: false }
    if (matches.length > 1) return { ambiguous: true, invalidId: false }
  }
  const institution = input.institution?.trim()
  const matches = candidates.filter(candidate => {
    const name = candidate.latest?.name ?? candidate.account.name
    const currency = candidate.latest?.valuationCurrency
    const currentInstitution = candidate.latest?.institution ?? candidate.account.institution
    if (name !== input.name || currency !== input.valuationCurrency) return false
    return institution === undefined || institution === '' ? currentInstitution === undefined || currentInstitution === '' : currentInstitution === institution
  })
  if (matches.length === 1) return { account: matches[0]!.account, ambiguous: false, invalidId: false }
  return { ambiguous: matches.length > 1, invalidId: false }
}

export interface AssetServiceConfig extends AssetQuoteConfig { readonly stateRoot?: string }

export class AssetService {
  readonly store: AssetStore
  readonly quotes: AssetQuotes

  constructor(private readonly ctx: Context, config: AssetServiceConfig = {}) {
    this.store = new AssetStore(config)
    this.quotes = new AssetQuotes(ctx, this.store, config)
  }

  get state(): AssetState { return this.store.state }

  start(): () => void { return this.quotes.start() }

  async capabilities(): Promise<AssetCapabilities> {
    return {
      protocolVersion: 1,
      hasStorage: this.store.available,
      ...(this.store.reason === undefined ? {} : { storageUnavailableReason: this.store.reason }),
      hasAttachments: (this.ctx.get('attachments') as AttachmentsSlice | undefined) !== undefined,
      quotes: await this.quotes.providers(),
    }
  }

  dashboard(request: { portfolioId?: string; institution?: string } = {}): AssetDashboard {
    return buildAssetDashboard(this.store.state, request.portfolioId, request.institution)
  }

  performance(request: { portfolioId: string }): AssetPerformanceView {
    return buildAssetPerformance(this.store.state, request.portfolioId)
  }

  valuation(request: { portfolioId?: string; institution?: string } = {}): AssetValuationDashboard {
    return buildAssetValuation(this.store.state, this.dashboard(request))
  }

  async refreshValuation(request: { portfolioId?: string; institution?: string } = {}): Promise<AssetOutcome<AssetValuationDashboard>> {
    if (!this.store.available) return fail('unavailable', this.store.reason ?? 'asset storage is unavailable')
    await this.quotes.refresh(this.dashboard({ ...(request.portfolioId === undefined ? {} : { portfolioId: request.portfolioId }) }).accounts)
    return ok(this.valuation(request))
  }

  quoteSettings(): Promise<AssetQuoteSettingsView> { return this.quotes.settings() }

  saveQuoteSettings(request: { autoUpdate: boolean }): Promise<AssetQuoteSettingsView> {
    return this.quotes.saveSettings(request.autoUpdate)
  }

  saveStockApiKey(request: { apiKey: string }): Promise<AssetQuoteSettingsView> {
    return this.quotes.saveStockApiKey(request.apiKey)
  }

  removeStockApiKey(): Promise<AssetQuoteSettingsView> {
    return this.quotes.removeStockApiKey()
  }

  listSnapshots(request: { portfolioId?: string; limit?: number } = {}): { snapshots: AssetSnapshot[] } {
    const allowed = request.portfolioId === undefined ? undefined : new Set(this.store.state.accounts.filter(account => account.portfolioId === request.portfolioId).map(account => account.id))
    const snapshots = this.store.state.snapshots.filter(snapshot => allowed === undefined || snapshot.accounts.some(account => allowed.has(account.accountId)))
      .sort((a, b) => `${b.asOf}\0${b.createdAt}`.localeCompare(`${a.asOf}\0${a.createdAt}`))
    return { snapshots: snapshots.slice(0, request.limit ?? 50) }
  }

  getSnapshot(request: { id: string }): AssetOutcome<{ snapshot: AssetSnapshot }> {
    const snapshot = this.store.state.snapshots.find(candidate => candidate.id === request.id)
    return snapshot === undefined ? fail('not-found', `no snapshot ${request.id}`) : ok({ snapshot })
  }

  listOperations(request: { portfolioId?: string; accountId?: string; limit?: number } = {}): { operations: AssetOperation[] } {
    return listAssetOperations(this.store.state, request)
  }

  getOperation(request: { id: string }): AssetOutcome<{ detail: AssetOperationDetail }> {
    const detail = getAssetOperation(this.store.state, request.id)
    return detail === undefined ? fail('not-found', `no operation ${request.id}`) : ok({ detail })
  }

  getDraft(request: { id: string }): AssetOutcome<{ draft: AssetImportDraft; warnings: ReturnType<typeof assetDraftWarnings> }> {
    const draft = this.store.state.drafts.find(candidate => candidate.id === request.id)
    if (draft === undefined) return fail('not-found', `no draft ${request.id}`)
    const normalized = normalizeOpenDraft(draft)
    return ok({ draft: normalized, warnings: assetDraftWarnings(normalized) })
  }

  async refreshDraftValuation(request: { id: string }): Promise<AssetOutcome<AssetDraftValuationResult>> {
    const draft = this.store.state.drafts.find(candidate => candidate.id === request.id)
    if (draft === undefined) return fail('not-found', `no draft ${request.id}`)
    if (draft.status !== 'open') return fail('invalid', `draft ${draft.id} is ${draft.status}`)
    await this.quotes.refresh(draftQuoteAccounts(normalizeOpenDraft(draft)))
    const latest = this.store.state.drafts.find(candidate => candidate.id === draft.id)
    if (latest?.status !== 'open') return fail('invalid', `draft ${draft.id} is no longer open`)
    await this.store.commit(state => {
      const index = state.drafts.findIndex(candidate => candidate.id === draft.id)
      const current = normalizeOpenDraft(state.drafts[index]!)
      const accounts = applyDraftValuation(current.accounts, state.quotes, state.fxRates)
      state.drafts[index] = { ...current, accounts, updatedAt: now() }
    })
    const updated = this.store.state.drafts.find(candidate => candidate.id === draft.id)!
    const keys = new Set<string>()
    for (const account of updated.accounts) {
      if (isReconciliationAccount(account) || account.includedInTotal === false) continue
      if (account.valuationCurrency !== 'CNY') keys.add(`fx:${account.valuationCurrency}`)
      for (const position of assetIncludedPositions(account)) {
        const currency = position.currency ?? account.valuationCurrency
        if (currency !== 'CNY') keys.add(`fx:${currency}`)
        const instrument = position.instrumentKey ?? position.code
        if (position.valuationMode === 'market' && instrument !== undefined) keys.add(`quote:${instrument}`)
      }
    }
    const errors = [...keys].flatMap(key => {
      const failure = key.startsWith('quote:') ? this.store.state.quoteErrors[key.slice(6)] : this.store.state.fxErrors[`${key.slice(3)}/CNY`]
      return failure === undefined ? [] : [`${key.startsWith('quote:') ? key.slice(6) : `${key.slice(3)}/CNY`}：${failure.message}`]
    })
    return ok({ draft: updated, errors, refreshedAt: this.store.state.quoteSettings.lastManualRefreshAt ?? now() })
  }

  listOpenDrafts(request: { sessionId?: string } = {}): { drafts: AssetImportDraft[] } {
    const drafts = this.store.state.drafts.filter(draft => draft.status === 'open' && (request.sessionId === undefined || draft.sessionId === request.sessionId)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    return { drafts: drafts.map(normalizeOpenDraft) }
  }

  listPortfolios(): { portfolios: AssetPortfolio[] } {
    return { portfolios: this.store.state.portfolios }
  }

  async createPortfolio(request: { name: string; purpose?: string }): Promise<AssetOutcome<{ portfolio: AssetPortfolio }>> {
    const name = request.name.trim()
    if (name === '') return fail('invalid', 'portfolio name is required')
    const portfolio: AssetPortfolio = { id: mintAssetId('portfolio'), name, purpose: request.purpose?.trim() || 'growth', createdAt: now() }
    await this.store.commit(state => { state.portfolios.push(portfolio) })
    return ok({ portfolio })
  }

  private defaultPortfolio(): AssetPortfolio {
    const existing = this.store.state.portfolios[0]
    if (existing !== undefined) return existing
    const portfolio: AssetPortfolio = { id: mintAssetId('portfolio'), name: '我的资产', purpose: 'growth', createdAt: now() }
    this.store.state.portfolios.push(portfolio)
    return portfolio
  }

  async upsertDraft(request: AssetDraftInput): Promise<AssetOutcome<AssetDraftResult>> {
    if (request.sessionId.trim() === '' || !validDate(request.asOf)) return fail('invalid', 'a session and a valid snapshot date are required')
    if (request.accounts.length === 0) return fail('invalid', 'at least one account is required')
    for (const account of request.accounts) {
      if (account.name.trim() === '' || !Number.isFinite(account.totalValue) || account.totalValue < 0) return fail('invalid', `invalid account ${account.name || '(unnamed)'}`)
      if (account.valuationCurrency.trim() === '') return fail('invalid', `${account.name}: valuation currency is required`)
      for (const position of account.positions ?? []) {
        if (position.quantity !== undefined && (!Number.isFinite(position.quantity) || position.quantity < 0)) return fail('invalid', `${position.name}: quantity must be a non-negative number`)
      }
    }
    const attachments = uniqueAttachments(request.accounts)
    if (request.draftId === undefined && attachments.length > 0) {
      const duplicate = this.store.state.snapshots.find(snapshot => snapshot.undoneAt === undefined && snapshot.sourceAttachments.some(ref => attachments.some(incoming => incoming.attachmentId === ref.attachmentId)))
      if (duplicate !== undefined) {
        const draft = this.store.state.drafts.find(candidate => (candidate.snapshotId ?? candidate.id) === duplicate.id)
        if (draft !== undefined) return ok({ draft, duplicateOf: duplicate.id })
      }
    }
    const timestamp = now()
    const existing = request.draftId === undefined ? undefined : this.store.state.drafts.find(candidate => candidate.id === request.draftId)
    if (request.draftId !== undefined && existing === undefined) return fail('not-found', `no draft ${request.draftId}; call asset_read and use a full id from openDraftsForReview`)
    if (existing !== undefined && existing.sessionId !== request.sessionId) return fail('invalid', `draft ${existing.id} belongs to another session; create a new import in this session`)
    if (existing?.status === 'discarded') return fail('invalid', `draft ${existing.id} is discarded; omit draftId for a new import`)
    if (existing?.status === 'confirmed') return fail('invalid', `draft ${existing.id} is already confirmed; undo its snapshot in the sidebar to reopen it, or omit draftId for a new import`)
    const draft: AssetImportDraft = {
      id: existing?.id ?? mintAssetId('draft'),
      ...(existing?.snapshotId === undefined ? {} : { snapshotId: existing.snapshotId }),
      sessionId: request.sessionId,
      asOf: request.asOf,
      accounts: draftAccounts(request, existing, this.store.state.accounts.length > 0).map(account => {
        const portfolioId = account.portfolioId ?? this.store.state.portfolios[0]?.id
        if (account.accountId !== undefined || portfolioId === undefined) return account
        const match = matchExistingAccount(this.store.state, account, portfolioId)
        return match.account === undefined || match.account.deletedAt !== undefined ? account : { ...account, accountId: match.account.id }
      }),
      cashflow: request.cashflow ?? existing?.cashflow ?? { kind: 'unknown', amount: 0 },
      resolved: existing?.resolved ?? [],
      status: 'open',
      createdAt: existing?.createdAt ?? timestamp,
      updatedAt: timestamp,
    }
    await this.store.commit(state => {
      const index = state.drafts.findIndex(candidate => candidate.id === draft.id)
      if (index < 0) state.drafts.push(draft)
      else state.drafts[index] = draft
    })
    return ok({ draft })
  }

  async resolveDraft(request: { id: string; keys: readonly string[] }): Promise<AssetOutcome<{ draft: AssetImportDraft }>> {
    const draft = this.store.state.drafts.find(candidate => candidate.id === request.id)
    if (draft === undefined) return fail('not-found', `no draft ${request.id}`)
    if (draft.status !== 'open') return fail('invalid', `draft ${draft.id} is ${draft.status}`)
    const resolved = [...new Set([...draft.resolved, ...request.keys])]
    await this.store.commit(state => {
      const current = state.drafts.find(candidate => candidate.id === draft.id)!
      state.drafts[state.drafts.indexOf(current)] = { ...current, resolved, updatedAt: now() }
    })
    return ok({ draft: this.store.state.drafts.find(candidate => candidate.id === draft.id)! })
  }

  async updateDraftAccount(request: { id: string; key: string; patch: AssetDraftAccountPatch }): Promise<AssetOutcome<{ draft: AssetImportDraft }>> {
    const draft = this.store.state.drafts.find(candidate => candidate.id === request.id)
    if (draft === undefined) return fail('not-found', `no draft ${request.id}`)
    if (draft.status !== 'open') return fail('invalid', `draft ${draft.id} is ${draft.status}`)
    if (request.patch.totalValue !== undefined && (!Number.isFinite(request.patch.totalValue) || request.patch.totalValue < 0)) return fail('invalid', 'account value must be a non-negative number')
    if (request.patch.fxConversion !== undefined && (!Number.isFinite(request.patch.fxConversion.rate) || request.patch.fxConversion.rate <= 0)) return fail('invalid', 'FX rate must be a positive number')
    const currentAccount = draft.accounts.find(account => account.key === request.key)
    if (currentAccount === undefined) return fail('not-found', `no account ${request.key} in draft ${draft.id}`)
    const sourceIds = new Set((currentAccount.sourceAttachments ?? []).map(ref => ref.attachmentId))
    if (request.patch.sourceAttachments?.some(ref => !sourceIds.has(ref.attachmentId)) === true) return fail('invalid', 'account sources must belong to the same account')
    const amountChanged = (request.patch.totalValue !== undefined && request.patch.totalValue !== currentAccount.totalValue) || (request.patch.valuationCurrency !== undefined && request.patch.valuationCurrency !== currentAccount.valuationCurrency)
    await this.store.commit(state => {
      const current = state.drafts.find(candidate => candidate.id === draft.id)!
      const institutionPatch = request.patch.institution === undefined ? request.patch : { ...request.patch, institution: request.patch.institution.trim() || undefined }
      const accounts = current.accounts.map(account => {
        if (account.key !== request.key) return account
        const next: AssetAccountDraft = {
          ...account,
          ...institutionPatch,
          ...(request.patch.totalValue === undefined ? {} : { sourceTotalValue: request.patch.totalValue }),
          ...(request.patch.totalValue !== undefined && request.patch.totalValue > 0 ? { amountMissing: undefined } : {}),
          ...(amountChanged ? { valueInBase: undefined, fxConversion: undefined } : {}),
          ...(request.patch.valueInBase !== undefined && request.patch.fxConversion === undefined ? { fxConversion: undefined } : {}),
          ...(request.patch.fxConversion === undefined ? {} : { fxConversion: { ...request.patch.fxConversion, pair: `${request.patch.valuationCurrency ?? account.valuationCurrency}/CNY`, asOf: draft.asOf, source: MANUAL_VALUATION_SOURCE } }),
        }
        const withPositions = request.patch.valuationCurrency === undefined ? next : { ...next, positions: next.positions?.map(position => position.currency !== undefined ? position : convertDraftPosition({ ...position, valueInBase: undefined, fxConversion: undefined, marketPrice: undefined, marketPriceAsOf: undefined, marketPriceSource: undefined, marketValue: undefined }, request.patch.valuationCurrency!, state.fxRates)) }
        return amountChanged || request.patch.fxConversion !== undefined ? repriceDraftAccount(withPositions, state.fxRates) : withPositions
      })
      state.drafts[state.drafts.indexOf(current)] = { ...current, accounts, updatedAt: now() }
    })
    return ok({ draft: this.store.state.drafts.find(candidate => candidate.id === draft.id)! })
  }

  async setDraftInclusion(request: { id: string; included: boolean }): Promise<AssetOutcome<{ draft: AssetImportDraft }>> {
    const draft = this.store.state.drafts.find(candidate => candidate.id === request.id)
    if (draft === undefined) return fail('not-found', `no draft ${request.id}`)
    if (draft.status !== 'open') return fail('invalid', `draft ${draft.id} is ${draft.status}`)
    await this.store.commit(state => {
      const current = state.drafts.find(candidate => candidate.id === draft.id)!
      const accounts = current.accounts.map(account => {
        if (isReconciliationAccount(account)) return account
        const accountIncluded = request.included && account.amountMissing !== true
        const positions = account.positions?.map(position => {
          if (isReconciliationPosition(position)) return position
          const selectable = position.value !== undefined || position.marketValue !== undefined || position.valueInBase !== undefined || hasMarketValuation(position)
          const included = accountIncluded && selectable
          return { ...position, includedInTotal: included ? true : false, ignoreReason: included ? undefined : position.ignoreReason ?? 'manual' }
        })
        return { ...account, includedInTotal: accountIncluded ? true : false, ignoreReason: accountIncluded ? undefined : account.ignoreReason ?? 'manual', ...(positions === undefined ? {} : { positions }) }
      })
      state.drafts[state.drafts.indexOf(current)] = { ...current, accounts: applyDraftValuation(accounts, state.quotes, state.fxRates), updatedAt: now() }
    })
    return ok({ draft: this.store.state.drafts.find(candidate => candidate.id === draft.id)! })
  }

  async updateDraftPosition(request: { id: string; accountKey: string; positionKey: string; patch: AssetDraftPositionPatch }): Promise<AssetOutcome<{ draft: AssetImportDraft }>> {
    const draft = this.store.state.drafts.find(candidate => candidate.id === request.id)
    if (draft === undefined) return fail('not-found', `no draft ${request.id}`)
    if (draft.status !== 'open') return fail('invalid', `draft ${draft.id} is ${draft.status}`)
    const currentAccount = draft.accounts.find(account => account.key === request.accountKey)
    const currentPosition = currentAccount?.positions?.find(position => position.key === request.positionKey)
    if (currentAccount === undefined || currentPosition === undefined) return fail('not-found', `no position ${request.positionKey} in draft ${draft.id}`)
    const sourceIds = new Set((currentAccount.sourceAttachments ?? []).map(ref => ref.attachmentId))
    if (request.patch.sourceAttachments?.some(ref => !sourceIds.has(ref.attachmentId)) === true) return fail('invalid', 'position sources must belong to the same account')
    for (const field of ['quantity', 'value', 'valueInBase'] as const) {
      const value = request.patch[field]
      if (value !== undefined && (!Number.isFinite(value) || value < 0)) return fail('invalid', `${field} must be a non-negative number`)
    }
    if (request.patch.marketPrice !== undefined && (!Number.isFinite(request.patch.marketPrice) || request.patch.marketPrice <= 0)) return fail('invalid', 'market price must be a positive number')
    if (request.patch.fxConversion !== undefined && (!Number.isFinite(request.patch.fxConversion.rate) || request.patch.fxConversion.rate <= 0)) return fail('invalid', 'FX rate must be a positive number')
    const amountChanged = (request.patch.value !== undefined && request.patch.value !== currentPosition.value) || (request.patch.currency !== undefined && request.patch.currency !== currentPosition.currency)
    const instrumentChanged = request.patch.code !== undefined || request.patch.instrumentKey !== undefined
    const marketInputChanged = request.patch.quantity !== undefined || request.patch.marketPrice !== undefined
    const nextCurrency = request.patch.currency ?? currentPosition.currency ?? currentAccount.valuationCurrency
    const patch: AssetDraftPositionPatch = {
      ...request.patch,
      ...(request.patch.code === undefined ? {} : { code: request.patch.code.trim() || undefined }),
      ...(request.patch.instrumentKey === undefined ? {} : { instrumentKey: request.patch.instrumentKey.trim() || undefined }),
      ...(request.patch.exchange === undefined ? {} : { exchange: request.patch.exchange.trim() || undefined }),
      ...(request.patch.currency === undefined ? {} : { currency: request.patch.currency.trim().toUpperCase() || undefined }),
    }
    await this.store.commit(state => {
      const current = state.drafts.find(candidate => candidate.id === draft.id)!
      const accounts = current.accounts.map(account => {
        if (account.key !== request.accountKey) return account
        const positions = account.positions?.map(position => {
          if (position.key !== request.positionKey) return position
          const next: AssetPositionDraft = {
            ...position,
            ...(amountChanged || instrumentChanged || marketInputChanged || request.patch.valuationMode === 'balance' ? { valueInBase: undefined, fxConversion: undefined } : {}),
            ...(amountChanged || instrumentChanged || marketInputChanged || request.patch.valuationMode === 'balance' ? { marketPrice: undefined, marketPriceAsOf: undefined, marketPriceSource: undefined, marketValue: undefined } : {}),
            ...patch,
            ...(request.patch.valueInBase !== undefined && request.patch.fxConversion === undefined ? { fxConversion: undefined } : {}),
            ...(request.patch.marketPrice === undefined ? {} : { marketPriceAsOf: draft.asOf, marketPriceSource: MANUAL_VALUATION_SOURCE }),
            ...(request.patch.fxConversion === undefined ? {} : { fxConversion: { ...request.patch.fxConversion, pair: `${nextCurrency}/CNY`, asOf: draft.asOf, source: MANUAL_VALUATION_SOURCE } }),
          }
          const priced = next.valuationMode === 'market' && next.quantity !== undefined && next.quantity >= 0 && next.marketPrice !== undefined && next.marketPrice > 0 ? { ...next, marketValue: Math.round((next.quantity * next.marketPrice + Number.EPSILON) * 100) / 100 } : next
          return amountChanged || instrumentChanged || marketInputChanged || request.patch.valuationMode !== undefined || request.patch.fxConversion !== undefined ? convertDraftPosition(priced, nextCurrency, state.fxRates) : priced
        })
        return repriceDraftAccount({ ...account, positions }, state.fxRates)
      })
      state.drafts[state.drafts.indexOf(current)] = { ...current, accounts, updatedAt: now() }
    })
    return ok({ draft: this.store.state.drafts.find(candidate => candidate.id === draft.id)! })
  }

  async updateDraftCashflow(request: { id: string; cashflow: AssetCashflow }): Promise<AssetOutcome<{ draft: AssetImportDraft }>> {
    const draft = this.store.state.drafts.find(candidate => candidate.id === request.id)
    if (draft === undefined) return fail('not-found', `no draft ${request.id}`)
    if (!Number.isFinite(request.cashflow.amount)) return fail('invalid', 'cashflow amount must be numeric')
    await this.store.commit(state => {
      const current = state.drafts.find(candidate => candidate.id === draft.id)!
      state.drafts[state.drafts.indexOf(current)] = { ...current, cashflow: request.cashflow, updatedAt: now() }
    })
    return ok({ draft: this.store.state.drafts.find(candidate => candidate.id === draft.id)! })
  }

  async discardDraft(request: { id: string }): Promise<AssetOutcome<{ id: string }>> {
    const draft = this.store.state.drafts.find(candidate => candidate.id === request.id)
    if (draft === undefined) return fail('not-found', `no draft ${request.id}`)
    await this.store.commit(state => {
      const current = state.drafts.find(candidate => candidate.id === draft.id)!
      state.drafts[state.drafts.indexOf(current)] = { ...current, status: 'discarded', updatedAt: now() }
    })
    return ok({ id: draft.id })
  }

  async confirmDraft(request: { id: string }): Promise<AssetOutcome<{ snapshot: AssetSnapshot }>> {
    const draft = this.store.state.drafts.find(candidate => candidate.id === request.id)
    if (draft === undefined) return fail('not-found', `no draft ${request.id}`)
    if (draft.status === 'confirmed') {
      const snapshot = this.store.state.snapshots.find(candidate => candidate.id === (draft.snapshotId ?? draft.id))
      return snapshot === undefined ? fail('not-found', `no confirmed snapshot for draft ${draft.id}`) : ok({ snapshot })
    }
    if (draft.status !== 'open') return fail('invalid', `draft ${draft.id} is ${draft.status}`)
    const normalized = normalizeOpenDraft(draft)
    const unresolved = assetDraftWarnings(normalized).filter(warning => !warning.resolved)
    if (unresolved.length > 0) return fail('unresolved', `resolve these fields first: ${unresolved.map(warning => warning.label).join('、')}`)
    const accounts: AssetAccount[] = []
    const snapshotAccounts: AssetSnapshot['accounts'][number][] = []
    for (const input of normalized.accounts) {
      const portfolioId = input.portfolioId ?? this.defaultPortfolio().id
      if (!this.store.state.portfolios.some(portfolio => portfolio.id === portfolioId)) return fail('invalid', `${input.name}: unknown portfolio ${portfolioId}`)
      const match = matchExistingAccount(this.store.state, input, portfolioId)
      if (match.invalidId) return fail('invalid', `${input.name}: unknown account id ${input.accountId}; choose an existing account or explicitly create a new one`)
      if (match.ambiguous) return fail('unresolved', `${input.name}: multiple accounts match; choose the intended existing accountId before confirming`)
      let account = match.account
      if (account?.deletedAt !== undefined) return fail('invalid', `${input.name}: the matched account was removed; restore it before importing or explicitly create a new account`)
      const accountHint = input.accountHint ?? (this.store.state.accounts.length === 0 ? input.accountId : undefined)
      if (account === undefined) {
        account = { id: mintAssetId('account'), portfolioId, name: input.name, ...(accountHint === undefined ? {} : { accountHint }), ...(input.institution === undefined ? {} : { institution: input.institution }), ...(input.entryKind === undefined ? {} : { entryKind: input.entryKind }), createdAt: now() }
        accounts.push(account)
      }
      snapshotAccounts.push({ ...input, ...(accountHint === undefined ? {} : { accountHint }), accountId: account.id, portfolioId })
    }
    const accountIds = new Map(snapshotAccounts.map(account => [account.key, account.accountId]))
    const linkedAccounts = snapshotAccounts.map(account => {
      const parentAccountId = accountIds.get(account.parentKey ?? '')
      return parentAccountId === undefined ? account : { ...account, parentAccountId }
    })
    const snapshot: AssetSnapshot = {
      id: this.store.state.snapshots.some(candidate => candidate.id === (draft.snapshotId ?? draft.id)) ? mintAssetId('snapshot') : draft.id,
      asOf: draft.asOf,
      accounts: linkedAccounts,
      cashflow: draft.cashflow,
      sourceAttachments: uniqueAttachments(draft.accounts),
      createdAt: now(),
    }
    await this.store.commit(state => {
      state.accounts.push(...accounts)
      state.snapshots.push(snapshot)
      const current = state.drafts.find(candidate => candidate.id === draft.id)!
      state.drafts[state.drafts.indexOf(current)] = { ...current, snapshotId: snapshot.id, status: 'confirmed', updatedAt: now() }
    })
    return ok({ snapshot })
  }

  async undoSnapshot(request: { id: string }): Promise<AssetOutcome<{ snapshot: AssetSnapshot; draft: AssetImportDraft }>> {
    const snapshot = this.store.state.snapshots.find(candidate => candidate.id === request.id)
    if (snapshot === undefined) return fail('not-found', `no snapshot ${request.id}`)
    if (snapshot.undoneAt !== undefined) return fail('invalid', `snapshot ${snapshot.id} is already undone`)
    const draft = this.store.state.drafts.find(candidate => (candidate.snapshotId ?? candidate.id) === snapshot.id)
    if (draft === undefined) return fail('not-found', `no current draft for snapshot ${snapshot.id}`)
    if (draft.status !== 'confirmed') return fail('invalid', `draft ${draft.id} is ${draft.status}, not confirmed`)
    const timestamp = now()
    await this.store.commit(state => {
      const current = state.snapshots.find(candidate => candidate.id === snapshot.id)!
      state.snapshots[state.snapshots.indexOf(current)] = { ...current, undoneAt: timestamp }
      const currentDraft = state.drafts.find(candidate => candidate.id === draft.id)!
      state.drafts[state.drafts.indexOf(currentDraft)] = { ...currentDraft, status: 'open', updatedAt: timestamp }
    })
    return ok({
      snapshot: this.store.state.snapshots.find(candidate => candidate.id === snapshot.id)!,
      draft: this.store.state.drafts.find(candidate => candidate.id === draft.id)!,
    })
  }

  listPlans(request: { portfolioId: string }): { plans: AssetPlan[] } {
    return { plans: this.store.state.plans.filter(plan => plan.portfolioId === request.portfolioId && plan.status !== 'discarded').sort((a, b) => b.createdAt.localeCompare(a.createdAt)) }
  }

  async proposePlan(request: Omit<AssetPlan, 'id' | 'status' | 'createdAt' | 'adoptedAt'>): Promise<AssetOutcome<{ plan: AssetPlan }>> {
    if (!this.store.state.portfolios.some(portfolio => portfolio.id === request.portfolioId)) return fail('not-found', `no portfolio ${request.portfolioId}`)
    if (this.dashboard({ portfolioId: request.portfolioId }).accounts.length === 0) return fail('invalid', 'confirm an asset snapshot in this portfolio before proposing a plan')
    if (request.title.trim() === '' || request.summary.trim() === '') return fail('invalid', 'plan title and summary are required')
    if (!request.targets.every(validAssetTarget)) return fail('invalid', 'unsupported target key or range')
    if (request.batchId?.trim() === '') return fail('invalid', 'batchId must not be empty when provided')
    const plan: AssetPlan = { ...request, id: mintAssetId('plan'), status: 'proposed', createdAt: now() }
    await this.store.commit(state => {
      if (request.batchId !== undefined) {
        for (const [index, candidate] of state.plans.entries()) {
          if (candidate.portfolioId === request.portfolioId && candidate.status === 'proposed' && candidate.batchId !== request.batchId) state.plans[index] = { ...candidate, status: 'discarded' }
        }
      }
      state.plans.push(plan)
    })
    return ok({ plan })
  }

  async adoptPlan(request: { id: string }): Promise<AssetOutcome<{ plan: AssetPlan; profile: AssetProfile }>> {
    const plan = this.store.state.plans.find(candidate => candidate.id === request.id)
    if (plan === undefined) return fail('not-found', `no plan ${request.id}`)
    if (plan.status !== 'proposed') return fail('invalid', `plan ${plan.id} is ${plan.status}`)
    const saved = await this.saveProfile({
      portfolioId: plan.portfolioId,
      purpose: plan.purpose,
      ...(plan.horizonMonths === undefined ? {} : { horizonMonths: plan.horizonMonths }),
      ...(plan.expectedAnnualReturn === undefined ? {} : { targetAnnualReturn: plan.expectedAnnualReturn }),
      ...(plan.maxDrawdown === undefined ? {} : { maxDrawdown: plan.maxDrawdown }),
      baseCurrency: plan.baseCurrency,
      ...(plan.currencyNeeds === undefined ? {} : { currencyNeeds: plan.currencyNeeds }),
      targets: plan.targets,
      returnAssumptions: plan.returnAssumptions ?? [],
      source: 'acceptedProposal',
    }, { recordEvent: false })
    if (!saved.ok) return saved
    const adoptedAt = now()
    await this.store.commit(state => {
      for (const [index, candidate] of state.plans.entries()) {
        if (candidate.portfolioId === plan.portfolioId && candidate.id !== plan.id && candidate.status !== 'discarded') state.plans[index] = { ...candidate, status: 'discarded' }
      }
      const current = state.plans.find(candidate => candidate.id === plan.id)!
      state.plans[state.plans.indexOf(current)] = { ...current, status: 'adopted', adoptedAt }
    })
    return ok({ plan: this.store.state.plans.find(candidate => candidate.id === plan.id)!, profile: saved.value.profile })
  }

  async discardPlan(request: { id: string }): Promise<AssetOutcome<{ id: string }>> {
    const plan = this.store.state.plans.find(candidate => candidate.id === request.id)
    if (plan === undefined) return fail('not-found', `no plan ${request.id}`)
    await this.store.commit(state => {
      const current = state.plans.find(candidate => candidate.id === plan.id)!
      state.plans[state.plans.indexOf(current)] = { ...current, status: 'discarded' }
    })
    return ok({ id: plan.id })
  }

  async deleteAccount(request: { id: string }): Promise<AssetOutcome<{ account: AssetAccount }>> {
    const account = this.store.state.accounts.find(candidate => candidate.id === request.id)
    if (account === undefined) return fail('not-found', `no account ${request.id}`)
    if (account.deletedAt !== undefined) return ok({ account })
    const view = this.dashboard({ portfolioId: account.portfolioId }).accounts.find(candidate => candidate.account.id === account.id)
    const timestamp = now()
    const event: AssetOperationEvent = {
      id: mintAssetId('event'),
      kind: 'remove',
      portfolioId: account.portfolioId,
      accountIds: [account.id],
      asOf: view?.asOf ?? timestamp.slice(0, 10),
      createdAt: timestamp,
      ...(view === undefined ? {} : { sourceSnapshotId: view.snapshotId, before: view.latest }),
      changes: [{ accountId: account.id, field: 'account', before: view?.latest.name ?? account.name, after: '已移除' }],
    }
    await this.store.commit(state => {
      const current = state.accounts.find(candidate => candidate.id === account.id)!
      state.accounts[state.accounts.indexOf(current)] = { ...current, deletedAt: timestamp }
      state.operationEvents.push(event)
    })
    return ok({ account: this.store.state.accounts.find(candidate => candidate.id === account.id)! })
  }

  async editAccount(request: {
    id: string
    expectedRevision: string
    asOf: string
    reason?: string | undefined
    patch: Partial<Pick<AssetAccountDraft, 'name' | 'accountHint' | 'institution' | 'totalValue' | 'valuationCurrency' | 'assetClass' | 'currencyExposure' | 'market' | 'liquidity' | 'cash' | 'positions'>>
  }): Promise<AssetOutcome<{ event: AssetOperationEvent }>> {
    const metadata = this.store.state.accounts.find(candidate => candidate.id === request.id)
    if (metadata === undefined) return fail('not-found', `no account ${request.id}`)
    const current = this.dashboard({ portfolioId: metadata.portfolioId }).accounts.find(candidate => candidate.account.id === request.id)
    if (current === undefined) return fail('not-found', `no current account ${request.id}`)
    if (current.revision !== request.expectedRevision) return fail('invalid', '账户已被新截图或另一次修改更新，请查看最新内容后再保存')
    if (!validDate(request.asOf)) return fail('invalid', '资产日期必须是有效的 YYYY-MM-DD 日期')
    if (request.patch.name !== undefined && request.patch.name.trim() === '') return fail('invalid', '账户名称不能为空')
    if (request.patch.totalValue !== undefined && (!Number.isFinite(request.patch.totalValue) || request.patch.totalValue < 0)) return fail('invalid', '原币金额必须是非负数字')
    if (request.patch.valuationCurrency !== undefined && !/^[A-Z]{3}$/.test(request.patch.valuationCurrency)) return fail('invalid', '币种必须是三位 ISO 代码')
    for (const position of request.patch.positions ?? []) {
      for (const value of [position.value, position.valueInBase, position.quantity]) {
        if (value !== undefined && (!Number.isFinite(value) || value < 0)) return fail('invalid', `${position.name}: 持仓金额和数量必须是非负数字`)
      }
    }
    const before = current.latest
    const valuationChanged = (request.patch.totalValue !== undefined && request.patch.totalValue !== before.totalValue) || (request.patch.valuationCurrency !== undefined && request.patch.valuationCurrency !== before.valuationCurrency)
    const positions = request.patch.positions?.map(position => {
      const previous = before.positions?.find(candidate => candidate.key === position.key)
      if (previous !== undefined && JSON.stringify(previous) === JSON.stringify(position)) return previous
      return { ...position, key: position.key || mintAssetId('position'), valueInBase: undefined, fxConversion: undefined }
    })
    const after = {
      ...before,
      ...request.patch,
      accountId: before.accountId,
      portfolioId: before.portfolioId,
      ...(request.patch.name === undefined ? {} : { name: request.patch.name.trim() }),
      ...(request.patch.accountHint === undefined ? {} : { accountHint: request.patch.accountHint.trim() || undefined }),
      ...(request.patch.institution === undefined ? {} : { institution: request.patch.institution.trim() || undefined }),
      ...(valuationChanged ? { valueInBase: undefined, fxConversion: undefined } : {}),
      ...(positions === undefined ? {} : { positions }),
      sourceAttachments: before.sourceAttachments,
    }
    const changes = diffAssetAccounts(before, after)
    if (request.asOf !== current.asOf) changes.push({ accountId: before.accountId, field: 'asOf', before: current.asOf, after: request.asOf })
    if (changes.length === 0) return fail('invalid', '没有需要保存的变化')
    const event: AssetOperationEvent = {
      id: mintAssetId('event'),
      kind: 'edit',
      portfolioId: before.portfolioId,
      accountIds: [before.accountId],
      asOf: request.asOf,
      previousAsOf: current.asOf,
      createdAt: now(),
      sourceSnapshotId: current.snapshotId,
      ...(request.reason?.trim() === undefined || request.reason.trim() === '' ? {} : { reason: request.reason.trim() }),
      changes,
      before,
      after,
    }
    await this.store.commit(state => {
      const index = state.accounts.findIndex(candidate => candidate.id === before.accountId)
      if (index >= 0) state.accounts[index] = { ...state.accounts[index]!, name: after.name, accountHint: after.accountHint, institution: after.institution }
      state.operationEvents.push(event)
    })
    return ok({ event })
  }

  async undoAccountEdit(request: { id: string; expectedRevision: string }): Promise<AssetOutcome<{ event: AssetOperationEvent }>> {
    const original = this.store.state.operationEvents.find(event => event.id === request.id && event.kind === 'edit')
    if (original === undefined) return fail('not-found', `no editable operation ${request.id}`)
    if (this.store.state.operationEvents.some(event => event.revertsEventId === original.id)) return fail('invalid', '这次修改已经撤销')
    if (original.before === undefined) return fail('invalid', '这次修改没有可恢复的旧值')
    const current = this.dashboard({ portfolioId: original.portfolioId }).accounts.find(candidate => candidate.account.id === original.accountIds[0])
    if (current === undefined) return fail('not-found', '修改对应的账户已不存在')
    if (current.revision !== request.expectedRevision) return fail('invalid', '账户之后又有新截图或修改，请先核对差异，不能覆盖后续内容')
    const after = original.before
    const event: AssetOperationEvent = {
      id: mintAssetId('event'),
      kind: 'undo-edit',
      portfolioId: original.portfolioId,
      accountIds: original.accountIds,
      asOf: original.previousAsOf ?? original.asOf,
      previousAsOf: current.asOf,
      createdAt: now(),
      sourceSnapshotId: current.snapshotId,
      revertsEventId: original.id,
      changes: diffAssetAccounts(current.latest, after),
      before: current.latest,
      after,
    }
    await this.store.commit(state => {
      const index = state.accounts.findIndex(candidate => candidate.id === after.accountId)
      if (index >= 0) state.accounts[index] = { ...state.accounts[index]!, name: after.name, accountHint: after.accountHint, institution: after.institution }
      state.operationEvents.push(event)
    })
    return ok({ event })
  }

  async resetLedger(): Promise<AssetOutcome<{ reset: true }>> {
    this.quotes.reset()
    this.store.state = emptyAssetState()
    await this.store.commit(() => undefined)
    return ok({ reset: true })
  }

  async saveProfile(request: Omit<AssetProfile, 'updatedAt'>, options: { recordEvent?: boolean } = {}): Promise<AssetOutcome<{ profile: AssetProfile }>> {
    if (!this.store.state.portfolios.some(portfolio => portfolio.id === request.portfolioId)) return fail('not-found', `no portfolio ${request.portfolioId}`)
    if (request.purpose.trim() === '' || request.baseCurrency.trim() === '') return fail('invalid', 'purpose and base currency are required')
    for (const target of request.targets) {
      if (!validAssetTarget(target)) return fail('invalid', `unsupported target ${target.dimension}:${target.key}`)
    }
    for (const assumption of request.returnAssumptions ?? []) {
      if (!Number.isFinite(assumption.min) || !Number.isFinite(assumption.max) || assumption.min > assumption.max || !validDate(assumption.asOf)) return fail('invalid', `unsupported return assumption ${assumption.key}`)
    }
    const profile: AssetProfile = { ...request, updatedAt: now() }
    const previous = this.store.state.profiles[profile.portfolioId]
    const event: AssetOperationEvent = {
      id: mintAssetId('event'),
      kind: 'profile',
      portfolioId: profile.portfolioId,
      accountIds: [],
      asOf: profile.updatedAt.slice(0, 10),
      createdAt: profile.updatedAt,
      changes: [{ field: 'profile', ...(previous === undefined ? {} : { before: previous }), after: profile }],
      ...(previous === undefined ? {} : { profileBefore: previous }),
      profileAfter: profile,
    }
    await this.store.commit(state => {
      state.profiles[profile.portfolioId] = profile
      if (options.recordEvent !== false) state.operationEvents.push(event)
    })
    return ok({ profile })
  }

  async readAttachment(request: AssetAttachmentRef): Promise<AssetOutcome<{ data: string; mediaType: string }>> {
    const attachments = this.ctx.get('attachments') as AttachmentsSlice | undefined
    if (attachments === undefined) return fail('unavailable', 'this deployment mounts no attachment store')
    try {
      const stored = await attachments.readImage(request)
      return ok({ data: Buffer.from(stored.data).toString('base64'), mediaType: stored.ref.mediaType })
    } catch (error) {
      return fail('io', assetErrorMessage(error))
    }
  }
}
