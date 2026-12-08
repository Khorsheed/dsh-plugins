import { useEffect, useState, type ReactNode } from 'react'
import { PanelHeader } from '@khorsheed/dsh-client-ui-panel-kit/src/client/index.ts'
import { assetIncludedPositions } from '../analysis.ts'
import { notifyWritten } from '@khorsheed/dsh-client-ui-agent-nav/src/client/index.ts'
import type { AssetAccountView, AssetClass } from '../types.ts'
import type { AssetPanelProps } from './contract.ts'
import { ASSET_KIND } from './definition.tsx'
import { ConfirmDialog } from './ConfirmDialog.tsx'
import { InstitutionCombobox, institutionSuggestions } from './InstitutionCombobox.tsx'
import { AssetSelect, assetClassOptions, currencyOptions } from './AssetSelect.tsx'
import { outcome, shortDate, useLoad, value } from './format.ts'
import { IconTrash } from './icons.tsx'
import css from './AssetPanel.module.css'

interface AccountForm {
  readonly name: string
  readonly accountHint: string
  readonly institution: string
  readonly totalValue: string
  readonly valuationCurrency: string
  readonly assetClass: AssetClass | ''
  readonly cash: string
  readonly asOf: string
  readonly reason: string
}

interface PositionForm {
  readonly key: string
  readonly name: string
  readonly quantity: string
  readonly value: string
  readonly currency: string
  readonly code: string
  readonly instrumentKey: string
  readonly assetClass: AssetClass | ''
}

function initialForm(view: AssetAccountView): AccountForm {
  return {
    name: view.latest.name,
    accountHint: view.latest.accountHint ?? view.account.accountHint ?? '',
    institution: view.latest.institution ?? view.account.institution ?? '',
    totalValue: String(view.latest.totalValue),
    valuationCurrency: view.latest.valuationCurrency,
    assetClass: view.latest.assetClass ?? '',
    cash: view.latest.cash === undefined ? '' : String(view.latest.cash),
    asOf: view.asOf.slice(0, 10),
    reason: '',
  }
}

function initialPositions(view: AssetAccountView): PositionForm[] {
  return assetIncludedPositions(view.latest).map(position => ({
    key: position.key,
    name: position.name,
    quantity: position.quantity === undefined ? '' : String(position.quantity),
    value: position.value === undefined ? '' : String(position.value),
    currency: position.currency ?? '',
    code: position.code ?? '',
    instrumentKey: position.instrumentKey ?? '',
    assetClass: position.assetClass ?? '',
  }))
}

function numeric(value: string, label: string): number | undefined {
  if (value.trim() === '') return undefined
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed < 0) throw new Error(`${label}必须是非负数字`)
  return parsed
}

function requiredNumeric(value: string, label: string): number {
  const parsed = numeric(value, label)
  if (parsed === undefined) throw new Error(`${label}不能为空`)
  return parsed
}

