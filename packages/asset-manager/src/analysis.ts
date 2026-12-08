import type {
  AssetAccountDraft,
  AssetAccountView,
  AssetAllocationSlice,
  AssetDashboard,
  AssetDimension,
  AssetDrift,
  AssetImportDraft,
  AssetSnapshot,
  AssetSnapshotAccount,
  AssetState,
  AssetTarget,
  AssetTrendPoint,
} from './types.ts'
import { applyAssetOperationEvents } from './operations.ts'

export function assetDraftWarnings(draft: AssetImportDraft) {
  const warnings: { key: string; kind: 'amount' | 'unit' | 'classification' | 'instrument'; label: string; resolved: boolean }[] = []
  for (const account of draft.accounts) {
    if (account.needsReview === true) warnings.push({ key: `account:${account.key}:amount`, kind: 'amount', label: `${account.name}的金额`, resolved: draft.resolved.includes(`account:${account.key}:amount`) })
    if (account.unitUnknown === true) warnings.push({ key: `account:${account.key}:unit`, kind: 'unit', label: `${account.name}的币种或折算口径`, resolved: draft.resolved.includes(`account:${account.key}:unit`) })
    for (const position of account.positions ?? []) {
      if (position.needsReview === true) {
        const key = `position:${position.key}:classification`
        warnings.push({ key, kind: 'classification', label: `${position.name}的资产类别`, resolved: draft.resolved.includes(key) })
      }
      if (position.valuationMode === 'market' && ((position.instrumentKey ?? position.code)?.trim() === '' || (position.instrumentKey ?? position.code) === undefined || position.quantity === undefined || !Number.isFinite(position.quantity) || position.quantity < 0)) {
        const key = `position:${position.key}:instrument`
        warnings.push({ key, kind: 'instrument', label: `${position.name}的证券代码与数量`, resolved: draft.resolved.includes(key) })
      }
    }
  }
  return warnings
}

export function assetAccountBaseValue(account: AssetAccountDraft): number | undefined {
  if (account.entryKind === 'summary' || account.includedInTotal === false) return undefined
  if (account.valueInBase !== undefined) return account.valueInBase
  return account.valuationCurrency === 'CNY' ? account.totalValue : undefined
}

export function assetDraftSummary(accounts: readonly AssetAccountDraft[]) {
  const included = accounts.filter(account => account.entryKind !== 'summary' && account.includedInTotal !== false)
  const valued = included.flatMap(account => {
    const value = assetAccountBaseValue(account)
    return value === undefined ? [] : [{ key: account.key, name: account.name, value }]
  })
  const totalValue = valued.reduce((sum, account) => sum + account.value, 0)
  const shares = valued.map(account => ({ ...account, percent: totalValue === 0 ? 0 : account.value / totalValue * 100 })).sort((a, b) => b.value - a.value)
  const currencies = new Set<string>()
  const grouped = new Map<string, { name: string; value: number; native: Map<string, number> }>()
  for (const account of included) {
    currencies.add(account.valuationCurrency)
    if (account.currencyExposure !== undefined) currencies.add(account.currencyExposure)
    for (const position of account.positions ?? []) {
      if (position.currency !== undefined) currencies.add(position.currency)
      if (position.currencyExposure !== undefined) currencies.add(position.currencyExposure)
    }
    const institution = account.institution?.trim() || '机构待确认'
    const group = grouped.get(institution) ?? { name: institution, value: 0, native: new Map<string, number>() }
    group.value += assetAccountBaseValue(account) ?? 0
    group.native.set(account.valuationCurrency, (group.native.get(account.valuationCurrency) ?? 0) + account.totalValue)
    grouped.set(institution, group)
  }
  const institutions = [...grouped.values()].map(group => ({ ...group, native: [...group.native.entries()].map(([currency, value]) => ({ currency, value })), percent: totalValue === 0 ? 0 : group.value / totalValue * 100 })).sort((a, b) => b.value - a.value)
  const readyAccounts = included.filter(account => account.needsReview !== true && account.unitUnknown !== true && (account.positions ?? []).every(position => position.needsReview !== true)).length
  return {
    totalValue,
    unconvertedAccounts: included.length - valued.length,
    shares,
    accountCount: included.length,
    summaryCount: accounts.length - included.length,
    positionCount: included.reduce((sum, account) => sum + (account.positions?.length ?? 0), 0),
    currencies: [...currencies],
    readyAccounts,
    institutions,
  }
}

export function assetPositionNativeValue(position: NonNullable<AssetSnapshotAccount['positions']>[number], accountCurrency: string): number | undefined {
  if (position.value !== undefined) return position.value
  return (position.currency ?? accountCurrency).toUpperCase() === 'CNY' ? position.valueInBase : undefined
}

