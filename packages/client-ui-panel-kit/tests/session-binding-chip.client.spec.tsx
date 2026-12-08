// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { SessionBindingChip, type SessionBindingChipProps } from '../src/client/SessionBindingChip.tsx'

const labels: SessionBindingChipProps['labels'] = {
  aria: 'Target for this conversation',
  heading: 'Work on',
  unbound: 'Bind a target',
  bound: title => `Target · ${title}`,
  empty: 'No targets',
  loading: 'Loading…',
  readFailed: 'Couldn’t load · Retry',
  missing: 'Target unavailable',
  failed: 'Binding failed',
  unbind: 'Unbind',
  open: 'Open target',
}

function props(over: Partial<SessionBindingChipProps> = {}) {
  let bound: string | null = null
  const mocks = {
    sessionId: 's1',
    offered: vi.fn(() => true),
    subscribe: vi.fn(() => () => {}),
    read: vi.fn(async () => bound === null ? null : { id: bound }),
    list: vi.fn(async () => [{ id: 'one', label: 'First' }, { id: 'two', label: 'Second' }]),
    bind: vi.fn(async (id: string | null) => { bound = id }),
    open: vi.fn(),
    labels,
    ...over,
  }
  return mocks
}

afterEach(() => { cleanup() })

describe('SessionBindingChip', () => {
  it('renders only where offered', () => {
    const { container } = render(<SessionBindingChip {...props({ offered: () => false })} />)
    expect(container.innerHTML).toBe('')
  })

  it('lists targets and binds the picked one', async () => {
    const mocks = props()
    render(<SessionBindingChip {...mocks} />)
    await screen.findByText(labels.unbound)
    expect(mocks.list).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: labels.aria }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'First' }))
    await waitFor(() => { expect(mocks.bind).toHaveBeenCalledWith('one') })
    await screen.findByText('Target · First')
  })

  it('opens and unbinds the current target', async () => {
    let bound: string | null = 'two'
    const mocks = props({
      read: async () => bound === null ? null : { id: bound, title: 'Second' },
      bind: vi.fn(async id => { bound = id }),
    })
    render(<SessionBindingChip {...mocks} />)
    await screen.findByText('Target · Second')
    fireEvent.click(screen.getByRole('button', { name: labels.aria }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Open target' }))
    expect(mocks.open).toHaveBeenCalledWith('two')
    fireEvent.click(screen.getByRole('button', { name: labels.aria }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Unbind' }))
    await waitFor(() => { expect(mocks.bind).toHaveBeenCalledWith(null) })
    await screen.findByText(labels.unbound)
  })

  it('re-reads and reloads an open menu after a change notification', async () => {
    const listeners = new Set<() => void>()
    let bound: string | null = null
    const rows = [{ id: 'one', label: 'First' }]
    const mocks = props({
      subscribe: vi.fn((listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }),
      read: vi.fn(async () => bound === null ? null : { id: bound }),
      list: vi.fn(async () => rows),
    })
    render(<SessionBindingChip {...mocks} />)
    await screen.findByText(labels.unbound)
    fireEvent.click(screen.getByRole('button', { name: labels.aria }))
    await screen.findByRole('menuitem', { name: 'First' })
    rows.push({ id: 'two', label: 'Second' })
    bound = 'two'
    act(() => { for (const listener of listeners) listener() })
    await screen.findByText('Target · Second')
    await screen.findByRole('menuitem', { name: 'Second' })
  })

  it('keeps the menu closed while the catalog resolves a bound title', async () => {
    const mocks = props({ read: async () => ({ id: 'one' }) })
    render(<SessionBindingChip {...mocks} />)
    await screen.findByText('Target · First')
    expect(mocks.list).toHaveBeenCalledOnce()
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('retries a failed initial read without opening the menu', async () => {
    let fail = true
    const mocks = props({ read: vi.fn(async () => {
      if (fail) { fail = false; throw new Error('offline') }
      return null
    }) })
    render(<SessionBindingChip {...mocks} />)
    await screen.findByText(labels.readFailed)
    fireEvent.click(screen.getByRole('button', { name: labels.aria }))
    await screen.findByText(labels.unbound)
    expect(screen.queryByRole('menu')).toBeNull()
    expect(mocks.read).toHaveBeenCalledTimes(2)
  })

  it('drops stale reads when the session changes', async () => {
    let resolveFirst!: (value: { id: string; title: string }) => void
    const first = new Promise<{ id: string; title: string }>(resolve => { resolveFirst = resolve })
    const mocks = props({ read: vi.fn().mockImplementationOnce(() => first).mockResolvedValue({ id: 'two', title: 'Second' }) })
    const view = render(<SessionBindingChip {...mocks} />)
    view.rerender(<SessionBindingChip {...mocks} sessionId="s2" />)
    await screen.findByText('Target · Second')
    resolveFirst({ id: 'one', title: 'First' })
    await act(async () => { await first })
    expect(screen.queryByText('Target · First')).toBeNull()
  })

  it('re-reads on the slow visible-page timer', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      let bound = false
      const mocks = props({ read: vi.fn(async () => bound ? { id: 'one', title: 'First' } : null) })
      render(<SessionBindingChip {...mocks} />)
      await screen.findByText(labels.unbound)
      bound = true
      await vi.advanceTimersByTimeAsync(30_000)
      await screen.findByText('Target · First')
    } finally {
      vi.useRealTimers()
    }
  })
})
