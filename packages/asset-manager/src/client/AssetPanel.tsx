import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { assetAccountBaseValue, assetDraftSummary, assetIncludedPositions } from '../analysis.ts'
import { DraftTotalCard } from './DraftTotalCard.tsx'
import { DraftAmountInput } from './DraftAmountInput.tsx'
import { PanelHeader, PanelRoot, UnderlineTabs } from '@khorsheed/dsh-client-ui-panel-kit/src/client/index.ts'
import { holdInteraction, interactionHandlers, notifyWritten, subscribeWrites, updateCards } from '@khorsheed/dsh-client-ui-agent-nav/src/client/index.ts'
import type { AssetDashboard, AssetDimension, AssetDraftFxConversion, AssetDraftWarning, AssetIgnoreReason, AssetImportDraft, AssetPositionDraft, AssetValuationDashboard } from '../types.ts'
import type { AssetNavParams } from '../nav-line.ts'
import type { AssetPanelProps } from './contract.ts'
import { ASSET_KIND } from './definition.tsx'
import { IconCheck, IconEmptyAssets, IconImage, IconRefresh, IconTarget, IconTrash } from './icons.tsx'
import { label, money, outcome, percent, positionMoney, shortDate, useLoad, value } from './format.ts'
import { SourceGallery, uniqueSources } from './SourceGallery.tsx'
import { AssetStructure } from './AssetStructure.tsx'
import { AccountEditor } from './AccountEditor.tsx'
import { OperationDetail, OperationList } from './OperationHistory.tsx'
import { ConfirmDialog } from './ConfirmDialog.tsx'
import { InstitutionCombobox, institutionSuggestions } from './InstitutionCombobox.tsx'
import { AssetSelect, assetClassOptions, currencyOptions } from './AssetSelect.tsx'
import { GoalAllocation, GoalHint, GoalOutcome, PlanPerformance } from './AssetPlan.tsx'
import { assetDiscussionPrompt, type AssetDiscussionTopic } from './discussion.ts'
import css from './AssetPanel.module.css'
function StateLine({ loaded, p }: { loaded: { error?: string; loading: boolean; data?: unknown }; p: AssetPanelProps }): ReactNode {
  if (loaded.error !== undefined) return <div className={css.error}>{p.t('state.error', { reason: loaded.error })}</div>
  if (loaded.loading && loaded.data === undefined) return <div className={css.muted}>{p.t('state.loading')}</div>
  return null
}
function SessionActivity({ p }: { p: AssetPanelProps }): ReactNode {
  const running = useSyncExternalStore(p.watchSessionRunning, p.isSessionRunning)
  if (!running) return null
  return <div className={css.activity} role="status" aria-live="polite"><i className={css.activityDot} /><b>Agent 正在处理</b><span>可继续上传截图；完成后由你确认入账。</span></div>
}

function DraftAccountShares({ accounts }: { accounts: AssetImportDraft['accounts'] }): ReactNode {
  const summary = assetDraftSummary(accounts)
  const top = summary.shares.slice(0, 3)
  const topValue = top.reduce((sum, account) => sum + account.value, 0)
  const otherValue = summary.totalValue - topValue
  const segments = [...top, ...(summary.shares.length > 3 && otherValue > 0 ? [{ key: 'other', name: '其他账户', value: otherValue, percent: summary.totalValue === 0 ? 0 : otherValue / summary.totalValue * 100 }] : [])]
  return <div className={css.draftTotals}>
    <div className={css.draftTotal}><span>可折算合计 · CNY</span><strong>{money(summary.totalValue)}</strong></div>
    {segments.length > 0 && <><div className={css.draftBar}>{segments.map((account, index) => <i key={account.key} style={{ width: `${account.percent}%`, opacity: Math.max(0.25, 1 - index * 0.22) }} />)}</div><div className={css.draftShares}>{segments.map(account => <span key={account.key} title={`${account.name} ${money(account.value)}`}>{account.name} {percent(account.percent)}</span>)}</div></>}
    {summary.unconvertedAccounts > 0 && <div className={css.draftShares}>{summary.unconvertedAccounts} 个账户未折算，未计入合计</div>}
  </div>
}

function DraftInventory({ accounts, sourceCount, pendingCount }: { accounts: AssetImportDraft['accounts']; sourceCount: number; pendingCount: number }): ReactNode {
  const summary = assetDraftSummary(accounts)
  return <section className={css.inventory} aria-label="本次盘点内容">
    <div className={css.inventoryHead}><b>本次包括</b><span className={pendingCount > 0 ? css.warningText : css.successText}>{pendingCount > 0 ? `${pendingCount} 项需确认` : '无需额外确认'}</span></div>
    <div className={css.inventoryStats}><span><b>{summary.accountCount}</b> 个账户</span><span><b>{summary.positionCount}</b> 项持仓明细</span><span><b>{summary.summaryCount}</b> 个汇总项</span><span><b>{summary.currencies.length}</b> 个币种</span><span><b>{sourceCount}</b> 张来源截图</span></div>
    <div className={css.inventoryMeta}>币种：{summary.currencies.join(' / ') || '待确认'} · {summary.readyAccounts} 个账户无需额外确认</div>
    <details className={css.institutionDetails} open={summary.institutions.length <= 3}><summary>按持有机构查看合计（{summary.institutions.length}）</summary><div className={css.institutionList}>{summary.institutions.map(group => {
      const foreign = group.native.filter(item => item.currency !== 'CNY')
      return <div className={css.institutionRow} key={group.name}><span>{group.name}</span><div><b>{group.value === 0 && foreign.length > 0 ? '待折算' : money(group.value)}</b><small>{group.value === 0 ? '' : percent(group.percent)}</small></div>{foreign.length > 0 && <small>未折算：{foreign.map(item => money(item.value, item.currency)).join(' · ')}</small>}</div>
    })}</div></details>
  </section>
}

const ignoreReasonLabels: Record<AssetIgnoreReason, string> = {
  'missing-amount': '金额未识别',
  'zero-amount': '零余额',
  'small-amount': '小额余额 < ¥1',
  manual: '手动忽略',
}

function ignoredAmount(position: AssetPositionDraft, accountCurrency: string): string {
  if (position.value === undefined && position.valueInBase === undefined) return '金额未识别'
  if (position.value === undefined && (position.currency ?? accountCurrency) !== 'CNY') return `≈ ${money(position.valueInBase!)}`
  return positionMoney(position, accountCurrency)
}

function DraftIgnored({ p, draft, busy, run }: { p: AssetPanelProps; draft: AssetImportDraft; busy: boolean; run: DraftTaskRunner }): ReactNode {
  const accounts = draft.accounts.filter(account => account.entryKind !== 'summary' && account.includedInTotal === false)
  const positions = draft.accounts.flatMap(account => (account.positions ?? []).filter(position => position.includedInTotal === false).map(position => ({ account, position })))
  if (accounts.length + positions.length === 0) return null
  return <section className={css.ignoredReview}><div className={css.sectionTitle}>建议忽略<span>{accounts.length + positions.length} 项 · 不计入资产</span></div><div className={css.reviewHint}>这些项目仍保留在草稿中。恢复缺金额项目后，需要补充金额再确认。</div><div className={css.ignoredList}>
    {accounts.map(account => <div className={css.ignoredRow} key={`account:${account.key}`}><div><b>{account.name}</b><span>{ignoreReasonLabels[account.ignoreReason ?? 'manual']}</span></div><span>{account.amountMissing === true ? '金额未识别' : money(account.totalValue, account.valuationCurrency)}</span><button type="button" disabled={busy} onClick={() => { run(() => outcome(p.updateDraftAccount(draft.id, account.key, { includedInTotal: true, ignoreReason: undefined }))) }}>恢复纳入</button></div>)}
    {positions.map(({ account, position }) => <div className={css.ignoredRow} key={`position:${position.key}`}><div><b>{position.name}</b><span>{account.name} · {ignoreReasonLabels[position.ignoreReason ?? 'manual']}</span></div><span>{ignoredAmount(position, account.valuationCurrency)}</span><button type="button" disabled={busy} onClick={() => { run(() => outcome(p.updateDraftPosition(draft.id, account.key, position.key, { includedInTotal: true, ignoreReason: undefined }))) }}>恢复纳入</button></div>)}
  </div></section>
}

