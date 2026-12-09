import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { PanelHeader } from '@khorsheed/dsh-client-ui-panel-kit/src/client/index.ts'
import { notifyWritten, updateCards } from '@khorsheed/dsh-client-ui-agent-nav/src/client/index.ts'
import { assetDraftSummary, assetIncludedPositions, assetPositionBaseValue } from '../analysis.ts'
import { isReconciliationAccount } from '../draft-entries.ts'
import type { AssetAccountView, AssetDraftAccountPatch, AssetDraftPositionPatch, AssetImportDraft } from '../types.ts'
import type { AssetPanelProps } from './contract.ts'
import { ASSET_KIND } from './definition.tsx'
import { outcome, money, shortDate, useLoad, value } from './format.ts'
import { DraftTotalCard } from './DraftTotalCard.tsx'
import { DraftNumberInput } from './DraftNumberInput.tsx'
import { InstitutionCombobox, institutionSuggestions } from './InstitutionCombobox.tsx'
import { AssetSelect, assetClassOptions, currencyOptions } from './AssetSelect.tsx'
import { SourceLink, uniqueSources } from './SourceGallery.tsx'
import { ConfirmDialog } from './ConfirmDialog.tsx'
import { draftAccountGroups, draftRows, hasMixedCurrencyPositions, hasValidInstrument, rowBaseValue, rowCanInclude, rowCurrency, rowExcluded, rowExclusionReason, rowIncluded, rowIsReconciliation, rowIssue, rowRequiresReview, usesMarketValuation, type DraftAccountGroup, type DraftRow, type DraftRowIssue } from './draft-rows.ts'
import css from './AssetPanel.module.css'

function StateLine({ loaded, p }: { loaded: { error?: string; loading: boolean; data?: unknown }; p: AssetPanelProps }): ReactNode {
  if (loaded.error !== undefined) return <div className={css.error}>{p.t('state.error', { reason: loaded.error })}</div>
  if (loaded.loading && loaded.data === undefined) return <div className={css.muted}>{p.t('state.loading')}</div>
  return null
}

function compareReviewRows(a: DraftRow, b: DraftRow): number {
  const aInstitution = rowIssue(a) === 'institution' ? 1 : 0
  const bInstitution = rowIssue(b) === 'institution' ? 1 : 0
  return bInstitution - aInstitution || Number(rowRequiresReview(b)) - Number(rowRequiresReview(a))
}

const issueLabels: Partial<Record<DraftRowIssue, string>> = {
  amount: '金额待确认',
  currency: '币种待确认',
  fx: '汇率待补',
  reconciliation: '口径待核对',
  instrument: '代码/数量待补',
  institution: '机构待补',
}

interface RowProps {
  readonly p: AssetPanelProps
  readonly draft: AssetImportDraft
  readonly row: DraftRow
  readonly accounts: readonly AssetAccountView[] | undefined
  readonly busy: boolean
  readonly onAccount: (row: DraftRow, patch: AssetDraftAccountPatch, refresh?: boolean) => void
  readonly onPosition: (row: DraftRow, patch: AssetDraftPositionPatch, refresh?: boolean) => void
  readonly onInclude: (row: DraftRow, included: boolean) => void
  readonly onInvalid: (key: string, invalid: boolean) => void
  readonly nested?: boolean | undefined
}

