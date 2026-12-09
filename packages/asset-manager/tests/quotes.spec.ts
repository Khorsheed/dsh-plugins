import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { AssetService } from '../src/service.ts'
import { quoteRefreshDue } from '../src/quotes.ts'
import { assetDraftSummary, assetDraftWarnings } from '../src/analysis.ts'
import { applyDraftValuation, draftAccountReconciled } from '../src/draft-valuation.ts'
import type { AssetAccountDraft, AssetDraftInput, AssetOutcome } from '../src/types.ts'

const roots: string[] = []
const contexts: Context[] = []
const now = () => new Date('2026-11-18T08:00:00.000Z')
function root(): string { const value = mkdtempSync(join(tmpdir(), 'dsh-assets-quotes-')); roots.push(value); return value }
function unwrap<T>(outcome: AssetOutcome<T>): T { if (!outcome.ok) throw new Error(outcome.message); return outcome.value }
function input(accounts: AssetDraftInput['accounts']): AssetDraftInput { return { sessionId: 's1', asOf: '2026-11-18', accounts, cashflow: { kind: 'none', amount: 0 } } }
function broker(name = '富途·保证金', quantity = 164): AssetAccountDraft {
  return { key: name, name, institution: '富途证券（香港）', totalValue: quantity * 373 + 1000, valuationCurrency: 'HKD', cash: 1000, positions: [{ key: `tencent-${name}`, name: '腾讯控股', instrumentKey: '0700.HK', exchange: 'HKEX', quantity, valuationMode: 'market', value: quantity * 373, currency: 'HKD', assetClass: 'equity' }] }
}
function prefixedBroker(): AssetAccountDraft {
  const account = broker('prefixed')
  const tencent = account.positions![0]!
  return { ...account, totalValue: 63258.4, positions: [
    { ...tencent, instrumentKey: 'HKEX:00700' },
    { ...tencent, key: 'meituan', name: '美团-W', instrumentKey: 'HKEX:03690', quantity: 16, value: 1086.4 },
  ] }
}

const bank = { key: 'bank', name: '人民币理财', institution: '招商银行', totalValue: 100000, valuationCurrency: 'CNY', assetClass: 'fixed-income' as const }
const fx = { key: 'fx', name: '美元现金', institution: '中国银行', totalValue: 1000, valuationCurrency: 'USD' }

function yahooPayload(symbol: string, price = symbol === '0700.HK' ? 380 : 200, regularEnd = Date.parse('2026-11-18T08:00:00.000Z') / 1000) {
  const currency = symbol.endsWith('.HK') ? 'HKD' : symbol.endsWith('.SS') || symbol.endsWith('.SZ') ? 'CNY' : 'USD'
  return { chart: { result: [{ meta: { currency, symbol, regularMarketPrice: price + 10, exchangeTimezoneName: currency === 'HKD' ? 'Asia/Hong_Kong' : currency === 'CNY' ? 'Asia/Shanghai' : 'America/New_York', currentTradingPeriod: { regular: { end: regularEnd } } }, timestamp: [1794879000, 1794965400], indicators: { quote: [{ close: [price - 10, price] }] } }], error: null } }
}

function eastmoneyPayload(secid: string, includeCurrent = secid.startsWith('116.')) {
  const [marketText, code] = secid.split('.')
  const market = Number(marketText)
  const price = code === '00700' ? 380 : 200
  const dates = includeCurrent ? ['2026-11-17', '2026-11-18'] : ['2026-11-16', '2026-11-17']
  return { rc: 0, data: { code, market, name: code, decimal: 3, klines: dates.map((date, index) => `${date},190,${index === 0 ? price - 10 : price},195,185,1000,100000,1,1,1,1`) } }
}

function successFetch(url: URL): Response {
  if (url.hostname === 'api.frankfurter.dev') return Response.json([{ date: '2026-11-17', base: url.searchParams.get('base'), quote: 'CNY', rate: url.searchParams.get('base') === 'USD' ? 6.5 : 0.85 }])
  if (url.hostname === 'www.alphavantage.co') return Response.json({ 'Global Quote': { '01. symbol': '0700.HK', '05. price': '380', '07. latest trading day': '2026-11-18' } })
  if (url.hostname === 'query1.finance.yahoo.com') return Response.json(yahooPayload(decodeURIComponent(url.pathname.split('/').at(-1)!)))
  if (url.hostname === 'push2his.eastmoney.com') return Response.json(eastmoneyPayload(url.searchParams.get('secid')!))
  throw new Error(`unexpected request ${url.hostname}`)
}

