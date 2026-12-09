import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { AssetService } from './service.ts'
import type { AssetImageRefCache } from './image-refs.ts'
import { assetDraftWarnings } from './analysis.ts'
import { isReconciliationAccount, isReconciliationPosition } from './draft-entries.ts'
import { assetDestinationLine } from './nav-line.ts'
import type { AssetCashflow, AssetClass, AssetDashboard, AssetDraftInput, AssetImportDraft, AssetOutcome, AssetPlan, AssetPositionDraft, AssetReturnAssumption, AssetSnapshot, AssetValuationDashboard, Liquidity } from './types.ts'

export const ASSET_TOOL_NAMES = ['asset_read', 'asset_import', 'asset_profile'] as const

type Exec = { agent?: { session?: { id?: unknown } } }
function sessionIdOf(exec?: Exec): string | undefined {
  const id = exec?.agent?.session?.id
  return id === undefined ? undefined : String(id)
}
function unwrap<T>(outcome: AssetOutcome<T>): T {
  if (!outcome.ok) throw new Error(`${outcome.error}: ${outcome.message}`)
  return outcome.value
}
function textOutput() {
  return {
    schema: { type: 'json' as const },
    render: (_args: unknown, value: unknown) => [{ type: 'text' as const, text: String(value) }],
  }
}
function text(value: unknown): string | undefined { return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined }
function numeric(value: unknown): number | undefined { return typeof value === 'number' && Number.isFinite(value) ? value : undefined }
function assetClass(value: unknown): AssetClass | undefined {
  return ['cash', 'fixed-income', 'equity', 'mixed', 'other', 'unknown'].includes(String(value)) ? value as AssetClass : undefined
}
function liquidity(value: unknown): Liquidity | undefined {
  return ['immediate', 'short', 'restricted', 'long', 'unknown'].includes(String(value)) ? value as Liquidity : undefined
}
function classificationOf(item: Record<string, unknown>) {
  const confidence = ['high', 'medium', 'low'].includes(String(item.classificationConfidence)) ? item.classificationConfidence as 'high' | 'medium' | 'low' : undefined
  const reason = text(item.classificationReason)
  const sourceTitle = typeof item.classificationSource === 'object' && item.classificationSource !== null ? text((item.classificationSource as Record<string, unknown>).title) : undefined
  const sourceUrl = typeof item.classificationSource === 'object' && item.classificationSource !== null ? text((item.classificationSource as Record<string, unknown>).url) : undefined
  const sourceAsOf = typeof item.classificationSource === 'object' && item.classificationSource !== null ? text((item.classificationSource as Record<string, unknown>).asOf) : undefined
  const riskRating = ['R1', 'R2', 'R3', 'R4', 'R5', 'unknown'].includes(String(item.riskRating)) ? item.riskRating as 'R1' | 'R2' | 'R3' | 'R4' | 'R5' | 'unknown' : undefined
  const riskBasis = ['official', 'estimated', 'unknown'].includes(String(item.riskBasis)) ? item.riskBasis as 'official' | 'estimated' | 'unknown' : undefined
  return {
    ...(confidence === undefined ? {} : { classificationConfidence: confidence }),
    ...(reason === undefined ? {} : { classificationReason: reason }),
    ...(sourceTitle === undefined ? {} : { classificationSource: { title: sourceTitle, ...(sourceUrl === undefined ? {} : { url: sourceUrl }), ...(sourceAsOf === undefined ? {} : { asOf: sourceAsOf }) } }),
    ...(riskRating === undefined ? {} : { riskRating }),
    ...(riskBasis === undefined ? {} : { riskBasis }),
  }
}
function requirePreselectedClass(item: Record<string, unknown>, path: string): void {
  const selected = assetClass(item.assetClass)
  if ((text(item.classificationReason) !== undefined || item.classificationConfidence !== undefined) && selected === undefined) {
    throw new Error(`${path}.assetClass is required when supplying classification evidence: preselect cash, fixed-income, equity, mixed or other; use unknown only when genuinely unclassifiable`)
  }
  if (selected === 'unknown' && (item.classificationConfidence === 'high' || item.classificationConfidence === 'medium')) {
    throw new Error(`${path}.assetClass must be concrete when classificationConfidence is high or medium`)
  }
}
function positionsOf(value: unknown, attachments: Awaited<ReturnType<AssetImageRefCache['resolve']>>): AssetPositionDraft[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value)) throw new Error('positions must be an array')
  return value.map((raw, index) => {
    if (typeof raw !== 'object' || raw === null) throw new Error(`positions[${index}] must be an object`)
    const item = raw as Record<string, unknown>
    const name = text(item.name)
    if (name === undefined) throw new Error(`positions[${index}].name is required`)
    requirePreselectedClass(item, `positions[${index}]`)
    const indexes = Array.isArray(item.attachmentIndexes) ? item.attachmentIndexes.filter(index => typeof index === 'number') : []
    const sourceAttachments = indexes.map(index => attachments[index]).filter(ref => ref !== undefined)
    const valuationMode = item.valuationMode
    if (valuationMode !== undefined && valuationMode !== 'market' && valuationMode !== 'balance') throw new Error(`positions[${index}].valuationMode must be market or balance`)
    return {
      key: text(item.key) ?? '',
      name,
      ...(item.entryKind === 'summary' ? { entryKind: 'summary' as const } : {}),
      ...(text(item.code) === undefined ? {} : { code: text(item.code) }),
      ...(text(item.instrumentKey) === undefined ? {} : { instrumentKey: text(item.instrumentKey) }),
      ...(text(item.exchange) === undefined ? {} : { exchange: text(item.exchange) }),
      ...(numeric(item.quantity) === undefined ? {} : { quantity: numeric(item.quantity) }),
      ...(valuationMode === undefined ? {} : { valuationMode }),
      ...(numeric(item.value) === undefined ? {} : { value: numeric(item.value) }),
      ...(numeric(item.valueInBase) === undefined ? {} : { valueInBase: numeric(item.valueInBase) }),
      ...(text(item.currency) === undefined ? {} : { currency: text(item.currency)!.toUpperCase() }),
      ...(text(item.currencyExposure) === undefined ? {} : { currencyExposure: text(item.currencyExposure)!.toUpperCase() }),
      ...(assetClass(item.assetClass) === undefined ? {} : { assetClass: assetClass(item.assetClass) }),
      ...(text(item.market) === undefined ? {} : { market: text(item.market) }),
      ...(liquidity(item.liquidity) === undefined ? {} : { liquidity: liquidity(item.liquidity) }),
      ...classificationOf(item),
      needsReview: item.needsReview === true,
      ...(sourceAttachments.length === 0 ? {} : { sourceAttachments }),
    }
  })
}
function accountsOf(value: unknown, attachments: Awaited<ReturnType<AssetImageRefCache['resolve']>>): AssetDraftInput['accounts'] {
  if (!Array.isArray(value) || value.length === 0) throw new Error('asset_import requires at least one account')
  const accounts = value.map((raw, index) => {
    if (typeof raw !== 'object' || raw === null) throw new Error(`accounts[${index}] must be an object`)
    const item = raw as Record<string, unknown>
    const name = text(item.name)
    const totalValue = numeric(item.totalValue)
    const valuationCurrency = text(item.valuationCurrency)?.toUpperCase() ?? 'CNY'
    if (name === undefined || (totalValue !== undefined && totalValue < 0)) throw new Error(`accounts[${index}] needs name and an optional non-negative numeric totalValue (base units, never 万)`)
    requirePreselectedClass(item, `accounts[${index}]`)
    const indexes = Array.isArray(item.attachmentIndexes) ? item.attachmentIndexes.filter(index => typeof index === 'number') : []
    const sourceAttachments = indexes.map(index => attachments[index]).filter(ref => ref !== undefined)
    const positions = positionsOf(item.positions, attachments)
    return {
      ...(text(item.key) === undefined ? {} : { key: text(item.key) }),
      ...(text(item.accountId) === undefined ? {} : { accountId: text(item.accountId) }),
      ...(text(item.portfolioId) === undefined ? {} : { portfolioId: text(item.portfolioId) }),
      ...(text(item.parentKey) === undefined ? {} : { parentKey: text(item.parentKey) }),
      entryKind: (item.entryKind === 'summary' ? 'summary' : item.entryKind === 'position' ? 'position' : 'account') as 'account' | 'position' | 'summary',
      ...(item.includedInTotal === false ? { includedInTotal: false } : {}),
      name,
      ...(text(item.accountHint) === undefined ? {} : { accountHint: text(item.accountHint) }),
      ...(text(item.institution) === undefined ? {} : { institution: text(item.institution) }),
      totalValue: totalValue ?? 0,
      valuationCurrency,
      ...(totalValue === undefined ? { amountMissing: true } : {}),
      ...(numeric(item.valueInBase) === undefined ? {} : { valueInBase: numeric(item.valueInBase) }),
      ...(numeric(item.cash) === undefined ? {} : { cash: numeric(item.cash) }),
      ...(assetClass(item.assetClass) === undefined ? {} : { assetClass: assetClass(item.assetClass) }),
      ...(text(item.currencyExposure) === undefined ? {} : { currencyExposure: text(item.currencyExposure)!.toUpperCase() }),
      ...(text(item.market) === undefined ? {} : { market: text(item.market) }),
      ...(liquidity(item.liquidity) === undefined ? {} : { liquidity: liquidity(item.liquidity) }),
      ...(positions === undefined ? {} : { positions }),
      ...(sourceAttachments.length === 0 ? {} : { sourceAttachments }),
      ...classificationOf(item),
      needsReview: item.needsReview === true || totalValue === undefined,
      unitUnknown: item.unitUnknown === true,
    }
  })
  if (attachments.length > 0 && !accounts.some(account => (account.sourceAttachments?.length ?? 0) > 0)) {
    accounts[0] = { ...accounts[0]!, sourceAttachments: [...attachments] }
  }
  return accounts
}
function cashflowOf(value: unknown): AssetCashflow | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'object' || value === null) throw new Error('cashflow must be an object')
  const flow = value as Record<string, unknown>
  const kind = flow.kind === 'none' || flow.kind === 'net' || flow.kind === 'unknown' ? flow.kind : 'unknown'
  return { kind, amount: numeric(flow.amount) ?? 0, ...(text(flow.portfolioId) === undefined ? {} : { portfolioId: text(flow.portfolioId) }) }
}
function returnAssumptionsOf(value: unknown): AssetReturnAssumption[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value)) throw new Error('returnAssumptions must be an array')
  return value.map((raw, index) => {
    if (typeof raw !== 'object' || raw === null) throw new Error(`returnAssumptions[${index}] must be an object`)
    const item = raw as Record<string, unknown>
    const key = text(item.key)
    const min = numeric(item.min)
    const max = numeric(item.max)
    const asOf = text(item.asOf)
    if (key === undefined || min === undefined || max === undefined || asOf === undefined) throw new Error(`returnAssumptions[${index}] requires key, min, max and asOf`)
    return { key, min, max, asOf, ...(text(item.source) === undefined ? {} : { source: text(item.source) }), ...(text(item.note) === undefined ? {} : { note: text(item.note) }) }
  })
}

