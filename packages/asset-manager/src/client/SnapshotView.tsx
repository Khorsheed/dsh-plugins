import type { ReactNode } from 'react'
import { PanelHeader } from '@khorsheed/dsh-client-ui-panel-kit/src/client/index.ts'
import { entryIncluded, isReconciliationAccount, isReconciliationPosition } from '../draft-entries.ts'
import type { AssetPositionDraft, AssetSnapshotAccount } from '../types.ts'
import type { AssetPanelProps } from './contract.ts'
import { label, money, outcome, positionMoney, shortDate, useLoad } from './format.ts'
import { rowExclusionReason } from './draft-rows.ts'
import { SourceGallery } from './SourceGallery.tsx'
import css from './AssetPanel.module.css'

interface SnapshotHoldingGroup {
  readonly summary?: AssetPositionDraft | undefined
  readonly positions: readonly AssetPositionDraft[]
}

export function snapshotPositionLayout(account: AssetSnapshotAccount): { holdings: readonly SnapshotHoldingGroup[]; reconciliation: readonly AssetPositionDraft[]; holdingCount: number } {
  const positions = account.positions ?? []
  const grouped = new Set<string>()
  const holdings: SnapshotHoldingGroup[] = []
  const reconciliation: AssetPositionDraft[] = []
  for (const [index, position] of positions.entries()) {
    if (!isReconciliationPosition(position)) {
      if (!grouped.has(position.key)) holdings.push({ positions: [position] })
      continue
    }
    const currency = position.currency ?? account.valuationCurrency
    const remaining = positions.slice(index + 1)
    const nextSummary = remaining.findIndex(isReconciliationPosition)
    const children = remaining.slice(0, nextSummary < 0 ? undefined : nextSummary)
      .filter(candidate => (candidate.currency ?? account.valuationCurrency) === currency && candidate.value !== undefined && candidate.value > 0)
    const total = children.reduce((sum, candidate) => sum + candidate.value!, 0)
    if (children.length >= 2 && position.value !== undefined && Math.abs(position.value - total) <= 0.01) {
      holdings.push({ summary: position, positions: children })
      for (const child of children) grouped.add(child.key)
    } else reconciliation.push(position)
  }
  return { holdings, reconciliation, holdingCount: positions.filter(position => !isReconciliationPosition(position)).length }
}

function StateLine({ loaded, p }: { loaded: { error?: string; loading: boolean; data?: unknown }; p: AssetPanelProps }): ReactNode {
  if (loaded.error !== undefined) return <div className={css.error}>{p.t('state.error', { reason: loaded.error })}</div>
  if (loaded.loading && loaded.data === undefined) return <div className={css.muted}>{p.t('state.loading')}</div>
  return null
}

function SnapshotLine({ name, meta, amount, excluded = false }: { name: string; meta: string; amount: string; excluded?: boolean | undefined }): ReactNode {
  return <div className={css.snapshotPosition} data-excluded={excluded}>
    <div className={css.snapshotPositionName}><b>{name}</b><small>{meta}</small></div>
    <strong className={css.snapshotPositionAmount}>{amount}</strong>
  </div>
}

function positionText(position: AssetPositionDraft, currency: string): string {
  const text = positionMoney(position, currency)
  return text === '—' ? '金额待补' : text
}

function SnapshotPosition({ account, position, p, reconciliation = false }: { account: AssetSnapshotAccount; position: AssetPositionDraft; p: AssetPanelProps; reconciliation?: boolean | undefined }): ReactNode {
  if (reconciliation) return <SnapshotLine name={position.name} meta="仅对账" amount={positionText(position, account.valuationCurrency)} />
  const currency = position.currencyExposure ?? position.currency ?? account.valuationCurrency
  const assetClass = position.assetClass === undefined || position.assetClass === 'unknown' ? undefined : label(p, `class.${position.assetClass}`)
  const excluded = !entryIncluded(account, position)
  const reason = excluded ? rowExclusionReason({ key: position.key, account, position }) : undefined
  return <SnapshotLine name={position.name} meta={[currency, assetClass, reason].filter(Boolean).join(' · ')} amount={positionText(position, account.valuationCurrency)} excluded={excluded} />
}