async function fixture(options: { fetcher?: (url: URL) => Promise<Response>; credentials?: boolean; accounts?: AssetDraftInput['accounts']; now?: () => Date; confirm?: boolean } = {}) {
  const ctx = new Context()
  contexts.push(ctx)
  if (options.credentials === true) ctx.provide('credentials', { resolve: async () => ({ value: 'test-key', source: 'test' }) })
  const urls: URL[] = []
  const fetcher = options.fetcher ?? (async (url: URL) => successFetch(url))
  const assets = new AssetService(ctx, { stateRoot: root(), now: options.now ?? now, fetcher: async (input, init) => { const url = new URL(input); urls.push(url); return fetcher(url) } })
  const draft = unwrap(await assets.upsertDraft(input(options.accounts ?? [broker(), bank, fx]))).draft
  if (options.confirm !== false) unwrap(await assets.confirmDraft({ id: draft.id }))
  return { assets, urls }
}

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  for (const path of roots.splice(0)) rmSync(path, { recursive: true, force: true })
})

describe('asset quotes and current valuation', () => {
  it('values confirmed quantities without rewriting snapshots and filters the current view by institution', async () => {
    const { assets, urls } = await fixture({ credentials: true })
    const before = assets.valuation()
    expect(before.totalValue).toBe(100000)
    expect(before.unconvertedAccounts).toBe(2)
    const after = unwrap(await assets.refreshValuation())
    const tencent = after.positions.find(position => position.name === '腾讯控股')!
    expect(tencent).toMatchObject({ quantity: 164, price: 380, nativeValue: 62320, baseValue: 52972, status: 'valued', quoteAsOf: '2026-11-18' })
    expect(after.accounts.find(account => account.name === broker().name)).toMatchObject({ nativeValue: 62172, baseValue: 52846.2 })
    expect(after.totalValue).toBe(159346.2)
    expect(after.fxRates.map(rate => rate.pair).sort()).toEqual(['HKD/CNY', 'USD/CNY'])
    expect(assets.state.snapshots[0]?.accounts[0]?.positions?.[0]?.value).toBe(61172)
    expect(assets.state.quoteSettings.autoUpdate).toBe(false)
    expect(JSON.stringify(assets.state)).not.toContain('test-key')
    expect(urls.filter(url => url.hostname === 'www.alphavantage.co')).toHaveLength(1)
    const scoped = assets.valuation({ institution: '富途证券（香港）' })
    expect(scoped.accounts).toHaveLength(1)
    expect(scoped.totalValue).toBe(52846.2)
    expect(assets.dashboard({ institution: '招商银行' }).scope).toEqual({ institution: '招商银行' })
    expect(assets.dashboard({ institution: '招商银行' }).accounts).toHaveLength(1)
  })

  it('deduplicates the same security across accounts while keeping quantities separate', async () => {
    const { assets, urls } = await fixture({ credentials: true, accounts: [broker(), broker('富途·股权激励', 1393)] })
    const result = unwrap(await assets.refreshValuation())
    expect(result.positions.map(position => position.quantity)).toEqual([164, 1393])
    expect(result.positions.reduce((sum, position) => sum + position.nativeValue!, 0)).toBe(1557 * 380)
    expect(urls.filter(url => url.hostname === 'www.alphavantage.co')).toHaveLength(1)
  })

  it('keeps the last successful quote when a later request fails', async () => {
    let stockCalls = 0
    const { assets } = await fixture({ credentials: true, fetcher: async url => {
      if (url.hostname === 'www.alphavantage.co') {
        stockCalls += 1
        if (stockCalls > 1) return Response.json({})
      }
      return successFetch(url)
    } })
    await assets.refreshValuation()
    const failed = unwrap(await assets.refreshValuation())
    expect(failed.positions[0]).toMatchObject({ price: 380, baseValue: 52972, status: 'stale', nativeValue: 62320 })
    expect(failed.totalValue).toBe(159346.2)
    expect(assets.state.quoteErrors['0700.HK']?.message).toContain('未覆盖')
  })

  it('uses public daily quotes without a stock key and still converts currencies', async () => {
    const { assets, urls } = await fixture()
    const result = unwrap(await assets.refreshValuation())
    expect(result.positions[0]).toMatchObject({ status: 'valued', price: 380, nativeValue: 62320, baseValue: 52972, source: '东方财富 · 日K' })
    expect(result.errors['quote:0700.HK']).toBeUndefined()
    expect(result.totalValue).toBe(159346.2)
    expect(result.accounts.find(account => account.name === fx.name)?.baseValue).toBe(6500)
    expect(result.unconvertedAccounts).toBe(0)
    const dashboard = assets.dashboard()
    expect(dashboard.totalValue).toBeCloseTo(result.totalValue, 6)
    expect(dashboard.totalValue).toBe(159346.2)
    expect(dashboard.marketAsOf).toBe('2026-11-18')
    expect(dashboard.quality.unconvertedAccounts).toBe(0)
    expect(dashboard.accounts.find(account => account.latest.name === broker().name)?.latest).toMatchObject({ valueInBase: 52846.2, fxConversion: { pair: 'HKD/CNY', rate: 0.85, asOf: '2026-11-17' } })
    expect(dashboard.allocation.currency.find(slice => slice.key === 'USD')?.value).toBe(6500)
    expect(assets.state.snapshots[0]?.accounts.find(account => account.name === broker().name)?.valueInBase).toBeUndefined()
    expect(urls.some(url => url.hostname === 'push2his.eastmoney.com')).toBe(true)
    expect(urls.some(url => url.hostname === 'query1.finance.yahoo.com')).toBe(false)
    expect(urls.some(url => url.hostname === 'www.alphavantage.co')).toBe(false)
    const settings = await assets.quoteSettings()
    expect(settings.providers.stocks).toMatchObject({ id: '东方财富 · 日K / Yahoo Finance · chart', available: true })
    expect(settings.providers.fx.available).toBe(true)
    expect(assets.valuation({ institution: '中国银行' }).errors).toEqual({})
    expect(assets.valuation({ institution: '富途证券（香港）' }).errors['quote:0700.HK']).toBeUndefined()
    expect(assets.valuation({ institution: '中国银行' }).fxRates.map(rate => rate.pair)).toEqual(['USD/CNY'])
  })

  it('queries other supported stocks through the same public path', async () => {
    const us = { key: 'us', name: '美股账户', institution: '美股券商', totalValue: 1500, valuationCurrency: 'USD', assetClass: 'equity' as const, positions: [{ key: 'aapl', name: 'Apple', instrumentKey: 'AAPL', exchange: 'NASDAQ', quantity: 10, valuationMode: 'market' as const, value: 1500, currency: 'USD', assetClass: 'equity' as const }] }
    const { assets, urls } = await fixture({ accounts: [us, bank] })
    const result = unwrap(await assets.refreshValuation())
    expect(result.positions[0]).toMatchObject({ instrumentKey: 'AAPL', price: 200, nativeValue: 2000, baseValue: 13000, status: 'valued', source: '东方财富 · 日K' })
    expect(urls.some(url => url.hostname === 'push2his.eastmoney.com' && url.searchParams.get('secid') === '105.AAPL')).toBe(true)
    expect(urls.some(url => url.hostname === 'www.alphavantage.co')).toBe(false)
  })

  it('normalizes HKEX-prefixed symbols for Eastmoney', async () => {
    const { assets, urls } = await fixture({ accounts: [prefixedBroker(), bank] })
    const result = unwrap(await assets.refreshValuation())
    expect(result.positions[0]).toMatchObject({ instrumentKey: 'HKEX:00700', price: 380, source: '东方财富 · 日K' })
    expect(urls.filter(url => url.hostname === 'push2his.eastmoney.com').map(url => url.searchParams.get('secid'))).toEqual(['116.00700', '116.03690'])
  })

  it('normalizes HKEX-prefixed symbols for the Yahoo fallback', async () => {
    const { assets, urls } = await fixture({ accounts: [prefixedBroker(), bank], fetcher: async url => {
      if (url.hostname === 'push2his.eastmoney.com') return Response.json({ data: null })
      if (url.hostname === 'query1.finance.yahoo.com') return Response.json(yahooPayload(decodeURIComponent(url.pathname.split('/').at(-1)!), 380, Date.parse('2026-11-18T09:00:00.000Z') / 1000))
      return successFetch(url)
    } })
    const result = unwrap(await assets.refreshValuation())
    expect(urls.filter(url => url.hostname === 'query1.finance.yahoo.com').map(url => decodeURIComponent(url.pathname))).toEqual(['/v8/finance/chart/0700.HK', '/v8/finance/chart/3690.HK'])
    expect(result.positions[0]).toMatchObject({ instrumentKey: 'HKEX:00700', price: 370, source: 'Yahoo Finance · chart' })
  })

  it('uses Yahoo when Eastmoney is unavailable without using an intraday price', async () => {
    const { assets, urls } = await fixture({ fetcher: async url => {
      if (url.hostname === 'push2his.eastmoney.com') return Response.json({ data: null })
      if (url.hostname === 'query1.finance.yahoo.com') return Response.json(yahooPayload('0700.HK', 380, Date.parse('2026-11-18T09:00:00.000Z') / 1000))
      return successFetch(url)
    } })
    const result = unwrap(await assets.refreshValuation())
    expect(result.positions[0]).toMatchObject({ price: 370, quoteAsOf: '2026-11-17', source: 'Yahoo Finance · chart' })
    expect(urls.some(url => url.hostname === 'push2his.eastmoney.com')).toBe(true)
    expect(urls.some(url => url.hostname === 'query1.finance.yahoo.com')).toBe(true)
  })

  it('falls back to the screenshot when neither public source covers a symbol', async () => {
    const { assets } = await fixture({ fetcher: async url => {
      if (url.hostname === 'push2his.eastmoney.com') return Response.json({ data: null })
      if (url.hostname === 'query1.finance.yahoo.com') return Response.json({ chart: { result: null, error: { code: 'Not Found' } } })
      return successFetch(url)
    } })
    const result = unwrap(await assets.refreshValuation())
    expect(result.positions[0]).toMatchObject({ status: 'manual', nativeValue: 61172, baseValue: 51996.2 })
    expect(result.errors['quote:0700.HK']?.message).toContain('东方财富')
    expect(result.errors['quote:0700.HK']?.message).toContain('Yahoo Finance 未覆盖')
  })

  it('uses the previous daily close while the current market is still open', async () => {
    const { assets } = await fixture({ now: () => new Date('2026-11-18T07:00:00.000Z') })
    const result = unwrap(await assets.refreshValuation())
    expect(result.positions[0]).toMatchObject({ price: 370, quoteAsOf: '2026-11-17', source: '东方财富 · 日K' })
  })

  it('resolves the key reference from the launch environment when no credential service is mounted', async () => {
    const previous = process.env.ASSET_MANAGER_ALPHA_VANTAGE_API_KEY
    process.env.ASSET_MANAGER_ALPHA_VANTAGE_API_KEY = 'test-credential'
    try {
      const { assets, urls } = await fixture()
      const result = unwrap(await assets.refreshValuation())
      expect(result.positions[0]).toMatchObject({ status: 'valued', price: 380, nativeValue: 62320 })
      expect(JSON.stringify(assets.state)).not.toContain('test-credential')
      expect(urls.some(url => url.hostname === 'www.alphavantage.co' && url.searchParams.get('apikey') === 'test-credential')).toBe(true)
    } finally {
      if (previous === undefined) delete process.env.ASSET_MANAGER_ALPHA_VANTAGE_API_KEY
      else process.env.ASSET_MANAGER_ALPHA_VANTAGE_API_KEY = previous
    }
  })

  it('refreshes account and position FX in one step without replacing native amounts', async () => {
    const account = { key: 'hkd', name: '港币账户', institution: '富途证券（香港）', totalValue: 1000, valuationCurrency: 'HKD', positions: [{ key: 'usd-position', name: '美元理财', value: 100, currency: 'USD' }] }
    const { assets, urls } = await fixture({ confirm: false, accounts: [account, bank] })
    const draft = assets.state.drafts[0]!
    const result = unwrap(await assets.refreshDraftValuation({ id: draft.id }))
    expect(result.errors).toEqual([])
    expect(result.draft.accounts[0]).toMatchObject({ totalValue: 1000, valuationCurrency: 'HKD', valueInBase: 850, fxConversion: { pair: 'HKD/CNY', rate: 0.85, asOf: '2026-11-17', source: 'Frankfurter · ECB' } })
    expect(result.draft.accounts[0]?.positions?.[0]).toMatchObject({ value: 100, currency: 'USD', valueInBase: 650, fxConversion: { pair: 'USD/CNY', rate: 6.5, source: 'Frankfurter · ECB' } })
    expect(assetDraftSummary(result.draft.accounts).totalValue).toBe(100850)
    expect(urls.some(url => url.hostname === 'www.alphavantage.co')).toBe(false)
    unwrap(await assets.updateDraftAccount({ id: draft.id, key: 'hkd', patch: { valueInBase: 900 } }))
    const kept = unwrap(await assets.refreshDraftValuation({ id: draft.id }))
    expect(kept.draft.accounts[0]?.valueInBase).toBe(900)
    unwrap(await assets.updateDraftAccount({ id: draft.id, key: 'hkd', patch: { fxConversion: { pair: 'HKD/CNY', rate: 9, asOf: '2026-11-18', source: 'user' } } }))
    const corrected = unwrap(await assets.refreshDraftValuation({ id: draft.id }))
    expect(corrected.draft.accounts[0]).toMatchObject({ valueInBase: 9000, fxConversion: { rate: 9, source: '手动校正' } })
  })

  it('recomputes positions that inherit an edited account currency', async () => {
    const account = { key: 'inherited', name: '继承币种持仓', totalValue: 100, valuationCurrency: 'HKD', positions: [{ key: 'position', name: '港币持仓', value: 100 }] }
    const { assets } = await fixture({ confirm: false, accounts: [account] })
    const draft = assets.state.drafts[0]!
    unwrap(await assets.refreshDraftValuation({ id: draft.id }))
    expect(assets.state.drafts[0]?.accounts[0]?.positions?.[0]?.valueInBase).toBe(85)
    unwrap(await assets.updateDraftAccount({ id: draft.id, key: 'inherited', patch: { valuationCurrency: 'CNY' } }))
    expect(assets.state.drafts[0]?.accounts[0]?.positions?.[0]).toMatchObject({ value: 100, valueInBase: 100, fxConversion: undefined })
  })

  it('ignores subtotal positions during reconciliation and valuation', () => {
    const original = broker()
    const subtotal = { ...original.positions![0]!, key: 'subtotal-summary', name: '账户小计' }
    const account = { ...original, positions: [...original.positions!, subtotal] }
    expect(draftAccountReconciled(account)).toBe(true)
    const [valued] = applyDraftValuation([account], {}, { 'HKD/CNY': { pair: 'HKD/CNY', base: 'HKD', quote: 'CNY', rate: 0.85, asOf: '2026-11-17', fetchedAt: '2026-11-18T08:00:00.000Z', source: 'test-fx' } })
    expect(valued?.totalValue).toBe(62172)
    expect(valued?.valueInBase).toBe(52846.2)
    const preservedSubtotal = valued?.positions?.find(position => position.key === 'subtotal-summary')
    expect(preservedSubtotal?.value).toBe(61172)
    expect(preservedSubtotal?.valueInBase).toBeUndefined()
  })

  it('reprices reconciled accounts from stock quotes and preserves manual prices on refresh', async () => {
    const { assets } = await fixture({ confirm: false, accounts: [broker(), bank] })
    const draft = assets.state.drafts[0]!
    const accountKey = draft.accounts[0]!.key
    const positionKey = draft.accounts[0]!.positions![0]!.key
    const result = unwrap(await assets.refreshDraftValuation({ id: draft.id }))
    expect(result.draft.accounts[0]).toMatchObject({ totalValue: 63320, sourceTotalValue: 62172, valueInBase: 53822 })
    expect(result.draft.accounts[0]?.positions?.[0]).toMatchObject({ value: 61172, marketValue: 62320, marketPrice: 380, valueInBase: 52972 })
    expect(assetDraftSummary(result.draft.accounts).totalValue).toBe(153822)
    unwrap(await assets.updateDraftPosition({ id: draft.id, accountKey, positionKey, patch: { marketPrice: 400 } }))
    const manual = assets.state.drafts[0]!.accounts[0]!
    expect(manual).toMatchObject({ totalValue: 66600, sourceTotalValue: 62172, valueInBase: 56610 })
    expect(manual.positions?.[0]).toMatchObject({ value: 61172, marketValue: 65600, marketPrice: 400, marketPriceSource: '手动校正' })
    const refreshed = unwrap(await assets.refreshDraftValuation({ id: draft.id }))
    expect(refreshed.draft.accounts[0]?.positions?.[0]).toMatchObject({ marketPrice: 400, marketValue: 65600, marketPriceSource: '手动校正' })
    unwrap(await assets.updateDraftPosition({ id: draft.id, accountKey, positionKey, patch: { currency: 'CNY' } }))
    const corrected = unwrap(await assets.refreshDraftValuation({ id: draft.id }))
    expect(corrected.draft.accounts[0]?.positions?.[0]).toMatchObject({ value: 61172, marketPrice: undefined, marketValue: undefined, valueInBase: 61172 })
  })

  it('keeps an unreconciled account total instead of inventing a cash remainder', async () => {
    const account = { ...broker('unreconciled'), totalValue: 10000, sourceTotalValue: 10000 }
    const { assets } = await fixture({ confirm: false, accounts: [account, bank] })
    const result = unwrap(await assets.refreshDraftValuation({ id: assets.state.drafts[0]!.id }))
    expect(result.draft.accounts[0]).toMatchObject({ totalValue: 10000, sourceTotalValue: 10000, valueInBase: 8500 })
    expect(result.draft.accounts[0]?.positions?.[0]).toMatchObject({ marketValue: 62320, value: 61172 })
    expect(assetDraftSummary(result.draft.accounts).totalValue).toBe(108500)
  })

  it('rejects refresh for a confirmed draft and reports unavailable rates without inventing values', async () => {
    const { assets } = await fixture({ accounts: [bank, fx] })
    const draft = assets.state.drafts[0]!
    const confirmed = unwrap(await assets.confirmDraft({ id: draft.id }))
    expect(confirmed.snapshot.id).toBe(draft.id)
    const rejected = await assets.refreshDraftValuation({ id: draft.id })
    expect(!rejected.ok && rejected.error).toBe('invalid')
    const other = await fixture({ confirm: false, accounts: [{ key: 'unknown', name: '待确认外币', totalValue: 100, valuationCurrency: 'USD', unitUnknown: true }], fetcher: async () => new Response('missing', { status: 503 }) })
    const result = unwrap(await other.assets.refreshDraftValuation({ id: other.assets.state.drafts[0]!.id }))
    expect(result.errors.length).toBeGreaterThan(0)
    expect(result.draft.accounts[0]?.totalValue).toBe(100)
    expect(result.draft.accounts[0]?.valueInBase).toBeUndefined()
  })

  it('keeps automatic updates opt-in and only checks them at the configured market boundary', async () => {
    const { assets } = await fixture({ now: () => new Date('2026-11-21T08:00:00.000Z') })
    expect(assets.state.quoteSettings.autoUpdate).toBe(false)
    const enabled = await assets.saveQuoteSettings({ autoUpdate: true })
    expect(enabled.settings.autoUpdate).toBe(true)
    expect(enabled.settings.lastScheduledRefreshAt).toBeUndefined()
    const disabled = await assets.saveQuoteSettings({ autoUpdate: false })
    expect(disabled.settings.autoUpdate).toBe(false)
    const accounts = assets.dashboard().accounts
    expect(quoteRefreshDue(accounts, undefined, new Date('2026-11-20T09:00:00.000Z'))).toBe(true)
    expect(quoteRefreshDue(accounts, undefined, new Date('2026-11-21T09:00:00.000Z'))).toBe(false)
    expect(quoteRefreshDue(accounts, '2026-11-20T08:00:00.000Z', new Date('2026-11-20T09:00:00.000Z'))).toBe(false)
  })

  it('requires valid instrument details before using market valuation', async () => {
    const { assets } = await fixture({ confirm: false, accounts: [{ key: 'incomplete', name: '证券账户', totalValue: 100, valuationCurrency: 'HKD', positions: [{ key: 'p1', name: '待核实股票', valuationMode: 'market', value: 100, currency: 'HKD' }] }] })
    const draft = unwrap(await assets.upsertDraft(input([{ key: 'incomplete', name: '证券账户', totalValue: 100, valuationCurrency: 'HKD', positions: [{ key: 'p1', name: '待核实股票', valuationMode: 'market', value: 100, currency: 'HKD' }] }]))).draft
    expect(assetDraftWarnings(draft).map(warning => warning.kind)).toContain('instrument')
    const invalid = await assets.updateDraftPosition({ id: draft.id, accountKey: 'incomplete', positionKey: 'p1', patch: { quantity: -1 } })
    expect(!invalid.ok && invalid.error).toBe('invalid')
    const updated = unwrap(await assets.updateDraftPosition({ id: draft.id, accountKey: 'incomplete', positionKey: 'p1', patch: { instrumentKey: '0700.HK', exchange: 'HKEX', quantity: 2, currency: 'HKD' } }))
    expect(updated.draft.accounts[0]?.positions?.[0]).toMatchObject({ instrumentKey: '0700.HK', exchange: 'HKEX', quantity: 2, currency: 'HKD' })
    unwrap(await assets.resolveDraft({ id: draft.id, keys: ['position:p1:instrument'] }))
    expect(unwrap(await assets.confirmDraft({ id: draft.id })).snapshot.accounts[0]?.positions?.[0]?.quantity).toBe(2)
  })

  it('does not write an in-flight quote response after the ledger is reset', async () => {
    const { assets } = await fixture({ credentials: true, fetcher: async url => {
      await new Promise(resolve => setTimeout(resolve, 5))
      return successFetch(url)
    } })
    const refreshing = assets.refreshValuation()
    unwrap(await assets.resetLedger())
    await refreshing
    expect(assets.state.quotes).toEqual({})
    expect(assets.state.fxRates).toEqual({})
    expect(assets.state.snapshots).toEqual([])
    expect(assets.state.quoteSettings.autoUpdate).toBe(false)
  })

  it('verifies a stock key before saving and removes it without exposing the secret', async () => {
    const stored = new Map<string, string>()
    const ref = credentialRef('ASSET_MANAGER_ALPHA_VANTAGE_API_KEY')
    const ctx = new Context()
    contexts.push(ctx)
    ctx.provide('credentials', {
      resolve: async key => stored.has(key) ? { value: stored.get(key)!, source: 'test' } : undefined,
      describe: async key => ({ configured: stored.has(key), writable: true, masked: '••••' }),
      set: async (key, value) => { stored.set(key, value) },
      unset: async key => { stored.delete(key) },
    })
    const assets = new AssetService(ctx, { stateRoot: root(), fetcher: async () => Response.json({ 'Global Quote': { '01. symbol': 'IBM', '05. price': '231.09', '07. latest trading day': '2026-11-17' } }) })
    const saved = await assets.saveStockApiKey({ apiKey: 'test-secret' })
    expect(stored.get(ref)).toBe('test-secret')
    expect(saved.providers.stocks.credential).toMatchObject({ configured: true, writable: true, masked: '••••' })
    expect(JSON.stringify(assets.state)).not.toContain('test-secret')
    const removed = await assets.removeStockApiKey()
    expect(stored.size).toBe(0)
    expect(removed.providers.stocks).toMatchObject({ id: '东方财富 · 日K / Yahoo Finance · chart', available: true })
  })

  it('does not persist an unverified key', async () => {
    const stored = new Map<string, string>()
    const ctx = new Context()
    contexts.push(ctx)
    ctx.provide('credentials', {
      resolve: async () => undefined,
      describe: async () => ({ configured: false, writable: true }),
      set: async (key, value) => { stored.set(key, value) },
      unset: async key => { stored.delete(key) },
    })
    const assets = new AssetService(ctx, { stateRoot: root(), fetcher: async () => Response.json({}) })
    await expect(assets.saveStockApiKey({ apiKey: 'invalid-key' })).rejects.toThrow('验证失败，未保存')
    expect(stored.size).toBe(0)
    expect(JSON.stringify(assets.state)).not.toContain('invalid-key')
  })
})
