import type { AssetAccountDraft, AssetImportDraft, AssetPositionDraft } from './types.ts'

export function isReconciliationAccount(account: Pick<AssetAccountDraft, 'entryKind'>): boolean {
  return account.entryKind === 'summary'
}

export function isReconciliationPosition(position: Pick<AssetPositionDraft, 'key' | 'entryKind'>): boolean {
  return position.entryKind === undefined ? position.key.endsWith('-summary') : position.entryKind === 'summary'
}

export function isReconciliationEntry(account: AssetAccountDraft, position?: AssetPositionDraft | undefined): boolean {
  return isReconciliationAccount(account) || position !== undefined && isReconciliationPosition(position)
}

export function entryIncluded(account: AssetAccountDraft, position?: AssetPositionDraft | undefined): boolean {
  return !isReconciliationEntry(account, position) && account.includedInTotal !== false && (position?.includedInTotal !== false)
}

export function entryExcluded(account: AssetAccountDraft, position?: AssetPositionDraft | undefined): boolean {
  return !isReconciliationEntry(account, position) && !entryIncluded(account, position)
}

export function countDraftEntries(accounts: readonly AssetAccountDraft[]) {
  const includedAccounts = accounts.filter(account => !isReconciliationAccount(account) && account.includedInTotal !== false).length
  const excluded = accounts.reduce((sum, account) => sum + (entryExcluded(account) ? 1 : 0) + (account.positions ?? []).filter(position => entryExcluded(account, position)).length, 0)
  const reconciliation = accounts.reduce((sum, account) => sum + (isReconciliationEntry(account) ? 1 : 0) + (account.positions ?? []).filter(position => isReconciliationEntry(account, position)).length, 0)
  return { accounts: includedAccounts, excluded, reconciliation }
}

export function normalizeDraftAccount(account: AssetAccountDraft): AssetAccountDraft {
  const reconciliation = isReconciliationAccount(account)
  const positions = account.positions?.map(position => {
    const positionReconciliation = isReconciliationPosition(position)
    return {
      ...position,
      entryKind: positionReconciliation ? 'summary' as const : 'position' as const,
      ...(positionReconciliation ? { includedInTotal: undefined, ignoreReason: undefined } : {}),
    }
  })
  return {
    ...account,
    entryKind: account.entryKind ?? 'account',
    ...(reconciliation ? { includedInTotal: undefined, ignoreReason: undefined } : {}),
    ...(positions === undefined ? {} : { positions }),
  }
}

export function normalizeOpenDraft(draft: AssetImportDraft): AssetImportDraft {
  return draft.status === 'open' ? { ...draft, accounts: draft.accounts.map(normalizeDraftAccount) } : draft
}
