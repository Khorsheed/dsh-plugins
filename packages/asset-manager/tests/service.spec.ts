import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { AssetService } from '../src/service.ts'
import { assetDraftSummary } from '../src/analysis.ts'
import { countDraftEntries } from '../src/draft-entries.ts'
import type { AssetAttachmentRef, AssetDraftInput, AssetOutcome } from '../src/types.ts'

const roots: string[] = []
const contexts: Context[] = []
function root(): string { const value = mkdtempSync(join(tmpdir(), 'dsh-assets-test-')); roots.push(value); return value }
function service(): AssetService { const ctx = new Context(); contexts.push(ctx); return new AssetService(ctx, { stateRoot: root() }) }
function unwrap<T>(outcome: AssetOutcome<T>): T { if (!outcome.ok) throw new Error(outcome.message); return outcome.value }
const ref: AssetAttachmentRef = { attachmentId: 'sha256:abc', mediaType: 'image/png', bytes: 120, width: 100, height: 200 }
function input(accounts: AssetDraftInput['accounts'], asOf = '2026-11-16'): AssetDraftInput {
  return { sessionId: 's1', asOf, accounts, cashflow: { kind: 'none', amount: 0 } }
}
const bank = { name: '招商理财', institution: '招商银行', totalValue: 100000, valuationCurrency: 'CNY', assetClass: 'fixed-income' as const, sourceAttachments: [ref] }
const broker = { name: '证券账户', institution: '富途证券', totalValue: 300000, valuationCurrency: 'CNY', cash: 100000, positions: [
  { key: 'etf', name: '沪深300ETF', value: 200000, currency: 'CNY', assetClass: 'equity' as const, market: '中国', liquidity: 'immediate' as const },
  { key: 'cash', name: '账户现金', value: 100000, currency: 'CNY', assetClass: 'cash' as const, liquidity: 'immediate' as const },
] }
const fx = { name: '美元理财', totalValue: 26100, valuationCurrency: 'USD', valueInBase: 185000, unitUnknown: true, positions: [{ key: 'usd', name: '美元日日开', valueInBase: 185000, currencyExposure: 'USD', assetClass: 'fixed-income' as const, needsReview: true, liquidity: 'short' as const }] }

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  for (const path of roots.splice(0)) rmSync(path, { recursive: true, force: true })
})