function DraftRowView(props: RowProps): ReactNode {
  const { p, draft, row, accounts, busy, onAccount, onPosition, onInclude, onInvalid, nested } = props
  const account = row.account, position = row.position, reconciliation = rowIsReconciliation(row)
  const currency = rowCurrency(row), base = rowBaseValue(row), issue = rowIssue(row), included = rowIncluded(row)
  const native = position?.marketValue ?? position?.value
  const nativeAmount = position === undefined ? account.totalValue : native
  const name = position?.name ?? account.name
  const reason = rowExclusionReason(row)
  const includedPositions = position === undefined ? assetIncludedPositions(account) : []
  const mixedCurrencyAccount = position === undefined && hasMixedCurrencyPositions(account)
  const convertedPositionsTotal = mixedCurrencyAccount && includedPositions.every(position => assetPositionBaseValue(position) !== undefined)
    ? includedPositions.reduce((sum, position) => sum + assetPositionBaseValue(position)!, 0)
    : undefined
  const totalDifference = base !== undefined && convertedPositionsTotal !== undefined && Math.abs(base - convertedPositionsTotal) > 0.01 ? Math.abs(base - convertedPositionsTotal) : undefined
  const requiredReview = rowRequiresReview(row)
  const [expanded, setExpanded] = useState(requiredReview && !reconciliation)
  const editorId = `draft-editor-${row.key}`
  const invalid = (field: string, next: boolean): void => { onInvalid(`${row.key}:${field}`, next) }
  const convertedNote = mixedCurrencyAccount ? <small className={css.reviewConverted}>截图{currency === 'CNY' ? '人民币' : currency}总额</small> : currency !== 'CNY' && base !== undefined ? <small className={css.reviewConverted}>≈ {money(base)}</small> : null
  const classification = position ?? account
  const statusTitle = classification.classificationReason
  const market = position !== undefined && usesMarketValuation(position)
  const status = reconciliation ? '仅对账' : included ? requiredReview ? issueLabels[issue!] : issue === 'classification' && (classification.assetClass === undefined || classification.assetClass === 'unknown') ? '分类待选' : '已纳入' : '不纳入'
  return <div className={`${css.reviewRow} ${requiredReview ? css.reviewRowIssue : ''} ${!reconciliation && !included ? css.reviewRowExcluded : ''} ${nested === true ? css.reviewChildRow : ''}`} id={`draft-row-${row.key}`} role="row">
    <div role="cell" className={css.reviewCheck}><input type="checkbox" checked={included} disabled={busy || reconciliation || !rowCanInclude(row)} aria-label={reconciliation ? `${name}仅用于对账` : `纳入${name}`} onChange={event => { onInclude(row, event.target.checked) }} /></div>
    <div role="cell" className={css.reviewAssetName}><b title={name}>{name}</b>{reason !== undefined && !included && <small>{reason}</small>}<SourceLink p={p} refs={position?.sourceAttachments ?? account.sourceAttachments ?? []} availableRefs={account.sourceAttachments ?? []} name={name} disabled={busy} onChange={refs => { if (position === undefined) onAccount(row, { sourceAttachments: refs }); else onPosition(row, { sourceAttachments: refs }) }} /></div>
    <div role="cell" className={css.reviewAmount}><strong>{account.amountMissing === true || nativeAmount === undefined ? '金额待补' : money(nativeAmount, currency)}</strong>{convertedNote}</div>
    <div role="cell" className={css.reviewStatusCell}><span className={`${css.reviewStatus} ${requiredReview ? css.reviewStatusWarn : issue === undefined && included ? css.reviewStatusOk : ''}`} title={statusTitle}>{status}</span></div>
    <div role="cell" className={css.reviewEdit}>{!reconciliation && <button type="button" className={css.reviewEditButton} aria-expanded={expanded} aria-controls={editorId} aria-label={`${expanded ? '收起' : '编辑'}${name}`} onClick={() => { setExpanded(value => !value) }}>{expanded ? '收起' : '编辑'}</button>}</div>
    {expanded && !reconciliation && <div role="cell" className={css.reviewEditor} id={editorId}>
      {position === undefined && <div className={css.reviewEditField}><span className={css.reviewFieldLabel}>归并到</span><AssetSelect ariaLabel={`${name}的归并记录`} value={accounts !== undefined && !accounts.some(candidate => candidate.account.id === account.accountId) ? '' : account.accountId ?? ''} disabled={busy} options={[{ value: '', label: '新建资产记录' }, ...(accounts ?? []).filter(candidate => account.portfolioId === undefined || candidate.account.portfolioId === account.portfolioId).map(candidate => ({ value: candidate.account.id, label: `更新「${candidate.latest.name}」` }))]} onChange={next => { onAccount(row, { accountId: next || undefined }) }} /></div>}
      <div className={css.reviewEditField}><span className={css.reviewFieldLabel}>币种</span><AssetSelect ariaLabel={`${name}的币种`} value={currency} options={currencyOptions} disabled={busy} onChange={next => { if (position === undefined) onAccount(row, { valuationCurrency: next, unitUnknown: false }, true); else onPosition(row, { currency: next }, true) }} /></div>
      <div className={css.reviewEditField}><span className={css.reviewFieldLabel}>{position === undefined && includedPositions.length > 0 ? `账户总额（${currency}）` : market ? '数量（股）' : '原币金额'}</span>{position === undefined ? <><DraftNumberInput value={account.amountMissing === true ? undefined : account.totalValue} disabled={busy} ariaLabel={`${name}的${includedPositions.length > 0 ? '账户总额' : '原币金额'}`} onInvalidChange={next => { invalid('amount', next) }} onCommit={next => { onAccount(row, { totalValue: next, needsReview: false }, true) }} />{account.sourceTotalValue !== undefined && account.sourceTotalValue !== account.totalValue && <small className={css.reviewNativeValue}>截图总额：{money(account.sourceTotalValue, currency)}</small>}{totalDifference !== undefined && <small className={css.reviewNativeValue}>持仓折算 {money(convertedPositionsTotal!)}，与{account.sourceTotalValue === account.totalValue ? '截图总额' : '账户总额'}差 {money(totalDifference)}。</small>}</> : market ? <><DraftNumberInput value={position.quantity} disabled={busy} ariaLabel={`${name}的持股数量`} onInvalidChange={next => { invalid('quantity', next) }} onCommit={next => { onPosition(row, { quantity: next }, true) }} /><input className={css.reviewCodeInput} type="text" defaultValue={position.instrumentKey ?? position.code ?? ''} disabled={busy} aria-label={`${name}的证券代码`} placeholder="证券代码" onBlur={event => { const next = event.target.value.trim(); if (next !== (position.instrumentKey ?? position.code ?? '')) onPosition(row, { instrumentKey: next === '' ? undefined : next }, true) }} /><small className={css.reviewNativeValue}>{native === undefined ? '原币市值待补' : `原币市值：${money(native, currency)}`}</small></> : <DraftNumberInput value={position.value} disabled={busy} ariaLabel={`${name}的原币金额`} onInvalidChange={next => { invalid('amount', next) }} onCommit={next => { onPosition(row, { value: next }, true) }} />}</div>
      {market && <div className={css.reviewEditField}><span className={css.reviewFieldLabel}>股价（{currency}）</span><DraftNumberInput value={position?.marketPrice} disabled={busy} positive ariaLabel={`${name}的股价`} onInvalidChange={next => { invalid('price', next) }} onCommit={next => { onPosition(row, { marketPrice: next }) }} /><small className={css.reviewFactorSource}>股价：{position?.marketPriceSource ?? '待查询'} · {shortDate(position?.marketPriceAsOf)}</small></div>}
      {currency !== 'CNY' && <div className={css.reviewEditField}><span className={css.reviewFieldLabel}>汇率（{currency}/CNY）</span><DraftNumberInput value={(position ?? account).fxConversion?.rate} disabled={busy} positive ariaLabel={`${name}的${currency}兑人民币汇率`} onInvalidChange={next => { invalid('rate', next) }} onCommit={rate => { const patch = { pair: `${currency}/CNY`, rate, asOf: draft.asOf, source: '手动校正' }; if (position === undefined) onAccount(row, { fxConversion: patch }); else onPosition(row, { fxConversion: patch }) }} /><small className={css.reviewFactorSource}>汇率：{(position ?? account).fxConversion?.source ?? '待查询'} · {shortDate((position ?? account).fxConversion?.asOf)}</small></div>}
      <div className={css.reviewEditField}><span className={css.reviewFieldLabel}>持有机构</span>{position !== undefined ? <span className={css.reviewInherited} title="在上方汇总处统一修改">同上方机构</span> : <InstitutionCombobox value={account.institution ?? ''} suggestions={institutionSuggestions(accounts ?? [], account.institution)} disabled={busy} autoSave={false} ariaLabel={`${name}的持有机构`} onChange={institution => { onAccount(row, { institution }) }} />}</div>
      <div className={css.reviewEditField}><span className={css.reviewFieldLabel}>资产类别</span>{position === undefined && assetIncludedPositions(account).length > 0 ? <span className={css.reviewInherited}>按持仓分类</span> : <AssetSelect ariaLabel={`${name}的资产类别`} value={classification.assetClass ?? 'unknown'} options={assetClassOptions(p)} disabled={busy} onChange={next => { const patch = { assetClass: next as AssetDraftPositionPatch['assetClass'], needsReview: false }; if (position === undefined) onAccount(row, patch); else onPosition(row, patch) }} />}</div>
    </div>}
  </div>
}

