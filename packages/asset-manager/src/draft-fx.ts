import { assetDraftSummary } from './analysis.ts'
import type { AssetAccountDraft, AssetDraftFxConversion, AssetFxRate } from './types.ts'

function convert(account: AssetAccountDraft, name: string, value: number, currency: string, rates: Readonly<Record<string, AssetFxRate>>, positionKey?: string): AssetDraftFxConversion | undefined {
  const pair = `${currency}/CNY`
  const rate = rates[pair]
  if (rate === undefined) return undefined
  return {
    accountKey: account.key,
    ...(positionKey === undefined ? {} : { positionKey }),
    name,
    currency,
    nativeValue: value,
    baseValue: Math.round((value * rate.rate + Number.EPSILON) * 100) / 100,
    rate: rate.rate,
    asOf: rate.asOf,
    source: rate.source,
  }
}

export function assetDraftFxConversions(accounts: readonly AssetAccountDraft[], rates: Readonly<Record<string, AssetFxRate>>): AssetDraftFxConversion[] {
  const conversions: AssetDraftFxConversion[] = []
  for (const account of accounts) {
    if (account.entryKind === 'summary' || account.includedInTotal === false) continue
    if (account.valueInBase === undefined && account.unitUnknown !== true && account.valuationCurrency !== 'CNY') {
      const converted = convert(account, account.name, account.totalValue, account.valuationCurrency, rates)
      if (converted !== undefined) conversions.push(converted)
    }
    for (const position of account.positions ?? []) {
      if (position.includedInTotal === false || position.valueInBase !== undefined || position.value === undefined) continue
      const currency = position.currency ?? position.currencyExposure ?? account.valuationCurrency
      if (currency === 'CNY') continue
      const converted = convert(account, position.name, position.value, currency, rates, position.key)
      if (converted !== undefined) conversions.push(converted)
    }
  }
  return conversions
}

export function assetDraftFxProjectedTotal(accounts: readonly AssetAccountDraft[], conversions: readonly AssetDraftFxConversion[]): number {
  return assetDraftSummary(accounts).totalValue + conversions.filter(conversion => conversion.positionKey === undefined).reduce((sum, conversion) => sum + conversion.baseValue, 0)
}