export function assetPositionBaseValue(position: NonNullable<AssetSnapshotAccount['positions']>[number]): number | undefined {
  if (position.valueInBase !== undefined) return position.valueInBase
  if (position.currency !== undefined && position.currency !== 'CNY') return undefined
  return position.value
}

function cachedConversion(state: AssetState, value: number | undefined, valueInBase: number | undefined, currency: string) {
  if (valueInBase !== undefined || value === undefined || currency === 'CNY') return {}
  const rate = state.fxRates[`${currency}/CNY`]
  if (rate === undefined) return {}
  return { valueInBase: value * rate.rate, fxConversion: { pair: rate.pair, rate: rate.rate, asOf: rate.asOf, source: rate.source } }
}

function currentBaseValue(state: AssetState, value: number | undefined, currency: string): number | undefined {
  if (value === undefined) return undefined
  if (currency === 'CNY') return value
  const rate = state.fxRates[`${currency}/CNY`]
  return rate === undefined ? undefined : value * rate.rate
}

function marketNativeValue(state: AssetState, position: NonNullable<AssetSnapshotAccount['positions']>[number], currency: string): number | undefined {
  if (position.valuationMode !== 'market') return undefined
  const key = position.instrumentKey ?? position.code
  const quantity = position.quantity
  const quote = key === undefined ? undefined : state.quotes[key]
  if (quote === undefined || quote.currency !== currency || quantity === undefined || !Number.isFinite(quantity) || quantity < 0) return undefined
  return quantity * quote.price
}

function withCurrentFx(state: AssetState, current: Omit<AssetAccountView, 'account'>): Omit<AssetAccountView, 'account'> {
  const account = current.latest
  const sourcePositions = account.positions ?? []
  const positions = sourcePositions.map(position => {
    const currency = position.currency ?? account.valuationCurrency
    const native = marketNativeValue(state, position, currency)
    const conversion = cachedConversion(state, native ?? position.value, native === undefined ? position.valueInBase : undefined, currency)
    return { ...position, ...(native === undefined ? {} : { valueInBase: currentBaseValue(state, native, currency), fxConversion: undefined }), ...conversion }
  })
  let accountFx: Partial<Pick<AssetSnapshotAccount, 'valueInBase' | 'fxConversion'>> = cachedConversion(state, account.totalValue, account.valueInBase, account.valuationCurrency)
  const hasQuote = sourcePositions.some(position => marketNativeValue(state, position, position.currency ?? account.valuationCurrency) !== undefined)
  const reconcilable = sourcePositions.length > 0 && sourcePositions.every(position => position.value !== undefined && (position.currency ?? account.valuationCurrency) === account.valuationCurrency)
  if (hasQuote && reconcilable) {
    const remainder = Math.max(0, account.totalValue - sourcePositions.reduce((sum, position) => sum + position.value!, 0))
    const remainderBase = currentBaseValue(state, remainder, account.valuationCurrency)
    const positionBase = positions.reduce<number | undefined>((sum, position) => sum === undefined || position.valueInBase === undefined ? undefined : sum + position.valueInBase, 0)
    const remainderConversion = cachedConversion(state, remainder, undefined, account.valuationCurrency)
    if (remainderBase !== undefined && positionBase !== undefined) accountFx = { valueInBase: remainderBase + positionBase, fxConversion: remainderConversion.fxConversion }
  }
  return { ...current, latest: { ...account, ...accountFx, positions } }
}

export interface CurrentAccount extends AssetAccountView {
  readonly previousValue: number
}

export function currentAccounts(state: AssetState, portfolioId?: string): CurrentAccount[] {
  const metadata = new Map(state.accounts.filter(account => account.deletedAt === undefined && (portfolioId === undefined || account.portfolioId === portfolioId)).map(account => [account.id, account]))
  const eligible = state.snapshots.filter(snapshot => snapshot.undoneAt === undefined && snapshot.accounts.some(account => metadata.has(account.accountId)))
    .sort((a, b) => `${a.asOf}\0${a.createdAt}`.localeCompare(`${b.asOf}\0${b.createdAt}`))
  const latestBatch = eligible.at(-1)
  const latest = new Map<string, { account: AssetSnapshotAccount; snapshot: AssetSnapshot }>()
  for (const snapshot of eligible) {
    for (const account of snapshot.accounts) {
      if (!metadata.has(account.accountId)) continue
      const existing = latest.get(account.accountId)
      if (existing === undefined || `${snapshot.asOf}\0${snapshot.createdAt}` > `${existing.snapshot.asOf}\0${existing.snapshot.createdAt}`) {
        latest.set(account.accountId, { account, snapshot })
      }
    }
  }
  return [...latest.entries()].map(([accountId, current]) => {
    const previous = latestBatch !== undefined && current.snapshot.id !== latestBatch.id
      ? current.account
      : eligible.filter(snapshot => snapshot.id !== latestBatch?.id && snapshot.accounts.some(account => account.accountId === accountId)).at(-1)?.accounts.find(account => account.accountId === accountId)
    const revised = withCurrentFx(state, applyAssetOperationEvents(state, accountId, current.account, current.snapshot.id, current.snapshot.asOf, current.snapshot.createdAt))
    return {
      account: metadata.get(accountId)!,
      ...revised,
      previousValue: previous === undefined ? 0 : assetAccountBaseValue(previous) ?? 0,
    }
  })
}