function DraftReconciliationDisclosure({ name, rows, ...props }: Omit<RowProps, 'row'> & { readonly name: string; readonly rows: readonly DraftRow[] }): ReactNode {
  return <details className={`${css.reviewPositionGroup} ${css.reviewReconciliationGroup}`}>
    <summary aria-label={`${name}的对账信息`}>对账信息（{rows.length}）</summary>
    <div>{rows.map(row => <DraftRowView key={row.key} {...props} row={row} nested />)}</div>
  </details>
}

function DraftAccountGroupView({ group, showDetails, ...props }: Omit<RowProps, 'row'> & { readonly group: DraftAccountGroup; readonly showDetails: boolean }): ReactNode {
  const positions = group.positions.filter(row => !rowIsReconciliation(row))
  const reconciliation = group.positions.filter(rowIsReconciliation)
  const [expanded, setExpanded] = useState(positions.some(rowRequiresReview))
  const name = group.account.account.name
  if (rowIsReconciliation(group.account)) return <DraftReconciliationDisclosure {...props} name={name} rows={[group.account, ...group.positions]} />
  return <div className={css.reviewAccountGroup} role="group" aria-label={`${name}的明细`}>
    <DraftRowView {...props} row={group.account} />
    {positions.length > 0 && <details className={css.reviewPositionGroup} open={expanded || showDetails} onToggle={event => { setExpanded(event.currentTarget.open) }}>
      <summary aria-label={`${name}的明细`}>明细（{positions.length}）</summary>
      <div>{positions.map(row => <DraftRowView key={row.key} {...props} row={row} nested />)}</div>
    </details>}
    {reconciliation.length > 0 && <DraftReconciliationDisclosure {...props} name={name} rows={reconciliation} />}
  </div>
}

