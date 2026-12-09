import { assetAccountBaseValue, assetIncludedPositions, assetPositionBaseValue } from '../analysis.ts'
import type { AssetAccountDraft, AssetIgnoreReason, AssetPositionDraft } from '../types.ts'
import { draftAccountReconciled } from '../draft-valuation.ts'
import { isReconciliationAccount, isReconciliationPosition } from '../draft-entries.ts'

export interface DraftRow {
  readonly key: string
  readonly account: AssetAccountDraft
  readonly position?: AssetPositionDraft | undefined
}

export type DraftRowIssue = 'amount' | 'currency' | 'fx' | 'reconciliation' | 'instrument' | 'institution' | 'classification'

export function draftRows(accounts: readonly AssetAccountDraft[]): DraftRow[] {
  return accounts.flatMap(account => [
    { key: `account:${account.key}`, account },
    ...(account.positions ?? []).map(position => ({ key: `position:${account.key}:${position.key}`, account, position })),
  ])
}

export interface DraftAccountGroup {
  readonly account: DraftRow
  readonly positions: DraftRow[]
}

export function draftAccountGroups(rows: readonly DraftRow[]): DraftAccountGroup[] {
  const groups: DraftAccountGroup[] = []
  const byAccount = new Map<string, DraftAccountGroup>()
  for (const row of rows) {
    let group = byAccount.get(row.account.key)
    if (group === undefined) {
      if (row.position !== undefined) continue
      group = { account: row, positions: [] }
      groups.push(group)
      byAccount.set(row.account.key, group)
    }
    if (row.position !== undefined) group.positions.push(row)
  }
  return groups
}

export function rowIsReconciliation(row: DraftRow): boolean {
  return isReconciliationAccount(row.account) || row.position !== undefined && isReconciliationPosition(row.position)
}

export function rowIncluded(row: DraftRow): boolean {
  return !rowIsReconciliation(row) && row.account.includedInTotal !== false && (row.position === undefined || row.position.includedInTotal !== false)
}

export function rowExcluded(row: DraftRow): boolean {
  return !rowIsReconciliation(row) && !rowIncluded(row)
}

export function rowCurrency(row: DraftRow): string {
  return row.position?.currency ?? row.account.valuationCurrency
}

export function rowBaseValue(row: DraftRow): number | undefined {
  return row.position === undefined ? assetAccountBaseValue(row.account) : assetPositionBaseValue(row.position)
}

export function rowCanInclude(row: DraftRow): boolean {
  if (rowIsReconciliation(row)) return false
  if (row.position === undefined) return row.account.amountMissing !== true
  if (row.account.includedInTotal === false) return false
  return row.position.value !== undefined || row.position.marketValue !== undefined || row.position.valueInBase !== undefined || hasValidInstrument(row.position)
}

export function hasValidInstrument(position: AssetPositionDraft): boolean {
  const key = position.instrumentKey ?? position.code
  return key !== undefined && key.trim() !== '' && position.quantity !== undefined && Number.isFinite(position.quantity) && position.quantity >= 0
}

export function usesMarketValuation(position: AssetPositionDraft): boolean {
  return position.valuationMode === 'market' && (hasValidInstrument(position) || position.assetClass === 'equity')
}

export function hasMixedCurrencyPositions(account: AssetAccountDraft): boolean {
  return assetIncludedPositions(account).some(position => (position.currency ?? account.valuationCurrency) !== account.valuationCurrency)
}

export function rowIssue(row: DraftRow): DraftRowIssue | undefined {
  if (!rowIncluded(row)) return undefined
  if (row.position !== undefined && usesMarketValuation(row.position) && !hasValidInstrument(row.position)) return 'instrument'
  if (row.position === undefined && (row.account.institution ?? '').trim() === '') return 'institution'
  if (row.account.unitUnknown === true) return 'currency'
  if (row.position === undefined && hasMixedCurrencyPositions(row.account)) return 'reconciliation'
  if (row.position === undefined && (row.account.amountMissing === true || row.account.needsReview === true)) return 'amount'
  if (rowBaseValue(row) === undefined) return rowCurrency(row) === 'CNY' ? 'amount' : 'fx'
  if (row.position === undefined && !draftAccountReconciled(row.account)) return 'reconciliation'
  if (row.position === undefined && assetIncludedPositions(row.account).length > 0) return undefined
  const classification = row.position ?? row.account
  if (classification.needsReview === true || classification.assetClass === undefined || classification.assetClass === 'unknown') return 'classification'
  return undefined
}

const requiredReviewIssues: ReadonlySet<DraftRowIssue> = new Set(['amount', 'currency', 'fx', 'reconciliation', 'instrument', 'institution'])

export function rowRequiresReview(row: DraftRow): boolean {
  const issue = rowIssue(row)
  return issue !== undefined && requiredReviewIssues.has(issue)
}

export function rowExclusionReason(row: DraftRow): string | undefined {
  if (rowIsReconciliation(row)) return undefined
  if (row.account.includedInTotal === false && row.position !== undefined) return '所属账户未纳入'
  const reason: AssetIgnoreReason | undefined = (row.position ?? row.account).ignoreReason
  if (reason === 'missing-amount') return '金额未识别'
  if (reason === 'zero-amount') return '零余额'
  if (reason === 'small-amount') return '小额余额 < ¥1'
  if (reason === 'manual') return '已手动取消'
  return undefined
}
