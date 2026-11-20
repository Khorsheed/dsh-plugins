import type { AssetAccountView, AssetDashboard, AssetPositionValuation, AssetState, AssetValuationDashboard } from './types.ts'

function convert(value: number, currency: string, state: AssetState, fallbackBase?: number): { value?: number; fxAsOf?: string } {
  if (currency === 'CNY') return { value }
  const rate = state.fxRates[`${currency}/CNY`]
  if (rate !== undefined) return { value: value * rate.rate, fxAsOf: rate.asOf }
  if (fallbackBase !== undefined) return { value: fallbackBase }
  return {}
}

function positionValuation(account: AssetAccountView, position: NonNullable<AssetAccountView['latest']['positions']>[number], state: AssetState): AssetPositionValuation {
  const institution = account.latest.institution ?? account.account.institution ?? 'unknown'
  const currency = position.currency ?? account.latest.valuationCurrency
  const instrumentKey = position.instrumentKey ?? position.code
  const quantity = position.quantity
  const market = position.valuationMode === 'market' && instrumentKey !== undefined && instrumentKey.trim() !== '' && quantity !== undefined && Number.isFinite(quantity) && quantity >= 0
  const quote = market && instrumentKey !== undefined ? state.quotes[instrumentKey] : undefined
  const nativeValue = market && quote !== undefined ? quantity! * quote.price : position.value
  const converted = nativeValue === undefined ? {} : convert(nativeValue, currency, state, market && quote !== undefined ? undefined : position.valueInBase)
  const error = market
    ? quote === undefined
      ? state.quoteErrors[instrumentKey ?? '']?.message ?? (position.quantity === undefined || instrumentKey === undefined ? '补充证券代码与数量后才能按行情估值' : '尚无该证券的行情')
      : converted.value === undefined
        ? state.fxErrors[`${currency}/CNY`]?.message ?? `缺少 ${currency}/CNY 汇率，原币估值仍保留`
        : state.quoteErrors[instrumentKey ?? '']?.message
    : undefined
  const status = quote === undefined
    ? converted.value === undefined ? 'unavailable' : 'manual'
    : converted.value === undefined ? 'unavailable' : state.quoteErrors[instrumentKey ?? ''] === undefined ? 'valued' : 'stale'
  return {
    key: position.key,
    accountId: account.account.id,
    name: position.name,
    institution,
    ...(instrumentKey === undefined ? {} : { instrumentKey }),
    currency,
    ...(quantity === undefined ? {} : { quantity }),
    ...(quote === undefined ? {} : { price: quote.price }),
    ...(nativeValue === undefined ? {} : { nativeValue }),
    ...(converted.value === undefined ? {} : { baseValue: converted.value }),
    status,
    holdingAsOf: account.asOf,
    ...(quote === undefined ? {} : { quoteAsOf: quote.asOf }),
    ...(converted.fxAsOf === undefined ? {} : { fxAsOf: converted.fxAsOf }),
    source: quote?.source ?? '已确认截图金额',
    ...(error === undefined ? {} : { error }),
  }
}

function accountValuation(account: AssetAccountView, state: AssetState): AssetValuationDashboard['accounts'][number] {
  const institution = account.latest.institution ?? account.account.institution ?? 'unknown'
  const currency = account.latest.valuationCurrency
  const positions = (account.latest.positions ?? []).map(position => positionValuation(account, position, state))
  const sourcePositions = account.latest.positions ?? []
  const reconcilable = sourcePositions.length > 0 && sourcePositions.every(position => position.value !== undefined)
  const sameCurrency = sourcePositions.every(position => (position.currency ?? currency) === currency)
  const fallback = convert(account.latest.totalValue, currency, state, account.latest.valueInBase)
  let baseValue = fallback.value
  let nativeValue: number | undefined = account.latest.totalValue
  let mismatch = false
  if (reconcilable && sameCurrency) {
    const sourceTotal = sourcePositions.reduce((sum, position) => sum + position.value!, 0)
    mismatch = account.latest.totalValue + 0.01 < sourceTotal
    const remainder = Math.max(0, account.latest.totalValue - sourceTotal)
    const remainderBase = convert(remainder, currency, state)
    const positionBase = positions.reduce<number | undefined>((sum, position) => sum === undefined || position.baseValue === undefined ? undefined : sum + position.baseValue, 0)
    if (remainderBase.value !== undefined && positionBase !== undefined) baseValue = remainderBase.value + positionBase
    nativeValue = remainder + positions.reduce((sum, position) => sum + (position.nativeValue ?? 0), 0)
  }
  const status = mismatch || positions.some(position => position.status === 'unavailable')
    ? 'partial'
    : positions.some(position => position.status === 'stale')
      ? 'stale'
      : positions.some(position => position.status === 'valued') ? 'valued' : 'manual'
  return {
    accountId: account.account.id,
    name: account.account.name,
    institution,
    currency,
    ...(nativeValue === undefined ? {} : { nativeValue }),
    ...(baseValue === undefined ? {} : { baseValue }),
    status,
    holdingAsOf: account.asOf,
    positions,
  }
}

export function buildAssetValuation(state: AssetState, dashboard: AssetDashboard): AssetValuationDashboard {
  const accounts = dashboard.accounts.map(account => accountValuation(account, state))
  const positions = accounts.flatMap(account => account.positions)
  const used = new Set(positions.map(position => position.instrumentKey).filter(key => key !== undefined))
  const currencies = new Set(accounts.flatMap(account => [account.currency, ...account.positions.map(position => position.currency)]))
  const errors = {
    ...Object.fromEntries(Object.entries(state.quoteErrors).filter(([key]) => used.has(key)).map(([key, value]) => [`quote:${key}`, value])),
    ...Object.fromEntries(Object.entries(state.fxErrors).filter(([key]) => currencies.has(key.slice(0, -4))).map(([key, value]) => [`fx:${key}`, value])),
  }
  const holdingAsOf = accounts.map(account => account.holdingAsOf).sort().at(-1)
  const refreshedAt = [state.quoteSettings.lastManualRefreshAt, state.quoteSettings.lastScheduledRefreshAt].filter(value => value !== undefined).sort().at(-1)
  return {
    baseCurrency: 'CNY',
    totalValue: accounts.reduce((sum, account) => sum + (account.baseValue ?? 0), 0),
    unconvertedAccounts: accounts.filter(account => account.baseValue === undefined).length,
    accounts,
    positions,
    quotes: Object.values(state.quotes).filter(quote => used.has(quote.instrumentKey)),
    fxRates: Object.values(state.fxRates).filter(rate => currencies.has(rate.base)),
    errors,
    settings: state.quoteSettings,
    ...(holdingAsOf === undefined ? {} : { holdingAsOf }),
    ...(refreshedAt === undefined ? {} : { refreshedAt }),
  }
}
