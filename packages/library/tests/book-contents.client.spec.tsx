// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import { zh } from '../src/client/locales.ts'
import type { ViewProps } from '../src/client/ui.tsx'
import { Contents } from '../src/client/views/book.tsx'
import type { LibraryResource } from '../src/types.ts'

const t = ((key: keyof typeof zh, params?: Record<string, string>): string =>
  zh[key].replace(/\{(\w+)\}/g, (match, name: string) => params?.[name] ?? match)) as TranslateNS<'library'>

const RESOURCE: LibraryResource = {
  id: 'probability', title: '普林斯顿概率论读本', kind: 'book', createdAt: '2026-01-01T00:00:00.000Z',
  toc: [{ n: 1, title: '第 1 章 引言' }, { n: 2, title: '第 2 章 基本概率定律' }],
  tocSource: { by: 'web', url: 'https://example.com/contents' },
}

afterEach(() => { cleanup() })

describe('book contents', () => {
  it('expands and collapses from the same explicit button', () => {
    const p = { t } as unknown as ViewProps['p']
    render(<Contents p={p} resource={RESOURCE} skipped={[{ n: 2, title: '第 2 章 基本概率定律' }]} />)

    const toggle = screen.getByRole('button', { name: '展开' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(toggle.querySelector('svg')).not.toBeNull()
    expect(screen.queryByRole('list')).toBeNull()

    fireEvent.click(toggle)
    expect(toggle.textContent).toBe('收起')
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    const items = screen.getAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(items[1]?.textContent).toContain('第 2 章 基本概率定律 · 本路线不学')
    expect(items[1]?.getAttribute('data-skipped')).toBe('true')
    expect(screen.getByRole('link', { name: '目录来源' }).getAttribute('href')).toBe('https://example.com/contents')

    fireEvent.click(toggle)
    expect(toggle.textContent).toBe('展开')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('list')).toBeNull()
  })
})
