import type { AssetAccountDraft, AssetAccountView, AssetFxConversion, AssetFxRate, AssetImportDraft, AssetPositionDraft, AssetQuote } from './types.ts'
import { assetIncludedPositions } from './analysis.ts'
import { isReconciliationAccount, isReconciliationPosition } from './draft-entries.ts'

export const MANUAL_VALUATION_SOURCE = '手动校正'

function rounded(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100
}

function fxFields(value: number | undefined, currency: string, valueInBase: number | undefined, conversion: AssetFxConversion | undefined, rates: Readonly<Record<string, AssetFxRate>>): Pick<AssetAccountDraft, 'valueInBase' | 'fxConversion'> {
  if (currency === 'CNY') return { valueInBase: value ?? valueInBase, fxConversion: undefined }
  if (value === undefined) return { valueInBase, fxConversion: conversion }
  if (conversion?.source === MANUAL_VALUATION_SOURCE && Number.isFinite(conversion.rate) && conversion.rate > 0) {
    return { valueInBase: rounded(value * conversion.rate), fxConversion: conversion }
  }
  if (valueInBase !== undefined && conversion === undefined) return { valueInBase, fxConversion: undefined }
  const rate = rates[`${currency}/CNY`]
  if (rate !== undefined) return { valueInBase: rounded(value * rate.rate), fxConversion: { pair: rate.pair, rate: rate.rate, asOf: rate.asOf, source: rate.source } }
  return { valueInBase, fxConversion: conversion }
}

export function convertDraftAccount(account: AssetAccountDraft, rates: Readonly<Record<string, AssetFxRate>>): AssetAccountDraft {
  return { ...account, ...fxFields(account.totalValue, account.valuationCurrency, account.valueInBase, account.fxConversion, rates) }
}

export function convertDraftPosition(position: AssetPositionDraft, accountCurrency: string, rates: Readonly<Record<string, AssetFxRate>>): AssetPositionDraft {
  const currency = position.currency ?? accountCurrency
  const value = position.marketValue ?? position.value ?? (currency === 'CNY' ? position.valueInBase : undefined)
  return { ...position, ...(position.marketValue === undefined && value !== undefined ? { value } : {}), ...fxFields(value, currency, position.valueInBase, position.fxConversion, rates) }
}

function quoteFields(position: AssetPositionDraft, currency: string, quotes: Readonly<Record<string, AssetQuote>>): Partial<AssetPositionDraft> {
  if (position.valuationMode !== 'market' || position.quantity === undefined || !Number.isFinite(position.quantity) || position.quantity < 0) return {}
  const key = position.instrumentKey ?? position.code
  const quote = key === undefined ? undefined : quotes[key]
  if (position.marketPriceSource !== MANUAL_VALUATION_SOURCE && quote !== undefined && quote.currency === currency) {
    return { marketPrice: quote.price, marketPriceAsOf: quote.asOf, marketPriceSource: quote.source, marketValue: rounded(position.quantity * quote.price) }
  }
  if (position.marketPrice !== undefined && Number.isFinite(position.marketPrice) && position.marketPrice > 0) return { marketValue: rounded(position.quantity * position.marketPrice) }
  return {}
}

export function draftAccountReconciled(account: AssetAccountDraft): boolean {
  const positions = assetIncludedPositions(account)
  if (positions.length === 0) return true
  const sameCurrency = positions.every(position => (position.currency ?? account.valuationCurrency) === account.valuationCurrency)
  const sourceValues = positions.map(position => position.value)
  const sourceTotal = account.sourceTotalValue ?? account.totalValue
  return sameCurrency && sourceValues.every(value => value !== undefined) && Math.abs((account.cash ?? 0) + sourceValues.reduce((sum, value) => sum + value!, 0) - sourceTotal) <= 0.01
}

export function repriceDraftAccount(account: AssetAccountDraft, rates: Readonly<Record<string, AssetFxRate>>): AssetAccountDraft {
  const positions = assetIncludedPositions(account)
  if (positions.length === 0) return convertDraftAccount(account, rates)
  const includedValues = positions.filter(position => position.includedInTotal !== false).map(position => position.marketValue ?? position.value)
  const canReprice = draftAccountReconciled(account) && includedValues.every(value => value !== undefined)
  const totalValue = canReprice ? rounded((account.cash ?? 0) + includedValues.reduce((sum, value) => sum + value!, 0)) : account.totalValue
  return convertDraftAccount({ ...account, totalValue }, rates)
}

export function applyDraftValuation(accounts: readonly AssetAccountDraft[], quotes: Readonly<Record<string, AssetQuote>>, rates: Readonly<Record<string, AssetFxRate>>): AssetAccountDraft[] {
  return accounts.map(account => {
    if (isReconciliationAccount(account) || account.includedInTotal === false) return account
    const positions = account.positions?.map(position => {
      if (isReconciliationPosition(position) || position.includedInTotal === false) return position
      const currency = position.currency ?? account.valuationCurrency
      const priced = { ...position, ...quoteFields(position, currency, quotes) }
      return convertDraftPosition(priced, currency, rates)
    })
    return repriceDraftAccount({ ...account, ...(positions === undefined ? {} : { positions }) }, rates)
  })
}

export function draftQuoteAccounts(draft: AssetImportDraft): AssetAccountView[] {
  return draft.accounts.filter(account => !isReconciliationAccount(account) && account.includedInTotal !== false).map(account => {
    const id = account.accountId ?? account.key
    const portfolioId = account.portfolioId ?? 'draft'
    return {
      account: { id, portfolioId, name: account.name, institution: account.institution, entryKind: account.entryKind, createdAt: draft.createdAt },
      latest: { ...account, accountId: id, portfolioId },
      snapshotId: draft.id,
      asOf: draft.asOf,
      revision: draft.updatedAt,
    }
  })
}
