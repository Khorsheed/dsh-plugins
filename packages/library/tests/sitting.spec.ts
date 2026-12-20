import { readWithInk } from '../src/client/ink-delta.ts'
import { documentDigest } from '../src/client/handwriting-recovery.ts'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LibraryService } from '../src/service.ts'
import type { LibraryAnswer, LibraryOutcome, LibraryVerdict } from '../src/types.ts'

let root: string
let service: LibraryService
let projectId: string
let quizId: string
let resourceId: string

const readImage = vi.fn(async () => ({ data: new TextEncoder().encode('hi'), ref: { mediaType: 'image/png' } }))
const ctx = {
  get: (name: string) => name === 'attachments' ? { readImage } : undefined,
  effect: () => () => {},
} as unknown as Context

const attachment = { attachmentId: 'att_answer', mediaType: 'image/png', bytes: 128, width: 960, height: 600 }
const handwriting: LibraryAnswer['content'] = {
  kind: 'handwriting',
  document: { version: 1, width: 960, height: 600, background: 'grid', paperColor: '#ffffff', strokes: [], images: [] },
  attachment,
}

function unwrap<T>(outcome: LibraryOutcome<T>): T {
  if (!outcome.ok) throw new Error(outcome.message)
  return outcome
}

function verdict(task: string, by: 'llm' | 'self' = 'llm'): LibraryVerdict {
  return { task, criterion: '关键步骤', pass: true, evidence: '答案与得分点一致', by }
}

