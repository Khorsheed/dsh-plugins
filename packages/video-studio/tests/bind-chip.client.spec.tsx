// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { subscribeWrites } from '@khorsheed/dsh-client-ui-agent-nav/src/client/index.ts'
import { VideoBindChip } from '../src/client/bind/BindChip.tsx'
import { VIDEO_KIND } from '../src/client/definition.tsx'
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
        bound: bound === null ? null : { id: bound, name: bound === 'p1' ? '#23 对谈' : '#24 复盘' },
        projects: [{ id: 'p1', name: '#23 对谈' }, { id: 'p2', name: '#24 复盘' }],
      },
    })),
    bindProject: vi.fn(async (projectId: string | null) => {
      bound = projectId
      return { ok: true as const, value: undefined }
    }),
    openProject: vi.fn(),
  }
  return mocks
}

afterEach(() => { cleanup() })

describe('VideoBindChip', () => {
  it('binds and announces the picked project to the open panel', async () => {
    const mocks = face()
    const written = vi.fn()
    const off = subscribeWrites(VIDEO_KIND, written)
    render(<VideoBindChip t={t} {...mocks} />)
    await screen.findByText(zh['bind.unbound'])
    fireEvent.click(screen.getByRole('button', { name: zh['bind.aria'] }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '#23 对谈' }))
    await waitFor(() => { expect(mocks.bindProject).toHaveBeenCalledWith('p1') })
    await screen.findByText('剪辑 · #23 对谈')
    expect(written).toHaveBeenCalledWith(expect.objectContaining({ params: { projectId: 'p1' } }))
    fireEvent.click(screen.getByRole('button', { name: zh['bind.aria'] }))
    fireEvent.click(await screen.findByRole('menuitem', { name: zh['bind.open'] }))
    expect(mocks.openProject).toHaveBeenCalledWith('p1')
    off()
  })

  it('supports unbinding and announces the return to the project list', async () => {
    const mocks = face()
    const written = vi.fn()
    const off = subscribeWrites(VIDEO_KIND, written)
    render(<VideoBindChip t={t} {...mocks} />)
    await screen.findByText(zh['bind.unbound'])
    fireEvent.click(screen.getByRole('button', { name: zh['bind.aria'] }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '#24 复盘' }))
    await screen.findByText('剪辑 · #24 复盘')
    fireEvent.click(screen.getByRole('button', { name: zh['bind.aria'] }))
    fireEvent.click(await screen.findByRole('menuitem', { name: zh['bind.unbind'] }))
    await waitFor(() => { expect(mocks.bindProject).toHaveBeenCalledWith(null) })
    await screen.findByText(zh['bind.unbound'])
    expect(written).toHaveBeenLastCalledWith(expect.objectContaining({ params: { projectId: null } }))
    off()
  })
})