function entryBadge(account: { readonly entryKind?: 'account' | 'position' | 'summary' | undefined; readonly includedInTotal?: boolean | undefined }): ReactNode {
  if (account.includedInTotal === false && account.entryKind !== 'summary') return <span className={css.summaryBadge}>建议忽略</span>
  if (account.entryKind === 'summary') return <span className={css.summaryBadge}>汇总</span>
  if (account.entryKind === 'position') return <span className={css.summaryBadge}>持仓</span>
  return null
}

function entryCount(accounts: readonly AssetImportDraft['accounts'][number][]): string {
  const summaryCount = accounts.filter(account => account.entryKind === 'summary').length
  const ignoredCount = accounts.filter(account => account.entryKind !== 'summary' && account.includedInTotal === false).length
  return `${accounts.length - summaryCount - ignoredCount} 个账户${summaryCount === 0 ? '' : ` · ${summaryCount} 个汇总项`}${ignoredCount === 0 ? '' : ` · ${ignoredCount} 项建议忽略`}`
}

function UploadButton({ p, label }: { p: AssetPanelProps; label?: string }): ReactNode {
  const input = useRef<HTMLInputElement>(null)
  const [failed, setFailed] = useState(false)
  return <>
    <input ref={input} className={css.fileInput} type="file" accept="image/*" multiple onChange={event => {
      const files = [...(event.target.files ?? [])]
      if (files.length > 0) setFailed(!p.sendPhotos(files, p.t('upload.prompt')))
      event.target.value = ''
    }} />
    <button type="button" className={css.primary} onClick={() => { input.current?.click() }}><IconImage />{label ?? p.t('action.update')}</button>
    {failed && <div className={css.error}>{p.t('upload.failed')}</div>}
  </>
}

function EmptyState({ p }: { p: AssetPanelProps }): ReactNode {
  return <section className={css.emptyState}>
    <div className={css.emptyIcon}><IconEmptyAssets /></div>
    <h3>{p.t('empty.title')}</h3>
    <p>{p.t('empty.body')}</p>
    <UploadButton p={p} label={p.t('empty.action')} />
    <span className={css.emptyNote}>{p.t('empty.note')}</span>
  </section>
}

function Trend({ dashboard }: { dashboard: AssetDashboard }): ReactNode {
  if (dashboard.trend.length < 2) return null
  const points = dashboard.trend.slice(-16)
  const values = points.map(point => point.totalValue)
  const min = Math.min(...values), max = Math.max(...values), range = max - min || 1
  const path = points.map((point, index) => `${index === 0 ? 'M' : 'L'}${(index / (points.length - 1) * 300 + 4).toFixed(1)},${(68 - (point.totalValue - min) / range * 56 + 4).toFixed(1)}`).join('')
  return <section className={css.section}><div className={css.sectionTitle}>长期资产变化<span>{points.length} 次快照</span></div><svg className={css.chart} viewBox="0 0 308 76" role="img" aria-label="资产快照趋势"><path d={`${path}L304,72L4,72Z`} className={css.chartArea} /><path d={path} className={css.chartLine} /></svg><div className={css.chartLabels}><span>{shortDate(points[0]?.asOf)}</span><span>{shortDate(points.at(-1)?.asOf)}</span></div></section>
}

function Summary({ p, dashboard, busy, onConvert }: { p: AssetPanelProps; dashboard: AssetDashboard; busy: boolean; onConvert: () => void }): ReactNode {
  const firstRecord = dashboard.trend.length < 2
  const pending = dashboard.accounts.filter(account => assetAccountBaseValue(account.latest) === undefined)
  const pendingText = pending.map(account => money(account.latest.totalValue, account.latest.valuationCurrency)).join(' · ')
  const fxAsOf = dashboard.accounts.flatMap(account => [account.latest.fxConversion?.asOf, ...assetIncludedPositions(account.latest).map(position => position.fxConversion?.asOf)]).filter((value): value is string => value !== undefined).sort().at(-1)
  return <section className={css.summary}>
    <div className={css.summaryLabel}>{pending.length > 0 ? '已折算部分 · CNY' : p.t('overview.total')}<span>持仓 {shortDate(dashboard.asOf)}{dashboard.marketAsOf === undefined ? '' : ` · 行情 ${shortDate(dashboard.marketAsOf)}`}{fxAsOf === undefined ? '' : ` · 汇率 ${shortDate(fxAsOf)}`}</span></div>
    <div className={css.total}>{money(dashboard.totalValue)}</div>
    {pending.length > 0 && <div className={css.conversionCallout}><div><b>{pending.length} 项未计入当前合计</b><span>公开参考汇率 · 无需 API Key</span><div className={css.conversionNative}>{pendingText}</div></div><button type="button" className={css.secondary} disabled={busy} onClick={onConvert}><IconRefresh />{busy ? '正在折算…' : '获取汇率并折算'}</button></div>}
    <div className={css.metrics}>{firstRecord ? <><div><span>资产记录</span><b>首次盘点</b></div><div><span>收益与变化</span><b>后续记录后计算</b></div></> : <><div><span>{p.t('overview.change')}</span><b className={dashboard.periodChange >= 0 ? css.positive : css.negative}>{dashboard.periodChange >= 0 ? '+' : ''}{money(dashboard.periodChange)}</b></div><div><span>{p.t('overview.estimated')}</span><b>{dashboard.estimatedReturn === null ? '—' : `${dashboard.estimatedReturn >= 0 ? '+' : ''}${money(dashboard.estimatedReturn)}`}</b></div></>}</div>
  </section>
}

function MainNavigation({ p, active, portfolioId }: { p: AssetPanelProps; active: 'assets' | 'plans' | 'records'; portfolioId?: string | undefined }): ReactNode {
  const portfolios = useLoad(() => value(p.listPortfolios()), [portfolioId])
  const defaultPortfolioId = portfolioId ?? portfolios.data?.portfolios[0]?.id
  return <UnderlineTabs label={p.t('tab.label')} value={active} onChange={next => {
    if (next === 'assets') p.actions.home()
    else if (next === 'records') p.actions.land({ view: 'overview', tab: 'records' })
    else if (defaultPortfolioId !== undefined) p.actions.land({ view: 'portfolio', portfolioId: defaultPortfolioId, tab: 'plans' })
  }} tabs={[{ id: 'assets', label: p.t('overview.overview') }, { id: 'plans', label: p.t('overview.portfolios') }, { id: 'records', label: p.t('overview.records') }]} />
}

function InstitutionFilter({ options, selected, onChange }: { options: readonly { key: string }[]; selected?: string | undefined; onChange: (institution?: string) => void }): ReactNode {
  return <div className={css.filterBar}><label>持有机构</label><AssetSelect ariaLabel="按持有机构筛选当前资产" value={selected ?? 'all'} options={[{ value: 'all', label: '全部机构' }, ...options.map(option => ({ value: option.key, label: option.key === 'unknown' ? '机构待确认' : option.key }))]} onChange={value => { onChange(value === 'all' ? undefined : value) }} />{selected !== undefined && <button type="button" className={css.filterClear} onClick={() => { onChange(undefined) }}>清除</button>}<span>仅当前视图</span></div>
}