describe('asset drafts and snapshots', () => {
  it('requires review, avoids double counting, and computes allocation and currency exposure', async () => {
    const assets = service()
    const { draft } = unwrap(await assets.upsertDraft(input([
      { ...bank, needsReview: true }, broker, fx,
    ])))
    const blocked = await assets.confirmDraft({ id: draft.id })
    expect(!blocked.ok && blocked.error).toBe('unresolved')
    const warnings = unwrap(assets.getDraft({ id: draft.id })).warnings
    expect(warnings).toHaveLength(3)
    unwrap(await assets.resolveDraft({ id: draft.id, keys: warnings.map(warning => warning.key) }))
    const { snapshot } = unwrap(await assets.confirmDraft({ id: draft.id }))
    expect(snapshot.accounts).toHaveLength(3)
    const dashboard = assets.dashboard()
    expect(dashboard.totalValue).toBe(585000)
    expect(dashboard.accounts).toHaveLength(3)
    expect(dashboard.allocation.class.find(slice => slice.key === 'equity')?.value).toBe(200000)
    expect(dashboard.allocation.class.find(slice => slice.key === 'cash')?.value).toBe(100000)
    expect(dashboard.allocation.currency.find(slice => slice.key === 'USD')?.value).toBe(185000)
    expect(dashboard.allocation.institution.find(slice => slice.key === '招商银行')?.value).toBe(100000)
    expect(dashboard.allocation.institution.find(slice => slice.key === '富途证券')?.value).toBe(300000)
    expect(dashboard.allocation.institution.find(slice => slice.key === 'unknown')?.value).toBe(185000)
    expect(dashboard.quality.coverage).toBe(100)
    expect(dashboard.trend).toHaveLength(1)
  })

  it('preserves missing accounts, rejects stale overwrites, and treats net contribution separately from return', async () => {
    const assets = service()
    const first = unwrap(await assets.upsertDraft(input([bank, broker], '2026-11-01'))).draft
    unwrap(await assets.confirmDraft({ id: first.id }))
    const second = unwrap(await assets.upsertDraft({ ...input([{ ...bank, totalValue: 130000, sourceAttachments: [], needsReview: true }], '2026-11-16'), cashflow: { kind: 'net', amount: 30000 } })).draft
    unwrap(await assets.resolveDraft({ id: second.id, keys: [`account:${second.accounts[0]!.key}:amount`] }))
    unwrap(await assets.confirmDraft({ id: second.id }))
    let dashboard = assets.dashboard()
    expect(dashboard.accounts).toHaveLength(2)
    expect(dashboard.totalValue).toBe(430000)
    expect(dashboard.previousValue).toBe(400000)
    expect(dashboard.periodChange).toBe(30000)
    expect(dashboard.estimatedReturn).toBe(0)
    const old = unwrap(await assets.upsertDraft(input([{ ...bank, totalValue: 90000, sourceAttachments: [] }], '2026-10-01'))).draft
    unwrap(await assets.confirmDraft({ id: old.id }))
    dashboard = assets.dashboard()
    expect(dashboard.accounts.find(view => view.account.name === bank.name)?.latest.totalValue).toBe(130000)
    expect(dashboard.trend.length).toBe(3)
    const otherSession = await assets.upsertDraft({ ...input([bank]), draftId: second.id, sessionId: 'another-session' })
    expect(!otherSession.ok && otherSession.message).toContain('another session')
    const locked = await assets.upsertDraft({ ...input([bank]), draftId: second.id })
    expect(!locked.ok && locked.message).toContain('undo its snapshot')
    const missing = await assets.upsertDraft({ ...input([bank]), draftId: 'draft-cmb-20261117' })
    expect(!missing.ok && missing.error).toBe('not-found')
    expect(!missing.ok && missing.message).toContain('openDraftsForReview')
    const undone = unwrap(await assets.undoSnapshot({ id: second.id }))
    expect(undone.draft.status).toBe('open')
    expect(undone.draft.resolved).toEqual([`account:${second.accounts[0]!.key}:amount`])
    expect(unwrap(assets.getDraft({ id: second.id })).draft.status).toBe('open')
    expect(assets.listOpenDrafts({ sessionId: 's1' }).drafts.map(draft => draft.id)).toContain(second.id)
    expect(assets.listOpenDrafts({ sessionId: 'another-session' }).drafts).toEqual([])
    expect(assets.dashboard().accounts.find(view => view.account.name === bank.name)?.latest.totalValue).toBe(100000)
    expect(assets.getSnapshot({ id: second.id }).ok).toBe(true)
    const revisionSource = { ...ref, attachmentId: 'sha256:revision' }
    unwrap(await assets.upsertDraft({
      ...input(undone.draft.accounts.map(account => account.name === bank.name ? { ...account, sourceAttachments: [revisionSource] } : account)),
      draftId: second.id,
      cashflow: undone.draft.cashflow,
    }))
    const restored = unwrap(await assets.confirmDraft({ id: second.id })).snapshot
    expect(restored.id).not.toBe(second.id)
    expect(assets.state.drafts.find(draft => draft.id === second.id)?.snapshotId).toBe(restored.id)
    expect(assets.state.snapshots).toHaveLength(4)
    expect(new Set(assets.state.snapshots.map(snapshot => snapshot.id)).size).toBe(4)
    expect(unwrap(assets.getSnapshot({ id: second.id })).snapshot.undoneAt).toBeDefined()
    expect(assets.dashboard().accounts.find(view => view.account.name === bank.name)?.latest.totalValue).toBe(130000)
    const duplicate = unwrap(await assets.upsertDraft(input([{ ...bank, sourceAttachments: [revisionSource] }])))
    expect(duplicate.duplicateOf).toBe(restored.id)
    expect(duplicate.draft.id).toBe(second.id)
    expect(assets.state.snapshots).toHaveLength(4)
  })

  it('uses screenshot account numbers as matching hints when creating the first asset record', async () => {
    const assets = service()
    const { draft } = unwrap(await assets.upsertDraft(input([{ ...bank, accountId: '60515466666' }])))
    expect(draft.accounts[0]).toMatchObject({ accountHint: '60515466666' })
    expect(draft.accounts[0]?.accountId).toBeUndefined()
    const { snapshot } = unwrap(await assets.confirmDraft({ id: draft.id }))
    expect(snapshot.accounts[0]?.accountId).not.toBe('60515466666')
    expect(snapshot.accounts[0]?.accountHint).toBe('60515466666')
    expect(assets.state.accounts[0]?.id).toBe(snapshot.accounts[0]?.accountId)
    expect(assets.state.accounts[0]?.accountHint).toBe('60515466666')

    const later = unwrap(await assets.upsertDraft(input([{ name: '另一张截图', accountId: 'unrecognized-number', totalValue: 100, valuationCurrency: 'CNY' }], '2026-11-17'))).draft
    expect(later.accounts[0]?.accountId).toBe('unrecognized-number')
    const rejected = await assets.confirmDraft({ id: later.id })
    expect(!rejected.ok && rejected.error).toBe('invalid')
    expect(!rejected.ok && rejected.message).toContain('unknown account id')
    expect(assets.state.accounts).toHaveLength(1)
  })

  it('mints an internal id for a legacy first draft without accepting the screenshot number as that id', async () => {
    const assets = service()
    const { draft } = unwrap(await assets.upsertDraft(input([bank])))
    await assets.store.commit(state => { Object.assign(state.drafts[0]!.accounts[0]!, { accountId: '60515466666' }) })
    const { snapshot } = unwrap(await assets.confirmDraft({ id: draft.id }))
    expect(snapshot.accounts[0]?.accountId).not.toBe('60515466666')
    expect(snapshot.accounts[0]?.accountHint).toBe('60515466666')
    expect(assets.state.accounts[0]).toMatchObject({ id: snapshot.accounts[0]?.accountId, accountHint: '60515466666' })
  })

  it('deduplicates an already imported image and persists state across service instances', async () => {
    const rootPath = root()
    const ctx = new Context()
    contexts.push(ctx)
    const first = new AssetService(ctx, { stateRoot: rootPath })
    const draft = unwrap(await first.upsertDraft(input([bank]))).draft
    unwrap(await first.confirmDraft({ id: draft.id }))
    const duplicate = unwrap(await first.upsertDraft(input([bank])) )
    expect(duplicate.duplicateOf).toBe(draft.id)
    expect(first.state.snapshots).toHaveLength(1)
    const reopened = new AssetService(ctx, { stateRoot: rootPath })
    expect(reopened.dashboard().totalValue).toBe(100000)
    expect(reopened.listSnapshots().snapshots).toHaveLength(1)
  })

  it('keeps unconverted foreign balances out of CNY totals', async () => {
    const assets = service()
    const draft = unwrap(await assets.upsertDraft(input([{ name: '美元现金', totalValue: 10000, valuationCurrency: 'USD' }]))).draft
    unwrap(await assets.confirmDraft({ id: draft.id }))
    const dashboard = assets.dashboard()
    expect(dashboard.totalValue).toBe(0)
    expect(dashboard.quality.unconvertedAccounts).toBe(1)
    expect(dashboard.allocation.institution).toEqual([{ key: 'unknown', value: 0, percent: 0, native: [{ currency: 'USD', value: 10000 }] }])
  })

  it('normalizes CNY-only base values without inventing foreign native amounts', async () => {
    const assets = service()
    const draft = unwrap(await assets.upsertDraft(input([
      { name: '人民币理财', totalValue: 1000, valuationCurrency: 'CNY', positions: [{ key: 'cny', name: '朝朝盈2号', valueInBase: 1000, currency: 'CNY' }] },
      { name: '美元理财', totalValue: 100, valuationCurrency: 'USD', valueInBase: 650, positions: [{ key: 'usd', name: '美元日日开', valueInBase: 650, currency: 'USD' }] },
    ]))).draft
    expect(draft.accounts[0]?.positions?.[0]?.value).toBe(1000)
    expect(draft.accounts[1]?.positions?.[0]?.value).toBeUndefined()
    const { snapshot } = unwrap(await assets.confirmDraft({ id: draft.id }))
    expect(snapshot.accounts[0]?.positions?.[0]?.value).toBe(1000)
    expect(snapshot.accounts[1]?.positions?.[0]?.value).toBeUndefined()
    expect(assets.dashboard().totalValue).toBe(1650)
    expect(assets.dashboard().allocation.class.find(slice => slice.key === 'unknown')?.value).toBe(1650)
  })

  it('keeps position sources linked to known account attachments without changing amounts', async () => {
    const assets = service()
    const second = { ...ref, attachmentId: 'sha256:second' }
    const account = { key: 'sources', name: '持仓账户', institution: '招商银行', totalValue: 100, valuationCurrency: 'CNY', sourceAttachments: [ref, second], positions: [{ key: 'p', name: '产品', value: 100, currency: 'CNY' }] }
    const draft = unwrap(await assets.upsertDraft(input([account]))).draft
    const updated = unwrap(await assets.updateDraftPosition({ id: draft.id, accountKey: 'sources', positionKey: 'p', patch: { sourceAttachments: [second] } }))
    expect(updated.draft.accounts[0]?.positions?.[0]).toMatchObject({ value: 100, sourceAttachments: [second] })
    const accountUpdated = unwrap(await assets.updateDraftAccount({ id: draft.id, key: 'sources', patch: { sourceAttachments: [second] } }))
    expect(accountUpdated.draft.accounts[0]).toMatchObject({ totalValue: 100, sourceAttachments: [second] })
    const invalidAccount = await assets.updateDraftAccount({ id: draft.id, key: 'sources', patch: { sourceAttachments: [{ ...ref, attachmentId: 'sha256:other' }] } })
    expect(!invalidAccount.ok && invalidAccount.error).toBe('invalid')
    const invalid = await assets.updateDraftPosition({ id: draft.id, accountKey: 'sources', positionKey: 'p', patch: { sourceAttachments: [{ ...ref, attachmentId: 'sha256:other' }] } })
    expect(!invalid.ok && invalid.error).toBe('invalid')
    const revised = unwrap(await assets.upsertDraft({ ...input([account]), draftId: draft.id })).draft
    expect(revised.accounts[0]?.positions?.[0]).toMatchObject({ value: 100, sourceAttachments: [second] })
  })

  it('keeps subtotal positions as evidence without double counting their leaf holdings', async () => {
    const assets = service()
    const draft = unwrap(await assets.upsertDraft(input([{ key: 'overview', name: '账户总览', institution: '招商银行', totalValue: 600, valuationCurrency: 'CNY', assetClass: 'cash', positions: [
      { key: 'direct-summary', name: '直接可用', value: 600, currency: 'CNY', assetClass: 'cash' },
      { key: 'deposit', name: '活期存款', value: 600, currency: 'CNY', assetClass: 'cash' },
    ] }]))).draft
    expect(draft.accounts[0]?.positions).toMatchObject([
      { entryKind: 'summary', includedInTotal: undefined, ignoreReason: undefined },
      { entryKind: 'position' },
    ])
    const { snapshot } = unwrap(await assets.confirmDraft({ id: draft.id }))
    expect(snapshot.accounts[0]?.positions).toHaveLength(2)
    const dashboard = assets.dashboard()
    expect(dashboard.totalValue).toBe(600)
    expect(dashboard.allocation.class).toEqual([{ key: 'cash', value: 600, percent: 100 }])
  })

  it('counts excluded descendants separately from reconciliation entries', () => {
    expect(countDraftEntries([{ key: 'parent', name: '缺金额父账户', totalValue: 0, valuationCurrency: 'CNY', includedInTotal: false, ignoreReason: 'missing-amount', positions: [
      { key: 'child', name: '子资产', value: 100, currency: 'CNY' },
      { key: 'group-summary', name: '理财小计', value: 200, currency: 'CNY' },
    ] }])).toEqual({ accounts: 0, excluded: 2, reconciliation: 1 })
  })

  it('normalizes legacy open drafts without discarding real exclusion reasons', async () => {
    const assets = service()
    const { draft } = unwrap(await assets.upsertDraft(input([{ key: 'overview', name: '账户总览', institution: '招商银行', totalValue: 600, valuationCurrency: 'CNY', positions: [
      { key: 'legacy-summary', name: '理财小计', value: 600, currency: 'CNY' },
      { key: 'tiny', name: '小额现金', value: 0, currency: 'CNY' },
    ] }])))
    await assets.store.commit(state => {
      Object.assign(state.drafts[0]!.accounts[0]!, { entryKind: undefined })
      Object.assign(state.drafts[0]!.accounts[0]!.positions![0]!, { entryKind: undefined, includedInTotal: false, ignoreReason: 'zero-amount' })
    })
    const normalized = unwrap(assets.getDraft({ id: draft.id })).draft
    expect(normalized.accounts[0]?.entryKind).toBe('account')
    expect(normalized.accounts[0]?.positions?.[0]).toMatchObject({ entryKind: 'summary', includedInTotal: undefined, ignoreReason: undefined })
    expect(normalized.accounts[0]?.positions?.[1]).toMatchObject({ entryKind: 'position', includedInTotal: false, ignoreReason: 'zero-amount' })
    expect(assets.state.drafts[0]?.accounts[0]?.entryKind).toBeUndefined()

    const refreshed = unwrap(await assets.refreshDraftValuation({ id: draft.id })).draft
    expect(refreshed.accounts[0]?.entryKind).toBe('account')
    expect(refreshed.accounts[0]?.positions?.[0]).toMatchObject({ entryKind: 'summary', includedInTotal: undefined, ignoreReason: undefined })
    expect(refreshed.accounts[0]?.positions?.[1]).toMatchObject({ entryKind: 'position', includedInTotal: false, ignoreReason: 'zero-amount' })
    expect(assets.state.drafts[0]?.accounts[0]?.entryKind).toBe('account')
  })

  it('keeps draft conversions consistent when values are edited', async () => {
    const assets = service()
    const fxConversion = { pair: 'GBP/CNY', rate: 8.6558, asOf: '2026-12-07', source: 'test' }
    const draft = unwrap(await assets.upsertDraft(input([
      { key: 'cny', name: '人民币账户', totalValue: 1000, valuationCurrency: 'CNY', valueInBase: 1000, positions: [{ key: 'cny-position', name: '人民币持仓', value: 600, valueInBase: 600, currency: 'CNY' }] },
      { key: 'gbp', name: '英镑账户', totalValue: 100, valuationCurrency: 'GBP', valueInBase: 865.58, fxConversion, positions: [{ key: 'gbp-position', name: '英镑持仓', value: 100, valueInBase: 865.58, currency: 'GBP', fxConversion }] },
    ]))).draft
    const cnyAccount = unwrap(await assets.updateDraftAccount({ id: draft.id, key: 'cny', patch: { totalValue: 1100 } }))
    expect(cnyAccount.draft.accounts[0]).toMatchObject({ totalValue: 1100, valueInBase: 1100 })
    const foreignAccount = unwrap(await assets.updateDraftAccount({ id: draft.id, key: 'gbp', patch: { totalValue: 110 } }))
    expect(foreignAccount.draft.accounts[1]).toMatchObject({ totalValue: 110, valueInBase: undefined, fxConversion: undefined })
    const cnyPosition = unwrap(await assets.updateDraftPosition({ id: draft.id, accountKey: 'cny', positionKey: 'cny-position', patch: { value: 650 } }))
    expect(cnyPosition.draft.accounts[0]?.positions?.[0]).toMatchObject({ value: 650, valueInBase: 650 })
    const foreignPosition = unwrap(await assets.updateDraftPosition({ id: draft.id, accountKey: 'gbp', positionKey: 'gbp-position', patch: { value: 110 } }))
    expect(foreignPosition.draft.accounts[1]?.positions?.[0]).toMatchObject({ value: 110, valueInBase: undefined, fxConversion: undefined })
  })

  it('does not synthesize an asset from account total minus parsed positions', async () => {
    const assets = service()
    const draft = unwrap(await assets.upsertDraft(input([{ name: '部分明细账户', totalValue: 1000, valuationCurrency: 'CNY', positions: [{ key: 'known', name: '已识别持仓', value: 400, currency: 'CNY' }] }]))).draft
    unwrap(await assets.confirmDraft({ id: draft.id }))
    const dashboard = assets.dashboard()
    expect(dashboard.totalValue).toBe(1000)
    expect(dashboard.allocation.class).toEqual([{ key: 'unknown', value: 400, percent: 100 }])
    expect(dashboard.allocation.class.some(slice => slice.value === 600)).toBe(false)
  })

  it('suggests incomplete and tiny items as ignored and supports explicit restoration', async () => {
    const assets = service()
    const draft = unwrap(await assets.upsertDraft(input([
      { key: 'zero-account', name: '零余额账户', totalValue: 0, valuationCurrency: 'CNY' },
      { key: 'small-account', name: '小额账户', totalValue: 0.5, valuationCurrency: 'CNY' },
      { key: 'main', name: '正常账户', totalValue: 1000, valuationCurrency: 'CNY', positions: [
        { key: 'missing', name: '缺金额持仓', currency: 'CNY' },
        { key: 'zero', name: '零余额持仓', value: 0, currency: 'CNY' },
        { key: 'small', name: '小额持仓', value: 0.5, currency: 'CNY' },
        { key: 'market', name: '腾讯控股', instrumentKey: '0700.HK', quantity: 1, valuationMode: 'market', currency: 'HKD' },
        { key: 'zero-market', name: '零数量证券', instrumentKey: '0700.HK', quantity: 0, valuationMode: 'market', currency: 'HKD' },
        { key: 'valid', name: '有效持仓', value: 600, currency: 'CNY' },
      ] },
    ]))).draft
    expect(draft.accounts[0]).toMatchObject({ includedInTotal: false, ignoreReason: 'zero-amount' })
    expect(draft.accounts[1]).toMatchObject({ includedInTotal: false, ignoreReason: 'small-amount' })
    expect(draft.accounts[2]?.positions?.map(position => [position.key, position.includedInTotal, position.ignoreReason])).toEqual([
      ['missing', false, 'missing-amount'], ['zero', false, 'zero-amount'], ['small', false, 'small-amount'], ['market', undefined, undefined], ['zero-market', false, 'zero-amount'], ['valid', undefined, undefined],
    ])
    expect(unwrap(assets.getDraft({ id: draft.id })).warnings).toHaveLength(0)
    unwrap(await assets.updateDraftPosition({ id: draft.id, accountKey: 'main', positionKey: 'missing', patch: { includedInTotal: true, ignoreReason: undefined } }))
    expect(unwrap(assets.getDraft({ id: draft.id })).warnings.map(warning => warning.key)).toContain('position:missing:amount')
    const blocked = await assets.confirmDraft({ id: draft.id })
    expect(!blocked.ok && blocked.error).toBe('unresolved')
    unwrap(await assets.updateDraftPosition({ id: draft.id, accountKey: 'main', positionKey: 'missing', patch: { value: 400, currency: 'CNY' } }))
    unwrap(await assets.resolveDraft({ id: draft.id, keys: ['position:missing:amount'] }))
    unwrap(await assets.updateDraftAccount({ id: draft.id, key: 'small-account', patch: { includedInTotal: true, ignoreReason: undefined } }))
    const { snapshot } = unwrap(await assets.confirmDraft({ id: draft.id }))
    expect(snapshot.accounts[0]?.includedInTotal).toBe(false)
    expect(snapshot.accounts[2]?.positions?.find(position => position.key === 'zero')?.includedInTotal).toBe(false)
    expect(assets.dashboard().accounts.map(view => view.latest.name)).toEqual(['小额账户', '正常账户'])
    expect(assets.dashboard().totalValue).toBe(1000.5)
    expect(assets.dashboard().allocation.class).toEqual([{ key: 'unknown', value: 1000.5, percent: 100 }])
  })

  it('removes an explicitly ignored account from later trend totals', async () => {
    const assets = service()
    const account = { key: 'trend', name: '趋势账户', totalValue: 1000, valuationCurrency: 'CNY' }
    const first = unwrap(await assets.upsertDraft(input([account], '2026-11-16'))).draft
    unwrap(await assets.confirmDraft({ id: first.id }))
    unwrap(await assets.undoSnapshot({ id: first.id }))
    const second = unwrap(await assets.upsertDraft({ ...input([{ ...account, includedInTotal: false, ignoreReason: 'manual' as const }], '2026-11-17'), draftId: first.id })).draft
    unwrap(await assets.confirmDraft({ id: second.id }))
    expect(assets.dashboard().accounts).toEqual([])
    expect(assets.dashboard().trend.at(-1)?.totalValue).toBe(0)
  })

  it('lets the user correct a proposed position classification before saving', async () => {
    const assets = service()
    const draft = unwrap(await assets.upsertDraft(input([{ name: '现金管理', totalValue: 50000, valuationCurrency: 'CNY', positions: [{ key: 'p1', name: '朝朝盈', value: 50000, currency: 'CNY', needsReview: true }] }]))).draft
    unwrap(await assets.updateDraftPosition({ id: draft.id, accountKey: draft.accounts[0]!.key, positionKey: 'p1', patch: { assetClass: 'cash', needsReview: false } }))
    const withInstitution = unwrap(await assets.updateDraftAccount({ id: draft.id, key: draft.accounts[0]!.key, patch: { institution: ' 富途证券 ' } }))
    expect(withInstitution.draft.accounts[0]?.institution).toBe('富途证券')
    const clearedInstitution = unwrap(await assets.updateDraftAccount({ id: draft.id, key: draft.accounts[0]!.key, patch: { institution: ' ' } }))
    expect(clearedInstitution.draft.accounts[0]?.institution).toBeUndefined()
    unwrap(await assets.resolveDraft({ id: draft.id, keys: ['position:p1:classification'] }))
    const { snapshot } = unwrap(await assets.confirmDraft({ id: draft.id }))
    expect(snapshot.accounts[0]?.positions?.[0]?.assetClass).toBe('cash')
    expect(assets.dashboard().allocation.class.find(slice => slice.key === 'cash')?.percent).toBe(100)
  })

  it('retains prior source images when enriching a draft and linking a supplementary FX image', async () => {
    const assets = service()
    const second = { ...ref, attachmentId: 'sha256:second' }
    const fxImage = { ...ref, attachmentId: 'sha256:fx' }
    const first = unwrap(await assets.upsertDraft(input([bank, { ...broker, sourceAttachments: [second] }]))).draft
    const revised = unwrap(await assets.upsertDraft({
      ...input([
        { ...bank, sourceAttachments: [fxImage] },
        { ...broker, sourceAttachments: [] },
        { name: '外汇（美元）', totalValue: 18038.4, valuationCurrency: 'CNY', currencyExposure: 'USD', assetClass: 'cash' },
      ]),
      draftId: first.id,
    })).draft
    expect(revised.id).toBe(first.id)
    expect(revised.accounts.find(account => account.name === bank.name)?.sourceAttachments?.map(ref => ref.attachmentId)).toEqual(['sha256:abc', 'sha256:fx'])
    expect(revised.accounts.find(account => account.name === broker.name)?.sourceAttachments?.map(ref => ref.attachmentId)).toEqual(['sha256:second'])
    expect(revised.accounts.find(account => account.name === '外汇（美元）')?.sourceAttachments?.map(ref => ref.attachmentId)).toEqual(['sha256:fx'])
    const { snapshot } = unwrap(await assets.confirmDraft({ id: revised.id }))
    expect(snapshot.sourceAttachments.map(ref => ref.attachmentId)).toEqual(['sha256:abc', 'sha256:fx', 'sha256:second'])
  })
})

