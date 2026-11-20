import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { AssetService } from '../src/service.ts'
import type { AssetCashflow, AssetDraftInput, AssetOutcome } from '../src/types.ts'

const roots: string[] = []
const contexts: Context[] = []
function root(): string { const value = mkdtempSync(join(tmpdir(), 'dsh-assets-performance-')); roots.push(value); return value }
function service(): AssetService { const ctx = new Context(); contexts.push(ctx); return new AssetService(ctx, { stateRoot: root() }) }
function unwrap<T>(outcome: AssetOutcome<T>): T { if (!outcome.ok) throw new Error(outcome.message); return outcome.value }
function input(accounts: AssetDraftInput['accounts'], asOf: string, cashflow: AssetCashflow = { kind: 'none', amount: 0 }): AssetDraftInput { return { sessionId: 's1', asOf, accounts, cashflow } }
const bank = { name: '招商理财', institution: '招商银行', totalValue: 100000, valuationCurrency: 'CNY', assetClass: 'fixed-income' as const }
const broker = { name: '证券账户', institution: '富途证券', totalValue: 200000, valuationCurrency: 'CNY', assetClass: 'equity' as const, positions: [{ key: 'etf', name: '沪深300ETF', value: 200000, currency: 'CNY', assetClass: 'equity' as const }] }

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  for (const path of roots.splice(0)) rmSync(path, { recursive: true, force: true })
})

