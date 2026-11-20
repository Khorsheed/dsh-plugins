import { useEffect, useState, type ReactNode } from 'react'
import type { AssetAccountDraft, AssetAccountView, AssetDashboard, AssetDimension, AssetPositionDraft } from '../types.ts'
import { IconChevronDownOutlineMedium, IconChevronRightOutlineMedium, IconClockOutlineMedium, IconEditOutlineMedium, Pill } from '@deepseek-ai/dsh-client-ui-primitives'
import type { AssetPanelProps } from './contract.ts'
import { label, money, percent, shortDate } from './format.ts'
import { IconTarget } from './icons.tsx'
import css from './AssetPanel.module.css'

interface StructureItem {
  readonly id: string
  readonly group: string
  readonly account: AssetAccountView
  readonly name: string
  readonly meta: string
  readonly nativeText: string
  readonly baseText?: string | undefined
}

function accountBase(account: AssetAccountDraft): number | undefined {
  if (account.entryKind === 'summary' || account.includedInTotal === false) return undefined
  return account.valueInBase ?? (account.valuationCurrency === 'CNY' ? account.totalValue : undefined)
}

function positionBase(position: AssetPositionDraft): number | undefined {
  return position.valueInBase ?? (position.currency === undefined || position.currency === 'CNY' ? position.value : undefined)
}

function baseText(value: number | undefined, currency: string): string | undefined {
  if (value === undefined) return currency === 'CNY' ? undefined : '待折算'
  return currency === 'CNY' ? undefined : `≈ ${money(value)}`
}

function institutionOf(view: AssetAccountView): string {
  return view.latest.institution ?? view.account.institution ?? 'unknown'
}

function institutionLabel(institution: string): string {
  return institution === 'unknown' ? '机构待确认' : institution
}

function accountItem(view: AssetAccountView, group: string, id = 'account'): StructureItem {
  const base = accountBase(view.latest)
  return {
    id: `${view.account.id}:${id}`,
    group,
    account: view,
    name: view.latest.name,
    meta: `${institutionLabel(institutionOf(view))} · ${view.latest.valuationCurrency} · ${shortDate(view.asOf)}`,
    nativeText: money(view.latest.totalValue, view.latest.valuationCurrency),
    baseText: baseText(base, view.latest.valuationCurrency),
  }
}

function positionItems(p: AssetPanelProps, view: AssetAccountView, dimension: AssetDimension): StructureItem[] {
  const account = view.latest
  const positions = account.positions ?? []
  if (positions.length === 0) {
    const group = dimension === 'class' ? account.assetClass ?? 'unknown' : dimension === 'currency' ? account.currencyExposure ?? account.valuationCurrency : dimension === 'institution' ? institutionOf(view) : dimension === 'market' ? account.market ?? 'unknown' : account.liquidity ?? 'unknown'
    return [accountItem(view, group)]
  }
  const accountValue = accountBase(account)
  let valuedPositions = 0
  const items = positions.map(position => {
    const base = positionBase(position)
    if (base !== undefined) valuedPositions += base
    const group = dimension === 'class' ? position.assetClass ?? 'unknown' : dimension === 'currency' ? position.currencyExposure ?? position.currency ?? account.currencyExposure ?? account.valuationCurrency : dimension === 'institution' ? institutionOf(view) : dimension === 'market' ? position.market ?? account.market ?? 'unknown' : position.liquidity ?? account.liquidity ?? 'unknown'
    return {
      id: `${view.account.id}:${position.key}`,
      group,
      account: view,
      name: position.name,
      meta: `${account.name} · ${position.currencyExposure ?? position.currency ?? account.valuationCurrency}${position.assetClass === undefined ? '' : ` · ${label(p, `class.${position.assetClass}`)}`}`,
      nativeText: position.value === undefined ? '—' : money(position.value, position.currency ?? account.valuationCurrency),
      baseText: baseText(base, position.currency ?? account.valuationCurrency),
    }
  })
  if (accountValue !== undefined) {
    const remainder = Math.max(0, accountValue - valuedPositions)
    if (remainder > 0.009) {
      const cash = account.cash !== undefined && Math.abs(account.cash - remainder) < 0.01
      const group = dimension === 'class' ? cash ? 'cash' : 'unknown' : dimension === 'currency' ? account.currencyExposure ?? account.valuationCurrency : dimension === 'institution' ? institutionOf(view) : dimension === 'market' ? account.market ?? 'unknown' : account.liquidity ?? 'unknown'
      const nativeRemainder = dimension === 'currency' && positions.every(position => position.value !== undefined && (position.currency ?? account.valuationCurrency) === account.valuationCurrency)
        ? money(Math.max(0, account.totalValue - positions.reduce((sum, position) => sum + (position.value ?? 0), 0)), account.valuationCurrency)
        : '原币待核实'
      items.push({
        id: `${view.account.id}:remainder`,
        group,
        account: view,
        name: cash ? '账户现金' : '其他 / 待核实',
        meta: `${account.name} · ${cash ? '现金余额' : '总额 − 已识别持仓'}`,
        nativeText: nativeRemainder,
        baseText: baseText(remainder, account.valuationCurrency),
      })
    }
  }
  return items
}