function QuoteSettings({ p, onClose, onSaved }: { p: AssetPanelProps; onClose: () => void; onSaved: () => void }): ReactNode {
  const rev = p.useStore(state => state.rev)
  const loaded = useLoad(() => value(p.quoteSettings()), [rev])
  const [autoUpdate, setAutoUpdate] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>()
  const [apiKey, setApiKey] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [removingKey, setRemovingKey] = useState(false)
  const [keyStatus, setKeyStatus] = useState<'idle' | 'validating' | 'success' | 'error'>('idle')
  useEffect(() => { setAutoUpdate(loaded.data?.settings.autoUpdate === true) }, [loaded.data?.settings.autoUpdate])
  const providers = loaded.data?.providers
  const credential = providers?.stocks.credential
  const save = (): void => {
    if (busy) return
    setBusy(true); setError(undefined)
    void value(p.saveQuoteSettings(autoUpdate)).then(() => { onSaved() }, failure => { setError(failure instanceof Error ? failure.message : String(failure)) }).finally(() => { setBusy(false) })
  }
  const saveKey = (): void => {
    if (busy || apiKey.trim() === '') { setError('请先粘贴 Alpha Vantage API Key'); setKeyStatus('error'); return }
    setBusy(true); setError(undefined); setKeyStatus('validating')
    void value(p.saveStockApiKey({ apiKey })).then(() => {
      setApiKey(''); setKeyStatus('success'); p.actions.refresh()
    }, failure => { setKeyStatus('error'); setError(failure instanceof Error ? failure.message : String(failure)) }).finally(() => { setBusy(false) })
  }
  const removeKey = (): void => {
    setBusy(true); setError(undefined)
    void value(p.removeStockApiKey()).then(() => { setRemovingKey(false); setKeyStatus('idle'); p.actions.refresh() }, failure => { setError(failure instanceof Error ? failure.message : String(failure)) }).finally(() => { setBusy(false) })
  }
  return <>
    <section className={css.section}><div className={css.sectionTitle}>行情与汇率<span>默认手动 · 不经模型</span><button type="button" className={css.filterClear} onClick={onClose}>收起</button></div><StateLine loaded={loaded} p={p} />{providers !== undefined && <>
      <div className={css.settingsRow}><div><b>外币参考汇率</b><span>{providers.fx.id} · 保存来源与日期 · 无需 Key</span></div><span className={css.successText}>固定来源</span></div>
      <div className={css.settingsRow}><div><b>股票与 ETF 日终行情</b><span>{providers.stocks.id}{providers.stocks.reason === undefined ? credential?.configured === true ? ` · 凭据已配置${credential.masked === undefined ? '' : `（${credential.masked}）`}` : ' · 凭据已配置' : ` · ${providers.stocks.reason}`}</span></div><span className={providers.stocks.available ? css.successText : css.warningText}>{providers.stocks.available ? '可查询' : '待配置'}</span></div>
      {credential?.writable === true ? <div className={css.credentialSetup}>
        <div className={css.reviewHint}>未配置 Key 时依次尝试东方财富与 Yahoo 的股票日 K；配置后改用 Alpha Vantage。每条行情标明真实来源，失败保留旧行情或截图金额，不混用不同来源。</div>
        <ol className={css.credentialSteps}><li><b>打开官方申请页</b><span>按页面提示取得 Alpha Vantage API Key。<a href="https://www.alphavantage.co/support/#api-key" target="_blank" rel="noreferrer">前往申请 ↗</a></span></li><li><b>粘贴你申请的 Key</b><span>不要粘贴到会话中；明文只用于本次验证和保存。</span></li><li><b>保存并验证</b><span>通过一次真实行情请求验证后才写入宿主凭据，失败不会保存。</span></li></ol>
        <label className={css.keyLabel}>Alpha Vantage API Key<div className={css.keyRow}><input type={showKey ? 'text' : 'password'} autoComplete="off" spellCheck={false} value={apiKey} disabled={busy} placeholder={credential.configured ? '输入新 Key 可替换' : '粘贴你申请的 Key'} onChange={event => { setApiKey(event.target.value); setKeyStatus('idle'); setError(undefined) }} /><button type="button" className={css.filterClear} disabled={busy} onClick={() => { setShowKey(value => !value) }}>{showKey ? '隐藏' : '显示'}</button></div></label>
        <div className={css.keyActions}><button type="button" className={css.primary} disabled={busy} onClick={saveKey}>{busy && keyStatus === 'validating' ? '正在验证…' : '保存并验证'}</button>{credential.configured && <button type="button" disabled={busy} onClick={() => { setRemovingKey(true) }}>移除 Key</button>}</div>
        {keyStatus === 'success' && <div className={css.successText}>已验证并交给宿主凭据服务保存；账本和模型不会读取明文。</div>}
        {keyStatus === 'error' && <div className={css.warningText}>验证或保存失败，原设置和账本均不受影响。</div>}
        <div className={css.fieldNote}>查询只发送交易所、代码和币种，不发送数量、金额或截图。额度与支持市场以供应商官网为准。</div>
      </div> : <div className={css.reviewHint}>当前凭据来源不可写，无法在此替换。可以在可写凭据的宿主环境中配置，或继续使用无需 Key 的汇率与东方财富 / Yahoo 行情。</div>}
      <label className={css.settingsToggle}><span><b>每日收盘后自动更新估值</b><small>宿主运行时按交易日检查；不创建会话、不调用模型、不生成正式快照。</small></span><input type="checkbox" checked={autoUpdate} disabled={busy} onChange={event => { setAutoUpdate(event.target.checked) }} /></label>
      <div className={css.settingsRow}><div><b>异常保留上次行情与日期</b><span>不按零元处理，不静默换源；密钥只通过宿主凭据引用读取。</span></div><button type="button" className={css.primary} disabled={busy} onClick={save}>{busy ? '保存中…' : '保存设置'}</button></div>
      {error !== undefined && <div className={css.error}>{error}</div>}
    </>}</section>
    {removingKey && <ConfirmDialog title="移除行情 API Key？" lines={['将移除宿主中保存的 Alpha Vantage API Key。', '已有行情缓存、资产和操作历史都会保留；之后无法查询新的股票行情，汇率不受影响。']} keep="此操作只移除凭据，不删除任何资产数据。" confirmLabel="确认移除" busy={busy} error={error} onConfirm={removeKey} onCancel={() => { if (!busy) setRemovingKey(false) }} />}
  </>
}

