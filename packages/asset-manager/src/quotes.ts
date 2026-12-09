import type { Context } from '@deepseek-ai/cordis'
import { credentialRef, type CredentialProvider } from '@deepseek-ai/dsh-credentials'
import type { AssetStore } from './store.ts'
import { assetIncludedPositions } from './analysis.ts'
import type { AssetAccountView, AssetFxRate, AssetQuote, AssetQuoteFailure, AssetQuoteProviderStatus, AssetQuoteSettingsView } from './types.ts'

export const DEFAULT_STOCK_KEY_REF = 'ASSET_MANAGER_ALPHA_VANTAGE_API_KEY'
const FX_PROVIDER = 'Frankfurter · ECB'
const STOCK_PROVIDER = 'Alpha Vantage · GLOBAL_QUOTE'
const YAHOO_PROVIDER = 'Yahoo Finance · chart'
const EASTMONEY_PROVIDER = '东方财富 · 日K'

interface Instrument {
  readonly key: string
  readonly currency: string
  readonly exchange?: string | undefined
}

export interface AssetQuoteConfig {
  readonly fetcher?: typeof fetch
  readonly now?: () => Date
  readonly stockKeyRef?: string
  readonly scheduleCheckMs?: number
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function validDay(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value))
}

function marketZone(exchange: string | undefined): string {
  const key = exchange?.toUpperCase() ?? ''
  if (['US', 'NASDAQ', 'NYSE', 'AMEX'].includes(key)) return 'America/New_York'
  if (['HK', 'HKEX', 'HKG'].includes(key)) return 'Asia/Hong_Kong'
  return 'Asia/Shanghai'
}

function instrumentIdentity(instrument: Instrument): { key: string; code: string; exchange: string } {
  const key = instrument.key.trim().toUpperCase()
  const code = key.split(':').at(-1)!.split('.')[0]!
  if (code === '') throw new Error('证券代码不完整，无法查询')
  return { key, code, exchange: instrument.exchange?.toUpperCase() || key.split(':')[0]! }
}

function eastmoneyInstrument(instrument: Instrument): { secid: string; code: string; market: number; currency: string } {
  const { key, code, exchange } = instrumentIdentity(instrument)
  if (['HK', 'HKEX', 'HKG'].includes(exchange) || key.endsWith('.HK')) return { secid: `116.${code.padStart(5, '0')}`, code: code.padStart(5, '0'), market: 116, currency: 'HKD' }
  if (['SH', 'SHSE', 'SSE'].includes(exchange) || key.endsWith('.SS') || key.endsWith('.SH')) return { secid: `1.${code}`, code, market: 1, currency: 'CNY' }
  if (['SZ', 'SZSE'].includes(exchange) || key.endsWith('.SZ')) return { secid: `0.${code}`, code, market: 0, currency: 'CNY' }
  if (['US', 'NASDAQ'].includes(exchange)) return { secid: `105.${code}`, code, market: 105, currency: 'USD' }
  if (exchange === 'NYSE') return { secid: `106.${code}`, code, market: 106, currency: 'USD' }
  if (exchange === 'AMEX') return { secid: `107.${code}`, code, market: 107, currency: 'USD' }
  throw new Error('请补充交易所，以便通过东方财富查询该证券')
}

function localDay(now: Date, timeZone: string): { date: string; weekday: number; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now)
  const get = (type: Intl.DateTimeFormatPartTypes): string => parts.find(part => part.type === type)?.value ?? ''
  const date = `${get('year')}-${get('month')}-${get('day')}`
  return { date, weekday: new Date(`${date}T12:00:00Z`).getUTCDay(), minutes: Number(get('hour')) * 60 + Number(get('minute')) }
}

function dueOnWeekday(now: Date, lastRun: string | undefined, timeZone: string, afterMinutes: number): boolean {
  const current = localDay(now, timeZone)
  if (current.weekday === 0 || current.weekday === 6 || current.minutes < afterMinutes) return false
  if (lastRun === undefined) return true
  return localDay(new Date(lastRun), timeZone).date !== current.date
}

function instrumentsOf(accounts: readonly AssetAccountView[]): Instrument[] {
  const instruments = new Map<string, Instrument>()
  for (const account of accounts) for (const position of assetIncludedPositions(account.latest)) {
    if (position.valuationMode !== 'market') continue
    const key = (position.instrumentKey ?? position.code)?.trim()
    const currency = (position.currency ?? account.latest.valuationCurrency).toUpperCase()
    if (key === undefined || key === '' || position.quantity === undefined || !Number.isFinite(position.quantity) || position.quantity < 0) continue
    const existing = instruments.get(key)
    if (existing !== undefined && existing.currency !== currency) {
      instruments.set(key, { key, currency: '', exchange: position.exchange })
    } else if (existing === undefined) instruments.set(key, { key, currency, exchange: position.exchange })
  }
  return [...instruments.values()]
}