export function structureItems(p: AssetPanelProps, dashboard: AssetDashboard, dimension: AssetDimension, group: string): StructureItem[] {
  return dashboard.accounts.flatMap(account => dimension === 'institution' ? [accountItem(account, institutionOf(account))] : positionItems(p, account, dimension)).filter(item => item.group === group)
}

export function AssetPendingTasks({ dashboard, onConvert, onClassify, onEdit }: { dashboard: AssetDashboard; onConvert: () => void; onClassify: () => void; onEdit: (accountId: string) => void }): ReactNode {
  const unknownInstitution = dashboard.accounts.find(account => institutionOf(account) === 'unknown')
  const unknownClass = dashboard.allocation.class.some(slice => slice.key === 'unknown' && slice.value > 0)
  const tasks = [
    ...(dashboard.quality.unconvertedAccounts > 0 ? [{ id: 'fx', label: `${dashboard.quality.unconvertedAccounts} 项外币资产待折算 · 无需 Key`, action: onConvert, button: '免费折算' }] : []),
    ...(unknownClass ? [{ id: 'class', label: '部分资产分类或拆分待核实', action: onClassify, button: '查看类别' }] : []),
    ...(unknownInstitution === undefined ? [] : [{ id: 'institution', label: `「${unknownInstitution.latest.name}」的机构待补充`, action: () => { onEdit(unknownInstitution.account.id) }, button: '去补充' }]),
  ]
  if (tasks.length === 0) return null
  return <details className={css.pendingBox}><summary><b>待处理 {tasks.length} 项</b><span>机构、分类、折算等具体事项</span></summary><div className={css.pendingTasks}>{tasks.map(task => <div key={task.id}><span>{task.label}</span><button type="button" onClick={task.action}>{task.button}</button></div>)}</div></details>
}