function ValuationView({ p, data, busy, onBack, onRefresh }: { p: AssetPanelProps; data: AssetValuationDashboard; busy: boolean; onBack: () => void; onRefresh: () => void }): ReactNode {
  const evidence = data.positions.filter(position => position.quantity !== undefined || position.status !== 'manual')
  const quoteDate = data.quotes.map(quote => quote.asOf).sort().at(-1)
  const fxDate = data.fxRates.map(rate => rate.asOf).sort().at(-1)
  const errors = Object.entries(data.errors)
  const statusText = { valued: '已更新', stale: '上次行情', manual: '截图金额', unavailable: '待补全' }
  return <>
    <section className={css.summary} aria-label={p.t('overview.total')}><div className={css.summaryLabel}>当前估值 · CNY<span>{data.refreshedAt === undefined ? '缓存估值' : shortDate(data.refreshedAt)}</span></div><div className={css.total}>{money(data.totalValue)}</div><div className={css.summaryMeta}>持仓 {shortDate(data.holdingAsOf)} · 行情 {shortDate(quoteDate) } · 汇率 {shortDate(fxDate)}</div><div className={css.summaryMeta}>{data.unconvertedAccounts > 0 ? `${data.unconvertedAccounts} 项未折算，不计入人民币合计` : '混合时点估值 · 不改写历史快照'}{busy ? ' · 正在更新…' : ''}</div></section>
    {errors.length > 0 && <div className={css.warning}><b>部分行情或汇率未更新</b><span>{errors.slice(0, 3).map(([key, error]) => `${key.startsWith('fx:') ? `${key.slice(3)} 汇率` : '证券行情'}：${error.message}`).join('；')}</span><span>已保留可用的旧行情与汇率，不按零元处理。</span></div>}
    <section className={css.section}><div className={css.sectionTitle}>本次估值依据<span>价格、数量与日期分列</span></div>{evidence.length === 0 ? <div className={css.muted}>当前机构以已确认截图金额为主，未启用证券行情。</div> : evidence.map(position => <article className={css.quoteCard} key={`${position.accountId}:${position.key}`}>
      <div className={css.quoteHead}><b>{position.name}</b><span className={position.status === 'valued' ? css.successText : position.status === 'stale' || position.status === 'unavailable' ? css.warningText : css.muted}>{statusText[position.status]}</span></div>
      <div className={css.muted}>{position.institution === 'unknown' ? '机构待确认' : position.institution}{position.instrumentKey === undefined ? '' : ` · ${position.instrumentKey}`}</div>
      <div className={css.quoteFormula}><span>{position.quantity !== undefined && position.price !== undefined ? `${position.quantity.toLocaleString('zh-CN')} 股 × ${money(position.price, position.currency)}` : position.source}</span><strong>{position.baseValue !== undefined ? money(position.baseValue) : position.nativeValue !== undefined ? money(position.nativeValue, position.currency) : '—'}</strong></div>
      <div className={css.quoteMeta}>{position.nativeValue !== undefined && position.currency !== 'CNY' ? `原币 ${money(position.nativeValue, position.currency)} · ` : ''}{position.quoteAsOf === undefined ? '' : `行情 ${shortDate(position.quoteAsOf)} · `}{position.fxAsOf === undefined ? '' : `汇率 ${shortDate(position.fxAsOf)} · `}{position.source}</div>
      {position.error !== undefined && <div className={css.warningText}>{position.error}</div>}
    </article>)}</section>
    <details className={css.section}><summary>账户估值合计（{data.accounts.length}）</summary>{data.accounts.map(account => <div className={css.account} key={account.accountId}><div><b>{account.name}</b><span>{account.institution === 'unknown' ? '机构待确认' : account.institution} · 持仓 {shortDate(account.holdingAsOf)}</span></div><strong>{account.baseValue === undefined ? '待折算' : money(account.baseValue)}</strong></div>)}</details>
    <div className={css.actions}><button type="button" onClick={onBack}>返回截图资产</button><button type="button" className={css.primary} disabled={busy} onClick={onRefresh}>{busy ? '正在更新…' : '更新估值'}</button></div>
  </>
}

function Home({ p, initialTab, initialDimension, initialGroup }: { p: AssetPanelProps; initialTab?: 'records' | undefined; initialDimension?: AssetDimension | undefined; initialGroup?: string | undefined }): ReactNode {
  const [tab, setTab] = useState<'overview' | 'records'>(initialTab ?? 'overview')
  const [historyAccount, setHistoryAccount] = useState<string | undefined>()
  const [clearing, setClearing] = useState(false)
  const [clearBusy, setClearBusy] = useState(false)
  const [clearError, setClearError] = useState<string | undefined>()
  const [institution, setInstitution] = useState<string | undefined>()
  const [showValuation, setShowValuation] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [quoteBusy, setQuoteBusy] = useState(false)
  const [quoteError, setQuoteError] = useState<string | undefined>()
  const rev = p.useStore(state => state.rev)
  const portfolios = useLoad(() => value(p.listPortfolios()), [rev])
  const portfolioId = portfolios.data?.portfolios.length === 1 ? portfolios.data.portfolios[0]?.id : undefined
  const dashboard = useLoad(() => value(p.dashboard(portfolioId, institution)), [rev, portfolioId, institution])
  const allDashboard = useLoad(() => value(p.dashboard(portfolioId)), [rev, portfolioId])
  const valuation = useLoad(() => value(p.valuation(portfolioId, institution)), [rev, portfolioId, institution])
  const openDrafts = useLoad(() => value(p.listOpenDrafts(p.sessionId)), [rev, tab, p.sessionId])
  useEffect(() => { setTab(initialTab ?? 'overview') }, [initialTab])
  useEffect(() => { if (valuation.data?.settings.autoUpdate === true && valuation.data.refreshedAt !== undefined) setShowValuation(true) }, [valuation.data?.settings.autoUpdate, valuation.data?.refreshedAt])
  const refreshQuotes = (): void => {
    if (quoteBusy) return
    setQuoteBusy(true); setQuoteError(undefined)
    void outcome(p.refreshValuation(portfolioId, institution)).then(() => {
      setShowValuation(true)
      p.actions.refresh()
    }, failure => { setQuoteError(failure instanceof Error ? failure.message : String(failure)) }).finally(() => { setQuoteBusy(false) })
  }
  const actions = [
    { id: 'refresh-valuation', label: quoteBusy ? '正在更新…' : '更新估值', icon: <IconRefresh />, onSelect: refreshQuotes },
    ...(!showValuation && valuation.data?.refreshedAt !== undefined ? [{ id: 'view-valuation', label: '当前估值', icon: <IconTarget />, onSelect: () => { setShowValuation(true) } }] : []),
    { id: 'quote-settings', label: '行情与汇率', icon: <IconTarget />, menuOnly: true, onSelect: () => { setSettingsOpen(value => !value) } },
    { id: 'refresh', label: p.t('action.refresh'), icon: <IconRefresh />, menuOnly: true, onSelect: () => { p.actions.refresh() } },
    { id: 'clear', label: '清空账本', icon: <IconTrash />, menuOnly: true, onSelect: () => { setClearing(true) } },
  ]
  return <>
    <PanelHeader title={p.t('overview.title')} meta={dashboard.data === undefined ? undefined : p.t('overview.accounts', { count: String(dashboard.data.accounts.length) })} actions={actions} moreLabel={p.t('action.more')} />
    <MainNavigation p={p} active={tab === 'records' ? 'records' : 'assets'} />
    <div className={css.body}>
      {tab === 'overview' && <><StateLine loaded={dashboard} p={p} /><StateLine loaded={openDrafts} p={p} />{quoteError !== undefined && <div className={css.error}>{quoteError}</div>}{(openDrafts.data?.drafts ?? []).map(draft => <button type="button" className={css.draftDoor} key={draft.id} onClick={() => { p.actions.land({ view: 'draft', draftId: draft.id }) }}><IconTarget /><div><b>继续核对本次盘点</b><span>{shortDate(draft.asOf)} · {entryCount(draft.accounts)}</span></div><span>→</span></button>)}
        {allDashboard.data !== undefined && allDashboard.data.accounts.length > 0 && <><div className={css.uploadActions}><UploadButton p={p} /><button type="button" className={css.secondary} disabled={quoteBusy} onClick={refreshQuotes}><IconRefresh />{quoteBusy ? '正在更新…' : '更新估值'}</button></div>{settingsOpen && <QuoteSettings p={p} onClose={() => { setSettingsOpen(false) }} onSaved={() => { setSettingsOpen(false); p.actions.refresh() }} />}<InstitutionFilter options={allDashboard.data.allocation.institution} selected={institution} onChange={setInstitution} /></>}
        {allDashboard.data !== undefined && allDashboard.data.accounts.length === 0 && openDrafts.data?.drafts.length === 0 && <EmptyState p={p} />}
        {dashboard.data !== undefined && dashboard.data.accounts.length === 0 && (allDashboard.data?.accounts.length ?? 0) > 0 && <div className={css.notice}><span>当前机构暂无资产，请切换其他机构或清除筛选。</span></div>}
        {dashboard.data !== undefined && dashboard.data.accounts.length > 0 && (showValuation && valuation.data !== undefined
          ? <ValuationView p={p} data={valuation.data} busy={quoteBusy} onBack={() => { setShowValuation(false) }} onRefresh={refreshQuotes} />
          : <><Summary p={p} dashboard={dashboard.data} busy={quoteBusy} onConvert={refreshQuotes} /><AssetStructure p={p} dashboard={dashboard.data} initialDimension={initialDimension} initialGroup={initialGroup} onConvert={refreshQuotes} onEdit={accountId => { p.actions.land({ view: 'account', accountId }) }} onHistory={accountId => { setHistoryAccount(accountId); p.actions.land({ view: 'overview', tab: 'records' }) }} />{institution === undefined && <Trend dashboard={dashboard.data} />}</>)}
        {showValuation && <StateLine loaded={valuation} p={p} />}
      </>}
      {tab === 'records' && <OperationList p={p} accountId={historyAccount} onClear={() => { setHistoryAccount(undefined) }} />}
    </div>
    {clearing && <ConfirmDialog title="清空整本资产账？" lines={['将清空所有组合、账户、快照、草稿、目标和候选方案。', '此操作无法撤销。']} keep="聊天消息和原生附件不会删除，你可以从第一次盘点重新开始。" confirmLabel="确认清空" busy={clearBusy} error={clearError} onConfirm={() => {
      setClearBusy(true); setClearError(undefined)
      void outcome(p.resetLedger()).then(() => {
        notifyWritten({ kind: ASSET_KIND, params: { view: 'overview' } })
        setShowValuation(false)
        p.actions.home()
        setClearing(false)
      }, failure => { setClearError(failure instanceof Error ? failure.message : String(failure)) }).finally(() => { setClearBusy(false) })
    }} onCancel={() => { setClearing(false) }} />}
  </>
}