function currenciesOf(accounts: readonly AssetAccountView[]): Set<string> {
  const currencies = new Set<string>()
  for (const account of accounts) {
    if (account.latest.valuationCurrency !== 'CNY') currencies.add(account.latest.valuationCurrency)
    for (const position of assetIncludedPositions(account.latest)) {
      const currency = position.currency ?? account.latest.valuationCurrency
      if (currency !== 'CNY') currencies.add(currency)
    }
  }
  return currencies
}

export function quoteRefreshDue(accounts: readonly AssetAccountView[], lastRun: string | undefined, now: Date): boolean {
  if (instrumentsOf(accounts).some(instrument => dueOnWeekday(now, lastRun, marketZone(instrument.exchange), 16 * 60 + 30))) return true
  return currenciesOf(accounts).size > 0 && dueOnWeekday(now, lastRun, 'Europe/Berlin', 17 * 60 + 30)
}

export class AssetQuotes {
  private readonly fetcher: typeof fetch
  private readonly now: () => Date
  private readonly stockKeyRef: string
  private readonly scheduleCheckMs: number
  private pending: Promise<void> | undefined
  private generation = 0
  private stopped = false

  constructor(private readonly ctx: Context, private readonly store: AssetStore, config: AssetQuoteConfig = {}) {
    this.fetcher = config.fetcher ?? fetch
    this.now = config.now ?? (() => new Date())
    this.stockKeyRef = config.stockKeyRef ?? DEFAULT_STOCK_KEY_REF
    this.scheduleCheckMs = config.scheduleCheckMs ?? 15 * 60_000
  }

  private async apiKey(): Promise<string | undefined> {
    const ambient = process.env[this.stockKeyRef]?.trim() || undefined
    const credentials = this.ctx.get('credentials') as CredentialProvider | undefined
    if (credentials === undefined) return ambient
    const resolved = await credentials.resolve(credentialRef(this.stockKeyRef)).catch(() => undefined)
    return resolved?.value ?? ambient
  }

  async providers(): Promise<{ stocks: AssetQuoteProviderStatus; fx: AssetQuoteProviderStatus }> {
    const key = await this.apiKey().catch(() => undefined)
    const credentials = this.ctx.get('credentials') as CredentialProvider | undefined
    const info = credentials === undefined ? undefined : await credentials.describe(credentialRef(this.stockKeyRef)).catch(() => undefined)
    const masked = (info as { masked?: string } | undefined)?.masked
    return {
      stocks: {
        id: key === undefined ? `${EASTMONEY_PROVIDER} / ${YAHOO_PROVIDER}` : STOCK_PROVIDER,
        available: true,
        ...(key === undefined ? { reason: '无 Key 依次尝试东方财富与 Yahoo，覆盖与限流以供应商为准' } : {}),
        ...(info === undefined ? {} : { credential: { configured: info.configured, writable: info.writable, ...(masked === undefined ? {} : { masked }) } }),
      },
      fx: { id: FX_PROVIDER, available: true },
    }
  }

  async settings(): Promise<AssetQuoteSettingsView> {
    return { settings: this.store.state.quoteSettings, providers: await this.providers() }
  }

  async saveSettings(autoUpdate: boolean): Promise<AssetQuoteSettingsView> {
    const timestamp = this.now().toISOString()
    await this.store.commit(state => { Object.assign(state.quoteSettings, { autoUpdate, updatedAt: timestamp }) })
    if (autoUpdate) void this.refreshIfDue()
    return this.settings()
  }

  async saveStockApiKey(apiKey: string): Promise<AssetQuoteSettingsView> {
    const value = apiKey.trim()
    if (value === '') throw new Error('请粘贴 Alpha Vantage API Key')
    const credentials = this.ctx.get('credentials') as CredentialProvider | undefined
    if (credentials === undefined) throw new Error('当前宿主没有可写的凭据服务，无法保存 API Key')
    const info = await credentials.describe(credentialRef(this.stockKeyRef)).catch(() => undefined)
    if (info?.writable === false) throw new Error('当前凭据来源不可写，无法替换 API Key')
    try {
      await this.stockQuote({ key: 'IBM', currency: 'USD' }, value)
    } catch (error) {
      throw new Error(`API Key 验证失败，未保存：${message(error)}`)
    }
    await credentials.set(credentialRef(this.stockKeyRef), value)
    return this.settings()
  }

