import type { ReactNode } from 'react'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { AssetCategoryPerformance, AssetDashboard, AssetPerformanceView, AssetPlan, AssetTarget } from '../types.ts'
import type { AssetPanelProps } from './contract.ts'
import type { AssetDiscussionTopic } from './discussion.ts'
import { label, money, percent, shortDate } from './format.ts'
import { IconTarget } from './icons.tsx'
import css from './AssetPanel.module.css'

type ReturnRange = { readonly min?: number | undefined; readonly max?: number | undefined }
type Discuss = (topic: AssetDiscussionTopic) => void

function returnRange(min: number | undefined, max: number | undefined): string {
  return min === undefined && max === undefined ? '未设定' : `${min ?? '—'}%–${max ?? '—'}%`
}

function targetComparison(actual: number | undefined, range: ReturnRange | undefined, missing = '未设目标') {
  if (range?.min === undefined && range?.max === undefined) return { text: missing, tone: 'none' as const, gap: undefined }
  if (actual === undefined) return { text: '数据不足', tone: 'none' as const, gap: undefined }
  const gap = range.min === undefined ? undefined : actual - range.min
  if (gap !== undefined && gap < 0) return { text: `低于目标下限 ${Math.abs(gap).toFixed(2)} 个百分点`, tone: 'below' as const, gap }
  if (range.max !== undefined && actual > range.max) return { text: `高于目标上限 ${(actual - range.max).toFixed(2)} 个百分点`, tone: 'above' as const, gap }
  return { text: '在目标区间', tone: 'within' as const, gap }
}

export function GoalOutcome({ plan, dashboard, onDiscuss }: { plan?: AssetPlan | undefined; dashboard: AssetDashboard; onDiscuss: () => void }): ReactNode {
  const profile = dashboard.profile
  const annual = plan?.expectedAnnualReturn ?? profile?.targetAnnualReturn
  const horizon = plan?.horizonMonths ?? profile?.horizonMonths
  const drawdown = plan?.maxDrawdown ?? profile?.maxDrawdown
  const confirmed = plan !== undefined || profile !== undefined
  const updatedAt = profile?.updatedAt ?? plan?.adoptedAt ?? plan?.createdAt
  return <section className={css.goalOutcome}>
    <div className={css.sectionTitle}>当前管理目标<span className={confirmed ? css.successText : css.warningText}>{confirmed ? '已确认目标' : '尚未确认目标'}</span></div>
    <div className={css.goalPurpose}>{plan?.purpose ?? profile?.purpose ?? '长期资产管理'} · {horizon === undefined ? '期限待讨论' : `${horizon} 个月`} · {plan?.baseCurrency ?? profile?.baseCurrency ?? 'CNY'}</div>
    <div className={css.goalReturn}>长期期望年化 <b>{returnRange(annual?.min, annual?.max)}</b></div>
    <div className={css.reviewHint}>{confirmed ? `长期跟踪，非收益承诺${updatedAt === undefined ? '' : ` · 更新于 ${shortDate(updatedAt)}`}` : '先讨论近期资金用途'}</div>
    <div className={css.goalConstraints}><span>最大可接受回撤<b>{drawdown === undefined ? '待讨论' : `${drawdown}%`}</b></span><span>流动性需求<b>{profile?.liquidityNeeds ?? '待讨论'}</b></span></div>
    <button type="button" className={`${css.secondary} ${css.discussionAction}`} onClick={onDiscuss}><IconTarget />{confirmed ? '重新评估目标' : '讨论我的目标'}</button>
  </section>
}

export function GoalHint({ active }: { active: boolean }): ReactNode {
  return <div className={css.notice}><IconTarget /><span>{active ? '目标与实际分开；按钮仅预填草稿' : '先确认目标；按钮仅预填草稿'}</span></div>
}