type DraftTaskRunner = (task: () => Promise<unknown>, refresh?: boolean) => void

function WarningEditor({ p, draft, warning, busy, run }: { p: AssetPanelProps; draft: AssetImportDraft; warning: AssetDraftWarning; busy: boolean; run: DraftTaskRunner }): ReactNode {
  const positionAccount = draft.accounts.find(candidate => candidate.positions?.some(position => warning.key === `position:${position.key}:amount` || warning.key === `position:${position.key}:classification` || warning.key === `position:${position.key}:instrument`))
  const position = positionAccount?.positions?.find(candidate => warning.key === `position:${candidate.key}:amount` || warning.key === `position:${candidate.key}:classification` || warning.key === `position:${candidate.key}:instrument`)
  const account = positionAccount ?? draft.accounts.find(candidate => warning.key === `account:${candidate.key}:amount` || warning.key === `account:${candidate.key}:unit`)
  if (warning.kind === 'instrument' && position !== undefined && positionAccount !== undefined) {
    return <div className={css.warningEditor}><div><b>{position.name}</b><span>用于固定行情估值，不从当前价格反推股数。</span></div><PositionFields p={p} draft={draft} account={positionAccount} position={position} busy={busy} run={run} /><button type="button" disabled={busy} onClick={() => {
      const key = position.instrumentKey ?? position.code
      if (key === undefined || key.trim() === '' || position.quantity === undefined || position.quantity < 0) {
        run(async () => { throw new Error('请先填写有效的证券代码和非负数量') })
        return
      }
      run(() => outcome(p.resolveDraft(draft.id, [warning.key])))
    }}>确认代码与数量</button></div>
  }
  if (warning.kind === 'amount' && position !== undefined && positionAccount !== undefined) {
    return <div className={css.warningEditor}><div><b>{position.name}</b><span>截图未提供可用金额；补录原币金额，或将其留在建议忽略中。</span></div><DraftAmountInput value={position.value} disabled={busy} ariaLabel={`${position.name}的原币金额`} onCommit={value => {
      run(() => outcome(p.updateDraftPosition(draft.id, positionAccount.key, position.key, { value }))
        .then(() => outcome(p.resolveDraft(draft.id, [warning.key]))))
    }} /><PositionFields p={p} draft={draft} account={positionAccount} position={position} busy={busy} run={run} /></div>
  }
  if (warning.kind === 'classification' && position !== undefined && positionAccount !== undefined) {
    const proposed = label(p, `class.${position.assetClass ?? 'unknown'}`)
    const confidence = position.classificationConfidence === 'high' ? '高可信' : position.classificationConfidence === 'medium' ? '中可信' : position.classificationConfidence === 'low' ? '低可信' : undefined
    const reason = position.classificationReason ?? (position.assetClass === undefined ? '证据不足，请人工选择' : '模型推断，需确认')
    return <div className={css.warningEditor}>
      <div><b>{position.name}</b><span>建议：{proposed}{confidence === undefined ? '' : ` · ${confidence}`} · {reason}</span>{position.riskRating !== undefined && <span>风险评级：{position.riskRating.toUpperCase()}（{position.riskBasis === 'official' ? '官方' : position.riskBasis === 'estimated' ? '估算' : '未确认'}）</span>}{position.classificationSource?.url !== undefined ? <a className={css.evidence} href={position.classificationSource.url} target="_blank" rel="noreferrer">查看来源 ↗</a> : position.classificationSource?.title !== undefined ? <span className={css.evidence}>{position.classificationSource.title}</span> : null}</div>
      <label>资产类别<AssetSelect ariaLabel={`${position.name}的资产类别`} value={position.assetClass ?? 'unknown'} options={assetClassOptions(p)} disabled={busy} onChange={value => {
        const assetClass = value as AssetPositionDraft['assetClass']
        run(() => outcome(p.updateDraftPosition(draft.id, positionAccount.key, position.key, { assetClass, needsReview: false }))
          .then(() => outcome(p.resolveDraft(draft.id, [warning.key]))))
      }} /></label>
    </div>
  }
  if (account === undefined) return null
  if (warning.kind === 'unit') {
    return <div className={css.warningEditor}><div><b>{account.name}</b><span>当前估值币种：{account.valuationCurrency} · 决定能否计入人民币合计</span></div><label>估值币种<AssetSelect ariaLabel={`${account.name}的估值币种`} value={account.valuationCurrency} options={[{ value: 'UNKNOWN', label: '未确定' }, ...currencyOptions]} disabled={busy} onChange={value => {
      run(() => outcome(p.updateDraftAccount(draft.id, account.key, { valuationCurrency: value, unitUnknown: false })).then(() => outcome(p.resolveDraft(draft.id, [warning.key]))))
    }} /></label></div>
  }
  return <div className={css.warningEditor}><div><b>{account.name}</b><span>识别金额：{money(account.totalValue, account.valuationCurrency)}</span></div><DraftAmountInput value={account.totalValue} disabled={busy} ariaLabel={`${account.name}的金额`} onCommit={value => {
    run(() => outcome(p.updateDraftAccount(draft.id, account.key, { totalValue: value, needsReview: false }))
      .then(() => outcome(p.resolveDraft(draft.id, [warning.key]))))
  }} /></div>
}

function WarningGroup({ p, id, title, draft, warnings, busy, run }: { p: AssetPanelProps; id: string; title: string; draft: AssetImportDraft; warnings: readonly AssetDraftWarning[]; busy: boolean; run: DraftTaskRunner }): ReactNode {
  const [open, setOpen] = useState(warnings.some(warning => !warning.resolved))
  const remaining = warnings.filter(warning => !warning.resolved).length
  const completed = warnings.filter(warning => warning.resolved)
  useEffect(() => { if (remaining === 0) setOpen(false) }, [remaining])
  if (warnings.length === 0) return null
  return <section className={css.warningGroup} id={id}>
    <button type="button" className={css.warningGroupHead} aria-expanded={open} onClick={() => { setOpen(value => !value) }}><b>{title}</b><span className={remaining > 0 ? css.warningText : css.successText}>{remaining > 0 ? `${remaining} 项需确认` : `${warnings.length} 项已核对`}</span><span>{open ? '收起' : '展开'}</span></button>
    {open && <div className={css.warningEditors}>{warnings.filter(warning => !warning.resolved).map(warning => <WarningEditor key={warning.key} p={p} draft={draft} warning={warning} busy={busy} run={run} />)}</div>}
    {completed.length > 0 && <details className={css.resolvedGroup}><summary>{completed.length} 项已确认</summary><div className={css.warningEditors}>{completed.map(warning => <div className={css.warningEditor} key={warning.key}><div><b>{warning.label}</b></div><span className={css.resolved}><IconCheck />已确认</span></div>)}</div></details>}
  </section>
}

