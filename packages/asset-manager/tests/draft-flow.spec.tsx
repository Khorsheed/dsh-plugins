// @vitest-environment jsdom

import { useSyncExternalStore } from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DraftView } from '../src/client/AssetPanel.tsx'
import { assetDraftWarnings } from '../src/analysis.ts'
import { applyDraftValuation, convertDraftPosition, MANUAL_VALUATION_SOURCE, repriceDraftAccount } from '../src/draft-valuation.ts'
import type { AssetPanelProps } from '../src/client/contract.ts'
import type { AssetDraftAccountPatch, AssetDraftPositionPatch, AssetImportDraft } from '../src/types.ts'
import { rowIssue, type DraftRow } from '../src/client/draft-rows.ts'

function expand(name: string, parent?: string): void {
  if (parent !== undefined) {
    const summary = document.querySelector(`summary[aria-label="${parent}的明细"]`)
    if (summary?.parentElement instanceof HTMLDetailsElement && !summary.parentElement.open) fireEvent.click(summary)
  }
  const button = screen.queryByRole('button', { name: `编辑${name}` })
  if (button !== null) fireEvent.click(button)
}

const remoteValue = <T,>(value: T) => ({ ok: true as const, value })
const remoteOutcome = <T,>(value: T) => remoteValue({ ok: true as const, value })
const valueAnswer = <T,>(value: T) => Promise.resolve(remoteValue(value))
const outcomeAnswer = <T,>(value: T) => Promise.resolve(remoteOutcome(value))
const rates = {
  'GBP/CNY': { pair: 'GBP/CNY', base: 'GBP', quote: 'CNY', rate: 8.6558, asOf: '2026-12-07', fetchedAt: '2026-12-08T00:00:00.000Z', source: 'test-fx' },
  'HKD/CNY': { pair: 'HKD/CNY', base: 'HKD', quote: 'CNY', rate: 0.9, asOf: '2026-12-07', fetchedAt: '2026-12-08T00:00:00.000Z', source: 'test-fx' },
}
const quotes = { '0700.HK': { instrumentKey: '0700.HK', price: 380, currency: 'HKD', asOf: '2026-12-08', fetchedAt: '2026-12-08T00:00:00.000Z', source: 'test-quote', priceKind: 'unadjusted' as const } }

const hkSources = [
  { attachmentId: 'hk-1', mediaType: 'image/png', bytes: 5, width: 10, height: 10 },
  { attachmentId: 'hk-2', mediaType: 'image/png', bytes: 5, width: 10, height: 10 },
] as const

afterEach(cleanup)

