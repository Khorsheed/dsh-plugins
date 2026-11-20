import { assetAccountBaseValue, assetPositionBaseValue } from './analysis.ts'
import type { AssetCashflow, AssetCategoryPerformance, AssetOperationEvent, AssetPerformanceView, AssetSnapshot, AssetSnapshotAccount, AssetState } from './types.ts'

interface TimelinePoint {
  readonly id: string
  readonly asOf: string
  readonly createdAt: string
  readonly totalValue: number
  readonly byClass: ReadonlyMap<string, number>
  readonly cashflow?: AssetCashflow | undefined
  readonly complete: boolean
  readonly reason?: string | undefined
}

function accountClasses(account: AssetSnapshotAccount): Map<string, number> {
  const values = new Map<string, number>()
  const accountValue = assetAccountBaseValue(account)
  if (accountValue === undefined) return values
  const positions = account.positions ?? []
  if (positions.length === 0) {
    values.set(account.assetClass ?? 'unknown', accountValue)
    return values
  }
  let positionTotal = 0
  for (const position of positions) {
    const value = assetPositionBaseValue(position)
    if (value === undefined) continue
    positionTotal += value
    const key = position.assetClass ?? 'unknown'
    values.set(key, (values.get(key) ?? 0) + value)
  }
  const remainder = Math.max(0, accountValue - positionTotal)
  if (remainder > 0) {
    const key = account.cash !== undefined && Math.abs(account.cash - remainder) < 0.01 ? 'cash' : 'unknown'
    values.set(key, (values.get(key) ?? 0) + remainder)
  }
  return values
}

type TimelineSource =
  | { readonly id: string; readonly asOf: string; readonly createdAt: string; readonly snapshot: AssetSnapshot; readonly event?: never }
  | { readonly id: string; readonly asOf: string; readonly createdAt: string; readonly event: AssetOperationEvent; readonly snapshot?: never }

function timeline(state: AssetState, portfolioId: string): TimelinePoint[] {
  const sources: TimelineSource[] = [
    ...state.snapshots.filter(snapshot => snapshot.undoneAt === undefined && snapshot.accounts.some(account => account.portfolioId === portfolioId)).map(snapshot => ({ id: snapshot.id, asOf: snapshot.asOf, createdAt: snapshot.createdAt, snapshot })),
    ...state.operationEvents.filter(event => event.portfolioId === portfolioId && (event.kind === 'remove' || event.after !== undefined)).map(event => ({ id: event.id, asOf: event.asOf, createdAt: event.createdAt, event })),
  ].sort((a, b) => `${a.asOf}\0${a.createdAt}`.localeCompare(`${b.asOf}\0${b.createdAt}`))
  const current = new Map<string, AssetSnapshotAccount>()
  const points: TimelinePoint[] = []
  let seenSnapshot = false
  for (const source of sources) {
    if (source.snapshot !== undefined) {
      seenSnapshot = true
      for (const account of source.snapshot.accounts) {
        if (account.portfolioId === portfolioId) current.set(account.accountId, account)
      }
    } else if (source.event !== undefined) {
      if (source.event.kind === 'remove') current.delete(source.event.accountIds[0]!)
      else if (source.event.after !== undefined) current.set(source.event.accountIds[0]!, source.event.after)
    }
    if (!seenSnapshot) continue
    const accounts = [...current.values()].filter(account => {
      const metadata = state.accounts.find(candidate => candidate.id === account.accountId)
      return metadata?.deletedAt === undefined || metadata.deletedAt > source.asOf
    }).filter(account => account.entryKind !== 'summary' && account.includedInTotal !== false)
    if (accounts.length === 0) continue
    const missing = accounts.find(account => assetAccountBaseValue(account) === undefined)
    const byClass = new Map<string, number>()
    for (const account of accounts) for (const [key, value] of accountClasses(account)) byClass.set(key, (byClass.get(key) ?? 0) + value)
    points.push({
      id: source.id,
      asOf: source.asOf,
      createdAt: source.createdAt,
      totalValue: accounts.reduce((sum, account) => sum + (assetAccountBaseValue(account) ?? 0), 0),
      byClass,
      ...(source.snapshot === undefined ? {} : { cashflow: source.snapshot.cashflow }),
      complete: missing === undefined && source.snapshot?.cashflow.kind !== 'unknown',
      ...(missing === undefined ? source.snapshot?.cashflow.kind === 'unknown' ? { reason: '存在未说明的资金进出' } : {} : { reason: `${missing.name} 缺少同期折算值` }),
    })
  }
  return points
}

