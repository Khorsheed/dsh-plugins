// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { LibraryBindChip } from '../src/client/bind/BindChip.tsx'
import { zh } from '../src/client/locales.ts'
import type { LibraryBinding, LibraryProjectSummary } from '../src/types.ts'

const t = ((key: keyof typeof zh, params?: Record<string, string>): string =>
  zh[key].replace(/\{(\w+)\}/g, (match, name: string) => params?.[name] ?? match)) as never

const projects: LibraryProjectSummary[] = [{
  id: 'p1', name: '微积分', template: 'subject', createdAt: '2026-12-08T00:00:00.000Z', lastActiveAt: '2026-12-08T00:00:00.000Z',
  cardCount: 0, dueCount: 0,
  resources: [
    { id: 'r1', title: '普林斯顿读本', kind: 'book', hasDraft: false },
    { id: 'r2', title: '参考文章', kind: 'link', hasDraft: false },
  ],
}]

afterEach(() => { cleanup() })

describe('LibraryBindChip', () => {
  it('keeps the project/resource protocol and only offers thick resources', async () => {
    let bound: LibraryBinding | null = null
    const mocks = {
      sessionId: 's1',
      offered: vi.fn(() => true),
      subscribe: vi.fn(() => () => {}),
      bindingLabel: vi.fn(async () => ({
        ok: true as const,
        value: bound === null ? null : {
          binding: bound,
          title: bound.resourceId === undefined ? '微积分' : '普林斯顿读本',
        },
      })),
      bindTarget: vi.fn(async (binding: LibraryBinding | null) => {
        bound = binding
        return { ok: true as const, value: { ok: true as const, binding } }
      }),
      listProjects: vi.fn(async () => ({ ok: true as const, value: { projects } })),
    }
    render(<LibraryBindChip t={t} {...mocks} />)
    await screen.findByText(zh['bind.unbound'])
    fireEvent.click(screen.getByRole('button', { name: zh['bind.aria'] }))
    expect(await screen.findByRole('menuitem', { name: '微积分（整个项目）' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: /参考文章/ })).toBeNull()
    fireEvent.click(screen.getByRole('menuitem', { name: /普林斯顿读本/ }))
    await waitFor(() => { expect(mocks.bindTarget).toHaveBeenCalledWith({ projectId: 'p1', resourceId: 'r1' }) })
    await screen.findByText('学习 · 普林斯顿读本')
  })
})