function accountSummary<T extends { readonly sourceAttachments?: unknown }>(account: T): T {
  const { sourceAttachments: _sourceAttachments, ...summary } = account
  return summary as T
}

function dashboardSummary(dashboard: AssetDashboard): AssetDashboard {
  return { ...dashboard, accounts: dashboard.accounts.map(view => ({ ...view, latest: accountSummary(view.latest) })) }
}

function valuationSummary(valuation: AssetValuationDashboard) {
  const { accounts: _accounts, ...summary } = valuation
  return summary
}

function snapshotSummary(snapshot: AssetSnapshot) {
  return { id: snapshot.id, asOf: snapshot.asOf, createdAt: snapshot.createdAt, accountCount: snapshot.accounts.length, sourceCount: new Set(snapshot.sourceAttachments.map(ref => ref.attachmentId)).size, cashflow: snapshot.cashflow }
}

function planSummary(plan: AssetPlan) {
  const { transition: _transition, assumptions: _assumptions, risks: _risks, ...summary } = plan
  return summary
}

function draftSummary(draft: AssetImportDraft) {
  return { ...draft, accounts: draft.accounts.map(accountSummary) }
}

export function assetToolDefinitions(service: AssetService, images: AssetImageRefCache): ToolDefinition[] {
  return [
    defineTool({
      name: 'asset_read',
      description: 'Read ledger, goals, cached quote/FX evidence and recent operations without refreshing prices. summary (default) covers ordinary analysis. goals=target/performance, accounts=current details, history=dated operations, drafts=full pending drafts, full=legacy exhaustive export. Incomplete performance includes a reason. If truncated, request a smaller view; never use web_fetch with file:// URLs.',
      parameters: {
        portfolioId: { type: 'string', description: 'Optional portfolio id; omit for all assets.' },
        view: { type: 'string', description: 'summary (default), goals, accounts, history, drafts or full.' },
        snapshotLimit: { type: 'number', description: 'Batches for summary/history (default 3, full 8; max 30).' },
      },
      output: textOutput(),
      async execute(args, exec) {
        const sessionId = sessionIdOf(exec)
        const portfolioId = text(args.portfolioId)
        const view = text(args.view) ?? 'summary'
        if (!['summary', 'goals', 'accounts', 'history', 'drafts', 'full'].includes(view)) throw new Error(`unsupported asset_read view ${view}`)
        const dashboard = service.dashboard({ ...(portfolioId === undefined ? {} : { portfolioId }) })
        const valuation = service.valuation({ ...(portfolioId === undefined ? {} : { portfolioId }) })
        const limit = Math.max(1, Math.min(30, numeric(args.snapshotLimit) ?? (view === 'full' ? 8 : 3)))
        const plans = portfolioId === undefined ? [] : service.listPlans({ portfolioId }).plans
        const performance = portfolioId === undefined ? null : service.performance({ portfolioId })
        const recentSnapshots = service.listSnapshots({ ...(portfolioId === undefined ? {} : { portfolioId }), limit }).snapshots
        const recentOperations = service.listOperations({ ...(portfolioId === undefined ? {} : { portfolioId }), limit }).operations
        const openDraftsForReview = service.state.drafts.filter(draft => draft.status === 'open' && draft.sessionId === sessionId).map(draft => ({ ...draft, confirmed: false, warnings: assetDraftWarnings(draft) }))
        if (view === 'drafts') return JSON.stringify({ openDraftsForReview }, null, 2)
        if (view === 'goals') return JSON.stringify({ portfolio: { id: portfolioId, asOf: dashboard.asOf, totalValue: dashboard.totalValue, baseCurrency: dashboard.baseCurrency, allocation: dashboard.allocation, drift: dashboard.drift }, profile: dashboard.profile, performance, plans: plans.map(planSummary), recentOperations }, null, 2)
        if (view === 'accounts') return JSON.stringify({ dashboard: dashboardSummary(dashboard), valuation: valuationSummary(valuation) }, null, 2)
        if (view === 'history') return JSON.stringify({ recentSnapshots: recentSnapshots.map(snapshotSummary), recentOperations }, null, 2)
        if (view === 'full') return JSON.stringify({ dashboard, valuation, performance, recentSnapshots, recentOperations, plans, openDraftsForReview }, null, 2)
        return JSON.stringify({ dashboard: dashboardSummary(dashboard), valuation: valuationSummary(valuation), performance, recentSnapshots: recentSnapshots.map(snapshotSummary), recentOperations, plans: plans.map(planSummary), openDraftsForReview: openDraftsForReview.map(draftSummary) }, null, 2)
      },
    }),
    defineTool({
      name: 'asset_import',
      description: 'Create or revise an IMPORT DRAFT from screenshots; does not confirm it. Extract accounts and positions using the field contract below. Quote/FX refresh is host-only. The user must explicitly confirm in the sidebar before a snapshot exists.',
      parameters: {
        draftId: { type: 'string', description: 'Full existing open draft id; omit for a new import.' },
        asOf: { type: 'string', required: true, description: 'Snapshot date ISO YYYY-MM-DD, from the screenshot or user.' },
        accounts: { type: 'array', required: true, items: { type: 'object', additionalProperties: true }, description: 'Account trees: name, totalValue (base units), valuationCurrency (default CNY), optional positions. positions=leaf only; subtotals use entryKind=summary+parentKey, no inclusion flags. institution is the actual holder or omitted; accountId known, accountHint masked. Preselect concrete assetClass on any reasonable basis, even at low confidence; unknown only with no basis, not just missing holdings/allocations. Add currencyExposure/market/liquidity, classificationReason/Source/Confidence and riskRating/Basis when supported; tentative matches need needsReview. Visible native amounts require value+currency; CNY also sets equal valueInBase, never base-only. Keep native/base separate for FX. Missing/zero/<1 CNY entries are suggested ignored but restorable. Traded securities use verified instrumentKey,exchange,quantity,valuationMode=market; screenshot balances use balance, never derive quantity from price. attachmentIndexes is zero-based for LATEST images; earlier images stay linked. positions may set attachment Indexes.' },
        attachmentIds: { type: 'array', items: { type: 'string' }, description: 'Optional image ids; omit for the latest image message.' },
        cashflow: { type: 'object', additionalProperties: true, description: '{kind: none|net|unknown, amount, portfolioId?}; unknown when unstated.' },
      },
      isConcurrencySafe: () => false,
      output: textOutput(),
      async execute(args, exec) {
        const sessionId = sessionIdOf(exec)
        if (sessionId === undefined) throw new Error('asset_import needs a calling session')
        const attachmentIds = Array.isArray(args.attachmentIds) ? args.attachmentIds.filter((id): id is string => typeof id === 'string') : undefined
        const attachments = images.resolve(sessionId, attachmentIds)
        if (text(args.draftId) === undefined && attachments.length === 0) throw new Error('no screenshots found in this session — ask the user to upload the asset images first')
        const result = unwrap(await service.upsertDraft({
          ...(text(args.draftId) === undefined ? {} : { draftId: text(args.draftId) }),
          sessionId,
          asOf: text(args.asOf) ?? '',
          accounts: accountsOf(args.accounts, attachments),
          ...(cashflowOf(args.cashflow) === undefined ? {} : { cashflow: cashflowOf(args.cashflow) }),
        }))
        if (result.duplicateOf !== undefined) {
          return `这些截图已经用于资产快照 ${result.duplicateOf}，没有重复入账。\n${assetDestinationLine({ id: `asset:duplicate:${result.duplicateOf}:${Date.now()}`, params: { view: 'snapshot', snapshotId: result.duplicateOf }, label: '查看已有资产快照' })}`
        }
        const warnings = assetDraftWarnings(result.draft).filter(warning => !warning.resolved)
        const sourceCount = new Set(result.draft.accounts.flatMap(account => account.sourceAttachments ?? []).map(ref => ref.attachmentId.replace(/^sha256:/, ''))).size
        const accountCount = result.draft.accounts.filter(account => !isReconciliationAccount(account) && account.includedInTotal !== false).length
        const reconciliationCount = result.draft.accounts.filter(isReconciliationAccount).length + result.draft.accounts.reduce((sum, account) => sum + (account.positions ?? []).filter(isReconciliationPosition).length, 0)
        const ignoredCount = result.draft.accounts.reduce((sum, account) => sum + (!isReconciliationAccount(account) && account.includedInTotal === false ? 1 : 0) + (account.positions ?? []).filter(position => !isReconciliationPosition(position) && position.includedInTotal === false).length, 0)
        return `已生成资产盘点草稿 ${result.draft.id}：${accountCount} 个账户${reconciliationCount === 0 ? '' : `、${reconciliationCount} 个对账汇总`}${ignoredCount === 0 ? '' : `、${ignoredCount} 项默认不纳入`}、${sourceCount} 张来源截图，${warnings.length} 项待核对。正式资产尚未修改，请在资产管理面板核对，或使用「确认并保存」按当前结果入账。\n${assetDestinationLine({ id: `asset:draft:${result.draft.id}`, params: { view: 'draft', draftId: result.draft.id }, label: '本次资产盘点', card: { status: warnings.length === 0 ? '可以确认入账' : `${warnings.length} 项待核对，可一键保存`, awaiting: true, door: '查看并确认 →' } })}`
      },
    }),
    defineTool({
      name: 'asset_profile',
      description: 'Replace a portfolio\'s user-owned goals only after the user explicitly states or adopts them in the current turn. Include every retained target and constraint because this replaces the profile. Never infer goals or risk from screenshots or performance. Return targets and assumptions are expectations, not actual performance or promises. source=user for direct statements, acceptedProposal only for an explicitly adopted proposal.',
      parameters: {
        portfolioId: { type: 'string', required: true },
        purpose: { type: 'string', required: true, description: 'User-defined purpose, e.g. long-term growth or emergency liquidity.' },
        horizonMonths: { type: 'number' },
        targetAnnualReturn: { type: 'object', additionalProperties: true, description: 'Optional {min,max} expected annual percent, not a promise.' },
        returnAssumptions: { type: 'array', items: { type: 'object', additionalProperties: true }, description: 'Optional class assumptions [{key,min,max,asOf,source?,note?}], reviewed with the user rather than inferred from short-term performance.' },
        maxDrawdown: { type: 'number', description: 'Maximum acceptable drawdown percent.' },
        liquidityNeeds: { type: 'string' },
        baseCurrency: { type: 'string', required: true, description: 'Usually CNY.' },
        currencyNeeds: { type: 'string', description: 'Explicit future currency liabilities or needs.' },
        targets: { type: 'array', items: { type: 'object', additionalProperties: true }, description: '[{dimension:class|currency|liquidity|single,key,min,max}]. class keys: cash/fixed-income/equity/mixed/other. liquidity keys: immediate/short/restricted/long. currency keys: ISO codes such as CNY/USD. single keys: account or position name.' },
        source: { type: 'string', required: true, description: 'user or acceptedProposal.' },
      },
      isConcurrencySafe: () => false,
      output: textOutput(),
      async execute(args) {
        const source = args.source === 'acceptedProposal' ? 'acceptedProposal' : 'user'
        const targets = Array.isArray(args.targets) ? args.targets.map((raw, index) => {
          const target = raw as Record<string, unknown>
          const dimension = ['class', 'currency', 'liquidity', 'single'].includes(String(target.dimension)) ? target.dimension as 'class' | 'currency' | 'liquidity' | 'single' : undefined
          if (dimension === undefined || text(target.key) === undefined || numeric(target.min) === undefined || numeric(target.max) === undefined) throw new Error(`targets[${index}] is invalid`)
          return { dimension, key: text(target.key)!, min: numeric(target.min)!, max: numeric(target.max)! }
        }) : []
        const targetReturn = typeof args.targetAnnualReturn === 'object' && args.targetAnnualReturn !== null ? args.targetAnnualReturn as Record<string, unknown> : undefined
        const { profile } = unwrap(await service.saveProfile({
          portfolioId: text(args.portfolioId) ?? '',
          purpose: text(args.purpose) ?? '',
          ...(numeric(args.horizonMonths) === undefined ? {} : { horizonMonths: numeric(args.horizonMonths) }),
          ...(targetReturn === undefined ? {} : { targetAnnualReturn: { ...(numeric(targetReturn.min) === undefined ? {} : { min: numeric(targetReturn.min) }), ...(numeric(targetReturn.max) === undefined ? {} : { max: numeric(targetReturn.max) }) } }),
          returnAssumptions: returnAssumptionsOf(args.returnAssumptions) ?? service.state.profiles[text(args.portfolioId) ?? '']?.returnAssumptions ?? [],
          ...(numeric(args.maxDrawdown) === undefined ? {} : { maxDrawdown: numeric(args.maxDrawdown) }),
          ...(text(args.liquidityNeeds) === undefined ? {} : { liquidityNeeds: text(args.liquidityNeeds) }),
          baseCurrency: text(args.baseCurrency)?.toUpperCase() ?? 'CNY',
          ...(text(args.currencyNeeds) === undefined ? {} : { currencyNeeds: text(args.currencyNeeds) }),
          targets,
          source,
        }))
        return `已保存「${profile.purpose}」目标与约束${profile.targets.length === 0 ? '；未设置结构监控目标' : `；${profile.targets.length} 项结构目标已用于偏离监控`}。\n${assetDestinationLine({ id: `asset:profile:${profile.portfolioId}:${profile.updatedAt}`, params: { view: 'portfolio', portfolioId: profile.portfolioId }, label: '目标与资产配置' })}`
      },
    }),
  ]
}
