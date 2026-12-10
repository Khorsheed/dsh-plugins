import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { AssetService } from '../src/service.ts'
import type { AssetDraftInput, AssetOutcome } from '../src/types.ts'

const roots: string[] = []
const contexts: Context[] = []
function root(): string { const value = mkdtempSync(join(tmpdir(), 'dsh-assets-operations-')); roots.push(value); return value }
function service(): AssetService { const ctx = new Context(); contexts.push(ctx); return new AssetService(ctx, { stateRoot: root() }) }
function unwrap<T>(outcome: AssetOutcome<T>): T { if (!outcome.ok) throw new Error(outcome.message); return outcome.value }
function input(accounts: AssetDraftInput['accounts'], asOf = '2026-11-16'): AssetDraftInput { return { sessionId: 's1', asOf, accounts, cashflow: { kind: 'none', amount: 0 } }
}
const bank = { name: '招商理财', institution: '招商银行', totalValue: 100000, valuationCurrency: 'CNY', assetClass: 'fixed-income' as const }

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  for (const path of roots.splice(0)) rmSync(path, { recursive: true, force: true })
})

describe('current ledger and operation history', () => {
  it('edits the current account without rewriting the source snapshot and appends an undo event', async () => {
    const assets = service()
    const snapshot = unwrap(await assets.confirmDraft({ id: unwrap(await assets.upsertDraft(input([bank]))).draft.id })).snapshot
    const accountId = snapshot.accounts[0]!.accountId
    const before = assets.dashboard().accounts[0]!
    const edited = unwrap(await assets.editAccount({
      id: accountId,
      expectedRevision: before.revision,
      asOf: '2026-11-19',
      reason: '补充机构并修正余额',
      patch: { institution: '富途证券', totalValue: 120000 },
    }))
    expect(assets.dashboard().accounts[0]?.latest).toMatchObject({ institution: '富途证券', totalValue: 120000 })
    expect(assets.getSnapshot({ id: snapshot.id })).toMatchObject({ ok: true, value: { snapshot: { accounts: [{ institution: '招商银行', totalValue: 100000 }] } } })
    const stale = await assets.editAccount({ id: accountId, expectedRevision: before.revision, asOf: '2026-11-19', patch: { totalValue: 1 } })
    expect(!stale.ok && stale.message).toContain('新截图或另一次修改')
    const detail = unwrap(assets.getOperation({ id: `event:${edited.event.id}` })).detail
    expect(detail.operation.kind).toBe('edit')
    expect(detail.changes.map(change => change.field)).toContain('institution')
    const undone = unwrap(await assets.undoAccountEdit({ id: edited.event.id, expectedRevision: assets.dashboard().accounts[0]!.revision }))
    expect(undone.event.revertsEventId).toBe(edited.event.id)
    expect(assets.dashboard().accounts[0]?.latest).toMatchObject({ institution: '招商银行', totalValue: 100000 })
    expect(assets.listOperations().operations.map(operation => operation.kind).sort()).toEqual(['edit', 'import', 'undo-edit'].sort())
    expect(assets.getSnapshot({ id: snapshot.id })).toMatchObject({ ok: true })
  })

  it('reuses the same account by account hint and does not overwrite it with an old form', async () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime('2026-11-20T00:00:00.000Z')
      const assets = service()
      const first = unwrap(await assets.confirmDraft({ id: unwrap(await assets.upsertDraft(input([{ ...bank, accountHint: '尾号 5445' }]))).draft.id })).snapshot
      const accountId = first.accounts[0]!.accountId
      const before = assets.dashboard().accounts[0]!
      unwrap(await assets.editAccount({ id: accountId, expectedRevision: before.revision, asOf: '2026-11-17', patch: { institution: '富途证券' } }))
      const next = unwrap(await assets.upsertDraft(input([{ ...bank, accountHint: '5445', totalValue: 130000 }], '2026-11-19'))).draft
      expect(next.accounts[0]?.accountId).toBe(accountId)
      unwrap(await assets.confirmDraft({ id: next.id }))
      expect(assets.state.accounts).toHaveLength(1)
      expect(assets.dashboard().accounts[0]?.latest).toMatchObject({ totalValue: 130000, institution: '招商银行' })
      const stale = await assets.editAccount({ id: accountId, expectedRevision: assets.dashboard().accounts[0]!.revision, asOf: '2026-11-18', patch: { totalValue: 140000 } })
      expect(stale.ok).toBe(true)
      expect(assets.dashboard().accounts[0]?.latest.totalValue).toBe(140000)
    } finally {
      vi.useRealTimers()
    }
  })

  it('rejects ambiguous account matching instead of silently creating a duplicate', async () => {
    const assets = service()
    const first = unwrap(await assets.confirmDraft({ id: unwrap(await assets.upsertDraft(input([
      { ...bank, accountHint: '1111' },
      { ...bank, accountHint: '2222' },
    ]))).draft.id })).snapshot
    expect(first.accounts).toHaveLength(2)
    const matched = unwrap(await assets.upsertDraft(input([{ ...bank, accountHint: '2222', totalValue: 110000 }], '2026-11-19'))).draft
    expect(matched.accounts[0]?.accountId).toBe(first.accounts[1]!.accountId)
    const ambiguous = unwrap(await assets.upsertDraft(input([{ ...bank, totalValue: 120000 }], '2026-11-20'))).draft
    const result = await assets.confirmDraft({ id: ambiguous.id })
    expect(!result.ok && result.error).toBe('unresolved')
    expect(assets.state.accounts).toHaveLength(2)
  })

  it('keeps imports, edits, plan adoption and removal in one operation stream', async () => {
    const assets = service()
    const snapshot = unwrap(await assets.confirmDraft({ id: unwrap(await assets.upsertDraft(input([bank]))).draft.id })).snapshot
    const accountId = snapshot.accounts[0]!.accountId
    const portfolioId = snapshot.accounts[0]!.portfolioId
    const plan = unwrap(await assets.proposePlan({
      portfolioId,
      purpose: '长期增值',
      title: '流动性优先',
      summary: '先覆盖一年支出，再安排长期资产。',
      targets: [{ dimension: 'class', key: 'cash', min: 15, max: 20 }],
      returnAssumptions: [{ key: 'cash', min: 1, max: 2, asOf: '2026-11-19', source: '示例假设' }],
      transition: ['先保留应急资金'],
      assumptions: ['资金记录完整'],
      risks: ['可能牺牲部分收益'],
      expectedAnnualReturn: { min: 5, max: 7 },
      baseCurrency: 'CNY',
    })).plan
    unwrap(await assets.adoptPlan({ id: plan.id }))
    expect(assets.listOperations().operations.filter(operation => operation.kind === 'plan-adopt')).toHaveLength(1)
    expect(assets.listOperations().operations.some(operation => operation.kind === 'profile')).toBe(false)
    unwrap(await assets.editAccount({ id: accountId, expectedRevision: assets.dashboard().accounts[0]!.revision, asOf: '2026-11-19', patch: { institution: '富途证券' } }))
    expect(assets.listOperations({ accountId }).operations.map(operation => operation.kind).sort()).toEqual(['edit', 'import'].sort())
    unwrap(await assets.deleteAccount({ id: accountId }))
    expect(assets.dashboard().accounts).toEqual([])
    expect(assets.listOperations().operations.map(operation => operation.kind)).toContain('remove')
    expect(assets.getSnapshot({ id: snapshot.id })).toMatchObject({ ok: true })
  })

  it('includes the new account amount in first-import changes', async () => {
    const assets = service()
    const snapshot = unwrap(await assets.confirmDraft({ id: unwrap(await assets.upsertDraft(input([bank]))).draft.id })).snapshot
    const detail = unwrap(assets.getOperation({ id: `snapshot:${snapshot.id}` })).detail
    expect(detail.changes).toHaveLength(1)
    expect(detail.changes[0]).toMatchObject({ field: 'account', after: { name: bank.name, totalValue: 100000, valuationCurrency: 'CNY' } })
    expect(detail.changes[0]?.before).toBeUndefined()
  })

  it('preserves unchanged position conversions when only the institution changes', async () => {
    const assets = service()
    const account = {
      name: '保证金综合账户', institution: undefined, totalValue: 64829.8, valuationCurrency: 'HKD', valueInBase: 55105.33, cash: 2533.8,
      fxConversion: { pair: 'HKD/CNY', rate: 0.85, asOf: '2026-11-18', source: 'test' },
      positions: [{ key: 'tencent', name: '腾讯控股', instrumentKey: '0700.HK', quantity: 164, valuationMode: 'market' as const, value: 61172, valueInBase: 51996.2, currency: 'HKD', assetClass: 'equity' as const, fxConversion: { pair: 'HKD/CNY', rate: 0.85, asOf: '2026-11-18', source: 'test' } }],
    }
    const snapshot = unwrap(await assets.confirmDraft({ id: unwrap(await assets.upsertDraft(input([account]))).draft.id })).snapshot
    const edited = unwrap(await assets.editAccount({ id: snapshot.accounts[0]!.accountId, expectedRevision: assets.dashboard().accounts[0]!.revision, asOf: '2026-11-19', patch: { institution: '富途证券（香港）' } }))
    expect(edited.event.changes.map(change => change.field)).toEqual(['institution', 'asOf'])
    expect(assets.dashboard().accounts[0]?.latest.positions?.[0]).toMatchObject({ value: 61172, valueInBase: 51996.2, fxConversion: { pair: 'HKD/CNY', rate: 0.85 } })
    unwrap(await assets.undoAccountEdit({ id: edited.event.id, expectedRevision: assets.dashboard().accounts[0]!.revision }))
    expect(assets.dashboard().accounts[0]?.account.institution).toBeUndefined()
    expect(assets.dashboard().accounts[0]?.latest.institution).toBeUndefined()
    expect(assets.dashboard().accounts[0]?.latest.positions?.[0]?.valueInBase).toBe(51996.2)
  })
})
