// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => { vi.unstubAllGlobals() })

function request<T>(result: T) {
  const pending: { result: T; onsuccess?: () => void } = { result }
  queueMicrotask(() => { pending.onsuccess?.() })
  return pending
}

it('restores a migrated draft after a transient IndexedDB open failure', async () => {
  vi.resetModules()
  const handwriting = {
    version: 1, width: 960, height: 600, background: 'grid', paperColor: '#ffffff', images: [],
    strokes: [{ id: 'stroke', tool: 'pen', size: 3, color: '#252a33', points: [{ x: 10, y: 20, pressure: 0.7 }] }],
  }
  const database = {
    transaction: () => ({
      objectStore: (store: string) => store === 'papers'
        ? { get: () => request({ quizId: 'quiz', at: '2026-12-10T00:00:00Z' }) }
        : { index: () => ({ getAll: () => request([{ quizId: 'quiz', questionId: 'q5', handwriting }]) }) },
    }),
  }
  const open = vi.fn()
    .mockImplementationOnce(() => { throw new DOMException('temporarily unavailable', 'InvalidStateError') })
    .mockImplementation(() => request(database))
  vi.stubGlobal('indexedDB', { open })

  const { openQuizDraft } = await import('../src/client/quiz-drafts.ts')
  expect((await openQuizDraft('quiz')).initial?.handwritings?.q5).toEqual(handwriting)
  expect(open).toHaveBeenCalledTimes(2)
})
