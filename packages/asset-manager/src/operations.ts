import type {
  AssetAccountView,
  AssetFieldChange,
  AssetOperation,
  AssetOperationDetail,
  AssetOperationEvent,
  AssetSnapshot,
  AssetSnapshotAccount,
  AssetState,
} from './types.ts'
import { isReconciliationAccount } from './draft-entries.ts'

const comparedFields = ['name', 'accountHint', 'institution', 'totalValue', 'valuationCurrency', 'valueInBase', 'cash', 'assetClass', 'currencyExposure', 'market', 'liquidity', 'positions'] as const

export function assetFieldLabel(field: string): string {
  return ({
    account: '账户',
    name: '账户名称',
    accountHint: '账号标识',
    institution: '持有机构',
    totalValue: '原币金额',
    valuationCurrency: '币种',
    valueInBase: '折算金额',
    cash: '现金余额',
    assetClass: '资产类别',
    currencyExposure: '币种敞口',
    market: '市场',
    liquidity: '流动性',
    positions: '持仓',
    asOf: '资产日期',
    profile: '管理目标',
  } as Record<string, string>)[field] ?? field
}

export function diffAssetAccounts(before: AssetSnapshotAccount | undefined, after: AssetSnapshotAccount): AssetFieldChange[] {
  if (before === undefined) return [{ accountId: after.accountId, field: 'account', after: after.name }]
  return comparedFields.flatMap(field => {
    if (JSON.stringify(before[field]) === JSON.stringify(after[field])) return []
    return [{ accountId: after.accountId, field, ...(before[field] === undefined ? {} : { before: before[field] }), ...(after[field] === undefined ? {} : { after: after[field] }) }]
  })
}

function sortedSnapshots(state: AssetState): AssetSnapshot[] {
  return state.snapshots.filter(snapshot => snapshot.undoneAt === undefined).sort((a, b) => `${a.asOf}\0${a.createdAt}`.localeCompare(`${b.asOf}\0${b.createdAt}`))
}

export function assetAccountRevision(state: AssetState, accountId: string): string {
  const snapshot = sortedSnapshots(state).filter(candidate => candidate.accounts.some(account => account.accountId === accountId)).at(-1)
  const event = state.operationEvents.filter(candidate => candidate.accountIds.includes(accountId)).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).at(-1)
  return `${snapshot?.id ?? 'none'}:${event?.id ?? ''}`
}

export function applyAssetOperationEvents(state: AssetState, accountId: string, latest: AssetSnapshotAccount, snapshotId: string, asOf: string, snapshotCreatedAt: string = asOf): { latest: AssetSnapshotAccount; snapshotId: string; asOf: string; revision: string } {
  let current = latest
  let currentAsOf = asOf
  const events = state.operationEvents.filter(event => event.accountIds.includes(accountId)).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  for (const event of events) {
    if (event.after !== undefined && (event.sourceSnapshotId === snapshotId || event.createdAt > snapshotCreatedAt || event.asOf > currentAsOf)) {
      current = event.after
      currentAsOf = event.asOf
    }
  }
  return { latest: current, snapshotId, asOf: currentAsOf, revision: assetAccountRevision(state, accountId) }
}

function snapshotOperation(snapshot: AssetSnapshot): AssetOperation | undefined {
  const accounts = snapshot.accounts.filter(account => !isReconciliationAccount(account) && account.includedInTotal !== false)
  const first = snapshot.accounts[0]
  if (first === undefined) return undefined
  return {
    id: `snapshot:${snapshot.id}`,
    kind: 'import',
    portfolioId: first.portfolioId,
    accountIds: [...new Set(accounts.map(account => account.accountId))],
    asOf: snapshot.asOf,
    createdAt: snapshot.createdAt,
    title: '上传截图，完成一次资产盘点',
    summary: `${accounts.length} 个账户 · ${snapshot.sourceAttachments.length} 张来源截图${snapshot.undoneAt === undefined ? '' : ' · 旧版本已撤销'}`,
  }
}