function allocationFor(accounts: CurrentAccount[], dimension: AssetDimension): { slices: AssetAllocationSlice[]; coverage: number; singles: Map<string, number> } {
  const totals = new Map<string, number>()
  const singles = new Map<string, number>()
  const native = new Map<string, Map<string, number>>()
  let known = 0
  let total = 0
  const add = (key: string, value: number, classKnown: boolean, single?: string) => {
    totals.set(key, (totals.get(key) ?? 0) + value)
    total += value
    if (classKnown) known += value
    if (single !== undefined) singles.set(single, (singles.get(single) ?? 0) + value)
  }
  for (const current of accounts) {
    const account = current.latest
    const institution = account.institution ?? current.account.institution ?? 'unknown'
    if (dimension === 'institution') {
      const group = native.get(institution) ?? new Map<string, number>()
      group.set(account.valuationCurrency, (group.get(account.valuationCurrency) ?? 0) + account.totalValue)
      native.set(institution, group)
    }
    const accountValue = assetAccountBaseValue(account)
    if (accountValue === undefined) {
      if (dimension === 'institution') add(institution, 0, false, account.name)
      continue
    }
    const positions = account.positions ?? []
    if (positions.length === 0) {
      const classKey = account.assetClass ?? 'unknown'
      const key = dimension === 'class' ? classKey : dimension === 'currency' ? account.currencyExposure ?? account.valuationCurrency : dimension === 'institution' ? institution : dimension === 'market' ? account.market ?? 'unknown' : account.liquidity ?? 'unknown'
      add(key, accountValue, classKey !== 'unknown', account.name)
      continue
    }
    let positionTotal = 0
    for (const position of positions) {
      const value = assetPositionBaseValue(position)
      if (value === undefined) continue
      positionTotal += value
      const classKey = position.assetClass ?? 'unknown'
      const key = dimension === 'class' ? classKey : dimension === 'currency' ? position.currencyExposure ?? position.currency ?? account.valuationCurrency : dimension === 'institution' ? institution : dimension === 'market' ? position.market ?? account.market ?? 'unknown' : position.liquidity ?? account.liquidity ?? 'unknown'
      add(key, value, classKey !== 'unknown', position.name)
    }
    const remainder = Math.max(0, accountValue - positionTotal)
    if (remainder > 0) {
      const classKey = account.cash !== undefined && Math.abs(account.cash - remainder) < 0.01 ? 'cash' : 'unknown'
      const key = dimension === 'class' ? classKey : dimension === 'currency' ? account.currencyExposure ?? account.valuationCurrency : dimension === 'institution' ? institution : dimension === 'market' ? account.market ?? 'unknown' : account.liquidity ?? 'unknown'
      add(key, remainder, classKey !== 'unknown')
    }
  }
  const slices = [...totals.entries()].map(([key, value]) => ({ key, value, percent: total === 0 ? 0 : value / total * 100, ...(dimension === 'institution' ? { native: [...(native.get(key)?.entries() ?? [])].map(([currency, value]) => ({ currency, value })) } : {}) })).sort((a, b) => b.value - a.value)
  return { slices, coverage: total === 0 ? 0 : Math.round(known / total * 100), singles }
}

function driftFor(state: AssetState, portfolioId: string | undefined, allocation: Record<AssetDimension, AssetAllocationSlice[]>, singles: Map<string, number>): AssetDrift[] {
  if (portfolioId === undefined) return []
  const profile = state.profiles[portfolioId]
  if (profile === undefined) return []
  return profile.targets.map((target: AssetTarget) => {
    const current = target.dimension === 'single'
      ? singles.get(target.key)
      : allocation[target.dimension].find(slice => slice.key === target.key)?.percent
    return {
      dimension: target.dimension,
      key: target.key,
      current: current ?? 0,
      min: target.min,
      max: target.max,
      status: current === undefined ? 'unknown' : current < target.min ? 'below' : current > target.max ? 'above' : 'within',
    }
  })
}