describe('account trees and candidate plans', () => {
  it('keeps aggregate labels out of totals and links them to leaf accounts', async () => {
    const assets = service()
    const { draft } = unwrap(await assets.upsertDraft(input([
      { key: 'summary', name: '理财', totalValue: 2000000, valuationCurrency: 'CNY', entryKind: 'summary', includedInTotal: false },
      { key: 'leaf', name: '周周宝', totalValue: 100000, valuationCurrency: 'CNY', entryKind: 'position', parentKey: 'summary', assetClass: 'fixed-income' },
    ])))
    const { snapshot } = unwrap(await assets.confirmDraft({ id: draft.id }))
    const summary = snapshot.accounts.find(account => account.entryKind === 'summary')!
    expect(summary.includedInTotal).toBeUndefined()
    expect(summary.ignoreReason).toBeUndefined()
    const leaf = snapshot.accounts.find(account => account.entryKind === 'position')!
    expect(leaf.parentAccountId).toBe(summary.accountId)
    expect(assets.dashboard().totalValue).toBe(100000)
    expect(assets.dashboard().accounts.map(view => view.account.id)).toEqual([leaf.accountId])
    expect(assets.dashboard().quality.unconvertedAccounts).toBe(0)
    expect(assetDraftSummary(draft.accounts)).toEqual({ totalValue: 100000, unconvertedAccounts: 0 })
    expect(assets.dashboard().allocation.class.find(slice => slice.key === 'fixed-income')?.percent).toBe(100)
  })

  it('does not monitor a proposal until the user adopts it', async () => {
    const assets = service()
    const { portfolio } = unwrap(await assets.createPortfolio({ name: '长期组合', purpose: '长期增值' }))
    const draft = unwrap(await assets.upsertDraft(input([{ ...bank, portfolioId: portfolio.id }]))).draft
    unwrap(await assets.confirmDraft({ id: draft.id }))
    const { plan } = unwrap(await assets.proposePlan({
      portfolioId: portfolio.id,
      purpose: '长期增值',
      title: '流动性优先',
      summary: '先覆盖一年支出，再安排长期资产。',
      targets: [{ dimension: 'class', key: 'cash', min: 15, max: 20 }],
      transition: ['先保留应急资金'],
      assumptions: ['资金记录完整'],
      risks: ['可能牺牲部分收益'],
      horizonMonths: 60,
      expectedAnnualReturn: { min: 5, max: 7 },
      maxDrawdown: 15,
      baseCurrency: 'CNY',
    }))
    expect(plan.status).toBe('proposed')
    expect(assets.dashboard({ portfolioId: portfolio.id }).drift).toEqual([])
    const adopted = unwrap(await assets.adoptPlan({ id: plan.id }))
    expect(adopted.plan.status).toBe('adopted')
    expect(adopted.profile.source).toBe('acceptedProposal')
    expect(assets.dashboard({ portfolioId: portfolio.id }).drift[0]?.status).toBe('unknown')
    const alternative = (batchId: string, title: string) => assets.proposePlan({
      portfolioId: portfolio.id, batchId, purpose: '长期增值', title, summary: `${title}的过渡方案。`,
      targets: [{ dimension: 'class', key: 'cash', min: 15, max: 20 }],
      transition: ['先覆盖一年支出'], assumptions: ['资金记录完整'], risks: ['可能牺牲收益'], baseCurrency: 'CNY',
    })
    const first = unwrap(await alternative('round-1', '方案A'))
    const second = unwrap(await alternative('round-1', '方案B'))
    expect(first.plan.status).toBe('proposed')
    expect(second.plan.status).toBe('proposed')
    const next = unwrap(await alternative('round-2', '方案C'))
    expect(assets.state.plans.find(candidate => candidate.id === first.plan.id)?.status).toBe('discarded')
    expect(assets.state.plans.find(candidate => candidate.id === second.plan.id)?.status).toBe('discarded')
    expect(next.plan.status).toBe('proposed')
    unwrap(await assets.adoptPlan({ id: next.plan.id }))
    expect(assets.state.plans.find(candidate => candidate.id === next.plan.id)?.status).toBe('adopted')
    expect(assets.state.plans.find(candidate => candidate.id === plan.id)?.status).toBe('discarded')
    expect(assets.listPlans({ portfolioId: portfolio.id }).plans.every(candidate => candidate.status !== 'proposed')).toBe(true)
    expect(assets.listPlans({ portfolioId: portfolio.id }).plans.map(candidate => candidate.id)).toEqual([next.plan.id])
  })
})

