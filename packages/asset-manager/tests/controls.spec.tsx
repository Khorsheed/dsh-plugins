// @vitest-environment jsdom

import { renderToStaticMarkup } from 'react-dom/server'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AssetSelect, assetClassOptions } from '../src/client/AssetSelect.tsx'
import { InstitutionCombobox, institutionSuggestions } from '../src/client/InstitutionCombobox.tsx'
import type { AssetPanelProps } from '../src/client/contract.ts'
import type { AssetAccountView } from '../src/types.ts'

const p = { t: (key: string) => key } as unknown as AssetPanelProps

describe('asset menu controls', () => {
  it('uses the official Menu trigger for ordinary selects', () => {
    const html = renderToStaticMarkup(<AssetSelect ariaLabel="资产类别" value="fixed-income" options={assetClassOptions(p)} onChange={() => {}} />)
    expect(html).toContain('role="combobox"')
    expect(html).toContain('aria-haspopup="menu"')
    expect(html).toContain('class.fixed-income')
    expect(html).not.toContain('<select')
  })

  it('shows all institutions before filtering and supports a custom choice', async () => {
    const onChange = vi.fn()
    const accounts = [{ latest: { institution: 'HSBC' }, account: {} }] as AssetAccountView[]
    const { unmount } = render(<InstitutionCombobox value="富途证券（香港）" suggestions={institutionSuggestions(accounts)} autoSave={false} disabled={false} onChange={onChange} />)
    fireEvent.click(screen.getByRole('combobox', { name: '输入或选择持有机构' }))
    expect(await screen.findByRole('menuitem', { name: '招商银行' })).toBeDefined()
    expect(screen.getByRole('menuitem', { name: 'HSBC' })).toBeDefined()
    expect(screen.getByRole('menuitem', { name: '富途证券（香港）' })).toBeDefined()
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '招商' } })
    expect(screen.getByRole('menuitem', { name: '招商银行' })).toBeDefined()
    expect(screen.queryByRole('menuitem', { name: 'HSBC' })).toBeNull()
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '富途证券(香港)' } })
    expect(screen.getByRole('menuitem', { name: '富途证券（香港）' })).toBeDefined()
    expect(screen.queryByRole('menuitem', { name: '使用「富途证券(香港)」' })).toBeNull()
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '其他券商' } })
    fireEvent.click(await screen.findByRole('menuitem', { name: '使用「其他券商」' }))
    expect(onChange).toHaveBeenCalledWith('其他券商')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    unmount()
  })

  it('keeps institution editing local to the account form and uses dynamic suggestions', () => {
    const accounts = [
      { latest: { institution: 'HSBC' }, account: {} },
      { latest: { institution: '富途证券(香港)' }, account: {} },
    ] as AssetAccountView[]
    const suggestions = institutionSuggestions(accounts, '其他券商')
    expect(suggestions).toContain('HSBC')
    expect(suggestions).toContain('其他券商')
    expect(suggestions.filter(value => value.includes('富途证券'))).toHaveLength(1)
    const html = renderToStaticMarkup(<InstitutionCombobox value="富途证券（香港）" suggestions={suggestions} autoSave={false} disabled={false} onChange={() => {}} />)
    expect(html).toContain('role="combobox"')
    expect(html).toContain('富途证券（香港）')
    expect(html).not.toContain('<datalist')
    expect(html).not.toContain('已保存到草稿')
  })
})
