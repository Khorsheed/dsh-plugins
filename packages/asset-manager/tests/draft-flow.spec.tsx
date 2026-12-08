// @vitest-environment jsdom

import { useSyncExternalStore } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { DraftView } from '../src/client/AssetPanel.tsx'
import { DraftTotalCard } from '../src/client/DraftTotalCard.tsx'
import { assetDraftWarnings } from '../src/analysis.ts'
import type { AssetPanelProps } from '../src/client/contract.ts'
import type { AssetDraftFxConversion, AssetImportDraft } from '../src/types.ts'

const remoteValue = <T,>(value: T) => ({ ok: true as const, value })
const remoteOutcome = <T,>(value: T) => remoteValue({ ok: true as const, value })
const valueAnswer = <T,>(value: T) => Promise.resolve(remoteValue(value))
const outcomeAnswer = <T,>(value: T) => Promise.resolve(remoteOutcome(value))

function fixture() {
  let draft: AssetImportDraft = {
    id: 'draft-1', sessionId: 's1', asOf: '2026-12-08', status: 'open', resolved: [], cashflow: { kind: 'none', amount: 0 }, createdAt: '2026-12-08T00:00:00.000Z', updatedAt: '2026-12-08T00:00:00.000Z',
    accounts: [
      { key: 'cny', name: '人民币账户', totalValue: 1000, valuationCurrency: 'CNY', valueInBase: 1000, needsReview: true },
      { key: 'gbp', name: '英镑账户', totalValue: 100, valuationCurrency: 'GBP' },
    ],
  }
  const conversion: AssetDraftFxConversion = { accountKey: 'gbp', name: '英镑账户', currency: 'GBP', nativeValue: 100, baseValue: 865.58, rate: 8.6558, asOf: '2026-12-07', source: 'test' }
  let rev = 0
  const listeners = new Set<() => void>()
  const useStore = <T,>(selector: (state: { rev: number }) => T): T => useSyncExternalStore(listener => { listeners.add(listener); return () => listeners.delete(listener) }, () => selector({ rev }))
  const refresh = (): void => { rev += 1; for (const listener of listeners) listener() }
  const p = {
    useStore,
    t: (key: string) => key,
    getDraft: () => outcomeAnswer({ draft, warnings: assetDraftWarnings(draft) }),
    listSnapshots: () => valueAnswer({ snapshots: [] }),
    dashboard: () => valueAnswer({ accounts: [] }),
    previewDraftFx: () => outcomeAnswer({ draft, conversions: [conversion] }),
    applyDraftFx: () => {
      draft = { ...draft, updatedAt: '2026-12-08T01:00:00.000Z', accounts: draft.accounts.map(account => account.key === 'gbp' ? { ...account, valueInBase: conversion.baseValue, fxConversion: { pair: 'GBP/CNY', rate: conversion.rate, asOf: conversion.asOf, source: conversion.source } } : account) }
      return outcomeAnswer({ draft, conversions: [conversion] })
    },
    updateDraftAccount: (_id: string, key: string, patch: Record<string, unknown>) => {
      draft = { ...draft, updatedAt: '2026-12-08T02:00:00.000Z', accounts: draft.accounts.map(account => {
        if (account.key !== key) return account
        const next = { ...account, ...patch }
        if ('totalValue' in patch && next.valuationCurrency === 'CNY') next.valueInBase = next.totalValue
        return next
      }) }
      return outcomeAnswer({ draft })
    },
    resolveDraft: (_id: string, keys: readonly string[]) => {
      draft = { ...draft, resolved: [...new Set([...draft.resolved, ...keys])] }
      return outcomeAnswer({ draft })
    },
    actions: { refresh, land: () => {}, back: () => {}, home: () => {} },
  } as unknown as AssetPanelProps
  return { p }
}

describe('draft confirmation flow', () => {
  it('previews and applies FX, edits amounts inline, and explains the final save', async () => {
    const { p } = fixture()
    render(<DraftView p={p} draftId="draft-1" />)
    expect(await screen.findByRole('button', { name: '预览外币折算' })).toBeDefined()
    expect(screen.getByRole('spinbutton', { name: '人民币账户的金额' })).toBeDefined()
    expect(screen.queryByRole('button', { name: '保存并确认' })).toBeNull()
    expect(screen.queryByRole('button', { name: '修改金额' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '预览外币折算' }))
    expect(await screen.findByText('¥1,865.58')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: '采用这些汇率' }))
    expect(await screen.findByText('折算已采用')).toBeDefined()
    expect(screen.getByRole('button', { name: '按当前结果接受并保存' })).toBeDefined()

    const input = screen.getByRole('spinbutton', { name: '人民币账户的金额' })
    fireEvent.change(input, { target: { value: '1200' } })
    fireEvent.blur(input)
    expect(await screen.findByText('草稿已变化，请重新预览折算')).toBeDefined()
    expect(screen.getByRole('button', { name: '重新预览' })).toBeDefined()
    expect(screen.getByRole('button', { name: '确认并保存 ¥2,065.58' })).toBeDefined()

    fireEvent.click(screen.getByRole('button', { name: '确认并保存 ¥2,065.58' }))
    expect(await screen.findByRole('heading', { name: '按当前结果生成快照？' })).toBeDefined()
    expect(screen.getByText('所有待确认项已处理。')).toBeDefined()
    expect(screen.getByText('外币按当前折算值纳入。')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: '返回检查' }))
    expect(screen.queryByRole('heading', { name: '按当前结果生成快照？' })).toBeNull()
  })
  it('keeps applied FX evidence on reload', () => {
    const draft: AssetImportDraft = {
      id: 'draft-fx', sessionId: 's1', asOf: '2026-12-08', status: 'open', resolved: [], cashflow: { kind: 'none', amount: 0 }, createdAt: '2026-12-08T00:00:00.000Z', updatedAt: '2026-12-08T00:00:00.000Z',
      accounts: [{ key: 'gbp', name: '英镑账户', totalValue: 100, valuationCurrency: 'GBP', valueInBase: 865.58, fxConversion: { pair: 'GBP/CNY', rate: 8.6558, asOf: '2026-12-07', source: 'test' } }],
    }
    render(<DraftTotalCard draft={draft} appliedConversions={[]} stale={false} busy={false} onPreview={() => {}} onApply={() => {}} />)
    expect(screen.getByText('折算已采用')).toBeDefined()
    expect(screen.getByRole('button', { name: '查看折算依据' })).toBeDefined()
  })
})
