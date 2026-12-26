// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MathRetry, MathText, preloadMath } from '../src/client/math.tsx'

afterEach(() => { cleanup(); vi.useRealTimers(); vi.doUnmock('../src/client/math-renderer.ts') })

it('keeps the paper and draft mounted while all formulas share retries and an online recovery', async () => {
  const original = await vi.importActual<typeof import('../src/client/math-renderer.ts')>('../src/client/math-renderer.ts')
  const fail = vi.fn(() => { throw new Error('chunk unavailable') })
  vi.doMock('../src/client/math-renderer.ts', fail)
  vi.useFakeTimers()
  const settle = async () => act(async () => { await vi.dynamicImportSettled() })
  preloadMath([{ prompt: 'plain' }])
  expect(fail).not.toHaveBeenCalled()
  const prompt = String.raw`求 $\displaystyle\int\sin^2x\,dx$。`
  preloadMath([{ prompt }])
  const page = render(<><MathRetry label="Retry" /><textarea defaultValue="draft" />
    {Array.from({ length: 51 }, (_, i) => <MathText key={i} text={prompt} />)}</>)
  await settle()
  expect(fail).toHaveBeenCalledTimes(1)
  expect(page.container.querySelectorAll('code')).toHaveLength(51)
  for (const ms of [1000, 4000, 30000]) {
    await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
    await settle()
  }
  expect(fail).toHaveBeenCalledTimes(3)
  fireEvent.click(page.getByText('Retry'))
  await settle()
  expect(fail).toHaveBeenCalledTimes(4)
  vi.doMock('../src/client/math-renderer.ts', () => original)
  fireEvent(window, new Event('online'))
  await settle()
  expect(page.container.querySelectorAll('math')).toHaveLength(51)
  expect(page.queryByText('Retry')).toBeNull()
  expect(page.getByDisplayValue('draft')).toBeTruthy()
})