function trendOf(state: AssetState, portfolioId: string | undefined): AssetTrendPoint[] {
  const allowed = new Set(state.accounts.filter(account => portfolioId === undefined || account.portfolioId === portfolioId).map(account => account.id))
  const latest = new Map<string, number>()
  const points: AssetTrendPoint[] = []
  const snapshots = state.snapshots.filter(snapshot => snapshot.undoneAt === undefined).sort((a, b) => `${a.asOf}\0${a.createdAt}`.localeCompare(`${b.asOf}\0${b.createdAt}`))
  for (const snapshot of snapshots) {
    for (const account of snapshot.accounts) {
      if (!allowed.has(account.accountId)) continue
      const value = assetAccountBaseValue(account)
      if (value !== undefined) latest.set(account.accountId, value)
    }
    if ([...latest.keys()].some(id => snapshot.accounts.some(account => account.accountId === id))) {
      points.push({ id: snapshot.id, asOf: snapshot.asOf, totalValue: [...latest.values()].reduce((sum, value) => sum + value, 0) })
    }
  }
  return points
}

export function buildAssetDashboard(state: AssetState, portfolioId?: string, institution?: string): AssetDashboard {
  const all = currentAccounts(state, portfolioId).filter(current => current.latest.entryKind !== 'summary' && current.latest.includedInTotal !== false)
  const accounts = institution === undefined ? all : all.filter(current => (current.latest.institution ?? current.account.institution ?? 'unknown') === institution)
  const values = accounts.map(current => assetAccountBaseValue(current.latest))
  const totalValue = values.reduce<number>((sum, value) => sum + (value ?? 0), 0)
  const previousValue = accounts.reduce((sum, current) => sum + current.previousValue, 0)
  const allocation = {
    class: allocationFor(accounts, 'class'),
    currency: allocationFor(accounts, 'currency'),
    market: allocationFor(accounts, 'market'),
    liquidity: allocationFor(accounts, 'liquidity'),
    institution: allocationFor(accounts, 'institution'),
  }
  const driftAllocation = institution === undefined ? allocation : {
    class: allocationFor(all, 'class'),
    currency: allocationFor(all, 'currency'),
    market: allocationFor(all, 'market'),
    liquidity: allocationFor(all, 'liquidity'),
    institution: allocationFor(all, 'institution'),
  }
  const latestIds = new Set(accounts.map(account => account.snapshotId))
  const latestSnapshots = state.snapshots.filter(snapshot => latestIds.has(snapshot.id) && snapshot.undoneAt === undefined)
  const cashflows = latestSnapshots.map(snapshot => snapshot.cashflow)
  const netCashflow = institution !== undefined || cashflows.some(flow => flow.kind === 'unknown') ? null : cashflows.reduce((sum, flow) => sum + (flow.kind === 'net' ? flow.amount : 0), 0)
  const newest = accounts.map(account => account.asOf).sort().at(-1)
  const marketAsOf = accounts.flatMap(account => account.latest.positions ?? []).map(position => state.quotes[position.instrumentKey ?? position.code ?? '']?.asOf).filter((value): value is string => value !== undefined).sort().at(-1)
  const staleAccounts = newest === undefined ? 0 : accounts.filter(account => Date.parse(newest) - Date.parse(account.asOf) > 30 * 86400000).length
  const pendingWarnings = state.drafts.filter(draft => draft.status === 'open').reduce((sum, draft) => sum + assetDraftWarnings(draft).filter(warning => !warning.resolved).length, 0)
  return {
    baseCurrency: 'CNY',
    totalValue,
    previousValue,
    periodChange: totalValue - previousValue,
    netCashflow,
    estimatedReturn: netCashflow === null ? null : totalValue - previousValue - netCashflow,
    ...(newest === undefined ? {} : { asOf: newest }),
    ...(marketAsOf === undefined ? {} : { marketAsOf }),
    accounts: accounts.map(({ account, latest, snapshotId, asOf, revision }) => ({ account, latest, snapshotId, asOf, revision })),
    allocation: {
      class: allocation.class.slices,
      currency: allocation.currency.slices,
      market: allocation.market.slices,
      liquidity: allocation.liquidity.slices,
      institution: allocation.institution.slices,
    },
    drift: driftFor(state, portfolioId, { class: driftAllocation.class.slices, currency: driftAllocation.currency.slices, market: driftAllocation.market.slices, liquidity: driftAllocation.liquidity.slices, institution: driftAllocation.institution.slices }, driftAllocation.class.singles),
    ...(portfolioId !== undefined && state.profiles[portfolioId] !== undefined ? { profile: state.profiles[portfolioId] } : {}),
    quality: {
      coverage: allocation.class.coverage,
      staleAccounts,
      pendingWarnings,
      unconvertedAccounts: values.filter(value => value === undefined).length,
    },
    trend: trendOf(state, portfolioId),
    ...(institution === undefined ? {} : { scope: { institution } }),
  }
}
