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

it('offers the written paper and rejects an obsolete, replaced or unrelated paper', async () => {
  const { contribute } = await import('../src/client/workbench.ts')
  const { libraryDestinationLine } = await import('../src/nav-line.ts')
  type Provider = import('@khorsheed/dsh-client-ui-panel-kit/src/client/workbench.ts').Workbench
  let provider: Provider | undefined
  const row = { sessionId: 'coach', projectId: 'math', resourceId: 'algebra', projectName: 'Math', resourceTitle: 'Algebra' }
  const data = { id: 'quiz', type: 'quiz', scope: { resourceId: 'algebra' }, supersededBy: '' }
  const remote = {
    async boundProjects() { return { ok: true, value: { projects: [{ ...row }] } } },
    async listProjects() { return { ok: true, value: { projects: [{ id: 'math', name: 'Math', resources: [] }] } } },
    async getAssessment() { return { ok: true, value: { ok: true, assessment: data } } },
  }
  const ctx = {
    get: (name: string) => name === 'remote:library' ? remote : { register: (p: Provider) => { provider = p } },
    slots: { registerFactory() {} },
    inject(_: unknown, run: (scope: unknown) => void) { run(ctx) },
    effect(run: () => void) { run() },
  }
  contribute(ctx as never, { show: () => true } as never, ((k: string) => k) as never, { options: {}, component: null })
  const signal = new AbortController().signal
  const project = (await provider!.list(['coach'], signal))[0]!
  const params = { view: 'quiz', projectId: 'math', resourceId: 'algebra', quizId: 'quiz' } as const
  const blocks = [{ type: 'text', text: libraryDestinationLine({ id: 'write', params, label: 'station paper' }) }]
  expect(project.result?.('library_read', blocks)).toBeUndefined()
  const dest = project.result?.('library_quiz', blocks)
  expect(await dest?.prepare(signal)).toEqual(params)
  data.supersededBy = 'new'
  expect(await dest?.prepare(signal)).toBeNull()
  data.supersededBy = ''
  data.scope.resourceId = 'neuroscience'
  expect(await dest?.prepare(signal)).toBeNull()
  data.scope.resourceId = 'algebra'
  row.resourceId = 'neuroscience'
  expect(await dest?.prepare(signal)).toBeNull()
})
