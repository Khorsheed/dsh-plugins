import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { assetAccountBaseValue, assetIncludedPositions } from '../analysis.ts'
import { isReconciliationAccount, isReconciliationPosition } from '../draft-entries.ts'
import { PanelHeader, PanelRoot, UnderlineTabs } from '@khorsheed/dsh-client-ui-panel-kit/src/client/index.ts'
import { holdInteraction, interactionHandlers, notifyWritten, subscribeWrites } from '@khorsheed/dsh-client-ui-agent-nav/src/client/index.ts'
import type { AssetDashboard, AssetDimension, AssetImportDraft, AssetValuationDashboard } from '../types.ts'
import type { AssetNavParams } from '../nav-line.ts'
import type { AssetPanelProps } from './contract.ts'
import { ASSET_KIND } from './definition.tsx'
import { IconEmptyAssets, IconImage, IconRefresh, IconTarget, IconTrash } from './icons.tsx'
import { label, money, outcome, positionMoney, shortDate, useLoad, value } from './format.ts'
import { SourceGallery } from './SourceGallery.tsx'
import { AssetStructure } from './AssetStructure.tsx'
import { DraftView } from './DraftReview.tsx'
import { AccountEditor } from './AccountEditor.tsx'
import { OperationDetail, OperationList } from './OperationHistory.tsx'
import { ConfirmDialog } from './ConfirmDialog.tsx'
import { AssetSelect } from './AssetSelect.tsx'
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

function entryBadge(account: { readonly entryKind?: 'account' | 'position' | 'summary' | undefined; readonly includedInTotal?: boolean | undefined }): ReactNode {
  if (isReconciliationAccount(account)) return <span className={css.summaryBadge}>仅对账</span>
  if (account.includedInTotal === false) return <span className={css.summaryBadge}>未纳入</span>
  if (account.entryKind === 'position') return <span className={css.summaryBadge}>持仓</span>
  return null
}

function entryCount(accounts: readonly AssetImportDraft['accounts'][number][]): string {
  const summaryAccounts = accounts.filter(isReconciliationAccount).length
  const excludedAccounts = accounts.filter(account => !isReconciliationAccount(account) && account.includedInTotal === false).length
  const ignoredCount = excludedAccounts + accounts.reduce((sum, account) => sum + (account.positions ?? []).filter(position => !isReconciliationPosition(position) && position.includedInTotal === false).length, 0)
  const reconciliationCount = summaryAccounts + accounts.reduce((sum, account) => sum + (account.positions ?? []).filter(isReconciliationPosition).length, 0)
  return `${accounts.length - summaryAccounts - excludedAccounts} 个账户${ignoredCount === 0 ? '' : ` · ${ignoredCount} 项未纳入`}${reconciliationCount === 0 ? '' : ` · ${reconciliationCount} 项对账`}`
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

export { DraftView }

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
