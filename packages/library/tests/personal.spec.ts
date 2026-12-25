import { expect, it } from 'vitest'
import { studyContext } from '../src/personal.ts'
import { reading, showReading } from '../src/client/reading.ts'

it('isolates a live reading position from other books, sessions and old papers', () => {
  const close = showReading('a', { view: 'quiz', projectId: 'p', resourceId: 'b', quizId: 'now' })
  expect(reading('a', 'p', 'b')?.quiz).toBe('now')
  expect(reading('a', 'p', 'other')).toBeUndefined()
  expect(reading('b', 'p', 'b')).toBeUndefined()
  close()
  expect(reading('a', 'p', 'b')).toBeUndefined()
})

it('looks up the exact station and paper, withholding answers and grading data', async () => {
  const inspect = studyContext({
    async getRoadmap() { return { roadmap: { nodes: [{ id: 'n', goals: [], state: 'current', notes: { text: 'lesson' } }] } } },
    async listAssessments() { return { assessments: [{ id: 'q', scope: { resourceId: 'b', nodeId: 'n' },
      questions: [{ id: '1', prompt: 'problem', answer: 'secret', explanation: 'secret' }] }] } },
  } as never, 'p', 'b')
  expect(await inspect({ station: 'n' })).toMatchObject({ station: { lesson: 'lesson' } })
  expect(await inspect({ station: 'wrong' })).toHaveProperty('error')
  expect(await inspect({ quiz: 'wrong' })).toHaveProperty('error')
  const paper = JSON.stringify(await inspect({ quiz: 'q' }))
  expect(paper).toContain('problem')
  expect(paper).not.toContain('secret')
})