export function AssetStructure({ p, dashboard, initialDimension, initialGroup, onConvert, onEdit, onHistory }: {
  p: AssetPanelProps
  dashboard: AssetDashboard
  initialDimension?: AssetDimension | undefined
  initialGroup?: string | undefined
  onConvert: () => void
  onEdit: (accountId: string) => void
  onHistory: (accountId: string) => void
}): ReactNode {
  const [dimension, setDimension] = useState<AssetDimension>(initialDimension ?? 'class')
  const [expanded, setExpanded] = useState<string | undefined>(initialGroup)
  useEffect(() => { setDimension(initialDimension ?? 'class'); setExpanded(initialGroup) }, [initialDimension, initialGroup])
  const slices = dashboard.allocation[dimension]
  const hasUnconverted = dashboard.quality.unconvertedAccounts > 0
  return <>
    <AssetPendingTasks dashboard={dashboard} onConvert={onConvert} onClassify={() => { setDimension('class'); setExpanded('unknown') }} onEdit={onEdit} />
    <section className={`${css.section} ${css.structureSection}`} id="asset-structure">
      <div className={css.sectionTitle}>资产结构<span>{dimension === 'class' ? `分类覆盖 ${dashboard.quality.coverage}%` : '小计与明细已合并'}</span></div>
      <div className={css.chips}>{(['class', 'currency', 'institution', 'market', 'liquidity'] as const).map(key => <Pill key={key} active={dimension === key} aria-pressed={dimension === key} onClick={() => { setDimension(key); setExpanded(undefined) }}>{p.t(`dimension.${key}`)}</Pill>)}</div>
      {slices.length > 0 && <div className={css.allocationStack} aria-hidden="true">{slices.map(slice => <i key={slice.key} data-tone={slice.key} style={{ width: `${Math.min(100, slice.percent)}%` }} />)}</div>}
      {hasUnconverted ? <div className={css.reviewHint}>{dashboard.quality.unconvertedAccounts} 项未计入当前合计；未折算原币不按零元，占比仅覆盖已折算部分。</div> : <div className={css.reviewHint}>全部已折算资产均计入合计；占比按人民币估值计算。</div>}
      <div className={css.allocationList}>{slices.length === 0 ? <span className={css.muted}>—</span> : slices.map(slice => {
        const open = expanded === slice.key
        const items = open ? structureItems(p, dashboard, dimension, slice.key) : []
        const target = dimension === 'class' && dashboard.scope === undefined ? dashboard.drift.find(item => item.dimension === 'class' && item.key === slice.key) : undefined
        const foreign = slice.native?.filter(item => item.currency !== 'CNY') ?? []
        const pendingNative = dimension === 'institution' ? structureItems(p, dashboard, dimension, slice.key).filter(item => item.baseText === '待折算').map(item => item.nativeText) : []
        const name = dimension === 'class' ? label(p, `class.${slice.key}`) : dimension === 'institution' && slice.key === 'unknown' ? '机构待确认' : dimension === 'liquidity' ? label(p, `liquidity.${slice.key}`) : slice.key
        return <div className={css.allocationGroup} data-tone={slice.key} key={slice.key}>
          <button type="button" className={`${css.allocationRow} ${open ? css.allocationOpen : ''}`} aria-expanded={open} onClick={() => { setExpanded(open ? undefined : slice.key) }}>
            <span className={css.allocationName}><i className={css.groupArrow}>{open ? <IconChevronDownOutlineMedium size={16} /> : <IconChevronRightOutlineMedium size={16} />}</i><b className={css.allocationLabel}>{name}</b></span>
            <strong>{slice.value === 0 && foreign.length > 0 ? '待折算' : money(slice.value)}<small>{percent(slice.percent)}</small></strong>
          </button>
          {pendingNative.length > 0 && <div className={css.nativeNote}>未折算：{pendingNative.join(' · ')}</div>}
          {target !== undefined && <div className={css.allocationTarget} data-status={target.status}><span>目标 {target.min}%–{target.max}%</span><span>{target.status === 'within' ? '在目标区间' : target.status === 'below' ? '低于目标下限' : target.status === 'above' ? '高于目标上限' : '数据不足'}</span></div>}
          {open && <div className={css.groupDetails}>{items.length === 0 ? <div className={css.muted}>暂无对应明细</div> : items.map(item => <div className={css.structureItem} key={item.id}>
            <div><b title={item.name}>{item.name}</b><span title={item.meta}>{item.meta}</span></div>
            <strong>{item.nativeText}{item.baseText !== undefined && <small>{item.baseText}</small>}</strong>
            <div className={css.structureActions}><button type="button" onClick={() => { onEdit(item.account.account.id) }}><IconEditOutlineMedium size={14} />编辑</button><button type="button" onClick={() => { onHistory(item.account.account.id) }}><IconClockOutlineMedium size={14} />相关操作</button></div>
          </div>)}</div>}
        </div>
      })}</div>
      <div className={css.reviewHint}>{dimension === 'class' ? '按实际持仓与余额归类；同一账户可拆入不同类别，账户总额不重复计算。' : dimension === 'currency' ? '保留原币金额与人民币折算；每种币种的小计与明细使用同一汇率。' : dimension === 'institution' ? '机构视图展示完整账户；类别视图只展示账户中属于该类别的部分。' : '小计与展开明细来自同一账本，不重复添加账户和持仓。'}</div>
    </section>
  </>
}

export function StructureHint(): ReactNode {
  return <div className={css.notice}><IconTarget /><span>类别占比与当前目标使用同一口径；只有已确认目标才显示目标区间。</span></div>
}