describe('account removal and ledger reset', () => {
  it('soft-deletes an account while retaining history, then resets the whole ledger', async () => {
    const rootPath = root()
    const ctx = new Context()
    contexts.push(ctx)
    const assets = new AssetService(ctx, { stateRoot: rootPath })
    const { draft } = unwrap(await assets.upsertDraft(input([bank, broker])))
    const { snapshot } = unwrap(await assets.confirmDraft({ id: draft.id }))
    const accountId = snapshot.accounts[0]!.accountId
    unwrap(await assets.deleteAccount({ id: accountId }))
    expect(assets.dashboard().accounts).toHaveLength(1)
    expect(assets.listSnapshots().snapshots).toHaveLength(1)
    expect(assets.state.accounts.find(account => account.id === accountId)?.deletedAt).toBeDefined()
    unwrap(await assets.resetLedger())
    expect(assets.state.portfolios).toEqual([])
    expect(assets.state.accounts).toEqual([])
    expect(assets.state.snapshots).toEqual([])
    expect(assets.state.drafts).toEqual([])
    expect(assets.state.plans).toEqual([])
    expect(assets.state.profiles).toEqual({})
    const reopened = new AssetService(ctx, { stateRoot: rootPath })
    expect(reopened.dashboard().accounts).toEqual([])
  })
})