function annualized(growth: number, days: number): number | undefined {
  if (growth <= 0 || days <= 0) return undefined
  return (Math.pow(growth, 365 / days) - 1) * 100
}

function xirr(points: readonly TimelinePoint[]): number | undefined {
  const first = points[0]!
  const last = points.at(-1)!
  const flows = [
    { at: first.asOf, value: -first.totalValue },
    ...points.slice(1).flatMap(point => point.cashflow?.kind === 'net' ? [{ at: point.asOf, value: -point.cashflow.amount }] : []),
    { at: last.asOf, value: last.totalValue },
  ]
  const start = Date.parse(first.asOf)
  const presentValue = (rate: number): number => flows.reduce((sum, flow) => sum + flow.value / Math.pow(1 + rate, (Date.parse(flow.at) - start) / 86400000 / 365), 0)
  let low = -0.999999
  let high = 1
  let lowValue = presentValue(low)
  let highValue = presentValue(high)
  for (let index = 0; index < 20 && lowValue * highValue > 0; index += 1) {
    high *= 2
    highValue = presentValue(high)
  }
  if (!Number.isFinite(lowValue) || !Number.isFinite(highValue) || lowValue * highValue > 0) return undefined
  for (let index = 0; index < 160; index += 1) {
    const middle = (low + high) / 2
    const value = presentValue(middle)
    if (Math.abs(value) < 0.000001) return middle * 100
    if (value > 0) low = middle
    else high = middle
    lowValue = value
  }
  return (low + high) / 2 * 100
}

function expectedPortfolio(state: AssetState, portfolioId: string): AssetPerformanceView['expectedPortfolio'] {
  const profile = state.profiles[portfolioId]
  if (profile === undefined) return { status: 'insufficient', coveredWeight: 0 }
  const assumptions = new Map((profile.returnAssumptions ?? []).map(assumption => [assumption.key, assumption]))
  const targets = profile.targets.filter(target => target.dimension === 'class' && assumptions.has(target.key))
  const coveredWeight = targets.reduce((sum, target) => sum + (target.min + target.max) / 2, 0)
  if (coveredWeight <= 0) return { status: 'insufficient', coveredWeight: 0 }
  const min = targets.reduce((sum, target) => sum + (target.min + target.max) / 2 * assumptions.get(target.key)!.min, 0) / coveredWeight
  const max = targets.reduce((sum, target) => sum + (target.min + target.max) / 2 * assumptions.get(target.key)!.max, 0) / coveredWeight
  return { status: coveredWeight >= 99.999 ? 'ready' : 'partial', coveredWeight, min, max }
}

function insufficient(state: AssetState, portfolioId: string, reason: string): AssetPerformanceView {
  const profile = state.profiles[portfolioId]
  const assumptions = profile?.returnAssumptions ?? []
  return {
    status: 'insufficient',
    reason,
    estimated: false,
    categories: assumptions.map(expected => ({ key: expected.key, expected, status: 'insufficient', reason })),
    expectedPortfolio: expectedPortfolio(state, portfolioId),
    notes: ['只有连续估值、完整资金进出和同日折算齐全时才计算年化；缺少数据时不显示为 0%。'],
  }
}