  async removeStockApiKey(): Promise<AssetQuoteSettingsView> {
    const credentials = this.ctx.get('credentials') as CredentialProvider | undefined
    if (credentials === undefined) throw new Error('当前宿主没有可写的凭据服务，无法移除 API Key')
    await credentials.unset(credentialRef(this.stockKeyRef))
    return this.settings()
  }

  private async json(url: URL): Promise<unknown> {
    const response = await this.fetcher(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10_000) })
    if (!response.ok) throw new Error(`行情接口 HTTP ${response.status}`)
    return await response.json() as unknown
  }

  private async fxRate(currency: string): Promise<AssetFxRate> {
    const url = new URL('https://api.frankfurter.dev/v2/rates')
    url.searchParams.set('base', currency)
    url.searchParams.set('quotes', 'CNY')
    url.searchParams.set('providers', 'ECB')
    const payload = await this.json(url)
    const row = Array.isArray(payload) ? payload[0] : payload
    if (typeof row !== 'object' || row === null) throw new Error('汇率接口缺少有效结果')
    const value = row as Record<string, unknown>
    if (typeof value.rate !== 'number' || !Number.isFinite(value.rate) || value.rate <= 0 || !validDay(value.date)) throw new Error('汇率接口缺少有效价格或日期')
    return { pair: `${currency}/CNY`, base: currency, quote: 'CNY', rate: value.rate, asOf: value.date, fetchedAt: this.now().toISOString(), source: FX_PROVIDER }
  }

  private async stockQuote(instrument: Instrument, apiKey: string): Promise<AssetQuote> {
    const url = new URL('https://www.alphavantage.co/query')
    url.searchParams.set('function', 'GLOBAL_QUOTE')
    url.searchParams.set('symbol', instrument.key)
    url.searchParams.set('apikey', apiKey)
    const payload = await this.json(url)
    if (typeof payload !== 'object' || payload === null) throw new Error('股票接口缺少有效结果')
    const container = payload as Record<string, unknown>
    const row = container['Global Quote']
    if (typeof row !== 'object' || row === null) throw new Error('股票接口未覆盖该代码，或已达到调用限额')
    const value = row as Record<string, unknown>
    const price = Number(value['05. price'])
    const latestDay = value['07. latest trading day']
    if (!Number.isFinite(price) || price <= 0 || !validDay(latestDay)) throw new Error('股票接口缺少有效价格或交易日')
    return { instrumentKey: instrument.key, price, currency: instrument.currency, asOf: latestDay, fetchedAt: this.now().toISOString(), source: STOCK_PROVIDER, priceKind: 'unadjusted' }
  }

  private async eastmoneyQuote(instrument: Instrument): Promise<AssetQuote> {
    const identity = eastmoneyInstrument(instrument)
    if (identity.currency !== instrument.currency) throw new Error(`证券代码与账本币种 ${instrument.currency} 不一致，无法通过东方财富查询`)
    const url = new URL('https://push2his.eastmoney.com/api/qt/stock/kline/get')
    url.searchParams.set('secid', identity.secid)
    url.searchParams.set('fields1', 'f1,f2,f3,f4,f5,f6')
    url.searchParams.set('fields2', 'f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61')
    url.searchParams.set('klt', '101')
    url.searchParams.set('fqt', '0')
    url.searchParams.set('beg', '20200101')
    url.searchParams.set('end', '20500101')
    const payload = await this.json(url)
    if (typeof payload !== 'object' || payload === null) throw new Error('东方财富缺少有效结果')
    const data = (payload as Record<string, unknown>).data
    if (typeof data !== 'object' || data === null) throw new Error('东方财富未覆盖该代码或暂时不可用')
    const code = String((data as Record<string, unknown>).code ?? '').toUpperCase()
    const market = Number((data as Record<string, unknown>).market)
    if (code !== identity.code || market !== identity.market) throw new Error('东方财富返回了不同的证券代码，已停止采用')
    const rows = (data as Record<string, unknown>).klines
    if (!Array.isArray(rows)) throw new Error('东方财富缺少日 K 数据')
    const today = localDay(this.now(), marketZone(instrument.exchange))
    const closeMinutes = identity.market === 1 || identity.market === 0 ? 15 * 60 : 16 * 60
    const completed = rows.filter(row => {
      if (typeof row !== 'string') return false
      const day = row.slice(0, 10)
      return validDay(day) && (day < today.date || day === today.date && today.minutes >= closeMinutes)
    })
    const latest = completed.at(-1)
    if (latest === undefined) throw new Error('东方财富尚无已完成的日终行情')
    const fields = latest.split(',')
    const asOf = fields[0]
    const price = Number(fields[2])
    if (!validDay(asOf) || !Number.isFinite(price) || price <= 0) throw new Error('东方财富缺少有效收盘价或交易日')
    return { instrumentKey: instrument.key, price, currency: instrument.currency, asOf, fetchedAt: this.now().toISOString(), source: EASTMONEY_PROVIDER, priceKind: 'unadjusted' }
  }

  private async yahooQuote(instrument: Instrument): Promise<AssetQuote> {
    const { key, code, exchange } = instrumentIdentity(instrument)
    const symbol = ['HK', 'HKEX', 'HKG'].includes(exchange) || key.endsWith('.HK') ? `${code.replace(/^0+/, '').padStart(4, '0')}.HK`
      : ['SH', 'SHSE', 'SSE'].includes(exchange) || key.endsWith('.SS') || key.endsWith('.SH') ? `${code}.SS`
        : ['SZ', 'SZSE'].includes(exchange) || key.endsWith('.SZ') ? `${code}.SZ`
          : ['US', 'NASDAQ', 'NYSE', 'AMEX'].includes(exchange) ? code : key
    const url = new URL(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}`)
    url.searchParams.set('interval', '1d')
    url.searchParams.set('range', '5d')
    url.searchParams.set('includePrePost', 'false')
    const payload = await this.json(url)
    if (typeof payload !== 'object' || payload === null) throw new Error('Yahoo Finance 缺少有效结果')
    const chart = (payload as Record<string, unknown>).chart
    if (typeof chart !== 'object' || chart === null) throw new Error('Yahoo Finance 缺少有效结果')
    const result = (chart as Record<string, unknown>).result
    const row = Array.isArray(result) ? result[0] : undefined
    if (typeof row !== 'object' || row === null) throw new Error('Yahoo Finance 未覆盖该代码或暂时不可用')
    const meta = (row as Record<string, unknown>).meta
    if (typeof meta !== 'object' || meta === null) throw new Error('Yahoo Finance 缺少证券元数据')
    const currency = typeof (meta as Record<string, unknown>).currency === 'string' ? String((meta as Record<string, unknown>).currency).toUpperCase() : ''
    if (currency !== instrument.currency) throw new Error(`Yahoo Finance 返回币种 ${currency || '未知'} 与账本 ${instrument.currency} 不一致`)
    const timestamps = (row as Record<string, unknown>).timestamp
    const indicators = (row as Record<string, unknown>).indicators
    const quoteRows = typeof indicators === 'object' && indicators !== null && Array.isArray((indicators as Record<string, unknown>).quote) ? ((indicators as Record<string, unknown>).quote as unknown[])[0] : undefined
    const closes = typeof quoteRows === 'object' && quoteRows !== null && Array.isArray((quoteRows as Record<string, unknown>).close) ? (quoteRows as Record<string, unknown>).close as unknown[] : []
    const times = Array.isArray(timestamps) ? timestamps : []
    const tradingPeriod = (meta as Record<string, unknown>).currentTradingPeriod
    const regular = typeof tradingPeriod === 'object' && tradingPeriod !== null ? (tradingPeriod as Record<string, unknown>).regular : undefined
    const regularEnd = typeof regular === 'object' && regular !== null ? Number((regular as Record<string, unknown>).end) : Number.NaN
    let index = times.length - 1
    if (Number.isFinite(regularEnd) && regularEnd * 1000 > this.now().getTime()) index -= 1
    while (index >= 0 && (!Number.isFinite(Number(closes[index])) || Number(closes[index]) <= 0 || !Number.isFinite(Number(times[index])))) index -= 1
    if (index < 0) throw new Error('Yahoo Finance 尚无已完成的日终行情')
    const price = Number(closes[index])
    const timeZone = typeof (meta as Record<string, unknown>).exchangeTimezoneName === 'string' ? String((meta as Record<string, unknown>).exchangeTimezoneName) : 'UTC'
    const asOf = localDay(new Date(Number(times[index]) * 1000), timeZone).date
    if (!validDay(asOf)) throw new Error('Yahoo Finance 缺少有效交易日')
    return { instrumentKey: instrument.key, price, currency: instrument.currency, asOf, fetchedAt: this.now().toISOString(), source: YAHOO_PROVIDER, priceKind: 'unadjusted' }
  }

  private async publicQuote(instrument: Instrument): Promise<AssetQuote> {
    try {
      return await this.eastmoneyQuote(instrument)
    } catch (eastError) {
      try {
        return await this.yahooQuote(instrument)
      } catch (yahooError) {
        const eastReason = message(eastError)
        throw new Error(`${eastReason.startsWith('东方财富') ? eastReason : `东方财富：${eastReason}`}；${message(yahooError)}`)
      }
    }
  }

  async refresh(accounts: readonly AssetAccountView[], scheduled: boolean = false): Promise<void> {
    if (this.pending !== undefined) return this.pending
    const generation = this.generation
    this.pending = this.run(accounts, scheduled, generation).finally(() => { this.pending = undefined })
    return this.pending
  }

  async refreshFx(currencies: readonly string[]): Promise<void> {
    if (this.pending !== undefined) return this.pending
    const generation = this.generation
    this.pending = this.run([], false, generation, currencies).finally(() => { this.pending = undefined })
    return this.pending
  }

  private async run(accounts: readonly AssetAccountView[], scheduled: boolean, generation: number, extraCurrencies: readonly string[] = []): Promise<void> {
    const instruments = instrumentsOf(accounts)
    const currencies = [...new Set([...currenciesOf(accounts), ...extraCurrencies])]
    const key = instruments.length === 0 ? undefined : await this.apiKey().catch(() => undefined)
    const quotes: Record<string, AssetQuote> = {}
    const quoteErrors: Record<string, AssetQuoteFailure> = {}
    const fxRates: Record<string, AssetFxRate> = {}
    const fxErrors: Record<string, AssetQuoteFailure> = {}
    const timestamp = this.now().toISOString()
    await Promise.all([
      ...instruments.map(async instrument => {
        try {
          if (instrument.currency === '') throw new Error('同一证券代码对应了不同币种，请先核对')
          quotes[instrument.key] = key === undefined ? await this.publicQuote(instrument) : await this.stockQuote(instrument, key)
        } catch (error) {
          const reason = message(error)
          quoteErrors[instrument.key] = { at: timestamp, message: key === undefined && !reason.startsWith('Yahoo Finance') && !reason.startsWith('东方财富') ? `公开行情：${reason}` : reason }
        }
      }),
      ...currencies.map(async currency => {
        try { fxRates[currency] = await this.fxRate(currency) }
        catch (error) { fxErrors[currency] = { at: timestamp, message: message(error) } }
      }),
    ])
    if (generation !== this.generation) return
    await this.store.commit(state => {
      for (const [instrument, quote] of Object.entries(quotes)) {
        state.quotes[instrument] = quote
        delete state.quoteErrors[instrument]
      }
      for (const [instrument, error] of Object.entries(quoteErrors)) state.quoteErrors[instrument] = error
      for (const [, rate] of Object.entries(fxRates)) {
        state.fxRates[rate.pair] = rate
        delete state.fxErrors[rate.pair]
      }
      for (const [currency, error] of Object.entries(fxErrors)) state.fxErrors[`${currency}/CNY`] = error
      Object.assign(state.quoteSettings, scheduled ? { lastScheduledRefreshAt: timestamp } : { lastManualRefreshAt: timestamp })
    })
  }

  async refreshIfDue(): Promise<void> {
    if (this.stopped || !this.store.state.quoteSettings.autoUpdate) return
    const { buildAssetDashboard } = await import('./analysis.ts')
    const accounts = buildAssetDashboard(this.store.state).accounts
    if (!quoteRefreshDue(accounts, this.store.state.quoteSettings.lastScheduledRefreshAt, this.now())) return
    await this.refresh(accounts, true)
  }

  start(): () => void {
    this.stopped = false
    return this.ctx.effect(() => {
      const timer = setInterval(() => { void this.refreshIfDue().catch(error => { this.ctx.logger.warn('asset-manager: scheduled quote refresh failed', error) }) }, this.scheduleCheckMs)
      void this.refreshIfDue().catch(error => { this.ctx.logger.warn('asset-manager: startup quote refresh failed', error) })
      return () => { this.stopped = true; clearInterval(timer) }
    }, 'asset-manager: quote scheduler')
  }

  reset(): void { this.generation += 1 }
}
