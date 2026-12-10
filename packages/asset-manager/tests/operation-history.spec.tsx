// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { OperationDetail } from '../src/client/OperationHistory.tsx'
import type { AssetPanelProps } from '../src/client/contract.ts'
import type { AssetOperationDetail, AssetSnapshotAccount } from '../src/types.ts'

const account: AssetSnapshotAccount = { key: 'cmb', accountId: 'account-cmb', portfolioId: 'portfolio-1', entryKind: 'account', name: '招商银行账户总览', institution: '招商银行', totalValue: 1000, valuationCurrency: 'CNY' }
const detail: AssetOperationDetail = {
  operation: { id: 'snapshot:snapshot-1', kind: 'import', portfolioId: 'portfolio-1', accountIds: [account.accountId], asOf: '2026-12-08', createdAt: '2026-12-10T10:10:00.000Z', title: '上传截图，完成一次资产盘点', summary: '1 个账户 · 1 张来源截图' },
  snapshot: { id: 'snapshot-1', asOf: '2026-12-08', accounts: [account], cashflow: { kind: 'none', amount: 0 }, sourceAttachments: [], createdAt: '2026-12-08T00:00:00.000Z' },
  changes: [{ accountId: account.accountId, field: 'account', after: account }],
}

function fixture() {
  const p = {
    useStore: <T,>(selector: (state: { rev: number }) => T) => selector({ rev: 0 }),
    t: (key: string) => key,
    getOperation: () => Promise.resolve({ ok: true as const, value: { ok: true as const, value: { detail } } }),
    dashboard: () => Promise.resolve({ ok: true as const, value: { accounts: [] } }),
    actions: { back: vi.fn() },
  } as unknown as AssetPanelProps
  return { p }
}

afterEach(cleanup)

describe('operation history', () => {
  it('shows the new account name and amount instead of a bare account label', async () => {
    const { p } = fixture()
    render(<OperationDetail p={p} operationId="snapshot:snapshot-1" />)
    expect(await screen.findByText('新建账户')).toBeDefined()
    expect(screen.getByText('招商银行账户总览 · ¥1,000.00')).toBeDefined()
    expect(screen.queryByText(/"accountId"/)).toBeNull()
  })
})
