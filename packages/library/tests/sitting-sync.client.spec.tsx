// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { Profiler } from 'react'
import { useSittingSync } from '../src/client/sitting-sync.ts'
import type { ViewProps } from '../src/client/ui.tsx'
import type { LibraryAssessmentSync, LibraryAttempt, LibrarySitting } from '../src/types.ts'

const ok = <T,>(inner: T) => Promise.resolve({ ok: true, value: { ok: true, ...inner } })
const sitting = (updatedAt: string): LibrarySitting => ({ assessmentId: 'q1', answers: {}, updatedAt })
const attempt = (id: string): LibraryAttempt => ({ id, assessmentId: 'q1', verdicts: [], ratio: 1, at: id })

function Probe({ p, inkDelay }: { p: ViewProps['p']; inkDelay?: () => number }) {
  const state = useSittingSync(p, 'p1', 'q1', inkDelay)
  return <>
    <div data-testid="sitting">{state?.sitting?.updatedAt}</div>
    <div data-testid="attempts">{state?.attempts.map(row => row.id).join(',')}</div>
  </>
}

async function *frames(signal: AbortSignal, values: readonly LibraryAssessmentSync[]): AsyncIterable<LibraryAssessmentSync> {
  for (const value of values) yield value
  await new Promise<void>(resolve => { signal.addEventListener('abort', resolve, { once: true }) })
}

afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('useSittingSync', () => {
  it('waits for the pen to pause before reading and before applying a sitting', async () => {
    vi.useFakeTimers()
    try {
      let writing = true
      const inkDelay = () => writing ? 400 : 0
      let respond!: () => void
      const getSitting = vi.fn(() => new Promise(resolve => {
        respond = () => { void ok({ sitting: sitting('saved') }).then(resolve) }
      }))
      const p = {
        getSitting,
        listAttempts: () => Promise.resolve({ ok: true, value: { attempts: [] } }),
        followAssessment: (_projectId: string, _assessmentId: string, signal: AbortSignal) =>
          frames(signal, [{ baseline: true, sittingVersion: 'version', latestAttempt: null }]),
      } as unknown as ViewProps['p']
      render(<Probe p={p} inkDelay={inkDelay} />)
      await act(async () => { await vi.advanceTimersByTimeAsync(800) })
      expect(getSitting).not.toHaveBeenCalled()

      writing = false
      await act(async () => { await vi.advanceTimersByTimeAsync(400) })
      expect(getSitting).toHaveBeenCalledOnce()

      writing = true
      await act(async () => { respond(); await vi.advanceTimersByTimeAsync(800) })
      expect(screen.getByTestId('sitting').textContent).toBe('')

      writing = false
      await act(async () => { await vi.advanceTimersByTimeAsync(400) })
      expect(screen.getByTestId('sitting').textContent).toBe('saved')
    } finally {
      vi.useRealTimers()
    }
  })

  it('skips matching reconnect baselines and reads just the changed data on later reconnects', async () => {
    const getSitting = vi.fn()
      .mockImplementationOnce(() => ok({ sitting: sitting('first') }))
      .mockImplementation(() => ok({ sitting: sitting('changed') }))
    const listAttempts = vi.fn()
      .mockResolvedValueOnce({ ok: true, value: { attempts: [] } })
      .mockResolvedValue({ ok: true, value: { attempts: [attempt('graded')] } })
    const first = { baseline: true, sittingVersion: 'hash1', latestAttempt: null } as const
    const changed = { ...first, sittingVersion: 'hash2' }
    const graded = { ...changed, latestAttempt: { id: 'graded', at: 'graded' } }
    const p = {
      getSitting, listAttempts,
      followAssessment: (_projectId: string, _assessmentId: string, signal: AbortSignal) => frames(signal, [first, first, first, changed, changed, graded, graded]),
    } as unknown as ViewProps['p']
    render(<Probe p={p} />)
    await waitFor(() => expect(screen.getByTestId('attempts').textContent).toBe('graded'))
    expect(screen.getByTestId('sitting').textContent).toBe('changed')
    expect(getSitting).toHaveBeenCalledTimes(2)
    expect(listAttempts).toHaveBeenCalledTimes(2)
  })

  it('reads only the entity whose version changed and never polls while streaming', async () => {
    let currentSitting = sitting('v2')
    let currentAttempts = [attempt('a1')]
    const getSitting = vi.fn(() => ok({ sitting: currentSitting }))
    const listAttempts = vi.fn(() => Promise.resolve({ ok: true as const, value: { attempts: currentAttempts } }))
    const followAssessment = vi.fn((_projectId: string, _assessmentId: string, signal: AbortSignal) => frames(signal, [
      { baseline: true, sittingVersion: 'v1', latestAttempt: null },
      { baseline: false, sittingVersion: 'v2', latestAttempt: null },
      { baseline: false, sittingVersion: 'v2', latestAttempt: { id: 'a1', at: 'a1' } },
    ]))
    const p = { getSitting, listAttempts, followAssessment } as unknown as ViewProps['p']
    const view = render(<Probe p={p} />)
    await waitFor(() => {
      expect(getSitting).toHaveBeenCalledTimes(2)
      expect(listAttempts).toHaveBeenCalledTimes(2)
      expect(screen.getByTestId('sitting').textContent).toBe('v2')
      expect(screen.getByTestId('attempts').textContent).toBe('a1')
    })
    currentSitting = sitting('unpolled')
    currentAttempts = [attempt('unpolled')]
    await new Promise(resolve => setTimeout(resolve, 3100))
    expect(getSitting).toHaveBeenCalledTimes(2)
    expect(listAttempts).toHaveBeenCalledTimes(2)
    view.unmount()
  })

  it('polls only after the stream fails', async () => {
    const getSitting = vi.fn(() => ok({ sitting: sitting('fallback') }))
    const listAttempts = vi.fn(() => Promise.resolve({ ok: true as const, value: { attempts: [] } }))
    const p = {
      getSitting,
      listAttempts,
      followAssessment: async function *(): AsyncIterable<LibraryAssessmentSync> { throw new Error('offline') },
    } as unknown as ViewProps['p']
    const commit = vi.fn()
    const view = render(<Profiler id="sitting" onRender={commit}><Probe p={p} /></Profiler>)
    await waitFor(() => expect(screen.getByTestId('sitting').textContent).toBe('fallback'))
    const initialCommits = commit.mock.calls.length
    expect(getSitting).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(getSitting).toHaveBeenCalledTimes(2), { timeout: 4000 })
    expect(listAttempts).toHaveBeenCalledTimes(2)
    expect(commit).toHaveBeenCalledTimes(initialCommits)
    view.unmount()
  })
})

it('uses the opening grade and ink version until the first actual change', async () => {
  const first = { baseline: true, sittingVersion: 'digest', latestAttempt: { id: 'a1', at: 'a1' } }
  const initial = { sitting: sitting('old'), sittingVersion: 'digest', attempts: [attempt('a1')] }
  const getSitting = vi.fn(() => ok({ sitting: sitting('new') }))
  const listAttempts = vi.fn()
  const p = {
    getSitting, listAttempts,
    followAssessment: (_p: string, _a: string, signal: AbortSignal) => frames(signal, [
      first, first, { ...first, baseline: false, sittingVersion: 'changed' },
    ]),
  } as unknown as ViewProps['p']
  function Paper() {
    const sync = useSittingSync(p, 'p1', 'q1', undefined, undefined, initial)
    return <div>{sync?.sitting?.updatedAt}/{sync?.attempts[0]?.id}</div>
  }
  render(<Paper/>)
  await screen.findByText('new/a1')
  expect(getSitting).toHaveBeenCalledOnce()
  expect(listAttempts).not.toHaveBeenCalled()
})