export function DraftView({ p, draftId }: { p: AssetPanelProps; draftId: string }): ReactNode {
  const rev = p.useStore(state => state.rev)
  const loaded = useLoad(() => outcome(p.getDraft(draftId)), [rev, draftId])
  const history = useLoad(() => value(p.listSnapshots(undefined, 1)), [rev])
  const currentAssets = useLoad(() => value(p.dashboard()), [rev])
  const [busy, setBusy] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | undefined>()
  const [valuationErrors, setValuationErrors] = useState<readonly string[]>([])
  const [refreshedAt, setRefreshedAt] = useState<string | undefined>()
  const [saveConfirm, setSaveConfirm] = useState(false)
  const [filter, setFilter] = useState<'included' | 'all' | 'review' | 'excluded'>('included')
  const [showIncludedDetails, setShowIncludedDetails] = useState(false)
  const [invalidFields, setInvalidFields] = useState<ReadonlySet<string>>(new Set())
  const changeFilter = (next: typeof filter): void => { setFilter(next); setShowIncludedDetails(next === 'included') }
  const draft = loaded.data?.draft, warnings = loaded.data?.warnings ?? []
  const rows = draftRows(draft?.accounts ?? [])
  const orderedRows = [...rows].sort(compareReviewRows)
  const accountGroups = (filter === 'included' || filter === 'all' ? draftAccountGroups(orderedRows.filter(row => filter === 'all' || rowIncluded(row))) : []).sort((a, b) => Number(rowIsReconciliation(a.account)) - Number(rowIsReconciliation(b.account)))
  const issues = orderedRows.filter(rowRequiresReview)
  const excluded = rows.filter(rowExcluded)
  const includedAccounts = draft?.accounts.filter(account => !isReconciliationAccount(account) && account.includedInTotal !== false) ?? []
  const summary = assetDraftSummary(draft?.accounts ?? [])
  const sourceCount = uniqueSources(draft?.accounts.flatMap(account => account.sourceAttachments ?? []) ?? []).length
  const unresolved = warnings.filter(warning => !warning.resolved)
  const selectAll = useRef<HTMLInputElement>(null)
  const autoRefreshedDraft = useRef<string | undefined>(undefined)
  const selectable = rows.filter(row => !rowIsReconciliation(row) && (row.position === undefined ? row.account.amountMissing !== true : row.position.value !== undefined || row.position.marketValue !== undefined || row.position.valueInBase !== undefined || hasValidInstrument(row.position)))
  const allIncluded = selectable.length > 0 && selectable.every(rowIncluded)
  useEffect(() => { if (selectAll.current !== null) selectAll.current.indeterminate = !allIncluded && selectable.some(rowIncluded) }, [allIncluded, selectable])
  useEffect(() => { setInvalidFields(new Set()) }, [draft?.updatedAt])
  const refreshValuation = useCallback(() => {
    setRefreshing(true); setError(undefined)
    void outcome(p.refreshDraftValuation(draftId)).then(result => {
      setValuationErrors(result.errors); setRefreshedAt(result.refreshedAt); p.actions.refresh()
    }, failure => { setError(failure instanceof Error ? failure.message : String(failure)) }).finally(() => { setRefreshing(false) })
  }, [p, draftId])
  useEffect(() => {
    if (draft?.status !== 'open' || autoRefreshedDraft.current === draft.id) return
    autoRefreshedDraft.current = draft.id
    refreshValuation()
  }, [draft?.id, refreshValuation])
  const run = (task: () => Promise<unknown>, revalue = false): void => {
    setBusy(true); setError(undefined)
    if (revalue) setRefreshing(true)
    void task().then(async () => {
      if (revalue) {
        const result = await outcome(p.refreshDraftValuation(draftId))
        setValuationErrors(result.errors); setRefreshedAt(result.refreshedAt)
      }
      p.actions.refresh()
    }).catch(failure => { setError(failure instanceof Error ? failure.message : String(failure)) }).finally(() => { setBusy(false); if (revalue) setRefreshing(false) })
  }
  const onAccount = (row: DraftRow, patch: AssetDraftAccountPatch, revalue = false): void => {
    const keys = patch.totalValue !== undefined ? [`account:${row.account.key}:amount`] : patch.valuationCurrency !== undefined ? [`account:${row.account.key}:unit`] : []
    run(async () => {
      await outcome(p.updateDraftAccount(draft!.id, row.account.key, patch))
      if (keys.length > 0) await outcome(p.resolveDraft(draft!.id, keys))
    }, revalue)
  }
  const onPosition = (row: DraftRow, patch: AssetDraftPositionPatch, revalue = false): void => {
    if (row.position === undefined) return
    const keys = patch.value !== undefined ? [`position:${row.position.key}:amount`] : patch.assetClass !== undefined ? [`position:${row.position.key}:classification`] : patch.instrumentKey !== undefined || patch.quantity !== undefined ? [`position:${row.position.key}:instrument`] : []
    run(async () => {
      await outcome(p.updateDraftPosition(draft!.id, row.account.key, row.position!.key, patch))
      if (keys.length > 0) await outcome(p.resolveDraft(draft!.id, keys))
    }, revalue)
  }
  const onInclude = (row: DraftRow, included: boolean): void => {
    const patch = { includedInTotal: included, ignoreReason: included ? undefined : 'manual' as const }
    if (row.position === undefined) onAccount(row, patch, true)
    else onPosition(row, patch, true)
  }
  const onInvalid = (key: string, invalid: boolean): void => {
    setInvalidFields(previous => {
      if (previous.has(key) === invalid) return previous
      const next = new Set(previous)
      if (invalid) next.add(key); else next.delete(key)
      return next
    })
  }
  const blocked = rows.some(row => rowIncluded(row) && (rowBaseValue(row) === undefined || rowIssue(row) === 'instrument'))
  const save = (): void => {
    run(async () => {
      if (unresolved.length > 0) await outcome(p.resolveDraft(draft!.id, unresolved.map(warning => warning.key)))
      const { snapshot } = await outcome(p.confirmDraft(draft!.id))
      updateCards(ASSET_KIND, { view: 'draft', draftId: draft!.id }, { status: '已入账', awaiting: false, door: '查看快照 →' })
      notifyWritten({ kind: ASSET_KIND, params: { view: 'snapshot', snapshotId: snapshot.id } })
      p.actions.land({ view: 'snapshot', snapshotId: snapshot.id })
    })
  }
  return <>
    <PanelHeader title={p.t('draft.title')} meta={p.t('draft.subtitle')} onBack={() => { p.actions.back() }} backLabel={p.t('action.back')} moreLabel={p.t('action.more')} />
    <div className={css.body}><StateLine loaded={loaded} p={p} />{error !== undefined && <div className={css.error}>{error}</div>}{draft !== undefined && <>
      <div className={css.reviewSummary}><div><b>{shortDate(draft.asOf)}</b><span>{sourceCount} 张来源截图</span></div><button type="button" className={css.pendingBadge} disabled={issues.length === 0} onClick={() => { changeFilter('review'); const first = issues[0]; if (first !== undefined) document.getElementById(`draft-row-${first.key}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }) }}>{issues.length === 0 ? '全部已确认' : `${issues.length} 项需确认`}</button></div>
      <DraftTotalCard draft={draft} refreshing={refreshing} refreshedAt={refreshedAt} errors={valuationErrors} onRefresh={refreshValuation} />
      <div className={css.reviewTableHeading}><div><h2>资产明细</h2></div><div className={css.reviewFilters} aria-label="资产筛选">{([['included', `已纳入 ${rows.filter(rowIncluded).length} 项`], ['review', `待确认 ${issues.length}`], ['excluded', `未纳入 ${excluded.length}`], ['all', `全部 ${rows.length}`]] as const).map(([id, text]) => <button type="button" key={id} className={filter === id ? css.reviewFilterActive : css.reviewFilter} aria-pressed={filter === id} title={id === 'included' ? '点击展开全部纳入明细' : undefined} onClick={() => { changeFilter(id) }}>{text}</button>)}</div></div>
      <div className={css.reviewTable} role="table" aria-label="资产明细表">
        <div className={css.reviewTableHead} role="row"><div role="columnheader"><input ref={selectAll} type="checkbox" checked={allIncluded} disabled={busy || selectable.length === 0} aria-label="纳入所有可识别资产" onChange={event => { run(() => outcome(p.setDraftInclusion(draft.id, event.target.checked)), true) }} /></div><div role="columnheader">资产</div><div role="columnheader">金额</div><div role="columnheader">状态</div><div role="columnheader">操作</div></div>
        {filter === 'included' || filter === 'all' ? accountGroups.map(group => <DraftAccountGroupView key={group.account.key} p={p} draft={draft} group={group} showDetails={showIncludedDetails} accounts={currentAssets.data?.accounts} busy={busy || refreshing} onAccount={onAccount} onPosition={onPosition} onInclude={onInclude} onInvalid={onInvalid} />) : orderedRows.filter(row => filter === 'review' ? rowRequiresReview(row) : rowExcluded(row)).map(row => <DraftRowView key={row.key} p={p} draft={draft} row={row} accounts={currentAssets.data?.accounts} busy={busy || refreshing} onAccount={onAccount} onPosition={onPosition} onInclude={onInclude} onInvalid={onInvalid} />)}
      </div>
      {history.data !== undefined && history.data.snapshots.length === 0 ? <div className={css.notice}><span>首次盘点只记录当前资产，不计算区间收益。</span></div> : <details className={css.cashflow}><summary>补充本次资金进出（可选，用于收益校正）</summary><section className={css.section}><div className={css.sectionTitle}>{p.t('draft.cashflow')}</div><div className={css.chips}>{(['none', 'net', 'unknown'] as const).map(kind => <button type="button" key={kind} className={draft.cashflow.kind === kind ? css.chipActive : css.chip} onClick={() => { run(() => outcome(p.updateDraftCashflow(draft.id, { ...draft.cashflow, kind }))) }}>{p.t(`draft.${kind}`)}</button>)}</div>{draft.cashflow.kind === 'net' && <label className={css.netInput}>外部净投入<input type="number" defaultValue={draft.cashflow.amount} onBlur={event => { run(() => outcome(p.updateDraftCashflow(draft.id, { ...draft.cashflow, amount: Number(event.target.value) }))) }} /></label>}</section></details>}
      <div className={css.saveBar}><div><strong>{money(summary.totalValue)}</strong><span>{includedAccounts.length} 条资产记录纳入 · {issues.length} 项待确认 · {excluded.length} 项不纳入</span></div><div className={css.actions}><button type="button" disabled={busy} onClick={() => { run(() => outcome(p.discardDraft(draft.id)).then(() => { p.actions.home() })) }}>{p.t('action.discard')}</button><button type="button" className={css.primary} disabled={busy || refreshing || invalidFields.size > 0 || blocked || includedAccounts.length === 0} title={blocked ? '请补齐估值，或取消纳入估值不完整的项目' : invalidFields.size > 0 ? '请先更正标红的数值' : ''} onClick={() => { setSaveConfirm(true) }}>确认并保存 {money(summary.totalValue)}</button></div></div>
      {saveConfirm && <ConfirmDialog title="按当前结果生成快照？" lines={[`将保存 ${includedAccounts.length} 条资产记录，人民币估值合计 ${money(summary.totalValue)}。`, `${excluded.length} 项未勾选，不会进入资产。`, issues.length > 0 ? `${issues.length} 项待核对按当前值接受。` : '账户与持仓按当前值保存。']} keep="原始截图、识别结果和未纳入项都会保留。" confirmLabel="确认保存" cancelLabel="返回检查" busy={busy || refreshing || blocked || invalidFields.size > 0} error={error} onConfirm={() => { setSaveConfirm(false); save() }} onCancel={() => { setSaveConfirm(false) }} />}
    </>}
    </div>
  </>
}
