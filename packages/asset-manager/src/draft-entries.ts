import type { AssetAccountDraft, AssetImportDraft, AssetPositionDraft } from './types.ts'

export function isReconciliationAccount(account: Pick<AssetAccountDraft, 'entryKind'>): boolean {
  return account.entryKind === 'summary'
}

export function isReconciliationPosition(position: Pick<AssetPositionDraft, 'key' | 'entryKind'>): boolean {
  return position.entryKind === undefined ? position.key.endsWith('-summary') : position.entryKind === 'summary'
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
