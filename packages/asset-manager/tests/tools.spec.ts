import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { AssetService } from '../src/service.ts'
import { AssetImageRefCache, asAssetAttachmentRef } from '../src/image-refs.ts'
import { assetToolDefinitions, ASSET_TOOL_NAMES } from '../src/tools.ts'
import { ASSET_PROMPT } from '../src/tool.ts'
import { ASSET_NAV_MARK } from '../src/nav-line.ts'
import type { AssetAttachmentRef } from '../src/types.ts'

const roots: string[] = []
const contexts: Context[] = []
function setup() {
  const root = mkdtempSync(join(tmpdir(), 'dsh-assets-tools-'))
  roots.push(root)
  const ctx = new Context()
  contexts.push(ctx)
  const service = new AssetService(ctx, { stateRoot: root })
  const images = new AssetImageRefCache()
  const ref = asAssetAttachmentRef({ attachmentId: 'sha256:image', mediaType: 'image/png', bytes: 100, width: 100, height: 200 })!
  images.observe('s1', { type: 'user/message', data: { content: [{ type: 'image', attachment: ref }] } })
  return { service, images, definitions: assetToolDefinitions(service, images), ref }
}
async function execute(definitions: ReturnType<typeof assetToolDefinitions>, name: string, args: Record<string, unknown>): Promise<string> {
  const definition = definitions.find(candidate => candidate.name === name)!
  return await (definition.execute as unknown as (args: Record<string, unknown>, exec: unknown) => Promise<string>)(args, { agent: { session: { id: 's1' } } })
}
afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('asset model tools', () => {
  it('registers exactly the three finance tools', () => {
    const { definitions } = setup()
    expect(definitions.map(definition => definition.name)).toEqual(ASSET_TOOL_NAMES)
  })

  it('keeps model guidance compact without dropping the import field contract', () => {
    const { definitions } = setup()
    const toolGuidance = [ASSET_PROMPT, ...definitions.flatMap(definition => {
      const parameters = definition.parameters as { properties?: Record<string, { description?: string }> }
      return [definition.description, ...Object.values(parameters.properties ?? {}).map(parameter => parameter.description ?? '')]
    })].join('\n')
    expect(toolGuidance.length).toBeLessThan(4800)
    expect(toolGuidance).toContain('file://')
    expect(toolGuidance).toContain('replaces the profile')
    const importTool = definitions.find(definition => definition.name === 'asset_import')!
    const accounts = (importTool.parameters as { properties: Record<string, { description?: string }> }).properties.accounts?.description ?? ''
    expect(accounts).toContain('entryKind=summary+parentKey')
    expect(accounts).toContain('no inclusion flags')
    expect(accounts).toContain('valueInBase')
    expect(accounts).toContain('assetClass')
    expect(accounts).toContain('even at low confidence')
    expect(accounts).toContain('never base-only')
    expect(accounts).toContain('suggested ignored but restorable')
    expect(accounts).toContain('instrumentKey')
    expect(accounts).toContain('positions=leaf only')
    expect(accounts).toContain('positions may set attachment Indexes')
    expect(accounts).toContain('needsReview')
    expect(ASSET_PROMPT).toContain('not just missing holdings or allocations')
  })

  it('uses the session image reference, writes only a draft, and emits a review destination', async () => {
    const { service, definitions } = setup()
    const answer = await execute(definitions, 'asset_import', {
      asOf: '2026-11-16',
      accounts: [{ name: '美元理财', institution: '中银理财', totalValue: 26100, valuationCurrency: 'USD', valueInBase: 185000, unitUnknown: true, positions: [{ name: '美元日日开', valueInBase: 185000, currencyExposure: 'USD', assetClass: 'fixed-income', attachmentIndexes: [0], classificationConfidence: 'high', classificationReason: '官方产品说明书', classificationSource: { title: '基金公司产品说明书', url: 'https://example.com' }, riskRating: 'R2', riskBasis: 'official' }] }],
      cashflow: { kind: 'unknown', amount: 0 },
    })
    expect(answer).toContain('正式资产尚未修改')
    expect(answer).toContain(ASSET_NAV_MARK)
    expect(service.state.snapshots).toHaveLength(0)
    const draft = service.state.drafts[0]!
    expect(draft.accounts[0]?.sourceAttachments?.[0]?.attachmentId).toBe('sha256:image')
    expect(draft.accounts[0]?.institution).toBe('中银理财')
    expect(draft.accounts[0]?.positions?.[0]?.sourceAttachments?.[0]?.attachmentId).toBe('sha256:image')
    expect(draft.accounts[0]?.positions?.[0]?.classificationConfidence).toBe('high')
    expect(draft.accounts[0]?.positions?.[0]?.classificationSource?.title).toBe('基金公司产品说明书')
    expect(draft.accounts[0]?.positions?.[0]?.riskRating).toBe('R2')
    const destination = JSON.parse(answer.slice(answer.indexOf(ASSET_NAV_MARK) + ASSET_NAV_MARK.length))
    expect(destination.kind).toBe('asset-manager')
    expect(destination.params).toEqual({ view: 'draft', draftId: draft.id })
    expect(destination.id).toBe(`asset:draft:${draft.id}`)
    expect(destination.card.awaiting).toBe(true)
    const revision = await execute(definitions, 'asset_import', {
      draftId: draft.id, asOf: '2026-11-16',
      accounts: [{ name: '美元理财', institution: '中银理财', totalValue: 26100, valuationCurrency: 'USD', valueInBase: 185000, unitUnknown: true }],
    })
    const revisedDestination = JSON.parse(revision.slice(revision.indexOf(ASSET_NAV_MARK) + ASSET_NAV_MARK.length))
    expect(revisedDestination.id).toBe(destination.id)
    expect(revisedDestination.params).toEqual(destination.params)
    expect(revisedDestination.card.awaiting).toBe(true)
  })

  it('reads confirmed data and saves an accepted target with a portfolio destination', async () => {
    const { service, definitions } = setup()
    const draftResult = await service.upsertDraft({ sessionId: 's1', asOf: '2026-11-16', accounts: [{ name: '证券账户', totalValue: 100000, valuationCurrency: 'CNY', assetClass: 'equity' }], cashflow: { kind: 'none', amount: 0 } })
    if (!draftResult.ok) throw new Error(draftResult.message)
    const pending = JSON.parse(await execute(definitions, 'asset_read', {}))
    expect(pending.openDraftsForReview[0].id).toBe(draftResult.value.draft.id)
    expect(pending.openDraftsForReview[0].confirmed).toBe(false)
    expect(pending.openDraftsForReview[0].accounts[0].name).toBe('证券账户')
    const confirmed = await service.confirmDraft({ id: draftResult.value.draft.id })
    if (!confirmed.ok) throw new Error(confirmed.message)
    const portfolioId = confirmed.value.snapshot.accounts[0]!.portfolioId
    const read = await execute(definitions, 'asset_read', { portfolioId })
    expect(JSON.parse(read).dashboard.totalValue).toBe(100000)
    expect(JSON.parse(read).openDraftsForReview).toEqual([])
    const profile = await execute(definitions, 'asset_profile', {
      portfolioId, purpose: '长期增值', baseCurrency: 'CNY', source: 'acceptedProposal', targetAnnualReturn: { min: 5, max: 7 },
      targets: [{ dimension: 'class', key: 'equity', min: 20, max: 40 }],
    })
    expect(profile).toContain('1 项结构目标已用于偏离监控')
    expect(service.dashboard({ portfolioId }).drift[0]?.status).toBe('above')
    const destination = JSON.parse(profile.slice(profile.indexOf(ASSET_NAV_MARK) + ASSET_NAV_MARK.length))
    expect(destination.params).toEqual({ view: 'portfolio', portfolioId })
  })

  it('keeps default reads compact while preserving goals and full draft access', async () => {
    const { service, definitions, images } = setup()
    const refs = Array.from({ length: 14 }, (_, index) => asAssetAttachmentRef({ attachmentId: `sha256:large-${index}`, mediaType: 'image/webp', bytes: 300000 + index, width: 1260, height: 2736 })!)
    images.observe('s1', { type: 'user/message', data: { content: refs.map(attachment => ({ type: 'image', attachment })) } })
    await execute(definitions, 'asset_import', {
      asOf: '2026-11-18',
      accounts: Array.from({ length: 16 }, (_, index) => ({
        name: `账户${index}`, totalValue: 1000 + index, valuationCurrency: 'USD', assetClass: 'cash',
        positions: [{ key: `position-${index}`, name: `持仓${index}`, value: 1000 + index, currency: 'USD', assetClass: 'cash' }],
        attachmentIndexes: refs.map((_, attachmentIndex) => attachmentIndex),
      })),
    })
    const summary = await execute(definitions, 'asset_read', {})
    expect(summary).not.toContain('sourceAttachments')
    expect(summary.length).toBeLessThan(50_000)
    expect(JSON.parse(summary).openDraftsForReview[0].accounts).toHaveLength(16)
    const draftId = service.state.drafts[0]!.id
    const drafts = await execute(definitions, 'asset_read', { view: 'drafts' })
    expect(drafts).toContain('sourceAttachments')
    expect(drafts).toContain(draftId)
    const full = await execute(definitions, 'asset_read', { view: 'full' })
    expect(full).toContain('sourceAttachments')
    expect(full.length).toBeGreaterThan(summary.length)
    expect(full.length).toBeGreaterThan(50_000)
    const confirmed = await service.confirmDraft({ id: draftId })
    expect(confirmed.ok).toBe(true)
    if (!confirmed.ok) throw new Error(confirmed.message)
    const portfolioId = confirmed.value.snapshot.accounts[0]!.portfolioId
    const saved = await service.saveProfile({ portfolioId, purpose: '长期增值', targetAnnualReturn: { min: 5, max: 7 }, baseCurrency: 'CNY', source: 'user', targets: [] })
    expect(saved.ok).toBe(true)
    const goals = JSON.parse(await execute(definitions, 'asset_read', { portfolioId, view: 'goals' }))
    expect(goals.profile.targetAnnualReturn).toEqual({ min: 5, max: 7 })
    expect(goals.performance).toBeDefined()
    const accounts = await execute(definitions, 'asset_read', { portfolioId, view: 'accounts' })
    expect(accounts).not.toContain('sourceAttachments')
    expect(JSON.parse(accounts).dashboard.accounts).toHaveLength(16)
    const history = await execute(definitions, 'asset_read', { portfolioId, view: 'history' })
    expect(history).not.toContain('sourceAttachments')
    expect(JSON.parse(history).recentSnapshots[0].sourceCount).toBe(14)
  })

  it('keeps legacy proposals readable without registering a candidate-plan write tool', async () => {
    const { service, definitions } = setup()
    expect(definitions.map(definition => definition.name)).not.toContain('asset_plan')
    const created = await service.createPortfolio({ name: '长期组合', purpose: '长期增值' })
    if (!created.ok) throw new Error(created.message)
    const portfolioId = created.value.portfolio.id
    const draftResult = await service.upsertDraft({ sessionId: 's1', asOf: '2026-11-16', accounts: [{ portfolioId, name: '现金管理', totalValue: 50000, valuationCurrency: 'CNY', assetClass: 'cash' }] })
    if (!draftResult.ok) throw new Error(draftResult.message)
    const confirmed = await service.confirmDraft({ id: draftResult.value.draft.id })
    if (!confirmed.ok) throw new Error(confirmed.message)
    const proposed = await service.proposePlan({
      portfolioId, batchId: 'batch-test',
      purpose: '长期增值', title: '流动性优先', summary: '先覆盖支出', baseCurrency: 'CNY',
      targets: [{ dimension: 'class', key: 'cash', min: 15, max: 20 }],
      transition: ['先保留应急资金'], assumptions: ['快照完整'], risks: ['可能牺牲收益'],
    })
    if (!proposed.ok) throw new Error(proposed.message)
    const read = JSON.parse(await execute(definitions, 'asset_read', { portfolioId }))
    expect(read.plans).toHaveLength(1)
    expect(read.plans[0]).toMatchObject({ id: proposed.value.plan.id, status: 'proposed', batchId: 'batch-test' })
    expect(service.dashboard({ portfolioId }).drift).toEqual([])
  })

  it('captures instrument quantity and only reads cached valuation during analysis', async () => {
    const { service, definitions } = setup()
    await execute(definitions, 'asset_import', {
      asOf: '2026-11-18',
      accounts: [{ name: '富途证券', totalValue: 61172, valuationCurrency: 'HKD', positions: [{ name: '腾讯控股', instrumentKey: '0700.HK', exchange: 'HKEX', quantity: 164, valuationMode: 'market', value: 61172, currency: 'HKD', assetClass: 'equity' }] }],
    })
    const draft = service.state.drafts[0]!
    expect(draft.accounts[0]?.positions?.[0]).toMatchObject({ instrumentKey: '0700.HK', exchange: 'HKEX', quantity: 164, valuationMode: 'market' })
    const confirmed = await service.confirmDraft({ id: draft.id })
    expect(confirmed.ok).toBe(true)
    const read = JSON.parse(await execute(definitions, 'asset_read', {}))
    expect(read.valuation.positions[0]).toMatchObject({ quantity: 164, status: 'unavailable', source: '已确认截图金额' })
    expect(service.state.quotes).toEqual({})
    expect(definitions.map(definition => definition.name)).not.toContain('asset_quote')
  })

  it('rejects classification rationale without a preselected asset class', async () => {
    const { definitions } = setup()
    await expect(execute(definitions, 'asset_import', {
      asOf: '2026-11-16',
      accounts: [{ name: '周周宝', totalValue: 10000, positions: [{ name: '周周宝组合', value: 10000, classificationReason: '短久期固收', classificationConfidence: 'medium', needsReview: true }] }],
    })).rejects.toThrow('assetClass is required')
  })

  it('rejects confident unknown classes but keeps genuinely unclassifiable low-confidence items', async () => {
    const { service, definitions } = setup()
    for (const classificationConfidence of ['medium', 'high']) {
      await expect(execute(definitions, 'asset_import', {
        asOf: '2026-11-16',
        accounts: [{ name: '现金管理', totalValue: 10000, positions: [{ name: '周周宝', value: 10000, assetClass: 'unknown', classificationConfidence, classificationReason: '有产品依据', needsReview: true }] }],
      })).rejects.toThrow('assetClass must be concrete')
    }
    await execute(definitions, 'asset_import', {
      asOf: '2026-11-16',
      accounts: [{ name: '待识别', totalValue: 10000, assetClass: 'unknown', classificationConfidence: 'low', classificationReason: '名称与截图均无分类依据', needsReview: true }],
    })
    expect(service.state.drafts[0]?.accounts[0]).toMatchObject({ assetClass: 'unknown', classificationConfidence: 'low', needsReview: true })
  })

  it('keeps amountless accounts out of totals as restorable suggestions', async () => {
    const { service, definitions } = setup()
    await execute(definitions, 'asset_import', {
      asOf: '2026-11-16',
      accounts: [{ name: '无金额账户', valuationCurrency: 'GBP' }],
    })
    expect(service.state.drafts[0]?.accounts[0]).toMatchObject({ totalValue: 0, amountMissing: true, includedInTotal: false, ignoreReason: 'missing-amount', needsReview: true })
    const review = service.getDraft({ id: service.state.drafts[0]!.id })
    expect(review.ok && review.value.warnings).toHaveLength(0)
  })

  it('keeps earlier image groups when the latest message supplements an existing draft', async () => {
    const { service, images, definitions, ref } = setup()
    const second = asAssetAttachmentRef({ attachmentId: 'sha256:second', mediaType: 'image/png', bytes: 100, width: 100, height: 200 })!
    images.observe('s1', { type: 'user/message', data: { content: [{ type: 'image', attachment: ref }, { type: 'image', attachment: second }] } })
    const first = await execute(definitions, 'asset_import', {
      asOf: '2026-11-16',
      accounts: [{ key: 'bank', name: '银行', totalValue: 100, assetClass: 'cash', attachmentIndexes: [0] }, { key: 'fund', name: '理财', totalValue: 200, assetClass: 'fixed-income', attachmentIndexes: [1] }],
    })
    const draftId = first.match(/draft_[0-9a-f-]+/)![0]
    const fx = asAssetAttachmentRef({ attachmentId: 'sha256:fx', mediaType: 'image/png', bytes: 100, width: 100, height: 200 })!
    images.observe('s1', { type: 'user/message', data: { content: [{ type: 'image', attachment: fx }] } })
    const revised = await execute(definitions, 'asset_import', {
      draftId, asOf: '2026-11-16',
      accounts: [{ key: 'bank', name: '银行', totalValue: 100, assetClass: 'cash' }, { key: 'fund', name: '理财', totalValue: 200, assetClass: 'fixed-income' }, { key: 'fx', name: '外汇', totalValue: 18038.4, assetClass: 'cash', currencyExposure: 'USD' }],
    })
    expect(revised).toContain('3 张来源截图')
    const draft = service.state.drafts.find(candidate => candidate.id === draftId)!
    expect(draft.accounts.find(account => account.key === 'bank')?.sourceAttachments?.map(ref => ref.attachmentId)).toEqual(['sha256:image', 'sha256:fx'])
    expect(draft.accounts.find(account => account.key === 'fund')?.sourceAttachments?.map(ref => ref.attachmentId)).toEqual(['sha256:second'])
    expect(draft.accounts.find(account => account.key === 'fx')?.sourceAttachments?.map(ref => ref.attachmentId)).toEqual(['sha256:fx'])
    expect(ref.attachmentId).toBe('sha256:image')
  })

  it('rejects screenshot import without an observed image', async () => {
    const { definitions } = setup()
    await expect(execute(definitions, 'asset_import', { asOf: '2026-11-16', accounts: [{ name: '账户', totalValue: 1 }], attachmentIds: ['missing-image'] })).rejects.toThrow('no screenshots')
  })
})
