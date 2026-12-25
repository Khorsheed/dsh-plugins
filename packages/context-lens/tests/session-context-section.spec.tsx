// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ContextBreakdownProjection, ContextPressureProjection } from '@deepseek-ai/dsh-token-meter/client'
import type { SessionContextSectionProps } from '../src/client/contract.ts'
import { formatContextTokens, SessionContextSection } from '../src/client/SessionContextSection.tsx'
import { zh } from '../src/client/locales.ts'

const t = ((key: keyof typeof zh, params?: Record<string, string>): string =>
  zh[key].replace(/\{(\w+)\}/g, (match, name: string) => params?.[name] ?? match)) as SessionContextSectionProps['t']

const PRESSURE: ContextPressureProjection = {
  pressureTokens: 100_000,
  projectedTokens: 118_000,
  contextWindow: 1_000_000,
}
const BREAKDOWN: ContextBreakdownProjection = {
  systemTokens: 7_700,
  toolsTokens: 16_800,
  messageTokens: 93_400,
}

interface BenchOptions {
  pressure?: ContextPressureProjection
  breakdown?: ContextBreakdownProjection
  available?: boolean
  compactNow?: () => Promise<string | null>
  canCompact?: () => Promise<boolean>
}

function bench(options: BenchOptions = {}) {
  const canCompact = vi.fn(options.canCompact ?? (async () => options.available ?? true))
  const compactNow = vi.fn(options.compactNow ?? (async () => null))
  const openLatest = vi.fn()
  const dismissOverlay = vi.fn()
  const props = {
    sessionId: 's1',
    useProjection: (key: string) => key === 'contextPressure'
      ? options.pressure === undefined ? undefined : options.pressure
      : key === 'contextBreakdown' ? options.breakdown === undefined ? undefined : options.breakdown : undefined,
    canCompact,
    compactNow,
    openLatest,
    dismissOverlay,
    t,
  } as unknown as SessionContextSectionProps
  const view = render(<SessionContextSection {...props} />)
  return { view, canCompact, compactNow, openLatest, dismissOverlay }
}

afterEach(cleanup)

describe('SessionContextSection', () => {
  it('renders provider-anchored occupancy and the three estimated composition rows', async () => {
    bench({ pressure: PRESSURE, breakdown: BREAKDOWN })
    expect(screen.getByText('12% 已用')).toBeTruthy()
    expect(screen.getByText('~118k / 1M')).toBeTruthy()
    expect(screen.getByText(zh['context.system'])).toBeTruthy()
    expect(screen.getByText('~7.7k')).toBeTruthy()
    expect(screen.getByText(zh['context.tools'])).toBeTruthy()
    expect(screen.getByText('~16.8k')).toBeTruthy()
    expect(screen.getByText(zh['context.messages'])).toBeTruthy()
    expect(screen.getByText('~93.4k')).toBeTruthy()
    expect(await screen.findByRole('button', { name: zh['context.compact'] })).toBeTruthy()
  })

  it('stays hidden until both usage and capacity are known', () => {
    const { view, canCompact } = bench({ pressure: { projectedTokens: 118_000 }, breakdown: BREAKDOWN })
    expect(view.container.firstChild).toBeNull()
    expect(canCompact).not.toHaveBeenCalled()
  })

  it('keeps occupancy and details when the composition or compact command is unavailable', async () => {
    const { canCompact } = bench({ pressure: PRESSURE, available: false })
    expect(screen.getByText('12% 已用')).toBeTruthy()
    expect(screen.queryByText(zh['context.system'])).toBeNull()
    await waitFor(() => expect(canCompact).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('button', { name: zh['context.compact'] })).toBeNull()
    expect(screen.getByRole('button', { name: zh['context.details'] })).toBeTruthy()
  })

  it('opens the latest request and dismisses the session-panel overlay', () => {
    const { openLatest, dismissOverlay } = bench({ pressure: PRESSURE, breakdown: BREAKDOWN })
    fireEvent.click(screen.getByRole('button', { name: zh['context.details'] }))
    expect(dismissOverlay).toHaveBeenCalledTimes(1)
    expect(openLatest).toHaveBeenCalledTimes(1)
  })

  it('runs compact once while busy and reports success', async () => {
    let settle!: (value: string | null) => void
    const compactNow = vi.fn(() => new Promise<string | null>(resolve => { settle = resolve }))
    bench({ pressure: PRESSURE, breakdown: BREAKDOWN, compactNow })
    const button = await screen.findByRole('button', { name: zh['context.compact'] })
    fireEvent.click(button)
    fireEvent.click(button)
    expect(compactNow).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: zh['context.compacting'] })).toHaveProperty('disabled', true)
    settle(null)
    expect((await screen.findByRole('status')).textContent).toContain(zh['context.compactDone'])
    expect(screen.getByRole('button', { name: zh['context.compact'] })).toHaveProperty('disabled', false)
  })

  it('shows the command failure and restores the action', async () => {
    bench({ pressure: PRESSURE, breakdown: BREAKDOWN, compactNow: async () => 'boom' })
    fireEvent.click(await screen.findByRole('button', { name: zh['context.compact'] }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain(zh['context.compactFailed'])
    expect(alert.textContent).toContain('boom')
    expect(screen.getByRole('button', { name: zh['context.compact'] })).toHaveProperty('disabled', false)
  })

  it('degrades to details-only when command discovery rejects', async () => {
    bench({ pressure: PRESSURE, breakdown: BREAKDOWN, canCompact: async () => { throw new Error('offline') } })
    await waitFor(() => expect(screen.queryByRole('button', { name: zh['context.compact'] })).toBeNull())
    expect(screen.getByRole('button', { name: zh['context.details'] })).toBeTruthy()
  })
})

describe('formatContextTokens', () => {
  it('keeps compact counts readable without false precision', () => {
    expect(formatContextTokens(903)).toBe('903')
    expect(formatContextTokens(7_700)).toBe('7.7k')
    expect(formatContextTokens(16_800)).toBe('16.8k')
    expect(formatContextTokens(118_000)).toBe('118k')
    expect(formatContextTokens(1_000_000)).toBe('1M')
  })
})
