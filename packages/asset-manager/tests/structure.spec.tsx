import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { AssetStructure, structureItems } from '../src/client/AssetStructure.tsx'
import type { AssetPanelProps } from '../src/client/contract.ts'
import type { AssetAccountView, AssetDashboard } from '../src/types.ts'

const account: AssetAccountView = {
  account: { id: 'account-cmb', portfolioId: 'portfolio-1', name: '招商银行账户总览', createdAt: '2026-12-08T00:00:00.000Z' },
  latest: {
    key: 'cmb', accountId: 'account-cmb', portfolioId: 'portfolio-1', name: '招商银行账户总览', institution: '招商银行', totalValue: 1650, valuationCurrency: 'CNY',
    positions: [
      { key: 'cny', name: '朝朝盈2号', valueInBase: 1000, currency: 'CNY', assetClass: 'unknown' },
      { key: 'usd', name: '美元日日开', valueInBase: 650, currency: 'USD', assetClass: 'unknown' },
      { key: 'missing', name: '无金额持仓', currency: 'GBP', includedInTotal: false, ignoreReason: 'missing-amount' },
    ],
  },
  snapshotId: 'snapshot-1', asOf: '2026-12-08', revision: 'revision-1',
}
const dashboard: AssetDashboard = {
  baseCurrency: 'CNY', totalValue: 1650, previousValue: 0, periodChange: 1650, netCashflow: null, estimatedReturn: null,
  accounts: [account],
  allocation: {
    class: [{ key: 'unknown', value: 1650, percent: 100 }], currency: [], institution: [], market: [], liquidity: [],
  },
  drift: [], quality: { coverage: 0, staleAccounts: 0, pendingWarnings: 0, unconvertedAccounts: 0 }, trend: [],
}
const p = { t: (key: string) => key } as unknown as AssetPanelProps

describe('asset structure amounts', () => {
  it('keeps the full draft table in the panel scroll flow', () => {
    const styles = readFileSync('src/client/AssetPanel.module.css', 'utf8')
    expect(styles).toMatch(/\.reviewTable\{[^}]*flex:none/)
    expect(styles).toMatch(/\.reviewEditor\{[^}]*repeat\(auto-fit,minmax\(140px,1fr\)\)/)
    const compact = styles.match(/@container dsh-panel \(max-width:560px\)\{\.reviewTableHead,[\s\S]*$/)?.[0] ?? ''
    expect(compact).toContain('.reviewEditor .assetSelectTrigger{min-height:44px}')
    const saveBar = styles.match(/\.saveBar\{([^}]*)\}/)?.[1] ?? ''
    expect(saveBar).toContain('background:var(--dsw-alias-bg-base)')
    expect(saveBar).not.toContain('gradient')
  })

  it('keeps review colors host-themed and disclosure motion optional', () => {
    const styles = readFileSync('src/client/AssetPanel.module.css', 'utf8')
    expect(styles).toMatch(/\.reviewRowIssue\{[^}]*background:transparent/)
    expect(styles).toMatch(/\.reviewRowIssue\{[^}]*var\(--asset-warn\)/)
    expect(styles).toMatch(/\.reviewFilters\{[^}]*var\(--dsw-alias-border-l2\)/)
    expect(styles).toContain('.reviewAccountGroup>.reviewRow .reviewAssetName>b')
    expect(styles).toContain('@media(prefers-reduced-motion:reduce)')
    expect(styles).toContain('.reviewPositionGroup[open]>div{animation:none}')
    expect(styles).toContain('.reviewFilters .reviewFilter,.reviewFilters .reviewFilterActive{min-height:40px}')
  })

  it('renders CNY base-only positions without presenting a base value as foreign native currency', () => {
    const html = renderToStaticMarkup(<AssetStructure p={p} dashboard={dashboard} initialDimension="class" initialGroup="unknown" onConvert={() => {}} onEdit={() => {}} onHistory={() => {}} />)
    expect(html).toContain('朝朝盈2号')
    expect(html).toContain('¥1,000.00')
    expect(html).toContain('美元日日开')
    expect(html).toContain('≈ ¥650.00')
    expect(html).not.toContain('USD 650.00')
    expect(html).not.toContain('无金额持仓')
    expect(html).not.toContain('其他 / 待核实')
    expect(html).not.toContain('原币待核实')
  })

  it('expands institution accounts into their actual holdings', () => {
    const institutionDashboard: AssetDashboard = { ...dashboard, allocation: { ...dashboard.allocation, institution: [{ key: '招商银行', value: 1650, percent: 100 }] } }
    const items = structureItems(p, institutionDashboard, 'institution', '招商银行')
    expect(items).toHaveLength(1)
    expect(items[0]?.children?.map(child => child.name)).toEqual(['朝朝盈2号', '美元日日开'])
    const html = renderToStaticMarkup(<AssetStructure p={p} dashboard={institutionDashboard} initialDimension="institution" initialGroup="招商银行" onConvert={() => {}} onEdit={() => {}} onHistory={() => {}} />)
    expect(html).toContain('structureChildren')
    expect(html).toContain('朝朝盈2号')
    expect(html).toContain('美元日日开')
    expect(html).not.toContain('无金额持仓')
  })
})