export function buildAssetPerformance(state: AssetState, portfolioId: string): AssetPerformanceView {
  const points = timeline(state, portfolioId)
  if (points.length < 2) return insufficient(state, portfolioId, '至少需要两个不同日期的有效盘点记录')
  const incomplete = points.find(point => !point.complete)
  if (incomplete !== undefined) return insufficient(state, portfolioId, `${incomplete.asOf}：${incomplete.reason ?? '数据不完整'}`)
  const first = points[0]!
  const last = points.at(-1)!
  const start = Date.parse(first.asOf)
  const days = Math.round((Date.parse(last.asOf) - start) / 86400000)
  if (days <= 0) return insufficient(state, portfolioId, '至少需要两个不同日期的有效盘点记录')
  let growth = 1
  let peak = 1
  let maxDrawdown = 0
  const categoryGrowth = new Map<string, number>()
  const categoryContribution = new Map<string, number>()
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1]!
    const current = points[index]!
    const flow = current.cashflow?.kind === 'net' ? current.cashflow.amount : 0
    if (previous.totalValue <= 0) return insufficient(state, portfolioId, `${current.asOf}：期初资产为零，无法计算该区间收益`)
    const interval = (current.totalValue - flow) / previous.totalValue - 1
    growth *= 1 + interval
    peak = Math.max(peak, growth)
    maxDrawdown = Math.min(maxDrawdown, growth / peak - 1)
    const classes = new Set([...previous.byClass.keys(), ...current.byClass.keys()])
    for (const key of classes) {
      const before = previous.byClass.get(key) ?? 0
      const after = current.byClass.get(key) ?? 0
      categoryGrowth.set(key, (categoryGrowth.get(key) ?? 1) * (before > 0 ? after / before : 1))
      categoryContribution.set(key, (categoryContribution.get(key) ?? 0) + (before > 0 ? before / previous.totalValue * (after / before - 1) : 0))
    }
  }
  const twr = annualized(growth, days)
  if (twr === undefined) return insufficient(state, portfolioId, '当前区间无法形成有效的收益序列')
  const actualXirr = xirr(points)
  if (actualXirr === undefined) return insufficient(state, portfolioId, '现金流不足以计算个人实际年化收益')
  const hasUnallocatedFlow = points.some(point => point.cashflow?.kind === 'net' && point.cashflow.amount !== 0)
  const assumptions = new Map((state.profiles[portfolioId]?.returnAssumptions ?? []).map(assumption => [assumption.key, assumption]))
  const categories: AssetCategoryPerformance[] = [...new Set([...categoryGrowth.keys(), ...assumptions.keys()])].sort().map(key => {
    const actualAnnualized = hasUnallocatedFlow ? undefined : annualized(categoryGrowth.get(key) ?? 1, days)
    return {
      key,
      ...(assumptions.has(key) ? { expected: assumptions.get(key)! } : {}),
      ...(actualAnnualized === undefined ? {} : { actualAnnualized }),
      ...(hasUnallocatedFlow ? {} : { contribution: (categoryContribution.get(key) ?? 0) * 100 }),
      status: actualAnnualized === undefined ? 'insufficient' : 'ready',
      ...(actualAnnualized === undefined ? { reason: hasUnallocatedFlow ? '外部现金流尚未按类别拆分，不能准确计算类别年化' : '该类别缺少完整的收益序列' } : {}),
    }
  })
  const cumulativeEstimatedReturn = last.totalValue - first.totalValue - points.reduce((sum, point) => sum + (point.cashflow?.kind === 'net' ? point.cashflow.amount : 0), 0)
  return {
    status: 'ready',
    estimated: days < 365,
    period: { start: first.asOf, end: last.asOf, days },
    cumulativeEstimatedReturn,
    twr,
    xirr: actualXirr,
    maxDrawdown: maxDrawdown * 100,
    categories,
    expectedPortfolio: expectedPortfolio(state, portfolioId),
    notes: [
      days < 365 ? '年化按实际天数折算，区间较短时不代表长期结果。' : '收益按相邻估值区间链接，资金进出按快照时点处理。',
      '类别贡献考虑各期权重；现金、分红和费用不完整时只作快照口径估算，不宣称完整绩效归因。',
    ],
  }
}
