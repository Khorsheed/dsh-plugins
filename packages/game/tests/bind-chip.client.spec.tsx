// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { SessionId } from '@deepseek-ai/dsh-api-remotes/client'
import { GameBindChip } from '../src/client/bind/BindChip.tsx'
import { zh } from '../src/client/locales.ts'

const t = ((key: keyof typeof zh, params?: Record<string, string>): string =>
  zh[key].replace(/\{(\w+)\}/g, (match, name: string) => params?.[name] ?? match)) as never

function face() {
  let bound: string | null = null
  const mocks = {
    sessionId: 's1' as SessionId,
    offered: vi.fn(() => true),
    subscribe: vi.fn(() => () => {}),
    bindingOverview: vi.fn(async () => ({
      ok: true as const,
      value: {
        bound: bound === null ? null : { id: bound, title: bound === 'g1' ? '灯塔' : '雨夜' },
        projects: [{ id: 'g1', title: '灯塔' }, { id: 'g2', title: '雨夜' }],
      },
    })),
    bindProject: vi.fn(async (projectId: string | null) => {
      bound = projectId
      return { ok: true as const, value: { ok: true as const } }
    }),
    openProject: vi.fn(),
  }
  return mocks
}

afterEach(() => { cleanup() })

describe('GameBindChip', () => {
  it('binds the picked game and opens the bound game', async () => {
    const mocks = face()
    render(<GameBindChip t={t} {...mocks} />)
    await screen.findByText(zh['bind.unbound'])
    fireEvent.click(screen.getByRole('button', { name: zh['bind.aria'] }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '灯塔' }))
    await waitFor(() => { expect(mocks.bindProject).toHaveBeenCalledWith('g1') })
    await screen.findByText('游戏 · 灯塔')
    fireEvent.click(screen.getByRole('button', { name: zh['bind.aria'] }))
    fireEvent.click(await screen.findByRole('menuitem', { name: zh['bind.open'] }))
    expect(mocks.openProject).toHaveBeenCalledWith('g1')
  })

  it('unbinds through the existing game Remote result', async () => {
    const mocks = face()
    render(<GameBindChip t={t} {...mocks} />)
    await screen.findByText(zh['bind.unbound'])
    fireEvent.click(screen.getByRole('button', { name: zh['bind.aria'] }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '雨夜' }))
    await screen.findByText('游戏 · 雨夜')
    fireEvent.click(screen.getByRole('button', { name: zh['bind.aria'] }))
    fireEvent.click(await screen.findByRole('menuitem', { name: zh['bind.unbind'] }))
    await waitFor(() => { expect(mocks.bindProject).toHaveBeenCalledWith(null) })
    await screen.findByText(zh['bind.unbound'])
  })
})