beforeEach(async () => {
  vi.clearAllMocks()
  root = mkdtempSync(join(tmpdir(), 'dsh-library-sitting-'))
  service = new LibraryService(ctx, { stateRoot: root })
  projectId = unwrap(await service.createProject({ name: '数学' })).project.id
  resourceId = unwrap(await service.putResource({
    projectId,
    kind: 'book',
    title: '微积分',
    toc: [{ title: '导数' }],
    tocSource: { by: 'web', url: 'https://example.org/toc' },
  })).resource.id
  unwrap(await service.draftRoadmap({
    projectId,
    resourceId,
    nodes: [{ id: 'n1', title: '导数定义', gate: 'quiz', covers: [{ ref: resourceId, locator: '1' }] }],
  }))
  unwrap(await service.adoptRoadmap({ projectId, resourceId }))
  quizId = unwrap(await service.putQuiz({
    projectId,
    quiz: {
      scope: { resourceId, nodeId: 'n1' },
      questions: [
        { id: 'q1', kind: 'free', prompt: '写出导数定义', answer: '极限形式', target: { kind: 'topic' }, evidence: { kind: 'knowledge' } },
        { id: 'q2', kind: 'choice', prompt: '选择正确项', answer: 'B', options: ['A', 'B'], target: { kind: 'topic' }, evidence: { kind: 'knowledge' } },
      ],
    },
  })).quiz.id
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('persistent quiz sittings', () => {
  it('reuses matching ink while refreshing grades, text, and changed documents', async () => {
    const query = { projectId, assessmentId: quizId }
    const q = { ...query, questionId: 'q1' }
    unwrap(await service.putSittingAnswer({ ...q, content: handwriting }))
    const initial = unwrap(await service.getQuizPaper(query))
    const answers = initial.sitting!.answers
    const signal = new AbortController().signal
    unwrap(await service.recordQuestionVerdict({ ...q, revision: 1, verdict: verdict('q1'), feedback: '正确' }))
    unwrap(await service.putSittingAnswer({ ...query, questionId: 'q2', content: { kind: 'text', text: 'B' } }))
    const full = unwrap(await service.getQuizPaper(query))
    const read = vi.fn(async (knownInk?: Record<string, string>) => {
      const delta = unwrap(await service.getQuizPaper({ ...query, ...(knownInk && { knownInk }) }))
      expect(delta.sitting?.answers.q1?.content).toMatchObject({ kind: 'handwriting', document: null })
      expect(delta.sittingVersion).toBe(full.sittingVersion)
      return delta
    })
    const restored = await readWithInk(answers, read, signal)
    expect(restored).toEqual(full)
    expect(read).toHaveBeenCalledOnce()
    const knownInk = read.mock.calls[0]![0]!
    expect(unwrap(await service.getSitting({ ...query, knownInk })).sitting?.reusedInk).toEqual(knownInk)
    expect(unwrap(await service.getSitting(query)).sitting).toEqual(full.sitting)
    const content = { ...handwriting, document: { version: 1, width: 961, height: 600, strokes: [] } }
    unwrap(await service.putSittingAnswer({ ...q, content }))
    const changed = unwrap(await service.getSitting({ ...query, knownInk }))
    expect(changed.sitting?.reusedInk).toBeUndefined()
    expect(changed.sitting?.answers.q1?.content).toEqual(content)
  })

  it('retries without hints if the reply refers to unavailable ink and respects cancellation', async () => {
    const query = { projectId, assessmentId: quizId }
    unwrap(await service.putSittingAnswer({ ...query, questionId: 'q1', content: handwriting }))
    const full = unwrap(await service.getSitting(query))
    const read = vi.fn(async (known?: Record<string, string>) => known
      ? { sitting: { ...full.sitting!, reusedInk: { q1: 'mismatch' } } } : full)
    const controller = new AbortController()
    expect(await readWithInk(full.sitting!.answers, read, controller.signal)).toEqual(full)
    expect(read).toHaveBeenCalledTimes(2)
    controller.abort()
    await expect(readWithInk(full.sitting!.answers, read, controller.signal)).rejects.toThrow()
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('checks only the requested document and returns its current review without ink or attachments', async () => {
    const query = { projectId, assessmentId: quizId, questionId: 'q1' }
    expect(unwrap(await service.getHandwritingReceipt(query)).receipt).toBeUndefined()
    const { answer } = unwrap(await service.putSittingAnswer({ ...query, content: handwriting }))
    unwrap(await service.recordQuestionVerdict({ ...query, revision: 1, verdict: verdict('q1'), feedback: '正确' }))
    const { receipt } = unwrap(await service.getHandwritingReceipt(query))
    if (handwriting.kind !== 'handwriting') throw new Error('expected ink')
    expect(receipt).toEqual({
      documentSha256: await documentDigest(JSON.stringify(handwriting.document)),
      revision: 1, submittedAt: answer.submittedAt,
      review: expect.objectContaining({ feedback: '正确' }),
    })
    expect(unwrap(await service.getHandwritingReceipt({ ...query, questionId: 'q2' })).receipt).toBeUndefined()
  })

  it('increments revisions, persists answers and rejects a stale verdict', async () => {
    const first = unwrap(await service.putSittingAnswer({ projectId, assessmentId: quizId, questionId: 'q1', content: handwriting }))
    expect(first.answer.revision).toBe(1)
    unwrap(await service.recordQuestionVerdict({ projectId, assessmentId: quizId, questionId: 'q1', revision: 1, verdict: verdict('q1'), feedback: '正确' }))

    const reopened = new LibraryService(ctx, { stateRoot: root })
    const restored = unwrap(await reopened.getSitting({ projectId, assessmentId: quizId })).sitting
    expect(restored?.answers.q1?.review?.verdict.pass).toBe(true)

    const second = unwrap(await service.putSittingAnswer({ projectId, assessmentId: quizId, questionId: 'q1', content: handwriting }))
    expect(second.answer.revision).toBe(2)
    expect(second.answer.review).toBeUndefined()
    const stale = await service.recordQuestionVerdict({ projectId, assessmentId: quizId, questionId: 'q1', revision: 1, verdict: verdict('q1'), feedback: '过期反馈' })
    expect(!stale.ok && stale.error).toBe('revision')
    expect(service.store.readAttempts(projectId)).toHaveLength(0)
  })

  it('finds a saved station retake, even if a newer empty paper was opened', async () => {
    const scope = { nodeId: 'n1', resourceId }
    unwrap(await service.putAttempt({ projectId, assessmentId: quizId, verdicts: [
      { ...verdict('q1'), pass: false }, { ...verdict('q2', 'self'), pass: false },
    ] }))
    const request = { projectId, ...scope }
    const original = unwrap(await service.createRetake(request)).assessment
    const empty = unwrap(await service.createRetake(request)).assessment
    const assessmentId = original.id
    expect(empty.id).not.toBe(assessmentId)
    unwrap(await service.putSittingAnswer({ projectId, assessmentId, questionId: 'r1', content: handwriting }))

    const reopened = new LibraryService(ctx, { stateRoot: root })
    const overview = await reopened.listAssessments({ projectId, retakeFor: scope })
    expect(overview.retake).toMatchObject({ assessmentId, answered: 1, total: 2 })
    expect((await reopened.listAssessments({ projectId, retakeFor: { ...scope, resourceId: 'other-book' } })).retake).toBeUndefined()
    expect(unwrap(await reopened.createRetake(request)).assessment.id).toBe(assessmentId)
    const focused = unwrap(await reopened.createRetake({ ...request, keys: [`${quizId}:q1`] })).assessment
    expect(focused.id).not.toBe(assessmentId)
    expect(focused.questions).toHaveLength(1)

    unwrap(await reopened.finishSitting({ projectId, assessmentId, verdicts: [verdict('r1'), verdict('r2', 'self')] }))
    expect((await reopened.listAssessments({ projectId, retakeFor: scope })).retake).toBeUndefined()
  })

  it('does not complete a station or create an attempt for one reviewed question', async () => {
    unwrap(await service.putSittingAnswer({ projectId, assessmentId: quizId, questionId: 'q1', content: handwriting }))
    unwrap(await service.recordQuestionVerdict({ projectId, assessmentId: quizId, questionId: 'q1', revision: 1, verdict: verdict('q1'), feedback: '正确' }))
    expect(service.store.readAttempts(projectId)).toHaveLength(0)
    const path = await service.getRoadmap({ projectId, resourceId })
    expect(path.roadmap?.nodes[0]?.state).toBe('current')
    expect(path.roadmap?.nodes[0]?.quizStats?.attempts).toBe(0)
  })

  it('settles once, stores answer snapshots and whitelists historical image reads', async () => {
    unwrap(await service.putSittingAnswer({ projectId, assessmentId: quizId, questionId: 'q1', content: handwriting }))
    unwrap(await service.recordQuestionVerdict({ projectId, assessmentId: quizId, questionId: 'q1', revision: 1, verdict: verdict('q1'), feedback: '正确' }))
    const settled = unwrap(await service.finishSitting({ projectId, assessmentId: quizId, verdicts: [verdict('q2', 'self')] }))
    expect(settled.attempt.answers?.q1?.content).toEqual(handwriting)
    const paper = await service.listAttempts({ projectId, assessmentId: quizId })
    const overview = await service.listAttempts({ projectId, nodeId: 'n1', includeAnswers: false })
    expect(paper.attempts).toEqual([settled.attempt])
    const { answers: _answers, ...summary } = settled.attempt
    expect(overview.attempts).toEqual([{ ...summary, hasAnswerSnapshot: true }])
    const opening = unwrap(await service.getQuizPaper({ projectId, assessmentId: quizId, resourceId }))
    expect(opening.attempts).toEqual(overview.attempts)
    expect(opening.sittingVersion).toBeNull()
    expect(opening.assessment.id).toBe(quizId)
    expect((await service.listAttempts({ projectId, assessmentId: quizId, attemptId: settled.attempt.id })).attempts).toEqual([settled.attempt])
    expect((await service.listAttempts({ projectId, assessmentId: quizId, attemptId: 'other' })).attempts).toEqual([])
    expect(overview.attempts[0]).not.toHaveProperty('answers')
    expect(settled.completed).toBe('n1')
    expect(service.store.readAttempts(projectId)).toHaveLength(1)
    expect(unwrap(await service.getSitting({ projectId, assessmentId: quizId })).sitting).toBeUndefined()

    const repeated = await service.finishSitting({ projectId, assessmentId: quizId, verdicts: [verdict('q2', 'self')] })
    expect(!repeated.ok && repeated.error).toBe('review-required')
    expect(service.store.readAttempts(projectId)).toHaveLength(1)

    const photo = unwrap(await service.readAnswerPhoto({ projectId, assessmentId: quizId, questionId: 'q1', attemptId: settled.attempt.id }))
    expect(Buffer.from(photo.data, 'base64').toString()).toBe('hi')
    expect(readImage).toHaveBeenCalledWith(attachment)
    const arbitrary = await service.readAnswerPhoto({ projectId, assessmentId: quizId, questionId: 'q2', attemptId: settled.attempt.id })
    expect(!arbitrary.ok && arbitrary.error).toBe('not-found')
    expect(readImage).toHaveBeenCalledTimes(1)
  })

  it('reviews a handwritten fill by revision while keeping a typed fill on local judgment', async () => {
    const fillQuizId = unwrap(await service.putQuiz({
      projectId,
      quiz: {
        scope: { resourceId, nodeId: 'n1' },
        questions: [
          { id: 'f1', kind: 'fill', prompt: '手写计算结果', answer: '3', target: { kind: 'topic' }, evidence: { kind: 'knowledge' } },
          { id: 'f2', kind: 'fill', prompt: '键盘计算结果', answer: '4', target: { kind: 'topic' }, evidence: { kind: 'knowledge' } },
          { id: 'f3', kind: 'choice', prompt: '选择正确项', answer: 'B', options: ['A', 'B'], target: { kind: 'topic' }, evidence: { kind: 'knowledge' } },
        ],
      },
    })).quiz.id
    unwrap(await service.putSittingAnswer({ projectId, assessmentId: fillQuizId, questionId: 'f1', content: handwriting }))
    unwrap(await service.putSittingAnswer({ projectId, assessmentId: fillQuizId, questionId: 'f2', content: { kind: 'text', text: '4' } }))
    unwrap(await service.putSittingAnswer({ projectId, assessmentId: fillQuizId, questionId: 'f3', content: { kind: 'text', text: 'B' } }))
    const local = [verdict('f2', 'self'), verdict('f3', 'self')]
    const pending = await service.finishSitting({ projectId, assessmentId: fillQuizId, verdicts: local })
    expect(!pending.ok && pending.error).toBe('review-required')
    expect(service.store.readAttempts(projectId)).toHaveLength(0)

    unwrap(await service.recordQuestionVerdict({ projectId, assessmentId: fillQuizId, questionId: 'f1', revision: 1, verdict: verdict('f1'), feedback: '计算正确' }))
    const settled = unwrap(await service.finishSitting({ projectId, assessmentId: fillQuizId, verdicts: local }))
    expect(settled.attempt.verdicts.find(item => item.task === 'f1')?.by).toBe('llm')
    expect(settled.attempt.answers?.f1?.content).toEqual(handwriting)
    expect(settled.attempt.answers?.f2?.content).toEqual({ kind: 'text', text: '4' })
    expect(settled.attempt.answers?.f3?.content).toEqual({ kind: 'text', text: 'B' })
    expect(service.store.readAttempts(projectId)).toHaveLength(1)
  })

  it('settles a whole handwritten paper directly from coach verdicts', async () => {
    unwrap(await service.putSittingAnswer({ projectId, assessmentId: quizId, questionId: 'q1', content: handwriting }))
    const settled = unwrap(await service.finishSitting({
      projectId, assessmentId: quizId,
      verdicts: [verdict('q1'), verdict('q2')],
    }))
    expect(settled.attempt.verdicts).toHaveLength(2)
    expect(settled.attempt.answers?.q1?.content).toEqual(handwriting)
    expect(service.store.readAttempts(projectId)).toHaveLength(1)
    expect(unwrap(await service.getSitting({ projectId, assessmentId: quizId })).sitting).toBeUndefined()
  })

  it('accepts the WebP attachment returned when the host normalizes a PNG', async () => {
    const attachments = {
      readImage,
      saveImage: vi.fn(async () => ({ ...attachment, mediaType: 'image/webp' })),
    }
    const normalized = new LibraryService({
      get: (name: string) => name === 'attachments' ? attachments : undefined,
      effect: () => () => {},
    } as unknown as Context, { stateRoot: root })
    const stored = unwrap(await normalized.savePhoto({ data: 'cG5n', mediaType: 'image/png' }))
    expect(stored.attachment.mediaType).toBe('image/webp')
    const saved = unwrap(await normalized.putSittingAnswer({
      projectId, assessmentId: quizId, questionId: 'q1',
      content: { kind: 'handwriting', document: handwriting.document, attachment: stored.attachment },
    }))
    expect(saved.answer.content).toMatchObject({ attachment: { mediaType: 'image/webp' } })
  })

  it('submits and restores a full page of 600 dense strokes without changing any samples', async () => {
    const content = {
      ...handwriting,
      document: {
        version: 1, width: 960, height: 600, background: 'grid', paperColor: '#ffffff', images: [],
        strokes: Array.from({ length: 600 }, (_, stroke) => ({
          id: `s${stroke}`, tool: 'pen', color: '#252a33', size: 3, rendering: 'direct',
          points: Array.from({ length: 100 }, (_, point) => ({
            x: 25 + stroke % 30 * 30 + Math.sin(point / 20) * 12,
            y: 20 + Math.floor(stroke / 30) * 28 + Math.cos(point / 20) * 10,
            pressure: 0.4 + Math.sin((stroke + point) / 10) / 5,
          })),
        })),
      },
    } satisfies LibraryAnswer['content']
    expect(JSON.stringify(content.document).length).toBeGreaterThan(2_000_000)

    const saved = unwrap(await service.putSittingAnswer({ projectId, assessmentId: quizId, questionId: 'q1', content }))
    expect(saved.answer.content).toEqual(content)

    const reopened = new LibraryService(ctx, { stateRoot: root })
    const restored = unwrap(await reopened.getSitting({ projectId, assessmentId: quizId })).sitting
    expect(restored?.answers.q1).toEqual(saved.answer)

    unwrap(await reopened.recordQuestionVerdict({
      projectId, assessmentId: quizId, questionId: 'q1', revision: saved.answer.revision, verdict: verdict('q1'), feedback: '正确',
    }))
    unwrap(await reopened.finishSitting({ projectId, assessmentId: quizId, verdicts: [verdict('q2', 'self')] }))
    const history = await reopened.listAttempts({ projectId, assessmentId: quizId })
    expect(history.attempts[0]?.answers?.q1?.content).toEqual(content)
  })

  it('refuses handwritten choice answers and incomplete handwriting documents', async () => {
    const choice = await service.putSittingAnswer({ projectId, assessmentId: quizId, questionId: 'q2', content: handwriting })
    expect(!choice.ok && choice.error).toBe('invalid')
    const broken = await service.putSittingAnswer({ projectId, assessmentId: quizId, questionId: 'q1', content: { ...handwriting, document: { version: 1 } } })
    expect(!broken.ok && broken.error).toBe('invalid')
  })

  it('follows sitting and attempt versions without sending their payloads', async () => {
    const controller = new AbortController()
    const stream = service.followAssessment({ projectId, assessmentId: quizId }, controller.signal)[Symbol.asyncIterator]()
    const baseline = await stream.next()
    expect(baseline.value).toEqual({ baseline: true, sittingVersion: null, latestAttempt: null })

    const answerPending = stream.next()
    unwrap(await service.putSittingAnswer({ projectId, assessmentId: quizId, questionId: 'q1', content: handwriting }))
    const answer = await answerPending
    expect(answer.value?.baseline).toBe(false)
    expect(answer.value?.sittingVersion).toEqual(expect.any(String))
    expect(answer.value?.latestAttempt).toBeNull()

    const reviewPending = stream.next()
    unwrap(await service.recordQuestionVerdict({ projectId, assessmentId: quizId, questionId: 'q1', revision: 1, verdict: verdict('q1'), feedback: '正确' }))
    const review = await reviewPending
    expect(review.value?.sittingVersion).not.toBe(answer.value?.sittingVersion)
    expect(review.value?.latestAttempt).toBeNull()

    const settledPending = stream.next()
    unwrap(await service.finishSitting({ projectId, assessmentId: quizId, verdicts: [verdict('q2', 'self')] }))
    const settled = await settledPending
    expect(settled.value?.sittingVersion).toBeNull()
    expect(settled.value?.latestAttempt?.id).toEqual(expect.any(String))

    controller.abort()
    expect((await stream.next()).done).toBe(true)
  })
})