function PositionFields({ p, draft, account, position, busy, run }: { p: AssetPanelProps; draft: AssetImportDraft; account: AssetImportDraft['accounts'][number]; position: AssetPositionDraft; busy: boolean; run: DraftTaskRunner }): ReactNode {
  const update = (patch: Parameters<AssetPanelProps['updateDraftPosition']>[3]): void => {
    run(() => outcome(p.updateDraftPosition(draft.id, account.key, position.key, patch)))
  }
  return <details className={css.instrumentFields} key={`${position.instrumentKey ?? position.code ?? ''}:${position.quantity ?? ''}:${position.valuationMode ?? ''}`}><summary>证券与行情信息</summary><div className={css.editRow}>
    <label>估值方式<AssetSelect ariaLabel={`${position.name}的估值方式`} value={position.valuationMode ?? 'balance'} options={[{ value: 'balance', label: '按截图金额' }, { value: 'market', label: '按行情 × 数量' }]} disabled={busy} onChange={value => { update({ valuationMode: value as 'balance' | 'market' }) }} /></label>
    <label>证券代码<input type="text" defaultValue={position.instrumentKey ?? position.code ?? ''} placeholder="如 0700.HK" disabled={busy} onBlur={event => { const value = event.target.value.trim(); if (value !== (position.instrumentKey ?? position.code ?? '')) update({ instrumentKey: value === '' ? undefined : value }) }} /></label>
    <label>交易所<input type="text" defaultValue={position.exchange ?? ''} placeholder="如 HKEX / NASDAQ" disabled={busy} onBlur={event => { const value = event.target.value.trim(); if (value !== (position.exchange ?? '')) update({ exchange: value === '' ? undefined : value }) }} /></label>
    <label>原币金额<DraftAmountInput value={position.value} disabled={busy} ariaLabel={`${position.name}的原币金额`} onCommit={value => {
      run(() => outcome(p.updateDraftPosition(draft.id, account.key, position.key, { value }))
        .then(() => outcome(p.resolveDraft(draft.id, [`position:${position.key}:amount`]))))
    }} /></label>
    <label>数量<input type="number" min="0" step="any" defaultValue={position.quantity ?? ''} placeholder="待确认" disabled={busy} onBlur={event => { const value = event.target.value === '' ? undefined : Number(event.target.value); if (value !== position.quantity) update({ quantity: value }) }} /></label>
    <label>交易币种<AssetSelect ariaLabel={`${position.name}的交易币种`} value={position.currency ?? account.valuationCurrency} options={currencyOptions} disabled={busy} onChange={value => { update({ currency: value }) }} /></label>
    <span className={css.fieldNote}>只有代码与数量确认后，更新估值才会查询；不使用当前价格反推股数。</span>
  </div></details>
}

function AccountClassEditor({ p, draft, account, busy, run }: { p: AssetPanelProps; draft: AssetImportDraft; account: AssetImportDraft['accounts'][number]; busy: boolean; run: DraftTaskRunner }): ReactNode {
  if (account.includedInTotal === false && account.entryKind !== 'summary') return <div className={css.classificationNote}>该项目前建议忽略，不计入资产；可在上方恢复纳入。</div>
  if (account.entryKind === 'summary') return <div className={css.classificationNote}>汇总项只用于对账，不计入资产总额。</div>
  if (assetIncludedPositions(account).length > 0) return null
  return <label className={css.accountClass}>{p.t('dimension.class')}<AssetSelect ariaLabel={`${account.name}的资产类别`} value={account.assetClass ?? 'unknown'} options={assetClassOptions(p)} disabled={busy} onChange={value => {
    const assetClass = value as AssetImportDraft['accounts'][number]['assetClass']
    run(() => outcome(p.updateDraftAccount(draft.id, account.key, { assetClass })))
  }} />{account.currencyExposure !== undefined && account.currencyExposure !== account.valuationCurrency ? <span>币种敞口：{account.currencyExposure}</span> : null}</label>
}

function InstitutionReview({ p, draft, suggestions, busy, run }: { p: AssetPanelProps; draft: AssetImportDraft; suggestions: readonly string[]; busy: boolean; run: DraftTaskRunner }): ReactNode {
  const [dismissed, setDismissed] = useState(false)
  const [accountKeys] = useState(() => draft.accounts.filter(account => account.entryKind !== 'summary' && account.includedInTotal !== false && (account.institution ?? '').trim() === '').map(account => account.key))
  const accounts = accountKeys.flatMap(key => { const account = draft.accounts.find(candidate => candidate.key === key); return account === undefined ? [] : [account] })
  const remaining = draft.accounts.filter(account => account.entryKind !== 'summary' && account.includedInTotal !== false && (account.institution ?? '').trim() === '').length
  if (dismissed || accounts.length === 0) return null
  return <section className={`${css.section} ${css.institutionReview}`}><div className={css.sectionTitle}>{remaining === 0 ? '机构已补充' : '持有机构待补充'}<span>{remaining === 0 ? '已保存到草稿' : '可后补，不影响入账'}</span></div><div className={css.reviewHint}>选择候选立即保存，也可搜索并选择其他机构。请填写实际持有银行、券商或平台，不从产品名称猜测。</div><div className={css.institutionReviewList}>{accounts.map(account => <div className={css.institutionReviewRow} key={account.key}><div className={css.institutionAccountName} title={account.name}>{account.name}</div><InstitutionCombobox value={account.institution ?? ''} suggestions={suggestions} disabled={busy} onChange={institution => { run(() => outcome(p.updateDraftAccount(draft.id, account.key, { institution }))) }} /></div>)}</div><button type="button" className={css.secondary} disabled={busy} onClick={() => { setDismissed(true) }}>暂不确定，保留待确认</button></section>
}