export function PlanPerformance({ p, plan, dashboard, performance, onDiscuss }: { p: AssetPanelProps; plan?: AssetPlan | undefined; dashboard?: AssetDashboard | undefined; performance: AssetPerformanceView; onDiscuss: Discuss }): ReactNode {
  const ready = performance.status === 'ready'
  const annual = plan?.expectedAnnualReturn ?? dashboard?.profile?.targetAnnualReturn
  const overall = targetComparison(performance.twr, annual, '尚未设定整体收益目标')
  const drawdownTarget = plan?.maxDrawdown ?? dashboard?.profile?.maxDrawdown
  const drawdownDistance = drawdownTarget === undefined || performance.maxDrawdown === undefined ? undefined : drawdownTarget - Math.abs(performance.maxDrawdown)
  const liquidityNeeds = dashboard?.profile?.liquidityNeeds
  const shortfalls = performance.categories.filter(category => targetComparison(category.actualAnnualized, category.expected).tone === 'below')
  const statusDetail = ready ? undefined : performance.reason ?? '数据不足，暂不判断目标差距'
  return <>
    <section className={css.section}>
      <div className={css.sectionTitle}>实际表现与目标差距{statusDetail === undefined ? <span>{performance.estimated ? '快照估算' : '连续记录'}</span> : <Tooltip label={statusDetail} openOnClick portal maxWidth={360} side="left"><span className={css.statusHint} tabIndex={0}>待补数据</span></Tooltip>}</div>
      <div className={css.performanceGrid}>
        <div title="剔除外部现金流后的组合收益"><span>组合年化 · TWR</span><b>{ready && performance.twr !== undefined ? `${performance.twr.toFixed(2)}%` : '—'}</b><small className={overall.tone === 'below' ? css.warningText : overall.tone === 'within' ? css.successText : ''}>{annual === undefined ? '目标未设定' : `目标 ${returnRange(annual.min, annual.max)} · ${overall.text}`}</small></div>
        <div title="考虑实际入金与出金时间"><span>个人实际年化 · XIRR</span><b>{ready && performance.xirr !== undefined ? `${performance.xirr.toFixed(2)}%` : '—'}</b><small>现金流口径</small></div>
        <div title="从历史峰值到谷值"><span>最大回撤</span><b>{ready && performance.maxDrawdown !== undefined ? `${performance.maxDrawdown.toFixed(2)}%` : '—'}</b><small className={drawdownDistance !== undefined && drawdownDistance < 0 ? css.warningText : drawdownDistance !== undefined ? css.successText : ''}>{drawdownTarget === undefined ? '上限待讨论' : drawdownDistance === undefined ? `上限 ${drawdownTarget}% · 待补数据` : drawdownDistance >= 0 ? `距上限 ${drawdownDistance.toFixed(2)} 个百分点` : `超上限 ${Math.abs(drawdownDistance).toFixed(2)} 个百分点`}</small></div>
        <div title="已预留的流动资金，不等于全部现金及货币"><span>流动性目标</span><b>{liquidityNeeds ?? '待讨论'}</b>{liquidityNeeds !== undefined && <small>预留金额待确认</small>}</div>
      </div>
      {ready && (annual === undefined ? <div className={css.reviewHint}>已有实际表现，整体目标未设定</div> : overall.tone === 'below' ? <div className={`${css.notice} ${css.warning}`}>组合 TWR ${overall.text}</div> : <div className={css.reviewHint}>组合 TWR ${overall.text}</div>)}
      <button type="button" className={`${css.secondary} ${css.discussionAction}`} onClick={() => { onDiscuss({ kind: 'gap' }) }}><IconTarget />分析目标差距</button>
      {ready && performance.period !== undefined && <div className={css.reviewHint}>{shortDate(performance.period.start)} — {shortDate(performance.period.end)} · {performance.period.days} 天{performance.cumulativeEstimatedReturn !== undefined ? ` · 累计 ${performance.cumulativeEstimatedReturn >= 0 ? '+' : ''}${money(performance.cumulativeEstimatedReturn)}（已扣净投入）` : ''}{performance.estimated ? ' · 短期估算' : ''}</div>}
    </section>
    <section className={css.section}>
      <div className={css.sectionTitle}>类别表现<span>目标年化 vs 实际 TWR</span></div>
      <div className={css.returnList}>{performance.categories.length === 0 ? <div className={css.muted}>尚未设置类别收益目标</div> : performance.categories.map(category => <CategoryPerformance key={category.key} p={p} category={category} onDiscuss={onDiscuss} />)}</div>
      {shortfalls.length > 0 && <div className={`${css.notice} ${css.warning}`}>低于目标：{shortfalls.map(category => label(p, `class.${category.key}`)).join('、')}</div>}
    </section>
  </>
}