describe('asset profiles and monitoring', () => {
  it('evaluates only saved targets and records their source', async () => {
    const assets = service()
    const draft = unwrap(await assets.upsertDraft(input([bank, broker]))).draft
    const { snapshot } = unwrap(await assets.confirmDraft({ id: draft.id }))
    const portfolioId = snapshot.accounts[0]!.portfolioId
    const { profile } = unwrap(await assets.saveProfile({
      portfolioId, purpose: '长期增值', baseCurrency: 'CNY', source: 'acceptedProposal', targets: [
        { dimension: 'class', key: 'equity', min: 60, max: 80 },
        { dimension: 'class', key: 'cash', min: 0, max: 10 },
      ],
    }))
    expect(profile.source).toBe('acceptedProposal')
    const dashboard = assets.dashboard({ portfolioId })
    expect(dashboard.drift.find(drift => drift.key === 'equity')?.status).toBe('below')
    expect(dashboard.drift.find(drift => drift.key === 'cash')?.status).toBe('above')
    expect(assets.dashboard().drift).toEqual([])
  })
})

describe('damaged state', () => {
  it('does not overwrite an unsupported state file', () => {
    const rootPath = root()
    writeFileSync(join(rootPath, 'state.json'), JSON.stringify({ version: 99, snapshots: [] }))
    const ctx = new Context()
    contexts.push(ctx)
    const assets = new AssetService(ctx, { stateRoot: rootPath })
    expect(assets.store.available).toBe(false)
    expect(readFileSync(join(rootPath, 'state.json'), 'utf8')).toContain('99')
  })
})