export function AccountEditor({ p, accountId }: { p: AssetPanelProps; accountId: string }): ReactNode {
  const rev = p.useStore(state => state.rev)
  const loaded = useLoad(() => value(p.dashboard()), [rev, accountId])
  const view = loaded.data?.accounts.find(candidate => candidate.account.id === accountId)
  const [form, setForm] = useState<AccountForm | undefined>()
  const [positions, setPositions] = useState<PositionForm[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>()
  const [deleting, setDeleting] = useState(false)
  useEffect(() => {
    if (view === undefined) return
    setForm(initialForm(view))
    setPositions(initialPositions(view))
    setError(undefined)
  }, [accountId, view?.revision])
  const update = (field: keyof AccountForm, value: string): void => { setForm(current => current === undefined ? current : { ...current, [field]: value }) }
  const updatePosition = (index: number, field: keyof PositionForm, value: string): void => { setPositions(current => current.map((position, positionIndex) => positionIndex === index ? { ...position, [field]: value } : position)) }
  const save = (): void => {
    if (view === undefined || form === undefined || busy) return
    setBusy(true); setError(undefined)
    void (async () => {
      try {
        const { event } = await outcome(p.editAccount({
          id: accountId,
          expectedRevision: view.revision,
          asOf: form.asOf,
          reason: form.reason,
          patch: {
            name: form.name,
            accountHint: form.accountHint,
            institution: form.institution,
            totalValue: requiredNumeric(form.totalValue, '原币金额'),
            valuationCurrency: form.valuationCurrency.toUpperCase(),
            assetClass: form.assetClass === '' ? undefined : form.assetClass,
            cash: numeric(form.cash, '现金余额'),
            positions: view.latest.positions?.map(original => {
              const index = assetIncludedPositions(view.latest).findIndex(candidate => candidate.key === original.key)
              if (index < 0) return original
              const edited = positions[index]!
              return {
                ...original,
                quantity: numeric(edited.quantity, `${original.name}的数量`),
                value: numeric(edited.value, `${original.name}的金额`),
                currency: edited.currency.trim() === '' ? undefined : edited.currency.toUpperCase(),
                code: edited.code.trim() || undefined,
                instrumentKey: edited.instrumentKey.trim() || undefined,
                assetClass: edited.assetClass === '' ? undefined : edited.assetClass,
              }
            }),
          },
        }))
        notifyWritten({ kind: ASSET_KIND, params: { view: 'operation', operationId: `event:${event.id}` } })
        p.actions.land({ view: 'operation', operationId: `event:${event.id}` })
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : String(failure))
      } finally {
        setBusy(false)
      }
    })()
  }
  const remove = (): void => {
    if (view === undefined || busy) return
    setBusy(true); setError(undefined)
    void outcome(p.deleteAccount(accountId)).then(() => {
      notifyWritten({ kind: ASSET_KIND, params: { view: 'overview' } })
      p.actions.home()
    }, failure => { setError(failure instanceof Error ? failure.message : String(failure)); setDeleting(false) }).finally(() => { setBusy(false) })
  }
  return <>
    <PanelHeader title="编辑账户" meta={view === undefined ? undefined : `${view.latest.name} · 保存后追加操作记录`} onBack={p.actions.back} backLabel="返回" moreLabel="更多" />
    <div className={css.body}>
      {loaded.error !== undefined && <div className={css.error}>{loaded.error}</div>}
      {loaded.loading && view === undefined && <div className={css.muted}>读取账户中…</div>}
      {loaded.data !== undefined && view === undefined && <div className={css.error}>账户不存在或已移除，请返回资产现状。</div>}
      {view !== undefined && form !== undefined && <>
        <div className={css.notice}><span>编辑的是当前账本，不会改写 {shortDate(view.asOf)} 的原始截图。保存后可单独撤销这次修改。</span></div>
        <section className={css.section}>
          <div className={css.sectionTitle}>账户事实<span>账户 id 不变</span></div>
          <div className={css.editRow}><label>账户名称<input value={form.name} disabled={busy} onChange={event => { update('name', event.target.value) }} /></label><label>账号标识 / 尾号<input value={form.accountHint} disabled={busy} placeholder="用于后续截图归并" onChange={event => { update('accountHint', event.target.value) }} /></label></div>
          <div className={css.editRow}><label>持有机构<InstitutionCombobox value={form.institution} suggestions={institutionSuggestions(loaded.data?.accounts ?? [], form.institution)} autoSave={false} disabled={busy} onChange={value => { update('institution', value) }} /></label><label>资产日期<input type="date" value={form.asOf} disabled={busy} onChange={event => { update('asOf', event.target.value) }} /></label></div>
          <div className={css.editRow}><label>原币金额<input type="number" min="0" step="0.01" value={form.totalValue} disabled={busy} onChange={event => { update('totalValue', event.target.value) }} /></label><label>币种<input value={form.valuationCurrency} maxLength={3} disabled={busy} onChange={event => { update('valuationCurrency', event.target.value.toUpperCase()) }} /></label></div>
          <div className={css.editRow}><label>资产类别<AssetSelect ariaLabel="账户资产类别" value={form.assetClass || 'unknown'} options={assetClassOptions(p)} disabled={busy} onChange={value => { update('assetClass', value) }} /></label><label>现金余额（可选）<input type="number" min="0" step="0.01" value={form.cash} disabled={busy} onChange={event => { update('cash', event.target.value) }} /></label></div>
          <div className={css.fieldNote}>金额或币种修改会使旧折算值失效；不会用最新汇率倒填原始截图。混合账户的现金和持仓仍按类别分别归集。</div>
        </section>
        {positions.length > 0 && <details className={css.section} open={positions.length <= 2}><summary>持仓与估值（{positions.length}）</summary>{positions.map((position, index) => {
          const original = assetIncludedPositions(view.latest)[index]!
          return <div className={css.positionEditor} key={position.key}><div className={css.sectionTitle}>{position.name}<span>{original.valuationMode === 'market' ? '行情估值' : '截图金额'}</span></div><div className={css.editRow}><label>数量<input type="number" min="0" step="any" value={position.quantity} disabled={busy} onChange={event => { updatePosition(index, 'quantity', event.target.value) }} /></label><label>原币金额<input type="number" min="0" step="0.01" value={position.value} disabled={busy} onChange={event => { updatePosition(index, 'value', event.target.value) }} /></label></div><div className={css.editRow}><label>证券代码<input value={position.code} disabled={busy} onChange={event => { updatePosition(index, 'code', event.target.value) }} /></label><label>行情标识<input value={position.instrumentKey} disabled={busy} onChange={event => { updatePosition(index, 'instrumentKey', event.target.value) }} /></label></div><div className={css.editRow}><label>交易币种<AssetSelect ariaLabel={`${position.name}的交易币种`} value={position.currency || view.latest.valuationCurrency} options={currencyOptions} disabled={busy} onChange={value => { updatePosition(index, 'currency', value) }} /></label><label>资产类别<AssetSelect ariaLabel={`${position.name}的资产类别`} value={position.assetClass || 'unknown'} options={assetClassOptions(p)} disabled={busy} onChange={value => { updatePosition(index, 'assetClass', value) }} /></label></div></div>
        })}</details>}
        <section className={css.section}><label className={css.fieldNote}>修改说明（可选）<textarea rows={2} value={form.reason} disabled={busy} placeholder="例如：补充机构归属或更正截图识别" onChange={event => { update('reason', event.target.value) }} /></label><button type="button" className={css.secondary} onClick={() => { p.actions.land({ view: 'snapshot', snapshotId: view.snapshotId }) }}>查看原始快照</button></section>
        {error !== undefined && <div className={css.error}>{error}</div>}
        <div className={css.actions}><button type="button" disabled={busy} onClick={() => { setDeleting(true) }}><IconTrash />移除账户</button><button type="button" className={css.primary} disabled={busy} onClick={save}>{busy ? '保存中…' : '保存修改并记录'}</button></div>
      </>}
    </div>
    {deleting && view !== undefined && <ConfirmDialog title="移除这个账户？" lines={[`将移除「${view.latest.name}」及其当前资产金额。`, '不会删除历史快照、操作记录、聊天消息或原生附件。']} keep="该操作仅影响当前资产计算，历史记录仍可追溯。" confirmLabel="确认移除" busy={busy} error={error} onConfirm={remove} onCancel={() => { if (!busy) setDeleting(false) }} />}
  </>
}