function fixture() {
  let draft: AssetImportDraft = {
    id: 'draft-1', sessionId: 's1', asOf: '2026-12-08', status: 'open', resolved: [], cashflow: { kind: 'none', amount: 0 }, createdAt: '2026-12-08T00:00:00.000Z', updatedAt: '2026-12-08T00:00:00.000Z',
    accounts: [
      { key: 'cny', name: '人民币账户', institution: '招商银行', totalValue: 1000, sourceTotalValue: 1000, valuationCurrency: 'CNY', valueInBase: 1000, assetClass: 'cash', sourceAttachments: [{ attachmentId: 'image-1', mediaType: 'image/png', bytes: 5, width: 10, height: 10 }] },
      { key: 'gbp', name: '英镑账户', totalValue: 100, sourceTotalValue: 100, valuationCurrency: 'GBP', assetClass: 'cash' },
      { key: 'broker', name: '证券账户', institution: '富途证券（香港）', totalValue: 62172, sourceTotalValue: 62172, valuationCurrency: 'HKD', cash: 1000, sourceAttachments: hkSources, positions: [{ key: 'tencent', name: '腾讯控股', instrumentKey: '0700.HK', quantity: 164, valuationMode: 'market', value: 61172, currency: 'HKD', assetClass: 'equity', sourceAttachments: [hkSources[1]] }] },
      { key: 'small', name: '小额现金', institution: '招商银行', totalValue: 0.5, sourceTotalValue: 0.5, valuationCurrency: 'CNY', assetClass: 'cash', includedInTotal: false, ignoreReason: 'small-amount' },
      { key: 'summary', name: '账户汇总', totalValue: 999999, valuationCurrency: 'CNY', entryKind: 'summary', includedInTotal: false },
    ],
  }
  let rev = 0, tick = 0
  const listeners = new Set<() => void>()
  const useStore = <T,>(selector: (state: { rev: number }) => T): T => useSyncExternalStore(listener => { listeners.add(listener); return () => listeners.delete(listener) }, () => selector({ rev }))
  const refresh = (): void => { rev += 1; for (const listener of listeners) listener() }
  const touch = (): void => { tick += 1; draft = { ...draft, updatedAt: `2026-12-08T01:00:${String(tick).padStart(2, '0')}.000Z` } }
  const refreshValuation = (): void => { draft = { ...draft, accounts: applyDraftValuation(draft.accounts, quotes, rates) }; touch() }
  const p = {
    useStore,
    t: (key: string) => key,
    getDraft: () => outcomeAnswer({ draft, warnings: assetDraftWarnings(draft) }),
    listSnapshots: () => valueAnswer({ snapshots: [] }),
    dashboard: () => valueAnswer({ accounts: [] }),
    refreshDraftValuation: () => { refreshValuation(); return outcomeAnswer({ draft, errors: [], refreshedAt: '2026-12-08T01:00:00.000Z' }) },
    updateDraftAccount: (_id: string, key: string, patch: AssetDraftAccountPatch) => {
      draft = { ...draft, accounts: draft.accounts.map(account => {
        if (account.key !== key) return account
        const amountChanged = patch.totalValue !== undefined || patch.valuationCurrency !== undefined
        const next = { ...account, ...patch, ...(patch.totalValue === undefined ? {} : { sourceTotalValue: patch.totalValue }), ...(amountChanged ? { valueInBase: undefined, fxConversion: undefined } : {}), ...(patch.fxConversion === undefined ? {} : { fxConversion: { ...patch.fxConversion, source: MANUAL_VALUATION_SOURCE } }) }
        return repriceDraftAccount(next, rates)
      }) }
      touch(); return outcomeAnswer({ draft })
    },
    updateDraftPosition: (_id: string, accountKey: string, positionKey: string, patch: AssetDraftPositionPatch) => {
      draft = { ...draft, accounts: draft.accounts.map(account => {
        if (account.key !== accountKey) return account
        const positions = account.positions?.map(position => {
          if (position.key !== positionKey) return position
          const nativeChanged = patch.value !== undefined || patch.currency !== undefined || patch.quantity !== undefined || patch.marketPrice !== undefined || patch.instrumentKey !== undefined
          const next = { ...position, ...patch, ...(nativeChanged ? { valueInBase: undefined, fxConversion: undefined } : {}), ...(patch.marketPrice === undefined ? {} : { marketPriceSource: MANUAL_VALUATION_SOURCE, marketPriceAsOf: draft.asOf }) }
          const price = next.marketPrice ?? quotes['0700.HK'].price
          const priced = next.valuationMode === 'market' && next.quantity !== undefined ? { ...next, marketValue: next.quantity * price } : next
          return convertDraftPosition(priced, next.currency ?? account.valuationCurrency, rates)
        })
        return repriceDraftAccount({ ...account, positions }, rates)
      }) }
      touch(); return outcomeAnswer({ draft })
    },
    setDraftInclusion: (_id: string, included: boolean) => {
      draft = { ...draft, accounts: draft.accounts.map(account => account.entryKind === 'summary' ? account : { ...account, includedInTotal: included, positions: account.positions?.map(position => ({ ...position, includedInTotal: included })) }) }
      touch(); return outcomeAnswer({ draft })
    },
    resolveDraft: (_id: string, keys: readonly string[]) => { draft = { ...draft, resolved: [...new Set([...draft.resolved, ...keys])] }; return outcomeAnswer({ draft }) },
    confirmDraft: () => outcomeAnswer({ snapshot: { id: 'snapshot-1' } }),
    discardDraft: () => outcomeAnswer({ id: draft.id }),
    updateDraftCashflow: () => outcomeAnswer({ draft }),
    readAttachment: () => outcomeAnswer({ data: 'aGVsbG8=', mediaType: 'image/png' }),
    actions: { refresh, land: vi.fn(), back: vi.fn(), home: vi.fn() },
  } as unknown as AssetPanelProps
  return { p, draft: () => draft }
}

