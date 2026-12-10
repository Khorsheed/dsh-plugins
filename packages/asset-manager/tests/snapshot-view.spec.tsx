// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SnapshotView, snapshotPositionLayout } from '../src/client/SnapshotView.tsx'
import type { AssetPanelProps } from '../src/client/contract.ts'
import type { AssetSnapshot, AssetSnapshotAccount } from '../src/types.ts'

const account: AssetSnapshotAccount = {
  key: 'cmb-overview', accountId: 'account-cmb', portfolioId: 'portfolio-1', entryKind: 'account', name: '招商银行账户总览', institution: '招商银行', totalValue: 600, valuationCurrency: 'CNY', assetClass: 'cash',
  positions: [
    { key: 'direct-summary', entryKind: 'summary', name: '直接可用', value: 500, currency: 'CNY' },
    { key: 'deposit', entryKind: 'position', name: '活期存款（尾号5445）', value: 499.98, currency: 'CNY', assetClass: 'cash' },
    { key: 'small', entryKind: 'position', name: '账户（尾号6273）', value: 0.02, currency: 'CNY', assetClass: 'cash', includedInTotal: false, ignoreReason: 'small-amount' },
    { key: 'zero', entryKind: 'position', name: '朝朝宝', value: 0, currency: 'CNY', assetClass: 'cash', includedInTotal: false, ignoreReason: 'zero-amount' },
    { key: 'quick-summary', entryKind: 'summary', name: '快速赎回', value: 200, currency: 'CNY' },
    { key: 'product', entryKind: 'position', name: '朝朝盈2号', value: 100, currency: 'CNY', assetClass: 'fixed-income' },
  ],
}

const snapshot: AssetSnapshot = {
  id: 'snapshot-1', asOf: '2026-12-08', accounts: [account, { key: 'summary', accountId: 'account-summary', portfolioId: 'portfolio-1', entryKind: 'summary', name: '理财汇总', totalValue: 200, valuationCurrency: 'CNY' }], cashflow: { kind: 'none', amount: 0 }, sourceAttachments: [], createdAt: '2026-12-08T00:00:00.000Z',
}

function fixture() {
  const p = {
    useStore: <T,>(selector: (state: { rev: number }) => T) => selector({ rev: 0 }),
    t: (key: string) => key,
    getSnapshot: () => Promise.resolve({ ok: true as const, value: { ok: true as const, value: { snapshot } } }),
    actions: { land: vi.fn(), back: vi.fn() },
  } as unknown as AssetPanelProps
  return { p }
}

afterEach(cleanup)

describe('snapshot review', () => {
  it('groups only arithmetically verified subtotals and preserves other reconciliation evidence', async () => {
    const layout = snapshotPositionLayout(account)
    expect(layout.holdingCount).toBe(4)
    expect(layout.holdings).toHaveLength(3)
    expect(layout.holdings[0]?.positions.map(position => position.name)).toEqual(['活期存款（尾号5445）', '账户（尾号6273）'])
    expect(layout.reconciliation.map(position => position.name)).toEqual(['快速赎回'])

    const { p } = fixture()
    render(<SnapshotView p={p} snapshotId="snapshot-1" />)
    const group = await screen.findByRole('group', { name: '直接可用的对账汇总' })
    expect(within(group).getByText('对账汇总 · 2 项组成')).toBeDefined()
    expect(within(group).getByText('活期存款（尾号5445）')).toBeDefined()
    expect(within(group).getByText('账户（尾号6273）')).toBeDefined()
    expect(within(group).queryByText('朝朝宝')).toBeNull()
    expect(screen.getByText('朝朝宝')).toBeDefined()
    const reconciliation = screen.getByText('对账信息（1）').parentElement as HTMLDetailsElement
    expect(reconciliation.open).toBe(false)
    fireEvent.click(screen.getByText('对账信息（1）'))
    expect(reconciliation.open).toBe(true)
    expect(screen.getByText('快速赎回')).toBeDefined()
    const summaryAccount = screen.getByText('对账账户（1）').parentElement as HTMLDetailsElement
    expect(summaryAccount.open).toBe(false)
    fireEvent.click(screen.getByText('对账账户（1）'))
    expect(screen.getByText('理财汇总')).toBeDefined()
    expect(document.querySelector('[class*="summaryBadge"]')).toBeNull()
  })

  it('links snapshot evidence back to the current asset overview', async () => {
    const { p } = fixture()
    render(<SnapshotView p={p} snapshotId="snapshot-1" />)
    fireEvent.click(await screen.findByRole('button', { name: '查看当前资产' }))
    expect(p.actions.land).toHaveBeenCalledWith({ view: 'overview' })
  })
})