describe('asset performance', () => {
  it('computes TWR, XIRR and category contribution with no external cashflow', async () => {
    const assets = service()
    const first = unwrap(await assets.confirmDraft({ id: unwrap(await assets.upsertDraft(input([bank, broker], '2025-11-19'))).draft.id })).snapshot
    const second = unwrap(await assets.confirmDraft({ id: unwrap(await assets.upsertDraft(input([
      { ...bank, totalValue: 110000 },
      { ...broker, totalValue: 180000, positions: [{ ...broker.positions[0]!, value: 180000 }] },
    ], '2026-11-19'))).draft.id })).snapshot
    expect(second.accounts).toHaveLength(2)
    unwrap(await assets.saveProfile({
      portfolioId: first.accounts[0]!.portfolioId,
      purpose: '长期增值',
      baseCurrency: 'CNY',
      source: 'acceptedProposal',
      targets: [{ dimension: 'class', key: 'fixed-income', min: 50, max: 50 }, { dimension: 'class', key: 'equity', min: 50, max: 50 }],
      returnAssumptions: [{ key: 'fixed-income', min: 2, max: 4, asOf: '2026-11-19' }, { key: 'equity', min: 5, max: 8, asOf: '2026-11-19' }],
    }))
    const performance = assets.performance({ portfolioId: first.accounts[0]!.portfolioId })
    expect(performance.status).toBe('ready')
    expect(performance.period?.days).toBe(365)
    expect(performance.twr).toBeCloseTo(-3.3333333333, 6)
    expect(performance.xirr).toBeCloseTo(-3.3333333333, 6)
    expect(performance.cumulativeEstimatedReturn).toBe(-10000)
    expect(performance.maxDrawdown).toBeCloseTo(-3.3333333333, 6)
    expect(performance.categories.find(item => item.key === 'fixed-income')?.status).toBe('ready')
    expect(performance.categories.find(item => item.key === 'fixed-income')?.actualAnnualized).toBeCloseTo(10, 8)
    expect(performance.categories.find(item => item.key === 'fixed-income')?.contribution).toBeCloseTo(10 / 3, 8)
    expect(performance.categories.find(item => item.key === 'equity')?.status).toBe('ready')
    expect(performance.categories.find(item => item.key === 'equity')?.actualAnnualized).toBeCloseTo(-10, 8)
    expect(performance.categories.find(item => item.key === 'equity')?.contribution).toBeCloseTo(-20 / 3, 8)
    expect(performance.expectedPortfolio).toMatchObject({ status: 'ready', coveredWeight: 100, min: 3.5, max: 6 })
  })

  it('separates net contributions from return and marks category performance unavailable without class flows', async () => {
    const assets = service()
    const first = unwrap(await assets.confirmDraft({ id: unwrap(await assets.upsertDraft(input([bank], '2025-11-19'))).draft.id })).snapshot
    unwrap(await assets.confirmDraft({ id: unwrap(await assets.upsertDraft(input([{ ...bank, totalValue: 120000 }], '2026-11-19', { kind: 'net', amount: 20000 }))).draft.id }))
    const performance = assets.performance({ portfolioId: first.accounts[0]!.portfolioId })
    expect(performance.status).toBe('ready')
    expect(performance.twr).toBeCloseTo(0, 8)
    expect(performance.xirr).toBeCloseTo(0, 8)
    expect(performance.cumulativeEstimatedReturn).toBe(0)
    expect(performance.categories.find(item => item.key === 'fixed-income')).toMatchObject({ status: 'insufficient', reason: '外部现金流尚未按类别拆分，不能准确计算类别年化' })
  })

  it('uses account edit events in the performance timeline while keeping original snapshots unchanged', async () => {
    const assets = service()
    const first = unwrap(await assets.confirmDraft({ id: unwrap(await assets.upsertDraft(input([bank], '2025-11-19'))).draft.id })).snapshot
    unwrap(await assets.editAccount({ id: first.accounts[0]!.accountId, expectedRevision: assets.dashboard().accounts[0]!.revision, asOf: '2025-12-19', patch: { totalValue: 110000 } }))
    unwrap(await assets.confirmDraft({ id: unwrap(await assets.upsertDraft(input([{ ...bank, totalValue: 120000 }], '2026-11-19'))).draft.id }))
    const performance = assets.performance({ portfolioId: first.accounts[0]!.portfolioId })
    expect(performance.status).toBe('ready')
    expect(performance.twr).toBeCloseTo(20, 8)
    expect(performance.xirr).toBeCloseTo(20, 8)
    expect(assets.getSnapshot({ id: first.id })).toMatchObject({ value: { snapshot: { accounts: [{ totalValue: 100000 }] } } })
  })

  it('returns explicit insufficient reasons instead of fabricated zero returns', async () => {
    const assets = service()
    const first = unwrap(await assets.confirmDraft({ id: unwrap(await assets.upsertDraft(input([bank], '2026-11-18', { kind: 'unknown', amount: 0 }))).draft.id })).snapshot
    unwrap(await assets.confirmDraft({ id: unwrap(await assets.upsertDraft(input([{ ...bank, totalValue: 110000 }], '2026-11-19'))).draft.id }))
    expect(assets.performance({ portfolioId: first.accounts[0]!.portfolioId })).toMatchObject({ status: 'insufficient', reason: '2026-11-18：存在未说明的资金进出' })
    const { portfolio } = unwrap(await assets.createPortfolio({ name: '外币组合', purpose: '长期增值' }))
    const foreign = unwrap(await assets.confirmDraft({ id: unwrap(await assets.upsertDraft(input([{ name: '美元现金', portfolioId: portfolio.id, totalValue: 10000, valuationCurrency: 'USD' }], '2026-11-19'))).draft.id })).snapshot
    unwrap(await assets.confirmDraft({ id: unwrap(await assets.upsertDraft(input([{ name: '美元现金', portfolioId: portfolio.id, totalValue: 11000, valuationCurrency: 'USD' }], '2026-11-20'))).draft.id }))
    expect(assets.performance({ portfolioId: foreign.accounts[0]!.portfolioId })).toMatchObject({ status: 'insufficient', reason: '2026-11-19：美元现金 缺少同期折算值' })
  })

  it('marks short histories as estimates and computes maximum drawdown from the return index', async () => {
    const assets = service()
    const first = unwrap(await assets.confirmDraft({ id: unwrap(await assets.upsertDraft(input([bank], '2026-01-01'))).draft.id })).snapshot
    unwrap(await assets.confirmDraft({ id: unwrap(await assets.upsertDraft(input([{ ...bank, totalValue: 120000 }], '2026-02-01'))).draft.id }))
    unwrap(await assets.confirmDraft({ id: unwrap(await assets.upsertDraft(input([{ ...bank, totalValue: 90000 }], '2026-03-01'))).draft.id }))
    const performance = assets.performance({ portfolioId: first.accounts[0]!.portfolioId })
    expect(performance.status).toBe('ready')
    expect(performance.estimated).toBe(true)
    expect(performance.maxDrawdown).toBeCloseTo(-25, 8)
    expect(performance.cumulativeEstimatedReturn).toBe(-10000)
    expect(performance.notes.join(' ')).toContain('区间较短')
  })
})