function eventOperation(event: AssetOperationEvent): AssetOperation {
  const name = event.after?.name ?? event.before?.name ?? '账户'
  const kind = event.kind
  const title = kind === 'edit' ? `修改「${name}」` : kind === 'undo-edit' ? `撤销对「${name}」的修改` : kind === 'remove' ? `移除「${name}」` : '更新管理目标'
  const summary = kind === 'profile'
    ? `${event.profileAfter?.purpose ?? '管理目标'}${event.profileAfter?.targetAnnualReturn === undefined ? '' : ` · 长期期望年化 ${event.profileAfter.targetAnnualReturn.min ?? '—'}%–${event.profileAfter.targetAnnualReturn.max ?? '—'}%`}`
    : `${event.changes.map(change => assetFieldLabel(change.field)).filter((field, index, fields) => fields.indexOf(field) === index).join('、') || '账户状态'}${event.reason === undefined ? '' : ` · ${event.reason}`}`
  return { id: `event:${event.id}`, kind, portfolioId: event.portfolioId, accountIds: event.accountIds, asOf: event.asOf, createdAt: event.createdAt, title, summary }
}

function planOperations(state: AssetState): AssetOperation[] {
  return state.plans.filter(plan => plan.status === 'adopted' && plan.adoptedAt !== undefined).map(plan => ({
    id: `plan:${plan.id}`,
    kind: 'plan-adopt',
    portfolioId: plan.portfolioId,
    accountIds: [],
    asOf: plan.adoptedAt!.slice(0, 10),
    createdAt: plan.adoptedAt!,
    title: `采用「${plan.title}」管理方案`,
    summary: `${plan.expectedAnnualReturn === undefined ? '配置目标已更新' : `长期期望年化 ${plan.expectedAnnualReturn.min ?? '—'}%–${plan.expectedAnnualReturn.max ?? '—'}%（非承诺）`} · 旧依据保留`,
  }))
}

export function listAssetOperations(state: AssetState, request: { portfolioId?: string; accountId?: string; limit?: number } = {}): { operations: AssetOperation[] } {
  const operations = [
    ...state.snapshots.map(snapshot => snapshotOperation(snapshot)),
    ...state.operationEvents.map(eventOperation),
    ...planOperations(state),
  ].filter((operation): operation is AssetOperation => operation !== undefined)
    .filter(operation => request.portfolioId === undefined || operation.portfolioId === request.portfolioId)
    .filter(operation => request.accountId === undefined || operation.accountIds.includes(request.accountId))
    .sort((a, b) => `${b.createdAt}\0${b.id}`.localeCompare(`${a.createdAt}\0${a.id}`))
  return { operations: operations.slice(0, request.limit ?? 80) }
}

function previousAccount(state: AssetState, snapshot: AssetSnapshot, accountId: string): AssetSnapshotAccount | undefined {
  const previous = sortedSnapshots(state).filter(candidate => `${candidate.asOf}\0${candidate.createdAt}` < `${snapshot.asOf}\0${snapshot.createdAt}`)
  for (let index = previous.length - 1; index >= 0; index -= 1) {
    const account = previous[index]?.accounts.find(candidate => candidate.accountId === accountId)
    if (account !== undefined) return account
  }
  return undefined
}

export function getAssetOperation(state: AssetState, id: string): AssetOperationDetail | undefined {
  const operation = listAssetOperations(state, { limit: 10_000 }).operations.find(candidate => candidate.id === id)
  if (operation === undefined) return undefined
  if (operation.kind === 'import') {
    const snapshot = state.snapshots.find(candidate => candidate.id === operation.id.slice('snapshot:'.length))!
    const changes = snapshot.accounts.filter(account => !isReconciliationAccount(account) && account.includedInTotal !== false)
      .flatMap(account => diffAssetAccounts(previousAccount(state, snapshot, account.accountId), account))
    return { operation, snapshot, changes }
  }
  if (operation.kind === 'edit' || operation.kind === 'undo-edit' || operation.kind === 'remove' || operation.kind === 'profile') {
    const event = state.operationEvents.find(candidate => candidate.id === operation.id.slice('event:'.length))!
    const snapshot = event.sourceSnapshotId === undefined ? undefined : state.snapshots.find(candidate => candidate.id === event.sourceSnapshotId)
    return { operation, event, changes: event.changes, ...(snapshot === undefined ? {} : { snapshot }) }
  }
  return { operation, changes: [] }
}

export function operationEventForAccount(state: AssetState, accountId: string): AssetOperationEvent | undefined {
  return state.operationEvents.filter(event => event.accountIds.includes(accountId)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).at(0)
}

export function accountViewById(accountId: string, views: readonly AssetAccountView[]): AssetAccountView | undefined {
  return views.find(view => view.account.id === accountId)
}