describe('single-table draft review', () => {
  it('automatically values accounts and positions while preserving source amounts and on-demand images', async () => {
    const { p, draft } = fixture()
    render(<DraftView p={p} draftId="draft-1" />)
    const total = await within(await screen.findByRole('region', { name: '预计入账合计' })).findByText('¥58,853.58')
    expect(total).toBeDefined()
    expect(draft().accounts.find(account => account.key === 'broker')).toMatchObject({ totalValue: 63320, sourceTotalValue: 62172 })
    expect(draft().accounts.find(account => account.key === 'broker')?.positions?.[0]).toMatchObject({ value: 61172, marketValue: 62320, marketPrice: 380 })
    expect(screen.queryByRole('button', { name: '预览外币折算' })).toBeNull()
    expect(screen.queryByRole('button', { name: '采用这些汇率' })).toBeNull()
    expect(screen.queryByRole('button', { name: '建议忽略' })).toBeNull()
    expect(screen.queryByRole('spinbutton')).toBeNull()
    expect(screen.queryByRole('textbox', { name: '人民币账户的CNY兑人民币汇率' })).toBeNull()
    expect(screen.queryByRole('textbox', { name: '人民币账户的原币金额' })).toBeNull()
    expect(screen.queryByText('小额现金')).toBeNull()
    expect(screen.queryByText('账户汇总')).toBeNull()
    expect(document.querySelectorAll('.reviewTable img')).toHaveLength(0)
    expect(within(screen.getByRole('table', { name: '资产明细表' })).getByRole('columnheader', { name: '资产' }).parentElement?.textContent).toBe('资产金额状态操作')
    fireEvent.click(screen.getByRole('button', { name: '未纳入 1' }))
    expect(screen.getByText('小额现金')).toBeDefined()
    expect(screen.queryByText('账户汇总')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '全部 6' }))
    const reconciliation = document.querySelector('summary[aria-label="账户汇总的对账信息"]')!
    expect(reconciliation.textContent).toBe('对账信息（1）')
    expect((reconciliation.parentElement as HTMLDetailsElement).open).toBe(false)
    fireEvent.click(reconciliation)
    const summaryRow = screen.getByText('账户汇总').closest('[role="row"]')!
    expect(within(summaryRow).getByText('仅对账')).toBeDefined()
    expect(within(summaryRow).queryByText('不纳入')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '已纳入 4 项', title: '点击展开全部纳入明细' }))
    expect(screen.queryByText('小额现金')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '查看人民币账户的来源截图' }))
    expect(await screen.findByRole('img', { name: '资产来源截图 1' })).toBeDefined()
  })

  it('collapses child positions into account details without losing access', async () => {
    const { p, draft } = fixture()
    draft().accounts.push({ key: 'hsbc', name: 'HSBC 英国账户', institution: 'HSBC', totalValue: 102.2, valuationCurrency: 'GBP', valueInBase: 886.01, assetClass: 'cash', positions: [{ key: 'premier', name: 'PREMIER BANK（尾号5823）', value: 102.2, currency: 'GBP', valueInBase: 886.01, assetClass: 'cash' }] })
    render(<DraftView p={p} draftId="draft-1" />)
    expect(await screen.findByText('HSBC 英国账户')).toBeDefined()
    const details = document.querySelector('summary[aria-label="HSBC 英国账户的明细"]')!.parentElement as HTMLDetailsElement
    expect(details.open).toBe(false)
    expect(details.querySelector('summary')!.textContent).toBe('明细（1）')
    expect(document.querySelector('summary[aria-label="证券账户的明细"]')!.textContent).toBe('明细（1）')
    expand('PREMIER BANK（尾号5823）', 'HSBC 英国账户')
    expect(details.open).toBe(true)
    const row = screen.getByText('PREMIER BANK（尾号5823）').closest('[role="row"]')!
    expect(row.className).toContain('reviewChildRow')
    expect(within(row).getByText('GBP 102.20')).toBeDefined()
    expect(within(row).getByText('同上方机构')).toBeDefined()
    expect(within(row).getByTitle('在上方汇总处统一修改')).toBeDefined()
    const brokerDetails = document.querySelector('summary[aria-label="证券账户的明细"]')!.parentElement as HTMLDetailsElement
    const total = within(screen.getByRole('region', { name: '预计入账合计' })).getByText(/^¥/).textContent
    fireEvent.click(screen.getByRole('button', { name: '已纳入 6 项', title: '点击展开全部纳入明细' }))
    expect(details.open).toBe(true)
    expect(brokerDetails.open).toBe(true)
    expect(screen.getByText('腾讯控股')).toBeDefined()
    expect(within(screen.getByRole('region', { name: '预计入账合计' })).getByText(/^¥/).textContent).toBe(total)
    fireEvent.click(screen.getByRole('button', { name: '全部 8' }))
    expect(screen.getByText('小额现金')).toBeDefined()
    expect(draft().accounts.find(account => account.key === 'hsbc')?.totalValue).toBe(102.2)
  })

  it('uses position-specific sources and saves checkbox changes without changing valuation', async () => {
    const { p, draft } = fixture()
    render(<DraftView p={p} draftId="draft-1" />)
    expect(await within(await screen.findByRole('region', { name: '预计入账合计' })).findByText('¥58,853.58')).toBeDefined()
    const baseValue = draft().accounts.find(account => account.key === 'broker')?.positions?.[0]?.valueInBase
    expand('腾讯控股', '证券账户')
    fireEvent.click(screen.getByRole('button', { name: '查看腾讯控股的来源截图' }))
    expect(await screen.findByRole('img', { name: '资产来源截图 1' })).toBeDefined()
    expect(screen.getAllByRole('img')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: '选择其他截图' }))
    const first = await screen.findByRole('checkbox', { name: '用于「腾讯控股」的截图 1' })
    const second = screen.getByRole('checkbox', { name: '用于「腾讯控股」的截图 2' })
    expect((first as HTMLInputElement).checked).toBe(false)
    expect((second as HTMLInputElement).checked).toBe(true)
    fireEvent.click(first)
    await vi.waitFor(() => expect(draft().accounts.find(account => account.key === 'broker')?.positions?.[0]?.sourceAttachments?.map(ref => ref.attachmentId)).toEqual(['hk-1', 'hk-2'])
    )
    await vi.waitFor(() => expect((screen.getByRole('checkbox', { name: '用于「腾讯控股」的截图 1' }) as HTMLInputElement).checked).toBe(true))
    fireEvent.click(screen.getByRole('checkbox', { name: '用于「腾讯控股」的截图 2' }))
    await vi.waitFor(() => expect(draft().accounts.find(account => account.key === 'broker')?.positions?.[0]?.sourceAttachments?.map(ref => ref.attachmentId)).toEqual(['hk-1']))
    expect(draft().accounts.find(account => account.key === 'broker')?.positions?.[0]?.valueInBase).toBe(baseValue)
    fireEvent.click(screen.getByRole('button', { name: '完成选择' }))
    await vi.waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(1))
    fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    await vi.waitFor(() => expect(screen.getByRole('button', { name: '查看腾讯控股的来源截图' }).textContent).toBe('查看截图'))
  })

  it('lets accounts choose their own source images without changing totals', async () => {
    const { p, draft } = fixture()
    const second = { attachmentId: 'image-2', mediaType: 'image/png', bytes: 5, width: 10, height: 10 }
    Object.assign(draft().accounts[0]!, { sourceAttachments: [...draft().accounts[0]!.sourceAttachments!, second] })
    render(<DraftView p={p} draftId="draft-1" />)
    expect(await within(await screen.findByRole('region', { name: '预计入账合计' })).findByText('¥58,853.58')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: '查看人民币账户的来源截图' }))
    expect(await screen.findAllByRole('img')).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: '选择其他截图' }))
    fireEvent.click(await screen.findByRole('checkbox', { name: '用于「人民币账户」的截图 1' }))
    await vi.waitFor(() => expect(draft().accounts[0]?.sourceAttachments?.map(ref => ref.attachmentId)).toEqual(['image-2']))
    expect(draft().accounts[0]?.totalValue).toBe(1000)
    fireEvent.click(screen.getByRole('button', { name: '完成选择' }))
    await vi.waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(1))
  })

  it('recalculates totals from edited prices, amounts and rates without overwriting manual corrections', async () => {
    const { p } = fixture()
    render(<DraftView p={p} draftId="draft-1" />)
    expect(await within(await screen.findByRole('region', { name: '预计入账合计' })).findByText('¥58,853.58')).toBeDefined()
    expand('腾讯控股', '证券账户')
    expand('人民币账户')
    expand('英镑账户')
    const price = screen.getByRole('textbox', { name: '腾讯控股的股价' })
    fireEvent.change(price, { target: { value: '400' } }); fireEvent.blur(price)
    expect(await within(screen.getByRole('region', { name: '预计入账合计' })).findByText('¥61,805.58')).toBeDefined()
    expect(screen.getByText('原币市值：HKD 65,600.00')).toBeDefined()
    expect(screen.getByText('截图总额：HKD 62,172.00')).toBeDefined()
    const amount = screen.getByRole('textbox', { name: '人民币账户的原币金额' })
    fireEvent.change(amount, { target: { value: '1200' } }); fireEvent.blur(amount)
    expect(await within(screen.getByRole('region', { name: '预计入账合计' })).findByText('¥62,005.58')).toBeDefined()
    const rate = screen.getByRole('textbox', { name: '英镑账户的GBP兑人民币汇率' })
    fireEvent.change(rate, { target: { value: '9' } }); fireEvent.blur(rate)
    expect(await within(screen.getByRole('region', { name: '预计入账合计' })).findByText('¥62,040.00')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: '重新查询' }))
    expect(await screen.findByDisplayValue('400')).toBeDefined()
    expect(screen.getByDisplayValue('9')).toBeDefined()
    expect(within(screen.getByRole('region', { name: '预计入账合计' })).getByText('¥62,040.00')).toBeDefined()
  })

  it('uses inclusion checkboxes and explains the snapshot before saving', async () => {
    const { p } = fixture()
    render(<DraftView p={p} draftId="draft-1" />)
    expect(await within(await screen.findByRole('region', { name: '预计入账合计' })).findByText('¥58,853.58')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: '未纳入 1' }))
    const small = screen.getByRole('checkbox', { name: '纳入小额现金' })
    expect((small as HTMLInputElement).checked).toBe(false)
    fireEvent.click(small)
    expect(await within(screen.getByRole('region', { name: '预计入账合计' })).findByText('¥58,854.08')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: '已纳入 5 项', title: '点击展开全部纳入明细' }))
    fireEvent.click(screen.getByRole('checkbox', { name: '纳入小额现金' }))
    expect(await within(screen.getByRole('region', { name: '预计入账合计' })).findByText('¥58,853.58')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: '确认并保存 ¥58,853.58' }))
    expect(await screen.findByRole('heading', { name: '按当前结果生成快照？' })).toBeDefined()
    expect(screen.getByText('将保存 3 条资产记录，人民币估值合计 ¥58,853.58。')).toBeDefined()
    expect(screen.getByText('1 项未勾选，不会进入资产。')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: '确认保存' }))
    await vi.waitFor(() => expect(p.actions.land).toHaveBeenCalledWith({ view: 'snapshot', snapshotId: 'snapshot-1' }))
  })

  it('uses screenshot amounts for non-equity products marked as market without a security code', async () => {
    const { p, draft } = fixture()
    draft().accounts.push({ key: 'fund', name: '英镑理财账户', institution: '中国银行', totalValue: 100, sourceTotalValue: 100, valueInBase: 865.58, valuationCurrency: 'GBP', cash: 0, positions: [{ key: 'fund-position', name: '英镑理财', quantity: 100, valuationMode: 'market', value: 100, valueInBase: 865.58, currency: 'GBP', assetClass: 'fixed-income' }] })
    render(<DraftView p={p} draftId="draft-1" />)
    expect(await within(await screen.findByRole('region', { name: '预计入账合计' })).findByText('¥59,719.16')).toBeDefined()
    expect(screen.queryByRole('textbox', { name: '英镑理财的原币金额' })).toBeNull()
    expand('英镑理财', '英镑理财账户')
    expect(screen.getByRole('textbox', { name: '英镑理财的原币金额' })).toBeDefined()
    expect(screen.queryByRole('textbox', { name: '英镑理财的股价' })).toBeNull()
    expect(screen.queryByRole('textbox', { name: '英镑理财的证券代码' })).toBeNull()
    const row = screen.getByText('英镑理财').closest('[role="row"]')!
    expect(within(row).getByText('已纳入')).toBeDefined()
    expect(within(row).queryByText('代码/数量待补')).toBeNull()
    expect((screen.getByRole('button', { name: '确认并保存 ¥59,719.16' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('blocks saving invalid numeric input instead of stepping an amount', async () => {
    const { p } = fixture()
    render(<DraftView p={p} draftId="draft-1" />)
    expect(await within(await screen.findByRole('region', { name: '预计入账合计' })).findByText('¥58,853.58')).toBeDefined()
    expand('人民币账户')
    const input = screen.getByRole('textbox', { name: '人民币账户的原币金额' })
    fireEvent.change(input, { target: { value: 'abc' } }); fireEvent.blur(input)
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect((screen.getByRole('button', { name: '确认并保存 ¥58,853.58' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText('请输入有效的非负数值')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: '收起人民币账户' }))
    expect((screen.getByRole('button', { name: '确认并保存 ¥58,853.58' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('keeps optional classification and institution reviews collapsed until requested', async () => {
    const { p, draft } = fixture()
    const broker = draft().accounts.find(account => account.key === 'broker')!
    Object.assign(broker, { valueInBase: 55954.8, positions: [{ ...broker.positions![0]!, valueInBase: 55054.8, needsReview: true }] })
    Object.assign(draft().accounts.find(account => account.key === 'gbp')!, { valueInBase: 865.58, institution: '招商银行' })
    render(<DraftView p={p} draftId="draft-1" />)
    expect(await screen.findByText(/行情与汇率已更新/)).toBeDefined()
    expect(screen.queryByRole('textbox', { name: '腾讯控股的股价' })).toBeNull()
    expect(screen.queryByRole('combobox', { name: '英镑账户的持有机构' })).toBeNull()
    expand('腾讯控股', '证券账户')
    expand('英镑账户')
    expect(screen.getByRole('textbox', { name: '腾讯控股的股价' })).toBeDefined()
    expect(screen.getByRole('combobox', { name: '英镑账户的持有机构' })).toBeDefined()
  })

  it('puts missing institutions first and edits them on the parent account', async () => {
    const { p, draft } = fixture()
    render(<DraftView p={p} draftId="draft-1" />)
    expect(await screen.findByText(/行情与汇率已更新/)).toBeDefined()
    const input = await screen.findByRole('combobox', { name: '英镑账户的持有机构' })
    expect(input).toBeDefined()
    expect(screen.getByRole('button', { name: '待确认 1' })).toBeDefined()
    const firstAssetRow = screen.getAllByRole('row')[1]!
    expect(firstAssetRow.textContent).toContain('英镑账户')
    expect(firstAssetRow.textContent).toContain('机构待补')
    expand('腾讯控股', '证券账户')
    expect(screen.getByText('同上方机构')).toBeDefined()
    expect(screen.queryByRole('combobox', { name: '腾讯控股的持有机构' })).toBeNull()
    fireEvent.click(input)
    fireEvent.click(await screen.findByRole('menuitem', { name: '招商银行' }))
    await vi.waitFor(() => expect(draft().accounts.find(account => account.key === 'gbp')?.institution).toBe('招商银行'))
    await vi.waitFor(() => expect(screen.getByRole('button', { name: '待确认 0' })).toBeDefined())
  })

  it('does not require confirmation for preselected classes', async () => {
    const { p, draft } = fixture()
    const broker = draft().accounts.find(account => account.key === 'broker')!
    Object.assign(broker, { valueInBase: 55954.8, positions: [{ ...broker.positions![0]!, valueInBase: 55054.8, needsReview: true }] })
    Object.assign(draft().accounts.find(account => account.key === 'gbp')!, { valueInBase: 865.58, institution: '招商银行' })
    render(<DraftView p={p} draftId="draft-1" />)
    expect(await screen.findByText(/行情与汇率已更新/)).toBeDefined()
    expect(screen.getByRole('button', { name: '待确认 0' })).toBeDefined()
    expect(screen.queryByText('分类待确认')).toBeNull()
    expand('腾讯控股', '证券账户')
    const row = screen.getByText('腾讯控股').closest('[role="row"]')!
    expect(within(row).getByText('已纳入')).toBeDefined()
  })

  it('explains CNY review causes and moves record destination into the editor', async () => {
    const { p, draft } = fixture()
    draft().accounts[0] = { ...draft().accounts[0]!, needsReview: true, accountId: '60515466666' }
    draft().accounts.push({ key: 'unit', name: '币种不明账户', institution: '中国银行', totalValue: 10, sourceTotalValue: 10, valuationCurrency: 'CNY', valueInBase: 10, assetClass: 'cash', unitUnknown: true })
    draft().accounts[2] = { ...draft().accounts[2]!, totalValue: 62000, sourceTotalValue: 62000 }
    render(<DraftView p={p} draftId="draft-1" />)
    expect(await screen.findByText('金额待确认')).toBeDefined()
    expect(screen.getByText('币种待确认')).toBeDefined()
    expect(await screen.findByText('口径待核对')).toBeDefined()
    expect(screen.queryByText('估值待确认')).toBeNull()
    expand('英镑账户')
    expect(screen.getByRole('combobox', { name: '人民币账户的归并记录' }).textContent).toBe('新建资产记录')
    expect(screen.queryByText('60515466666')).toBeNull()
    expect(screen.queryByText('新建 / 待选择')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '收起人民币账户' }))
    expect(screen.queryByRole('combobox', { name: '人民币账户的归并记录' })).toBeNull()
  })

  it('distinguishes a screenshot account total from mixed-currency position conversions', async () => {
    const { p, draft } = fixture()
    draft().accounts.push({
      key: 'boc', name: '多币种账户', institution: '中国银行', totalValue: 1533.13, sourceTotalValue: 1533.13, valuationCurrency: 'CNY', valueInBase: 1533.13, assetClass: 'fixed-income', needsReview: true,
      positions: [
        { key: 'usd', name: '美元理财', value: 100, valueInBase: 667.35, currency: 'USD', assetClass: 'fixed-income', fxConversion: { pair: 'USD/CNY', rate: 6.6735, asOf: '2026-12-08', source: '手动校正' } },
        { key: 'gbp', name: '英镑理财', value: 100, currency: 'GBP', assetClass: 'fixed-income' },
      ],
    })
    render(<DraftView p={p} draftId="draft-1" />)
    expect(await screen.findByText(/持仓折算 ¥1,532.93，与截图总额差 ¥0.20。/)).toBeDefined()
    const row = screen.getByText('多币种账户').closest('[role="row"]')!
    expect(within(row).getByText('截图人民币总额')).toBeDefined()
    expect(within(row).getByText('口径待核对')).toBeDefined()
    expect(within(row).getByText('账户总额（CNY）')).toBeDefined()
    expect(within(row).getByRole('textbox', { name: '多币种账户的账户总额' })).toBeDefined()
    expect(within(row).queryByText('持仓用于分类，不与账户总额重复相加。')).toBeNull()
    expect(screen.getByRole('columnheader', { name: '金额' })).toBeDefined()
    expect(screen.queryByRole('columnheader', { name: '原币金额' })).toBeNull()
    expect(draft().accounts.find(account => account.key === 'boc')).toMatchObject({ totalValue: 1533.13, sourceTotalValue: 1533.13 })
  })

  it('keeps reconciliation positions out of excluded assets and groups their source evidence', async () => {
    const { p, draft } = fixture()
    draft().accounts.push({ key: 'overview', name: '账户总览', institution: '招商银行', totalValue: 600, valuationCurrency: 'CNY', assetClass: 'cash', positions: [
      { key: 'direct-summary', name: '直接可用', value: 600, currency: 'CNY', assetClass: 'cash' },
      { key: 'deposit', name: '活期存款', value: 600, currency: 'CNY', assetClass: 'cash' },
    ] })
    render(<DraftView p={p} draftId="draft-1" />)
    expect(await screen.findByText('账户总览')).toBeDefined()
    expect(screen.queryByText('直接可用')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '未纳入 1' }))
    expect(screen.queryByText('直接可用')).toBeNull()
    expect(screen.getByText('小额现金')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: '全部 9' }))
    const disclosure = document.querySelector('summary[aria-label="账户总览的对账信息"]')!
    expect(disclosure.textContent).toBe('对账信息（1）')
    fireEvent.click(disclosure)
    const row = screen.getByText('直接可用').closest('[role="row"]')!
    expect(within(row).getByText('仅对账')).toBeDefined()
    expect((within(row).getByRole('checkbox', { name: '直接可用仅用于对账' }) as HTMLInputElement).disabled).toBe(true)
    expect(within(row).queryByRole('button', { name: '编辑直接可用' })).toBeNull()
    expect(within(row).queryByText('不纳入')).toBeNull()
  })

  it('keeps temporary quote failures informative without exposing a misleading diagnosis', async () => {
    const { p, draft } = fixture()
    const refresh = p.refreshDraftValuation
    Object.assign(p, { refreshDraftValuation: () => { refresh(); return outcomeAnswer({ draft: draft(), errors: ['HKEX:00700：暂时不可用'], refreshedAt: '2026-12-08T01:00:00.000Z' }) } })
    render(<DraftView p={p} draftId="draft-1" />)
    expect(await screen.findByText('部分行情或汇率暂时未获取，已保留截图金额。可重新查询，或在对应行手动校正。')).toBeDefined()
    expect(screen.queryByText(/HKEX:00700：暂时不可用/)).toBeNull()
  })

  it('distinguishes a missing FX conversion from a missing CNY amount', () => {
    const account = { key: 'a', name: '账户', institution: '银行', totalValue: 100, valuationCurrency: 'USD', assetClass: 'cash' } as const
    expect(rowIssue({ key: 'usd', account })).toBe('fx')
    expect(rowIssue({ key: 'cny', account: { ...account, totalValue: 0, amountMissing: true, valuationCurrency: 'CNY' } })).toBe('amount')
    const position = { key: 'p', name: '美元理财', currency: 'USD', assetClass: 'fixed-income' } as const
    const row: DraftRow = { key: 'position', account, position }
    expect(rowIssue(row)).toBe('fx')
  })
})