function CategoryPerformance({ p, category, onDiscuss }: { p: AssetPanelProps; category: AssetCategoryPerformance; onDiscuss: Discuss }): ReactNode {
  const name = label(p, `class.${category.key}`)
  const comparison = targetComparison(category.actualAnnualized, category.expected)
  return <div className={css.returnRow}>
    <div className={css.returnHead}><b>{name}</b><span className={comparison.tone === 'below' ? css.warningText : comparison.tone === 'within' ? css.successText : ''}>{comparison.text}</span></div>
    <div className={css.returnMetrics}>
      <div><span>目标年化</span><b>{category.expected === undefined ? '—' : returnRange(category.expected.min, category.expected.max)}</b></div>
      <div><span>实际年化 · TWR</span><b>{category.actualAnnualized === undefined ? '—' : `${category.actualAnnualized.toFixed(2)}%`}</b></div>
      <div><span>收益贡献</span><b className={category.contribution !== undefined && category.contribution < 0 ? css.warningText : ''}>{category.contribution === undefined ? '—' : `${category.contribution >= 0 ? '+' : ''}${category.contribution.toFixed(2)} 个百分点`}</b></div>
    </div>
    {category.expected?.asOf !== undefined && <small>复核 {shortDate(category.expected.asOf)}{category.expected.source === undefined ? '' : ` · ${category.expected.source}`}</small>}
    {category.reason !== undefined && <small>{category.reason}</small>}
    <div className={css.returnAction}><button type="button" className={css.secondary} aria-label={`讨论${name}的目标差距`} onClick={() => { onDiscuss({ kind: 'category', key: category.key, name }) }}>讨论这一类别</button></div>
  </div>
}

export function PlanTargetLink({ p, target, dashboard }: { p: AssetPanelProps; target: AssetTarget; dashboard: AssetDashboard }): ReactNode {
  const dimension = target.dimension === 'single' ? undefined : target.dimension
  const current = dimension === undefined ? undefined : dashboard.allocation[dimension].find(slice => slice.key === target.key)?.percent
  const drift = dashboard.drift.find(item => item.dimension === target.dimension && item.key === target.key)
  const status = drift?.status === 'within' ? '在目标区间' : drift?.status === 'below' && current !== undefined ? `低于下限 ${(target.min - current).toFixed(2)} 个百分点` : drift?.status === 'above' && current !== undefined ? `高于上限 ${(current - target.max).toFixed(2)} 个百分点` : '数据不足'
  return <div className={css.targetRow}><span>{target.dimension === 'class' ? label(p, `class.${target.key}`) : target.dimension === 'liquidity' ? label(p, `liquidity.${target.key}`) : target.key}</span><b>{current === undefined ? '—' : percent(current)}<small>目标 {target.min}%–{target.max}%</small></b>{dimension !== undefined && <button type="button" className={css.filterClear} onClick={() => { p.actions.land({ view: 'overview', dimension, group: target.key }) }}>查看对应资产</button>}<small className={drift?.status === 'within' ? css.successText : drift?.status === 'below' || drift?.status === 'above' ? css.warningText : ''}>{status}</small></div>
}

export function GoalAllocation({ p, plan, dashboard, onDiscuss }: { p: AssetPanelProps; plan?: AssetPlan | undefined; dashboard: AssetDashboard; onDiscuss: () => void }): ReactNode {
  const targets = plan?.targets ?? dashboard.profile?.targets ?? []
  if (targets.length === 0) return null
  return <details className={`${css.section} ${css.goalTargets}`}><summary>配置比例与目标的偏离 <span>辅助信息</span></summary><div className={css.reviewHint}>比例偏离不等于调仓建议。</div><div className={css.planTargets}>{targets.map(target => <PlanTargetLink key={`${target.dimension}:${target.key}`} p={p} target={target} dashboard={dashboard} />)}</div><button type="button" className={`${css.secondary} ${css.discussionAction}`} onClick={onDiscuss}><IconTarget />讨论配置偏离</button></details>
}
