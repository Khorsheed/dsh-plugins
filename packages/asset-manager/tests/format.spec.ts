import { describe, expect, it } from 'vitest'
import { positionMoney } from '../src/client/format.ts'

describe('position amount formatting', () => {
  it('falls back to a saved base value only when the native currency is CNY', () => {
    expect(positionMoney({ key: 'cny', name: '人民币持仓A', valueInBase: 1000, currency: 'CNY' }, 'CNY')).toBe('¥1,000.00')
    expect(positionMoney({ key: 'account-cny', name: '人民币持仓B', valueInBase: 2000 }, 'CNY')).toBe('¥2,000.00')
    expect(positionMoney({ key: 'usd', name: '美元日日开', valueInBase: 650, currency: 'USD' }, 'USD')).toBe('—')
  })

  it('prefers the recorded native value and preserves its currency', () => {
    expect(positionMoney({ key: 'usd', name: '美元日日开', value: 100, valueInBase: 650, currency: 'USD' }, 'CNY')).toBe('USD 100.00')
    expect(positionMoney({ key: 'cny', name: '人民币持仓C', value: 3000.25, valueInBase: 3000.25, currency: 'CNY' }, 'CNY')).toBe('¥3,000.25')
  })
})
