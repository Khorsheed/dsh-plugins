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

function draftDatabase() {
  const writes: string[] = []
  let closed = false
  const database = {
    onclose: undefined as undefined | (() => void),
    close() { closed = true },
    transaction(_stores: unknown, mode?: string) {
      if (closed) throw new DOMException('The database connection is closing.', 'InvalidStateError')
      const transaction = {
        oncomplete: undefined as undefined | (() => void),
        objectStore: (name: string) => ({
          get: () => request({ quizId: 'quiz', at: '2026-12-10T00:00:00Z' }),
          index: () => ({ getAll: () => request([]), openKeyCursor: () => request(null) }),
          put: (row: { text?: string }) => { if (row.text) writes.push(row.text) },
          delete: () => { if (name === 'papers') writes.push('delete') },
        }),
        commit() {},
      }
      if (mode === 'readwrite') queueMicrotask(() => transaction.oncomplete?.())
      return transaction
    },
  }
  return { database, writes }
}

function draft(text: string, at: string) {
  return { answers: {}, at, drafts: { q9: text } }
}

it.each([true, false])('renews a suspended paper without reordering edits or discard (close event %s)', async notified => {
  vi.resetModules()
  localStorage.clear()
  const old = draftDatabase(), fresh = draftDatabase()
  const open = vi.fn().mockImplementationOnce(() => request(old.database)).mockImplementation(() => request(fresh.database))
  vi.stubGlobal('indexedDB', { open })
  const { openQuizDraft } = await import('../src/client/quiz-drafts.ts')
  const paper = await openQuizDraft('quiz')
  old.database.close()
  if (notified) old.database.onclose?.()
  const ids = new Set(['q9'])
  const results = await Promise.all([paper.save(draft('first', '1'), ids), paper.save(draft('last', '2'), ids), paper.clear()])
  expect(results).toEqual([true, true, undefined])
  expect(fresh.writes).toEqual(['first', 'last', 'delete'])
  expect(open).toHaveBeenCalledTimes(2)
})

it('keeps the failed row on disk until it and subsequent edits commit together', async () => {
  vi.resetModules()
  localStorage.clear()
  const old = draftDatabase(), broken = draftDatabase(), fresh = draftDatabase()
  const open = vi.fn().mockImplementationOnce(() => request(old.database))
    .mockImplementationOnce(() => request(broken.database)).mockImplementation(() => request(fresh.database))
  vi.stubGlobal('indexedDB', { open })
  const { openQuizDraft } = await import('../src/client/quiz-drafts.ts')
  const paper = await openQuizDraft('quiz')
  old.database.close()
  broken.database.close()
  expect(await paper.save(draft('kept', '1'), new Set(['q9']))).toBe(false)
  const key = 'dsh-library:quiz-draft-exit:quiz'
  expect(JSON.parse(localStorage.getItem(key)!).questions[0].text).toBe('kept')
  expect(await paper.save({ at: '2', answers: {}, drafts: { q9: 'kept', q10: 'new' } }, new Set(['q10']))).toBe(true)
  expect(fresh.writes).toEqual(['kept', 'new'])
  expect(localStorage.getItem(key)).toBeNull()
})