function SnapshotHoldingGroupView({ group, account, p }: { group: SnapshotHoldingGroup; account: AssetSnapshotAccount; p: AssetPanelProps }): ReactNode {
  if (group.summary === undefined) return <SnapshotPosition account={account} position={group.positions[0]!} p={p} />
  return <div className={css.snapshotSubtotal} role="group" aria-label={`${group.summary.name}的对账汇总`}>
    <SnapshotLine name={group.summary.name} meta={`对账汇总 · ${group.positions.length} 项组成`} amount={positionText(group.summary, account.valuationCurrency)} />
    <div className={css.snapshotSubtotalChildren}>{group.positions.map(position => <SnapshotPosition key={position.key} account={account} position={position} p={p} />)}</div>
  </div>
}

function SnapshotAccountView({ account, p }: { account: AssetSnapshotAccount; p: AssetPanelProps }): ReactNode {
  const layout = snapshotPositionLayout(account)
  return <section className={css.snapshotAccount} aria-label={account.name}>
    <div className={css.snapshotAccountHeader}>
      <div className={css.snapshotAccountTitle}><b>{account.name}</b><span>{[account.institution, account.valuationCurrency, account.includedInTotal === false ? '未纳入' : undefined].filter(Boolean).join(' · ')}</span></div>
      <div className={css.snapshotAccountAmount}><strong>{account.amountMissing === true ? '金额待补' : money(account.totalValue, account.valuationCurrency)}</strong>{account.valuationCurrency !== 'CNY' && account.valueInBase !== undefined && <small>≈ {money(account.valueInBase)}</small>}</div>
    </div>
    {layout.holdingCount > 0 && <div className={css.snapshotSectionHeading}>持仓明细（{layout.holdingCount}）</div>}
    <div className={css.snapshotPositionList}>{layout.holdings.map(group => <SnapshotHoldingGroupView key={group.summary?.key ?? group.positions[0]!.key} group={group} account={account} p={p} />)}</div>
    {layout.reconciliation.length > 0 && <details className={css.snapshotReconciliation}>
      <summary>对账信息（{layout.reconciliation.length}）</summary>
      <div>{layout.reconciliation.map(position => <SnapshotPosition key={position.key} account={account} position={position} p={p} reconciliation />)}</div>
    </details>}
  </section>
}

export function SnapshotView({ p, snapshotId }: { p: AssetPanelProps; snapshotId: string }): ReactNode {
  const rev = p.useStore(state => state.rev)
  const loaded = useLoad(() => outcome(p.getSnapshot(snapshotId)), [rev, snapshotId])
  const snapshot = loaded.data?.snapshot
  if (snapshot === undefined) return <><PanelHeader title={p.t('snapshot.title')} onBack={p.actions.back} backLabel={p.t('action.back')} moreLabel={p.t('action.more')} /><div className={css.body}><StateLine loaded={loaded} p={p} /></div></>
  const accounts = snapshot.accounts.filter(account => !isReconciliationAccount(account))
  const reconciliationAccounts = snapshot.accounts.filter(isReconciliationAccount)
  const cashflow = snapshot.cashflow.kind === 'net' ? `净投入 ${money(snapshot.cashflow.amount)}` : snapshot.cashflow.kind === 'none' ? '无资金进出' : '暂不确定'
  return <>
    <PanelHeader title={p.t('snapshot.title')} meta={shortDate(snapshot.asOf)} onBack={p.actions.back} backLabel={p.t('action.back')} moreLabel={p.t('action.more')} />
    <div className={css.body}>
      <StateLine loaded={loaded} p={p} />
      <div className={css.snapshotIntro}><div><b>{snapshot.undoneAt === undefined ? '原始快照 · 已入账' : '历史快照 · 已撤销'}</b><span>用于核对上传时的资产与来源，不随日常编辑改写 · 资金口径：{cashflow}</span></div><button type="button" className={css.secondary} onClick={() => { p.actions.land({ view: 'overview' }) }}>查看当前资产</button></div>
      <SourceGallery p={p} refs={snapshot.sourceAttachments} collapsible />
      {accounts.map(account => <SnapshotAccountView key={account.accountId} account={account} p={p} />)}
      {reconciliationAccounts.length > 0 && <details className={css.snapshotReconciliation}><summary>对账账户（{reconciliationAccounts.length}）</summary><div>{reconciliationAccounts.map(account => <div key={account.accountId} className={css.snapshotReconciliationAccount}>
        <SnapshotLine name={account.name} meta="仅对账" amount={money(account.totalValue, account.valuationCurrency)} />
        {(account.positions ?? []).map(position => <SnapshotPosition key={position.key} account={account} position={position} p={p} reconciliation />)}
      </div>)}</div></details>}
    </div>
  </>
}