export function DraftView({ p, draftId }: { p: AssetPanelProps; draftId: string }): ReactNode {
  const rev = p.useStore(state => state.rev)
  const loaded = useLoad(() => outcome(p.getDraft(draftId)), [rev, draftId])
  const history = useLoad(() => value(p.listSnapshots(undefined, 1)), [rev])
  const currentAssets = useLoad(() => value(p.dashboard()), [rev])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>()
  const [fxPreview, setFxPreview] = useState<readonly AssetDraftFxConversion[] | undefined>()
  const [appliedConversions, setAppliedConversions] = useState<readonly AssetDraftFxConversion[]>([])
  const [fxBaseAt, setFxBaseAt] = useState<string | undefined>()
  const [fxStale, setFxStale] = useState(false)
  const [saveConfirm, setSaveConfirm] = useState(false)
  const draft = loaded.data?.draft, warnings = loaded.data?.warnings ?? []
  const unresolved = warnings.filter(warning => !warning.resolved)
  const run: DraftTaskRunner = (task, refresh = true) => {
    setBusy(true); setError(undefined)
    task().then(() => { if (refresh) p.actions.refresh() }, failure => { setError(failure instanceof Error ? failure.message : String(failure)) }).finally(() => { setBusy(false) })
  }
  const previewFx = (): void => {
    setFxPreview(undefined)
    run(async () => {
      const result = await outcome(p.previewDraftFx(draftId))
      setFxPreview(result.conversions)
      setFxBaseAt(result.draft.updatedAt)
      setFxStale(false)
    })
  }
  const applyFx = (): void => {
    run(async () => {
      const result = await outcome(p.applyDraftFx(draftId))
      setAppliedConversions(result.conversions)
      setFxBaseAt(result.draft.updatedAt)
      setFxPreview(undefined)
      setFxStale(false)
    })
  }
  useEffect(() => { setFxPreview(undefined); setAppliedConversions([]); setFxBaseAt(undefined); setFxStale(false) }, [draftId])
  useEffect(() => {
    if (fxBaseAt === undefined || draft?.updatedAt === fxBaseAt) { setFxStale(false); return }
    setFxStale(true)
    setFxPreview(undefined)
  }, [draft?.updatedAt, fxBaseAt])
  const draftSummary = assetDraftSummary(draft?.accounts ?? [])
  const draftShares = new Map(draftSummary.shares.map(account => [account.key, account.percent]))
  const sourceCount = uniqueSources(draft?.accounts.flatMap(account => account.sourceAttachments ?? []) ?? []).length
  const save = (): void => {
    run(async () => {
      if (unresolved.length > 0) await outcome(p.resolveDraft(draft!.id, unresolved.map(warning => warning.key)))
      const { snapshot } = await outcome(p.confirmDraft(draft!.id))
      updateCards(ASSET_KIND, { view: 'draft', draftId: draft!.id }, { status: '已入账', awaiting: false, door: '查看快照 →' })
      notifyWritten({ kind: ASSET_KIND, params: { view: 'snapshot', snapshotId: snapshot.id } })
      p.actions.land({ view: 'snapshot', snapshotId: snapshot.id })
    }, false)
  }
  return <>
    <PanelHeader title={p.t('draft.title')} meta={p.t('draft.subtitle')} onBack={() => { p.actions.back() }} backLabel={p.t('action.back')} moreLabel={p.t('action.more')} />
    <div className={css.body}><StateLine loaded={loaded} p={p} />{error !== undefined && <div className={css.error}>{error}</div>}{draft !== undefined && <>
      <div className={css.reviewSummary}><div><b>{shortDate(draft.asOf)}</b><span>{sourceCount} 张来源截图</span></div><button type="button" className={css.pendingBadge} disabled={unresolved.length === 0} onClick={() => {
        const first = unresolved[0]
        if (first !== undefined) document.getElementById(`warning-${first.kind}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      }}>{unresolved.length === 0 ? '全部已确认' : `${unresolved.length} 项需确认`}</button></div>
      <DraftTotalCard draft={draft} preview={fxPreview} appliedConversions={appliedConversions} stale={fxStale} busy={busy} onPreview={previewFx} onApply={applyFx} />
      <div className={css.sectionTitle}><h2>需要处理</h2><span>先核对金额，再处理估值和分类</span></div>
      <WarningGroup p={p} id="warning-amount" title="需要确认 · 金额与币种" draft={draft} warnings={warnings.filter(warning => warning.kind === 'amount' || warning.kind === 'unit')} busy={busy} run={run} />
      <WarningGroup p={p} id="warning-instrument" title="需要确认 · 证券代码与数量" draft={draft} warnings={warnings.filter(warning => warning.kind === 'instrument')} busy={busy} run={run} />
      <WarningGroup p={p} id="warning-classification" title="需要确认 · 资产分类" draft={draft} warnings={warnings.filter(warning => warning.kind === 'classification')} busy={busy} run={run} />
      <DraftIgnored p={p} draft={draft} busy={busy} run={run} />
      <InstitutionReview p={p} draft={draft} suggestions={institutionSuggestions(currentAssets.data?.accounts ?? [])} busy={busy} run={run} />
      <div className={css.sectionTitle}><h2>辅助信息</h2><span>默认折叠，不影响主流程</span></div>
      <details className={css.supportDetails}><summary>盘点与机构占比<span>占已折算合计</span></summary><DraftInventory accounts={draft.accounts} sourceCount={sourceCount} pendingCount={unresolved.length} /><DraftAccountShares accounts={draft.accounts} /></details>
      <SourceGallery p={p} refs={draft.accounts.flatMap(account => account.sourceAttachments ?? [])} collapsible />
      <details className={css.accountDetails}><summary>查看全部账户与持仓（{draft.accounts.length}）</summary>{draft.accounts.map(account => <section className={css.section} key={account.key}>
        <div className={css.sectionTitle}>{account.name}{entryBadge(account)}<span>{account.accountId === undefined ? '新建 / 待选择' : '更新已有账户'}</span></div>
        <div className={css.editRow}>
          <label>这次截图属于<AssetSelect ariaLabel={`${account.name}的账户归属`} value={account.accountId ?? ''} disabled={busy} onChange={value => {
            const accountId = value || undefined
            run(() => outcome(p.updateDraftAccount(draft.id, account.key, { accountId })))
          }} options={[{ value: '', label: '新建账户 / 待确认' }, ...(currentAssets.data?.accounts ?? []).filter(candidate => account.portfolioId === undefined || candidate.account.portfolioId === account.portfolioId).map(candidate => ({ value: candidate.account.id, label: `更新「${candidate.latest.name}」 · ${candidate.latest.institution ?? candidate.account.institution ?? '机构待确认'} · ${candidate.latest.valuationCurrency}` }))]} /></label>
          <label>账户总额{draftShares.get(account.key) === undefined ? '' : ` · ${percent(draftShares.get(account.key)!)}`}<DraftAmountInput value={account.totalValue} disabled={busy} ariaLabel={`${account.name}的账户总额`} onCommit={value => {
            run(() => outcome(p.updateDraftAccount(draft.id, account.key, { totalValue: value, needsReview: false }))
              .then(() => outcome(p.resolveDraft(draft.id, [`account:${account.key}:amount`]))))
          }} /></label>
          <label>估值币种<AssetSelect ariaLabel={`${account.name}的估值币种`} value={account.valuationCurrency} options={currencyOptions} disabled={busy} onChange={value => {
            run(() => outcome(p.updateDraftAccount(draft.id, account.key, { valuationCurrency: value, unitUnknown: false }))
              .then(() => outcome(p.resolveDraft(draft.id, [`account:${account.key}:unit`]))))
          }} /></label>
          <label>持有机构<InstitutionCombobox value={account.institution ?? ''} suggestions={institutionSuggestions(currentAssets.data?.accounts ?? [], account.institution)} disabled={busy} onChange={institution => {
            if (institution === (account.institution ?? '')) return
            run(() => outcome(p.updateDraftAccount(draft.id, account.key, { institution })))
          }} /></label>
        </div>
        <AccountClassEditor p={p} draft={draft} account={account} busy={busy} run={run} />
        {(account.positions ?? []).map(position => <div key={position.key}><div className={css.position}>
          <div><b>{position.name}{entryBadge(position)}</b><span>{[position.code, position.currencyExposure ?? position.currency, position.includedInTotal === false ? '建议忽略' : position.assetClass === undefined ? undefined : label(p, `class.${position.assetClass}`), position.liquidity === undefined ? undefined : label(p, `liquidity.${position.liquidity}`)].filter(Boolean).join(' · ')}</span></div>
          <strong>{positionMoney(position, account.valuationCurrency)}</strong>
        </div><PositionFields p={p} draft={draft} account={account} position={position} busy={busy} run={run} /></div>)}
      </section>)}</details>
      {history.data !== undefined && history.data.snapshots.length === 0
        ? <div className={css.notice}><span>首次盘点只记录当前资产，不计算区间收益。</span></div>
        : <details className={css.cashflow}><summary>补充本次资金进出（可选，用于收益校正）</summary><section className={css.section}><div className={css.sectionTitle}>{p.t('draft.cashflow')}</div><div className={css.chips}>{(['none', 'net', 'unknown'] as const).map(kind => <button type="button" key={kind} className={draft.cashflow.kind === kind ? css.chipActive : css.chip} onClick={() => { run(() => outcome(p.updateDraftCashflow(draft.id, { ...draft.cashflow, kind }))) }}>{p.t(`draft.${kind}`)}</button>)}</div>{draft.cashflow.kind === 'net' && <label className={css.netInput}>外部净投入<input type="number" defaultValue={draft.cashflow.amount} onBlur={event => { run(() => outcome(p.updateDraftCashflow(draft.id, { ...draft.cashflow, amount: Number(event.target.value) }))) }} /></label>}</section></details>}
      <div className={css.saveBar}><div><strong>{money(draftSummary.totalValue)}</strong><span>{unresolved.length} 项待确认{draftSummary.unconvertedAccounts > 0 ? ' · 未折算项不包含' : ''}</span></div><div className={css.actions}><button type="button" disabled={busy} onClick={() => { run(() => outcome(p.discardDraft(draft.id)).then(() => { p.actions.home() }), false) }}>{p.t('action.discard')}</button><button type="button" className={css.primary} disabled={busy} onClick={() => { setSaveConfirm(true) }}>{draftSummary.unconvertedAccounts > 0 ? '按当前结果保存（不含未折算项）' : unresolved.length > 0 ? '按当前结果接受并保存' : `确认并保存 ${money(draftSummary.totalValue)}`}</button></div></div>
      {saveConfirm && <ConfirmDialog title="按当前结果生成快照？" lines={[
        unresolved.length > 0 ? `${unresolved.length} 个待确认项将按当前值接受。` : '所有待确认项已处理。',
        draftSummary.unconvertedAccounts > 0 ? `${draftSummary.unconvertedAccounts} 个账户未折算，不会纳入本次人民币合计。` : '外币按当前折算值纳入。',
        draftSummary.ignoredAccountCount + draftSummary.ignoredPositionCount > 0 ? `${draftSummary.ignoredAccountCount + draftSummary.ignoredPositionCount} 个建议忽略项不会进入资产。` : '没有建议忽略项。',
      ]} keep="原始截图、识别结果和建议忽略项都会保留。" confirmLabel="确认保存" cancelLabel="返回检查" busy={busy} error={error} onConfirm={() => { setSaveConfirm(false); save() }} onCancel={() => { setSaveConfirm(false) }} />}
    </>}
    </div>
  </>
}

function SnapshotView({ p, snapshotId }: { p: AssetPanelProps; snapshotId: string }): ReactNode {
  const rev = p.useStore(state => state.rev)
  const loaded = useLoad(() => outcome(p.getSnapshot(snapshotId)), [rev, snapshotId])
  const snapshot = loaded.data?.snapshot
  return <><PanelHeader title={p.t('snapshot.title')} meta={shortDate(snapshot?.asOf)} onBack={p.actions.back} backLabel={p.t('action.back')} moreLabel={p.t('action.more')} /><div className={css.body}><StateLine loaded={loaded} p={p} />{snapshot !== undefined && <><div className={snapshot.undoneAt === undefined ? css.success : css.warning}>{snapshot.undoneAt === undefined ? '原始上传快照 · 来源与修订均已保留' : '旧版本已撤销 · 历史仍保留'}</div><SourceGallery p={p} refs={snapshot.sourceAttachments} collapsible />{snapshot.accounts.map(account => <section className={css.section} key={account.accountId}><div className={css.sectionTitle}>{account.name}{entryBadge(account)}<span>{account.valuationCurrency}</span></div><div className={css.totalSmall}>{money(account.totalValue, account.valuationCurrency)}</div>{(account.positions ?? []).map(position => <div className={css.position} key={position.key}><div><b>{position.name}{entryBadge(position)}</b><span>{[position.currencyExposure ?? position.currency, position.assetClass === undefined ? undefined : label(p, `class.${position.assetClass}`)].filter(Boolean).join(' · ')}</span></div><strong>{positionMoney(position, account.valuationCurrency)}</strong></div>)}</section>)}<div className={css.notice}><span>这是上传时的证据，不会随日常编辑改写。当前资产以最新账本和用户修改为准；资金口径：{snapshot.cashflow.kind === 'net' ? `净投入 ${money(snapshot.cashflow.amount)}` : snapshot.cashflow.kind === 'none' ? '无资金进出' : '暂不确定'}。</span></div></>}</div></>
}

function PlanList({ p, portfolioId, dashboard }: { p: AssetPanelProps; portfolioId: string; dashboard: AssetDashboard | undefined }): ReactNode {
  const rev = p.useStore(state => state.rev)
  const loaded = useLoad(() => value(p.listPlans(portfolioId)), [rev, portfolioId])
  const performance = useLoad(() => value(p.performance(portfolioId)), [rev, portfolioId])
  const [error, setError] = useState<string | undefined>()
  const primaryPlan = (loaded.data?.plans ?? []).find(plan => plan.status === 'adopted')
  const hasGoal = primaryPlan !== undefined || dashboard?.profile !== undefined
  const discuss = (topic: AssetDiscussionTopic): void => {
    setError(undefined)
    if (!p.primeConversation(assetDiscussionPrompt(portfolioId, topic))) setError('当前会话输入框不可用，请回到资产管理会话后重试。')
  }
  return <>
    <GoalHint active={hasGoal} />
    {dashboard !== undefined && <GoalOutcome plan={primaryPlan} dashboard={dashboard} onDiscuss={() => { discuss({ kind: 'goal' }) }} />}
    {performance.data !== undefined && <PlanPerformance p={p} plan={primaryPlan} dashboard={dashboard} performance={performance.data} onDiscuss={discuss} />}
    <StateLine loaded={performance} p={p} />
    <StateLine loaded={loaded} p={p} />{error !== undefined && <div className={css.error}>{error}</div>}
    {dashboard !== undefined && <GoalAllocation p={p} plan={primaryPlan} dashboard={dashboard} onDiscuss={() => { discuss({ kind: 'allocation' }) }} />}
  </>
}

function PortfolioView({ p, portfolioId }: { p: AssetPanelProps; portfolioId: string }): ReactNode {
  const rev = p.useStore(state => state.rev)
  const dashboard = useLoad(() => value(p.dashboard(portfolioId)), [rev, portfolioId])
  const portfolios = useLoad(() => value(p.listPortfolios()), [portfolioId])
  const name = portfolios.data?.portfolios.find(portfolio => portfolio.id === portfolioId)?.name ?? p.t('profile.title')
  return <>
    <PanelHeader title={p.t('overview.portfolios')} meta={`${name} · 当前目标与实际差距`} moreLabel={p.t('action.more')} />
    <MainNavigation p={p} active="plans" portfolioId={portfolioId} />
    <div className={css.body}><StateLine loaded={dashboard} p={p} /><PlanList p={p} portfolioId={portfolioId} dashboard={dashboard.data} /></div>
  </>
}

export function AssetPanel(props: AssetPanelProps): ReactNode {
  const route = props.useStore(state => state.stack[state.stack.length - 1]!)
  const reviewing = route.view === 'draft' || route.view === 'account'
  useEffect(() => reviewing ? holdInteraction() : undefined, [reviewing])
  const navigation = (props as { useTabInfo?: () => { tab?: { navigation?: { params?: unknown; revision?: number } } } }).useTabInfo?.().tab?.navigation
  const navRevision = navigation?.revision ?? 0
  const navParams = navigation?.params as AssetNavParams | undefined
  const appliedNav = useRef(0)
  useEffect(() => {
    if (navRevision === 0 || appliedNav.current === navRevision) return
    appliedNav.current = navRevision
    if (typeof navParams?.view === 'string') props.actions.land(navParams)
  }, [navRevision, navParams, props.actions])
  useEffect(() => subscribeWrites(ASSET_KIND, () => { props.actions.refresh() }), [props.actions])
  useEffect(() => {
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') props.actions.refresh() }, 30_000)
    return () => { window.clearInterval(timer) }
  }, [props.actions])
  return <PanelRoot className={css.root} {...interactionHandlers}>
    <SessionActivity p={props} />
    {route.view === 'overview' ? <Home p={props} initialTab={route.tab} initialDimension={route.dimension} initialGroup={route.group} /> : route.view === 'draft' ? <DraftView p={props} draftId={route.draftId} /> : route.view === 'snapshot' ? <SnapshotView p={props} snapshotId={route.snapshotId} /> : route.view === 'account' ? <AccountEditor p={props} accountId={route.accountId} /> : route.view === 'operation' ? <OperationDetail p={props} operationId={route.operationId} /> : <PortfolioView p={props} portfolioId={route.portfolioId} />}
  </PanelRoot>
}
