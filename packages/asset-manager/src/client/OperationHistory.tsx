import { useState, type ReactNode } from 'react'
import { PanelHeader } from '@khorsheed/dsh-client-ui-panel-kit/src/client/index.ts'
import { notifyWritten } from '@khorsheed/dsh-client-ui-agent-nav/src/client/index.ts'
import type { AssetOperationKind, AssetSnapshotAccount } from '../types.ts'
import { assetFieldLabel } from '../operations.ts'
import type { AssetPanelProps } from './contract.ts'
import { ASSET_KIND } from './definition.tsx'
import { money, outcome, shortDate, useLoad, value } from './format.ts'
import { SourceGallery } from './SourceGallery.tsx'
import css from './AssetPanel.module.css'

const kindLabels: Record<AssetOperationKind, string> = {
  import: '上传盘点',
  edit: '手工修改',
  'undo-edit': '撤销修改',
  remove: '移除账户',
  profile: '目标修改',
  'plan-adopt': '采用方案',
}

function operationTime(value: string): string {
  return new Date(value).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

export function OperationList({ p, accountId, onClear }: { p: AssetPanelProps; accountId?: string | undefined; onClear?: (() => void) | undefined }): ReactNode {
  const rev = p.useStore(state => state.rev)
  const loaded = useLoad(() => value(p.listOperations({ limit: 80, ...(accountId === undefined ? {} : { accountId }) })), [rev, accountId])
  const [query, setQuery] = useState('')
  const operations = (loaded.data?.operations ?? []).filter(operation => `${operation.title}${operation.summary}`.toLowerCase().includes(query.trim().toLowerCase()))
  return <>
    <div className={css.notice}><span>上传、修改、撤销和目标采用都按时间记录。日常估值刷新不会在这里制造资产记录。</span></div>
    {accountId !== undefined && <div className={css.filterBar}><span>仅当前账户的相关操作</span><button type="button" className={css.filterClear} onClick={onClear}>清除账户筛选</button></div>}
    <label className={css.historySearch}>查找操作<input value={query} placeholder="搜索账户或操作内容" onChange={event => { setQuery(event.target.value) }} /></label>
    {loaded.error !== undefined && <div className={css.error}>{loaded.error}</div>}
    {loaded.loading && loaded.data === undefined && <div className={css.muted}>读取操作历史…</div>}
    {loaded.data !== undefined && operations.length === 0 && <div className={css.empty}>{query.trim() === '' ? accountId === undefined ? '还没有账本操作。' : '这个账户还没有相关操作。' : '没有匹配的操作，请换个关键词。'}</div>}
    <section className={css.eventList}>{operations.map(operation => <button type="button" className={css.record} key={operation.id} onClick={() => { p.actions.land({ view: 'operation', operationId: operation.id }) }}><div><span className={css.operationKind}>{kindLabels[operation.kind]}</span><b>{operation.title}</b><span>{operation.summary}</span></div><time>{operationTime(operation.createdAt)}</time></button>)}</section>
  </>
}

function isSnapshotAccount(value: unknown): value is AssetSnapshotAccount {
  return typeof value === 'object' && value !== null && 'accountId' in value && 'totalValue' in value && 'valuationCurrency' in value
}

function changeValue(value: unknown): string {
  if (value === undefined) return '—'
  if (value === null) return '空'
  if (isSnapshotAccount(value)) return `${value.name} · ${money(value.totalValue, value.valuationCurrency)}`
  if (typeof value === 'number') return value.toLocaleString('zh-CN')
  if (typeof value === 'string' || typeof value === 'boolean') return String(value)
  return JSON.stringify(value)
}

export function OperationDetail({ p, operationId }: { p: AssetPanelProps; operationId: string }): ReactNode {
  const rev = p.useStore(state => state.rev)
  const loaded = useLoad(() => outcome(p.getOperation(operationId)), [rev, operationId])
  const dashboard = useLoad(() => value(p.dashboard()), [rev])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>()
  const detail = loaded.data?.detail
  const accountId = detail?.operation.accountIds[0]
  const current = accountId === undefined ? undefined : dashboard.data?.accounts.find(account => account.account.id === accountId)
  const undo = (): void => {
    if (detail?.event === undefined || current === undefined || busy) return
    setBusy(true); setError(undefined)
    void outcome(p.undoAccountEdit({ id: detail.event.id, expectedRevision: current.revision })).then(({ event }) => {
      notifyWritten({ kind: ASSET_KIND, params: { view: 'operation', operationId: `event:${event.id}` } })
      p.actions.land({ view: 'operation', operationId: `event:${event.id}` })
    }, failure => { setError(failure instanceof Error ? failure.message : String(failure)) }).finally(() => { setBusy(false) })
  }
  return <>
    <PanelHeader title="操作详情" meta={detail === undefined ? undefined : `${kindLabels[detail.operation.kind]} · ${operationTime(detail.operation.createdAt)}`} onBack={p.actions.back} backLabel="返回" moreLabel="更多" />
    <div className={css.body}>
      {loaded.error !== undefined && <div className={css.error}>{loaded.error}</div>}
      {loaded.loading && detail === undefined && <div className={css.muted}>读取操作详情…</div>}
      {detail !== undefined && <>
        <div className={css.notice}><span><b>{detail.operation.title}</b><br />{detail.operation.summary}</span></div>
        <section className={css.section}>
          <div className={css.sectionTitle}>{detail.operation.kind === 'import' ? '本次涉及的账户与变化' : detail.operation.kind === 'plan-adopt' ? '这次采用的影响' : '修改前后'}<span>资产日期 {shortDate(detail.operation.asOf)}</span></div>
          {detail.operation.kind === 'plan-adopt' ? <div className={css.reviewHint}>{detail.operation.summary}。采用后首页才显示正式目标区间，旧方案和当时依据仍保留。</div> : detail.changes.length === 0 ? <div className={css.muted}>{detail.operation.summary}</div> : <div className={css.changeList}>{detail.changes.map((change, index) => <div className={css.changeRow} key={`${change.accountId ?? 'portfolio'}:${change.field}:${index}`}><span>{change.field === 'account' && change.before === undefined ? '新建账户' : assetFieldLabel(change.field)}</span><div><del>{changeValue(change.before)}</del><b>{changeValue(change.after)}</b></div></div>)}</div>}
          <div className={css.reviewHint}>操作时间 {operationTime(detail.operation.createdAt)} · 资产日期 {shortDate(detail.operation.asOf)}。原始上传和后续修改分别保留。</div>
        </section>
        {detail.operation.kind === 'edit' && <><button type="button" className={css.secondary} disabled={busy || current === undefined} onClick={undo}>{busy ? '撤销中…' : '撤销这次修改'}</button>{current === undefined && <div className={css.reviewHint}>账户当前不存在或已有更新，请先核对当前账本。</div>}<div className={css.reviewHint}>只回退这次修改并追加撤销记录，不会删除上传或把整批资产恢复成草稿。</div></>}
        {detail.operation.kind === 'undo-edit' && <div className={css.success}>这是追加的撤销记录，被撤销的修改与原上传仍可查看。</div>}
        {error !== undefined && <div className={css.error}>{error}</div>}
        {detail.snapshot !== undefined && <>
          <SourceGallery p={p} refs={detail.snapshot.sourceAttachments} collapsible />
          <details className={css.section}><summary>查看本次全部账户（{detail.snapshot.accounts.length}）</summary>{detail.snapshot.accounts.map(account => <div className={css.account} key={account.accountId}><div><b>{account.name}</b><span>{account.institution ?? '机构待确认'} · {account.valuationCurrency}</span></div><strong>{money(account.totalValue, account.valuationCurrency)}</strong></div>)}</details>
        </>}
        <button type="button" onClick={p.actions.back}>返回操作历史</button>
      </>}
    </div>
  </>
}
