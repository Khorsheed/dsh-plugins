// @vitest-environment jsdom
/**
 * The paper's 交卷 hold-back: 交卷 stays clickable; pressed early it jumps to
 * the first unsubmitted question, marks every one on the paper and lists a
 * capped few by number (written-but-unsubmitted ones named); an open answer goes back to editing until the sitting is handed
 * to the coach, a judged one never does.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import { zh } from '../src/client/locales.ts'
import { loadLegacyQuizDraft as loadQuizDraft, saveLegacyQuizDraft as saveQuizDraft } from '../src/client/quiz-drafts.ts'
import { QuizView } from '../src/client/views/quiz.tsx'
import { QuizTab } from '../src/client/views/station-quiz.tsx'
import type { ViewProps } from '../src/client/ui.tsx'
import type { LibraryAnswer, LibraryAssessment, LibraryAttempt, LibraryQuizQuestion, LibraryRetakeProgress, LibrarySitting, RoadmapNode } from '../src/types.ts'
import { normalizeHandwritingDocument } from '@khorsheed/dsh-client-ui-handwriting/src/model.ts'
import { HANDWRITING_PREFERENCES_KEY, saveHandwritingPreferences } from '@khorsheed/dsh-client-ui-handwriting/src/preferences.ts'
import { BUSY_MS, decideFollow, navRegistry, releaseInteraction } from '@khorsheed/dsh-client-ui-agent-nav/src/client/follow.ts'

vi.mock('@khorsheed/dsh-client-ui-handwriting/src/render.ts', async importOriginal => ({
  ...await importOriginal<typeof import('@khorsheed/dsh-client-ui-handwriting/src/render.ts')>(),
  handwritingPng: vi.fn(async () => new Blob(['png'], { type: 'image/png' })),
}))

const t = ((key: keyof typeof zh, params?: Record<string, string>): string =>
  zh[key].replace(/\{(\w+)\}/g, (match, name: string) => params?.[name] ?? match)) as TranslateNS<'library'>

const ok = <T,>(inner: T) => Promise.resolve({ ok: true, value: { ok: true, ...inner } })

const question = (id: string, kind: LibraryQuizQuestion['kind'], extra: Partial<LibraryQuizQuestion> = {}): LibraryQuizQuestion => ({
  id, kind, prompt: `${id} 的题干`, answer: '乙选项', target: { kind: 'topic' }, evidence: { kind: 'knowledge' }, ...extra,
})

const QUESTIONS = [
  question('q1', 'choice', { options: ['甲选项', '乙选项'] }),
  question('q2', 'free'),
  question('q3', 'free'),
]

function mount(questions: readonly LibraryQuizQuestion[] = QUESTIONS, options: { followAssessment?: ViewProps['p']['followAssessment']; getHandwritingReceipt?: ViewProps['p']['getHandwritingReceipt']; attempts?: LibraryAttempt[]; sitting?: LibrarySitting; checkedSitting?: LibrarySitting; quizId?: string; sidebar?: boolean; redoFrom?: string; assessmentType?: 'quiz' | 'retake' } = {}) {
  const quizId = options.quizId ?? 'quiz-1'
  const primeConversation = vi.fn(() => { releaseInteraction(); return true })
  const actions = { pop: vi.fn(), replace: vi.fn() }
  const savePhoto = vi.fn(() => ok({ attachment: { attachmentId: 'att_answer', mediaType: 'image/png', bytes: 3, width: 960, height: 600 } }))
  const sendPhoto = vi.fn(async () => true)
  const saveSittingAnswer = vi.fn((_projectId: string, _quizId: string, questionId: string, _content: LibraryAnswer['content'], _signal: AbortSignal) =>
    ok({ revision: (options.sitting?.answers[questionId]?.revision ?? 0) + 1, submittedAt: '2026-01-02T00:00:00.000Z' }))
  const result = {
    attempt: { id: 'attempt-finished', assessmentId: quizId, verdicts: [], ratio: 1, at: '2026-01-03T00:00:00.000Z' },
    cardUpdates: [], unlocked: [], passRatio: 0.8,
  }
  const finishSitting = vi.fn(() => ok(result))
  const putAttempt = vi.fn(() => ok(result))
  const useStore = vi.fn((selector: (state: { rev: number }) => unknown) => selector({ rev: 0 }))
  const getSitting = vi.fn((_projectId: string, _assessmentId: string, signal?: AbortSignal) => {
    const sitting = signal === undefined ? options.sitting : options.checkedSitting ?? options.sitting
    return ok(sitting === undefined ? {} : { sitting })
  })
  const p = {
    t,
    actions,
    getAssessment: () => ok({ assessment: { id: quizId, type: options.assessmentType ?? 'quiz', scope: {}, questions } }),
    getProject: () => ok({ project: { template: undefined } }),
    getSitting,
    followAssessment: options.followAssessment,
    getHandwritingReceipt: options.getHandwritingReceipt,
    listAttempts: () => Promise.resolve({ ok: true, value: { attempts: options.attempts ?? [] } }),
    useStore,
    bindTarget: vi.fn(),
    primeConversation,
    savePhoto,
    sendPhoto,
    saveSittingAnswer,
    finishSitting,
    putAttempt,
  } as unknown as ViewProps['p']
  const paper = <QuizView p={p} projectId="p1" resourceId={undefined} quizId={quizId} redoFrom={options.redoFrom} />
  const view = render(options.sidebar === true ? <div data-sidebar-right-session="test"><span>图书馆</span>{paper}</div> : paper)
  return { primeConversation, actions, savePhoto, sendPhoto, saveSittingAnswer, finishSitting, putAttempt, useStore, getSitting, unmount: view.unmount }
}

const PAPER: LibraryAssessment = { id: 'quiz-1', type: 'quiz', scope: { resourceId: 'r1', nodeId: 'n1' }, questions: QUESTIONS, createdAt: '2026-01-01T00:00:00.000Z' }
const NODE: RoadmapNode = { id: 'n1', title: '一站', gate: 'quiz', state: 'current', goals: [], dependsOn: [], covers: [] }

function mountTab(attempts: LibraryAttempt[] = [], sitting?: LibrarySitting | Promise<LibrarySitting | undefined>, retake?: LibraryRetakeProgress) {
  const actions = { push: vi.fn(), replace: vi.fn(), setQuizSettings: vi.fn() }
  const createRetake = vi.fn()
  const p = {
    t,
    actions,
    listAssessments: () => Promise.resolve({ ok: true, value: retake === undefined ? { assessments: [PAPER] } : {
      assessments: [PAPER, { ...PAPER, id: retake.assessmentId, type: 'retake' }], retake,
    } }),
    listAttempts: () => Promise.resolve({ ok: true, value: { attempts } }),
    listCards: () => Promise.resolve({ ok: true, value: { cards: [], total: 0 } }),
    getSitting: async () => {
      const current = await sitting
      return ok(current === undefined ? {} : { sitting: current })
    },
    createRetake,
    useStore: (selector: (state: { rev: number; quiz: Record<string, never> }) => unknown) => selector({ rev: 0, quiz: {} }),
  } as unknown as ViewProps['p']
  render(<QuizTab p={p} projectId="p1" resourceId="r1" node={NODE} passRatio={0.8} onPrime={vi.fn()} onReplace={vi.fn()} />)
  return { ...actions, createRetake }
}

beforeEach(() => {
  localStorage.clear()
  navRegistry().lastInteraction = undefined
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(() => { cleanup() })

describe('QuizView automatic navigation guard', () => {
  const follow = () => {
    const lastInteraction = navRegistry().lastInteraction
    return decideFollow({
      live: true, onScreen: true, narrow: false, seen: false, turnFollowed: false, follow: 'always',
      idleMs: lastInteraction === undefined ? undefined : Date.now() - lastInteraction,
    })
  }

  it('keeps an unfinished paper busy beyond the idle window, until the learner leaves it', async () => {
    vi.useFakeTimers()
    try {
      const view = mount()
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })
      expect(screen.getByText('q1 的题干')).toBeTruthy()
      await act(async () => { await vi.advanceTimersByTimeAsync(BUSY_MS + 1_000) })
      expect(follow()).toEqual({ decision: 'badge', reason: 'busy' })
      view.unmount()
      await act(async () => { await vi.advanceTimersByTimeAsync(BUSY_MS) })
      expect(follow()).toEqual({ decision: 'follow', reason: 'watched' })
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the guard when asking about one question releases the ordinary interaction mark', async () => {
    const { primeConversation } = mount()
    await screen.findByText('q1 的题干')
    fireEvent.click(screen.getAllByRole('button', { name: '讲讲思路' })[0]!)
    expect(primeConversation).toHaveBeenCalledOnce()
    expect(follow()).toEqual({ decision: 'badge', reason: 'busy' })
  })

  it('releases the guard after handing the whole paper to the coach', async () => {
    mount([QUESTIONS[1]!])
    await screen.findByText('q2 的题干')
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '推导过程' } })
    fireEvent.click(screen.getByRole('button', { name: '提交', exact: true }))
    await screen.findByText('改答案')
    fireEvent.click(screen.getByRole('button', { name: '交卷', exact: true }))
    await screen.findByText('已交给教练判')
    vi.useFakeTimers()
    try {
      await act(async () => { await vi.advanceTimersByTimeAsync(BUSY_MS + 1_000) })
      expect(follow()).toEqual({ decision: 'follow', reason: 'watched' })
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('QuizView 交卷 with questions still unsubmitted', () => {
  it('stays quiet until 交卷 is pressed, then jumps to the first, lists the numbers and marks the cards', async () => {
    const { primeConversation } = mount()
    await screen.findByText('q1 的题干')
    fireEvent.click(screen.getByText('乙选项'))
    await screen.findByText('章节考 1/3')
    const [box2] = screen.getAllByRole('textbox')
    fireEvent.change(box2!, { target: { value: '写好了还没交' } })
    expect(screen.queryByText('还有 2 题没提交：')).toBeNull()
    expect(document.querySelectorAll('[data-pending="true"]')).toHaveLength(0)
    const finish = screen.getByText('交卷') as HTMLButtonElement
    expect(finish.disabled).toBe(false)
    fireEvent.click(finish)
    expect(primeConversation).not.toHaveBeenCalled()
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledOnce()
    expect(document.activeElement).toBe(box2)
    expect(screen.getByText('还有 2 题没提交：')).toBeTruthy()
    expect(screen.getByText('其中 2 写了，没点「提交」')).toBeTruthy()
    expect(document.querySelectorAll('[data-pending="true"]')).toHaveLength(2)
    fireEvent.click(screen.getByTitle('跳到第 3 题'))
    expect(document.activeElement).toBe(screen.getAllByRole('textbox')[1])
  })

  it('caps the listed numbers on a long paper', async () => {
    mount(Array.from({ length: 10 }, (_, at) => question(`f${at + 1}`, 'free')))
    await screen.findByText('f1 的题干')
    fireEvent.click(screen.getByText('交卷'))
    expect(screen.getByText('还有 10 题没提交：')).toBeTruthy()
    expect(screen.getAllByTitle(/^跳到第 \d+ 题$/)).toHaveLength(6)
    expect(screen.getByText('…')).toBeTruthy()
  })

  it('the hint and marks clear once everything is submitted', async () => {
    mount()
    await screen.findByText('q1 的题干')
    fireEvent.click(screen.getByText('交卷'))
    fireEvent.click(screen.getByText('乙选项'))
    const [box2, box3] = screen.getAllByRole('textbox')
    fireEvent.change(box2!, { target: { value: '甲' } })
    fireEvent.change(box3!, { target: { value: '乙' } })
    for (const button of screen.getAllByText('提交')) fireEvent.click(button)
    await waitFor(() => { expect(screen.queryByRole('status')).toBeNull() })
    expect(document.querySelectorAll('[data-pending="true"]')).toHaveLength(0)
  })
})

describe('QuizView 改答案', () => {
  it('an open answer goes back to editing with its text; a judged choice offers no edit', async () => {
    mount()
    await screen.findByText('q1 的题干')
    fireEvent.click(screen.getByText('乙选项'))
    const [box2] = screen.getAllByRole('textbox')
    fireEvent.change(box2!, { target: { value: '第一版' } })
    fireEvent.click(screen.getAllByText('提交')[0]!)
    // Only q2 (open, submitted) carries the edit — not the judged choice.
    expect(await screen.findAllByText('改答案')).toHaveLength(1)
    fireEvent.click(screen.getByText('改答案'))
    const reopened = screen.getAllByRole('textbox')[0] as HTMLTextAreaElement
    expect(reopened.disabled).toBe(false)
    expect(reopened.value).toBe('第一版')
    expect(screen.getByText('章节考 1/3')).toBeTruthy()
  })

  it('once handed to the coach, no answer goes back to editing', async () => {
    const { primeConversation } = mount()
    await screen.findByText('q1 的题干')
    fireEvent.click(screen.getByText('乙选项'))
    const [box2, box3] = screen.getAllByRole('textbox')
    fireEvent.change(box2!, { target: { value: '甲' } })
    fireEvent.change(box3!, { target: { value: '乙' } })
    for (const button of screen.getAllByText('提交')) fireEvent.click(button)
    expect(await screen.findAllByText('改答案')).toHaveLength(2)
    fireEvent.click(screen.getByText('交卷'))
    expect(primeConversation).toHaveBeenCalledOnce()
    expect(screen.queryByText('改答案')).toBeNull()
  })

  it('stays handed over after the paper unmounts and opens again', async () => {
    const first = mount()
    await screen.findByText('q1 的题干')
    fireEvent.click(screen.getByText('乙选项'))
    const [box2, box3] = screen.getAllByRole('textbox')
    fireEvent.change(box2!, { target: { value: '甲' } })
    fireEvent.change(box3!, { target: { value: '乙' } })
    for (const button of screen.getAllByText('提交')) fireEvent.click(button)
    expect(await screen.findAllByText('改答案')).toHaveLength(2)
    fireEvent.click(screen.getByText('交卷'))
    first.unmount()

    const second = mount()
    await screen.findByText('q1 的题干')
    expect((screen.getByText('已交给教练判') as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByText('改答案')).toBeNull()
    expect((screen.getAllByRole('textbox')[0] as HTMLTextAreaElement).value).toBe('甲')
    expect(second.primeConversation).not.toHaveBeenCalled()
  })
})

describe('QuizTab handed-over paper', () => {
  it('opens the existing station retake from its saved progress without creating a paper', async () => {
    const actions = mountTab([], undefined, { assessmentId: 'retake-1', answered: 4, total: 4, updatedAt: PAPER.createdAt })
    expect(await screen.findByText('订正 · 已保存 4/4 题')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '继续订正' }))
    expect(actions.push).toHaveBeenCalledExactlyOnceWith({ view: 'quiz', projectId: 'p1', resourceId: 'r1', quizId: 'retake-1' })
    expect(actions.createRetake).not.toHaveBeenCalled()
  })

  it.each([true, false])('keeps the paper openable while reading progress (saved answers: %s)', async saved => {
    const response = Promise.withResolvers<LibrarySitting | undefined>()
    const actions = mountTab([], response.promise)

    expect(await screen.findByText('3 题 · 正在同步进度…')).toBeTruthy()
    fireEvent.click(screen.getByText('之前的考卷 · 1'))
    expect(screen.queryByText(/未作答/)).toBeNull()
    fireEvent.click(screen.getAllByRole('button', { name: '打开试卷', exact: true })[0]!)
    expect(actions.push).toHaveBeenCalledExactlyOnceWith({ view: 'quiz', projectId: 'p1', resourceId: 'r1', quizId: 'quiz-1' })

    response.resolve(saved ? reviewedSitting : undefined)
    expect(await screen.findByText(saved ? '作答中 1/3' : '新考卷 · 3 题 · 未作答', { exact: true })).toBeTruthy()
    expect(screen.queryByText(/正在同步进度/)).toBeNull()
  })

  it('shows durable in-progress answers instead of untaken and opens the same paper', async () => {
    const actions = mountTab([], reviewedSitting)
    expect((await screen.findAllByText('作答中 1/3')).length).toBeGreaterThan(0)
    expect(screen.queryByText('新考卷 · 3 题 · 未作答')).toBeNull()
    fireEvent.click(screen.getAllByRole('button', { name: '继续作答', exact: true })[0]!)
    expect(actions.push).toHaveBeenCalledWith({ view: 'quiz', projectId: 'p1', resourceId: 'r1', quizId: 'quiz-1' })
  })

  it('does not show an empty-answer handover flag as a handed-over paper', async () => {
    saveQuizDraft('quiz-1', { answers: {}, drafts: {}, handedOver: true, at: '2026-01-02T00:00:00.000Z' })
    mountTab()
    await screen.findByText('新考卷 · 3 题 · 未作答')
    expect(screen.queryByText('考卷 · 3 题 · 已交卷，待判分')).toBeNull()
    expect(screen.queryByRole('button', { name: '查看已交试卷', exact: true })).toBeNull()
  })

  it('shows the paper as awaiting grading instead of unanswered and opens it read-only', async () => {
    saveQuizDraft('quiz-1', {
      answers: { q1: { given: '乙选项', pass: true }, q2: { given: '甲' }, q3: { given: '乙' } },
      drafts: {}, handedOver: true, at: '2026-01-02T00:00:00.000Z',
    })
    const actions = mountTab()
    expect(await screen.findByText('考卷 · 3 题 · 已交卷，待判分')).toBeTruthy()
    expect(screen.queryByText('新考卷 · 3 题 · 未作答')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '查看已交试卷', exact: true }))
    expect(actions.push).toHaveBeenCalledWith({ view: 'quiz', projectId: 'p1', resourceId: 'r1', quizId: 'quiz-1' })
  })

  it('passes the selected attempt only when the learner redoes a graded paper', async () => {
    const actions = mountTab([{ id: 'a1', assessmentId: 'quiz-1', at: '2026-01-03T00:00:00.000Z', ratio: 1, verdicts: [] }])
    fireEvent.click(await screen.findByText('之前的考卷 · 1'))
    fireEvent.click(screen.getByRole('button', { name: /重做这套/ }))
    expect(actions.push).toHaveBeenCalledExactlyOnceWith({ view: 'quiz', projectId: 'p1', resourceId: 'r1', quizId: 'quiz-1', redoFrom: 'a1' })
  })

  it('lets a newer graded attempt supersede the handed-over draft', async () => {
    saveQuizDraft('quiz-1', { answers: {}, drafts: {}, handedOver: true, at: '2026-01-02T00:00:00.000Z' })
    mountTab([{ id: 'a1', assessmentId: 'quiz-1', at: '2026-01-03T00:00:00.000Z', ratio: 1, verdicts: [] }])
    await screen.findByText('之前的考卷 · 1')
    await waitFor(() => {
      expect(screen.queryByText('考卷 · 3 题 · 已交卷，待判分')).toBeNull()
      expect(screen.queryByText('新考卷 · 3 题 · 未作答')).toBeNull()
    })
  })
})

describe('QuizView reconciliation with a graded sitting', () => {
  const attempt = (at: string): LibraryAttempt => ({
    id: 'attempt-1', assessmentId: 'quiz-1', at, ratio: 2 / 3,
    verdicts: [
      { task: 'q1', criterion: 'q1', pass: true, evidence: 'e', by: 'llm' },
      { task: 'q2', criterion: 'q2', pass: true, evidence: 'e', by: 'llm' },
      { task: 'q3', criterion: 'q3', pass: false, evidence: 'e', by: 'llm' },
    ],
  })

  it('moves a stale draft to its result and clears it instead of offering 交卷 again', async () => {
    saveQuizDraft('quiz-1', {
      answers: { q1: { given: '乙选项', pass: true }, q2: { given: '回答二' }, q3: { given: '回答三' } },
      drafts: {}, at: '2026-01-01T00:00:00.000Z',
    })
    const { actions } = mount(QUESTIONS, { attempts: [attempt('2026-01-02T00:00:00.000Z')] })
    await waitFor(() => {
      expect(actions.replace).toHaveBeenCalledWith(expect.objectContaining({ view: 'result', projectId: 'p1', result: expect.objectContaining({ attempt: expect.objectContaining({ id: 'attempt-1' }) }) }))
    })
    expect(loadQuizDraft('quiz-1')).toBeUndefined()
    expect(screen.queryByText('交卷')).toBeNull()
  })

  it('keeps the paper when the local draft is newer than the latest attempt', async () => {
    saveQuizDraft('quiz-1', { answers: { q1: { given: '乙选项', pass: true } }, drafts: {}, at: '2026-01-03T00:00:00.000Z' })
    const { actions } = mount(QUESTIONS, { attempts: [attempt('2026-01-02T00:00:00.000Z')] })
    await screen.findByText('q1 的题干')
    expect(actions.replace).not.toHaveBeenCalled()
    expect(loadQuizDraft('quiz-1')).toBeDefined()
    expect(screen.getByText('交卷')).toBeTruthy()
  })

  it.each(['quiz', 'retake'] as const)('shows the saved result for a completed %s on a device without a draft', async assessmentType => {
    const completed = { ...attempt('2026-01-02T00:00:00.000Z'), answers: {
      q1: { content: { kind: 'text' as const, text: '另一台设备的答卷' }, submittedAt: '2026-01-01T00:00:00.000Z', revision: 1 },
    } }
    const { actions } = mount(QUESTIONS, { attempts: [completed], assessmentType })
    expect(await screen.findByText('另一台设备的答卷')).toBeTruthy()
    // ResultView paints before the passive effect replaces the navigation entry.
    await waitFor(() => {
      expect(actions.replace).toHaveBeenCalledWith(expect.objectContaining({ view: 'result', result: expect.objectContaining({ attempt: completed }) }))
    })
    expect(screen.queryByText('交卷')).toBeNull()
  })

  it('starts blank only when the learner explicitly redoes that attempt', async () => {
    const graded = attempt('2026-01-02T00:00:00.000Z')
    const { actions } = mount(QUESTIONS, { attempts: [graded], redoFrom: graded.id })
    await screen.findByText('q1 的题干')
    expect(actions.replace).not.toHaveBeenCalled()
    expect(screen.getByText('交卷')).toBeTruthy()
  })

  it('resumes a newer sitting already in progress on another device', async () => {
    const graded = attempt('2026-01-02T00:00:00.000Z')
    const newer: LibrarySitting = {
      assessmentId: 'quiz-1',
      updatedAt: '2026-01-03T00:00:00.000Z',
      answers: { q2: { content: { kind: 'text', text: '新一轮的答案' }, submittedAt: '2026-01-03T00:00:00.000Z', revision: 1 } },
    }
    const { actions } = mount(QUESTIONS, { attempts: [graded], sitting: newer })
    await screen.findByDisplayValue('新一轮的答案')
    expect(actions.replace).not.toHaveBeenCalled()
    expect(screen.getByText('交卷')).toBeTruthy()
  })

})


describe('QuizView cross-device typed answers', () => {
  const typedQuestions = [
    question('q1', 'choice', { options: ['甲选项', '乙选项'] }),
    question('q2', 'fill'),
    question('q3', 'free'),
  ]
  const answer = (text: string): LibrarySitting['answers'][string] => ({
    revision: 1, submittedAt: '2026-01-02T00:00:00.000Z', content: { kind: 'text', text },
  })

  it('saves choice, fill and free answers to the host when they are submitted', async () => {
    const { saveSittingAnswer } = mount(typedQuestions)
    await screen.findByText('q1 的题干')
    fireEvent.click(screen.getByText('乙选项'))
    await waitFor(() => { expect(saveSittingAnswer).toHaveBeenCalledWith('p1', 'quiz-1', 'q1', { kind: 'text', text: '乙选项' }, expect.any(AbortSignal)) })

    const fill = within(document.querySelector('[data-question="q2"]')!)
    fireEvent.change(fill.getByRole('textbox'), { target: { value: '乙选项' } })
    fireEvent.click(fill.getByRole('button', { name: '提交', exact: true }))
    await waitFor(() => { expect(saveSittingAnswer).toHaveBeenCalledWith('p1', 'quiz-1', 'q2', { kind: 'text', text: '乙选项' }, expect.any(AbortSignal)) })

    const free = within(document.querySelector('[data-question="q3"]')!)
    fireEvent.change(free.getByRole('textbox'), { target: { value: '推导过程' } })
    fireEvent.click(free.getByRole('button', { name: '提交', exact: true }))
    await waitFor(() => { expect(saveSittingAnswer).toHaveBeenCalledWith('p1', 'quiz-1', 'q3', { kind: 'text', text: '推导过程' }, expect.any(AbortSignal)) })
  })

  it.each(['while open', 'from cache'] as const)('shows a saved text answer over an empty handwriting editor %s', async scenario => {
    const savedText = '来自另一台设备的文字答案'
    const sitting: LibrarySitting = {
      assessmentId: 'quiz-1', updatedAt: '2026-01-02T00:00:00.000Z',
      answers: { q3: answer(savedText) },
    }
    const options: { sitting?: LibrarySitting } = {}
    if (scenario === 'from cache') {
      saveQuizDraft('quiz-1', {
        at: sitting.updatedAt, answers: { q3: { given: savedText, revision: 1 } }, drafts: {},
        handwritings: { q3: normalizeHandwritingDocument({}) },
      })
      options.sitting = sitting
    }

    vi.useFakeTimers()
    try {
      const { saveSittingAnswer } = mount(typedQuestions.slice(2), options)
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })
      if (scenario === 'while open') {
        fireEvent.click(screen.getByRole('button', { name: '手写' }))
        expect(screen.getByRole('img', { name: '手写区域' })).toBeTruthy()
        options.sitting = sitting
        await act(async () => { await vi.advanceTimersByTimeAsync(3_000) })
      }
      expect(screen.getByText('章节考 1/1')).toBeTruthy()
      expect(screen.getByRole('button', { name: '键盘', pressed: true })).toBeTruthy()
      const field = screen.getByRole('textbox') as HTMLTextAreaElement
      expect(field.value).toBe(savedText)
      expect(field.disabled).toBe(true)
      expect(saveSittingAnswer).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('restores another device\'s choice and fill answers with their local judgments', async () => {
    const options: { sitting?: LibrarySitting } = {}
    const { finishSitting, putAttempt, primeConversation } = mount(typedQuestions.slice(0, 2), options)
    await screen.findByText('章节考 0/2')
    options.sitting = {
      assessmentId: 'quiz-1', updatedAt: '2026-01-02T00:00:00.000Z',
      answers: { q1: answer('乙选项'), q2: answer('乙选项') },
    }

    expect(await screen.findByText('章节考 2/2', undefined, { timeout: 5000 })).toBeTruthy()
    const choice = within(document.querySelector('[data-question="q1"]')!)
    expect((choice.getByRole('button', { name: /乙选项/ }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('乙选项')
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).disabled).toBe(true)
    expect(screen.getAllByText('答对了')).toHaveLength(2)
    fireEvent.click(screen.getByText('交卷'))
    await waitFor(() => { expect(finishSitting).toHaveBeenCalledOnce() })
    expect(putAttempt).not.toHaveBeenCalled()
    expect(primeConversation).not.toHaveBeenCalled()
  })
})

function draw(svg: SVGSVGElement): void {
  Object.defineProperty(svg, 'getBoundingClientRect', { configurable: true, value: () => ({ left: 0, top: 0, width: 960, height: 600, right: 960, bottom: 600, x: 0, y: 0, toJSON: () => ({}) }) })
  Object.defineProperty(svg, 'setPointerCapture', { configurable: true, value: () => undefined })
  fireEvent.pointerDown(svg, { button: 0, pointerId: 8, pointerType: 'pen', pressure: 0.4, clientX: 20, clientY: 30 })
  fireEvent.pointerMove(svg, { pointerId: 8, pointerType: 'pen', pressure: 0.6, clientX: 100, clientY: 120 })
  fireEvent.pointerUp(svg, { pointerId: 8, pointerType: 'pen', pressure: 0, clientX: 100, clientY: 120 })
}

const reviewedSitting: LibrarySitting = {
  assessmentId: 'quiz-1',
  answers: {
    q2: {
      revision: 1,
      submittedAt: '2026-01-02T00:00:00.000Z',
      content: {
        kind: 'handwriting',
        document: {
          version: 1, width: 960, height: 600, background: 'grid', paperColor: '#ffffff', images: [],
          strokes: [{ id: 's1', tool: 'pen', color: '#252a33', size: 10, points: [{ x: 20, y: 30, pressure: 0.4 }, { x: 100, y: 120, pressure: 0.6 }] }],
        },
        attachment: { attachmentId: 'att_answer', mediaType: 'image/png', bytes: 3, width: 960, height: 600 },
      },
      review: {
        revision: 1,
        verdict: { task: 'q2', criterion: '关键步骤', pass: true, evidence: '步骤完整', by: 'llm' },
        feedback: '步骤正确',
        at: '2026-01-02T01:00:00.000Z',
      },
    },
  },
  updatedAt: '2026-01-02T01:00:00.000Z',
}

describe('QuizView handwriting answers', () => {
  it('shows each stroke immediately, batches local writes, and flushes the latest draft on pagehide', async () => {
    const { useStore } = mount()
    await screen.findByText('q2 的题干')
    const card = within(document.querySelector('[data-question="q2"]')!)
    fireEvent.click(card.getByRole('button', { name: '手写' }))
    const svg = card.getByRole('img', { name: '手写区域' }) as SVGSVGElement
    useStore.mockClear()
    vi.useFakeTimers()
    const writes = vi.spyOn(Storage.prototype, 'setItem')
    const draftWrites = () => writes.mock.calls.filter(([key]) => key === 'dsh-library:quiz-draft:quiz-1')
    try {
      for (const count of [1, 2, 3]) {
        draw(svg)
        expect(svg.querySelectorAll('path')).toHaveLength(count)
        act(() => { vi.advanceTimersByTime(150) })
        expect(draftWrites()).toHaveLength(0)
      }
      expect(useStore).not.toHaveBeenCalled()
      fireEvent.pointerDown(svg, { button: 0, pointerId: 9, pointerType: 'pen', clientX: 30, clientY: 40 })
      act(() => { vi.advanceTimersByTime(600) })
      expect(draftWrites()).toHaveLength(0)
      fireEvent.pointerUp(svg, { pointerId: 9, pointerType: 'pen', clientX: 35, clientY: 40 })
      act(() => { vi.advanceTimersByTime(500) })
      expect(draftWrites()).toHaveLength(1)
      expect(loadQuizDraft('quiz-1')?.handwritings?.q2?.strokes).toHaveLength(4)

      draw(svg)
      expect(draftWrites()).toHaveLength(1)
      fireEvent(window, new Event('pagehide'))
      expect(loadQuizDraft('quiz-1')?.handwritings?.q2?.strokes).toHaveLength(5)
      act(() => { vi.advanceTimersByTime(500) })
      expect(draftWrites()).toHaveLength(2)
    } finally {
      writes.mockRestore()
      vi.useRealTimers()
    }
  })

  it('cancels idle serialization on pen contact and saves the latest ink offline on exit', async () => {
    const { saveSittingAnswer } = mount()
    await screen.findByText('q2 的题干')
    const card = within(document.querySelector('[data-question="q2"]')!)
    fireEvent.click(card.getByRole('button', { name: '手写' }))
    const svg = card.getByRole('img', { name: '手写区域' }) as SVGSVGElement
    vi.useFakeTimers()
    const cancel = vi.fn()
    const idle = vi.fn(() => 17)
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    vi.stubGlobal('requestIdleCallback', idle)
    vi.stubGlobal('cancelIdleCallback', cancel)
    try {
      draw(svg)
      act(() => { vi.advanceTimersByTime(300) })
      expect(idle).toHaveBeenCalledOnce()
      draw(svg)
      expect(cancel).toHaveBeenCalledWith(17)
      expect(loadQuizDraft('quiz-1')?.handwritings?.q2).toBeUndefined()
      fireEvent(window, new Event('pagehide'))
      expect(loadQuizDraft('quiz-1')?.handwritings?.q2?.strokes).toHaveLength(2)
      expect(saveSittingAnswer).not.toHaveBeenCalled()
    } finally {
      online.mockRestore()
      vi.unstubAllGlobals()
      vi.useRealTimers()
    }
  })

  it('suppresses palm selection and zoom only while a handwriting editor is active', async () => {
    mount(QUESTIONS, { sidebar: true })
    await screen.findByText('q2 的题干')
    const second = document.querySelector('[data-question="q2"]')!
    const third = document.querySelector('[data-question="q3"]')!
    const body = second.parentElement!
    const sidebarTitle = screen.getByText('图书馆')
    const sidebar = sidebarTitle.parentElement!
    const gesture = (type: string, touches?: number): Event => {
      const event = new Event(type, { bubbles: true, cancelable: true })
      if (touches !== undefined) Object.defineProperty(event, 'touches', { value: { length: touches } })
      return event
    }
    expect(fireEvent(third, gesture('selectstart'))).toBe(true)
    expect(fireEvent(sidebarTitle, gesture('selectstart'))).toBe(true)

    fireEvent.click(within(second).getByRole('button', { name: '手写' }))
    await waitFor(() => { expect(body.getAttribute('data-handwriting')).toBe('true') })
    expect(sidebar.getAttribute('data-library-handwriting')).toBe('true')
    expect(fireEvent(third, gesture('selectstart'))).toBe(false)
    expect(fireEvent(sidebarTitle, gesture('selectstart'))).toBe(false)
    expect(fireEvent(third, gesture('gesturestart'))).toBe(false)
    expect(fireEvent(third, gesture('gesturechange'))).toBe(false)
    expect(fireEvent(third, gesture('touchmove', 1))).toBe(true)
    expect(fireEvent(third, gesture('touchmove', 2))).toBe(false)
    expect(fireEvent(document.body, gesture('selectstart'))).toBe(true)

    const removeAllRanges = vi.fn()
    const getSelection = vi.spyOn(window, 'getSelection').mockReturnValue({ removeAllRanges } as unknown as Selection)
    try {
      fireEvent.pointerDown(third, { pointerType: 'pen', pointerId: 9 })
      expect(removeAllRanges).toHaveBeenCalledOnce()
    } finally {
      getSelection.mockRestore()
    }

    const selection = { anchorNode: sidebarTitle.firstChild, focusNode: null as Node | null, isCollapsed: false, removeAllRanges: vi.fn(() => { selection.isCollapsed = true }) }
    const readSelection = vi.spyOn(window, 'getSelection').mockReturnValue(selection as unknown as Selection)
    try {
      fireEvent(document, new Event('selectionchange'))
      expect(selection.removeAllRanges).toHaveBeenCalledOnce()
      selection.anchorNode = document.body
      selection.focusNode = sidebarTitle.firstChild
      selection.isCollapsed = false
      fireEvent(document, new Event('selectionchange'))
      expect(selection.removeAllRanges).toHaveBeenCalledTimes(2)
      sidebarTitle.setAttribute('data-sidebar-right-tab', 'library')
      document.body.appendChild(sidebarTitle)
      selection.anchorNode = sidebarTitle.firstChild
      selection.focusNode = null
      selection.isCollapsed = false
      fireEvent(document, new Event('selectionchange'))
      expect(selection.removeAllRanges).toHaveBeenCalledTimes(3)
      sidebar.appendChild(sidebarTitle)
      selection.anchorNode = document.body
      selection.focusNode = null
      selection.isCollapsed = false
      fireEvent(document, new Event('selectionchange'))
      expect(selection.removeAllRanges).toHaveBeenCalledTimes(3)
    } finally {
      readSelection.mockRestore()
    }

    fireEvent.click(within(third).getByRole('button', { name: '手写' }))
    fireEvent.click(within(second).getByRole('button', { name: '键盘' }))
    await waitFor(() => { expect(within(second).queryByRole('img', { name: '手写区域' })).toBeNull() })
    expect(body.getAttribute('data-handwriting')).toBe('true')
    fireEvent.click(within(third).getByRole('button', { name: '键盘' }))
    await waitFor(() => { expect(body.getAttribute('data-handwriting')).toBeNull() })
    expect(sidebar.getAttribute('data-library-handwriting')).toBeNull()
    const after = { removeAllRanges: vi.fn() }
    const readAfter = vi.spyOn(window, 'getSelection').mockReturnValue(after as unknown as Selection)
    try {
      fireEvent(document, new Event('selectionchange'))
      expect(after.removeAllRanges).not.toHaveBeenCalled()
    } finally {
      readAfter.mockRestore()
    }
    expect(fireEvent(sidebarTitle, gesture('selectstart'))).toBe(true)
    expect(fireEvent(second, gesture('selectstart'))).toBe(true)
    expect(fireEvent(second, gesture('gesturestart'))).toBe(true)
    expect(fireEvent(second, gesture('touchmove', 2))).toBe(true)
  })

  it('uses the chosen paper for a new answer and retains a different empty saved sheet', async () => {
    saveHandwritingPreferences({ paperColor: '#20242b', background: 'ruled' })
    saveQuizDraft('quiz-1', {
      at: '2026-01-01T00:00:00Z', answers: {}, drafts: {},
      handwritings: { q2: normalizeHandwritingDocument({ paperColor: '#ffffff', background: 'grid' }) },
    })
    mount([QUESTIONS[1]!, QUESTIONS[2]!])
    await screen.findByText('q2 的题干')
    const saved = document.querySelector('[data-question="q2"]')!
    const fresh = document.querySelector('[data-question="q3"]')!
    fireEvent.click(within(fresh).getByRole('button', { name: '手写' }))
    for (const [card, paper, ink, pattern] of [[fresh, '#20242b', '#f5f5f5', 'ruled'], [saved, '#ffffff', '#252a33', 'grid']] as const) {
      expect(card.querySelector('[data-paper-color]')?.getAttribute('data-paper-color')).toBe(paper)
      expect(card.querySelector('[data-background]')?.getAttribute('data-background')).toBe(pattern)
      const svg = within(card).getByRole('img', { name: '手写区域' }) as SVGSVGElement
      draw(svg)
      expect(svg.querySelector('path')?.getAttribute('fill')).toBe(ink)
    }
  })

  it('releases the palm guard on submission and restores it when the answer reopens', async () => {
    mount([QUESTIONS[1]!])
    await screen.findByText('q2 的题干')
    const card = document.querySelector('[data-question="q2"]')!
    const body = card.parentElement!
    fireEvent.click(within(card).getByRole('button', { name: '手写' }))
    await waitFor(() => { expect(body.getAttribute('data-handwriting')).toBe('true') })
    draw(within(card).getByRole('img', { name: '手写区域' }) as SVGSVGElement)
    fireEvent.click(within(card).getByRole('button', { name: '提交', exact: true }))
    await screen.findByText('改答案')
    await waitFor(() => { expect(body.getAttribute('data-handwriting')).toBeNull() })
    fireEvent.click(screen.getByText('改答案'))
    await waitFor(() => { expect(body.getAttribute('data-handwriting')).toBe('true') })
    expect(within(card).getByRole('img', { name: '手写区域' }).querySelectorAll('path')).toHaveLength(1)
    expect(within(card).getByText('960 × 600 · 1 笔')).toBeTruthy()
  })

  it.each(['writable', 'full'])('keeps the latest pen settings on a different quiz with %s site storage', async storage => {
    saveHandwritingPreferences({})
    const stored = localStorage.getItem(HANDWRITING_PREFERENCES_KEY)
    const writes = vi.spyOn(Storage.prototype, 'setItem')
    if (storage === 'full') {
      writes.mockImplementation(() => { throw new DOMException('Storage is full', 'QuotaExceededError') })
    }
    try {
      const firstPaper = mount()
      await screen.findByText('q2 的题干')
      const first = within(document.querySelector('[data-question="q2"]')!)
      fireEvent.click(first.getByRole('button', { name: '手写' }))
      fireEvent.click(first.getByRole('button', { name: '钢笔' }))
      fireEvent.change(first.getByRole('slider', { name: '笔画粗细' }), { target: { value: '9' } })
      fireEvent.change(first.getByRole('slider', { name: '压力敏感' }), { target: { value: '0.55' } })
      const afterChange = localStorage.getItem(HANDWRITING_PREFERENCES_KEY)
      if (storage === 'full') {
        expect(afterChange).toBe(stored)
      } else {
        expect(JSON.parse(afterChange!).tools.pen).toMatchObject({ size: 9, pressure: 0.55 })
      }
      firstPaper.unmount()

      mount([question('q4', 'free')], { quizId: 'quiz-2' })
      await screen.findByText('q4 的题干')
      const second = within(document.querySelector('[data-question="q4"]')!)
      fireEvent.click(second.getByRole('button', { name: '手写' }))
      fireEvent.click(second.getByRole('button', { name: '钢笔' }))
      expect((second.getByRole('slider', { name: '笔画粗细' }) as HTMLInputElement).value).toBe('9')
      expect((second.getByRole('slider', { name: '压力敏感' }) as HTMLInputElement).value).toBe('0.55')
    } finally {
      writes.mockRestore()
      saveHandwritingPreferences({})
    }
    expect(JSON.parse(localStorage.getItem(HANDWRITING_PREFERENCES_KEY)!).tools.pen).toMatchObject({ size: 9, pressure: 0.55 })
  })

  it('ignores an empty-answer handover flag and lets the handwritten question submit', async () => {
    saveQuizDraft('quiz-1', { answers: {}, drafts: {}, handedOver: true, at: '2026-01-02T00:00:00.000Z' })
    expect(loadQuizDraft('quiz-1')?.handedOver).toBe(false)
    const { savePhoto, saveSittingAnswer } = mount([QUESTIONS[1]!])
    await screen.findByText('q2 的题干')
    const card = document.querySelector('[data-question="q2"]')!
    fireEvent.click(within(card).getByRole('button', { name: '手写' }))
    draw(within(card).getByRole('img', { name: '手写区域' }) as SVGSVGElement)
    const submit = within(card).getByRole('button', { name: '提交', exact: true }) as HTMLButtonElement
    expect(submit.disabled).toBe(false)
    fireEvent.click(submit)
    await waitFor(() => { expect(saveSittingAnswer).toHaveBeenCalledOnce() })
    expect(savePhoto).toHaveBeenCalledOnce()
  })

  it('saves pressure-adjusted pen input without sending, then reviews one question only on demand', async () => {
    const { savePhoto, sendPhoto, saveSittingAnswer, finishSitting, putAttempt } = mount()
    await screen.findByText('q1 的题干')
    expect(screen.getAllByRole('textbox')).toHaveLength(2)
    const card = document.querySelector('[data-question="q2"]')!
    fireEvent.click(within(card).getByRole('button', { name: '手写' }))
    const svg = within(card).getByRole('img', { name: '手写区域' }) as SVGSVGElement
    draw(svg)
    draw(svg)
    fireEvent.click(within(card).getByRole('button', { name: '提交', exact: true }))
    await waitFor(() => { expect(saveSittingAnswer).toHaveBeenCalledOnce() })
    expect(savePhoto).toHaveBeenCalledWith('cG5n', 'image/png', expect.any(AbortSignal))
    const content = saveSittingAnswer.mock.calls[0]![3]
    if (content.kind !== 'handwriting') throw new Error('expected handwriting content')
    const submitted = normalizeHandwritingDocument(content.document)
    expect(submitted.strokes).toHaveLength(2)
    expect(submitted.strokes[0]?.size).toBe(3)
    expect(submitted.strokes[0]?.points[0]?.pressure).toBeCloseTo(0.61, 6)
    expect(sendPhoto).not.toHaveBeenCalled()
    expect(finishSitting).not.toHaveBeenCalled()
    expect(putAttempt).not.toHaveBeenCalled()
    expect(within(card).queryByRole('button', { name: '提交', exact: true })).toBeNull()
    expect(within(card).getByRole('button', { name: '改答案' })).toBeTruthy()
    expect(card.querySelector('[data-handwriting-preview]')).not.toBeNull()
    expect(screen.queryByRole('button', { name: '提交手写答案' })).toBeNull()
    fireEvent.click(within(card).getByRole('button', { name: '批阅本题' }))
    await waitFor(() => { expect(sendPhoto).toHaveBeenCalledOnce() })
    expect(sendPhoto.mock.calls[0]![1]).toContain('revision 为 1')
  })

  it('offers handwritten review on fill questions without changing choices', async () => {
    const { saveSittingAnswer, putAttempt } = mount([
      question('q1', 'choice', { options: ['甲选项', '乙选项'] }),
      question('f1', 'fill'),
    ])
    await screen.findByText('f1 的题干')
    const choice = document.querySelector('[data-question="q1"]')!
    const fill = document.querySelector('[data-question="f1"]')!
    expect(within(choice).queryByRole('button', { name: '手写' })).toBeNull()
    expect(within(fill).getByRole('textbox')).toBeTruthy()
    fireEvent.click(within(fill).getByRole('button', { name: '手写' }))
    expect(within(fill).queryByRole('textbox')).toBeNull()
    draw(within(fill).getByRole('img', { name: '手写区域' }) as SVGSVGElement)
    fireEvent.click(within(fill).getByRole('button', { name: '提交', exact: true }))
    await waitFor(() => { expect(saveSittingAnswer).toHaveBeenCalledOnce() })
    expect(saveSittingAnswer.mock.calls[0]?.[2]).toBe('f1')
    expect(putAttempt).not.toHaveBeenCalled()
    expect(fill.querySelector('[data-handwriting-preview]')).not.toBeNull()
  })

  it('sends one contact sheet when the whole paper is handed over', async () => {
    const { sendPhoto, saveSittingAnswer, finishSitting, putAttempt } = mount([QUESTIONS[0]!, QUESTIONS[1]!])
    await screen.findByText('q1 的题干')
    fireEvent.click(screen.getByText('乙选项'))
    const card = document.querySelector('[data-question="q2"]')!
    fireEvent.click(within(card).getByRole('button', { name: '手写' }))
    draw(within(card).getByRole('img', { name: '手写区域' }) as SVGSVGElement)
    fireEvent.click(within(card).getByRole('button', { name: '提交', exact: true }))
    await waitFor(() => { expect(saveSittingAnswer).toHaveBeenCalledOnce() })
    expect(sendPhoto).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('交卷'))
    await waitFor(() => { expect(sendPhoto).toHaveBeenCalledOnce() })
    const [file, prompt] = sendPhoto.mock.calls[0]!
    expect(file.name).toBe('quiz-1-paper.png')
    expect(prompt).toContain('library_assess')
    expect(prompt).toContain('q2')
    expect(finishSitting).not.toHaveBeenCalled()
    expect(putAttempt).not.toHaveBeenCalled()
    expect((screen.getByText('已交给教练判') as HTMLButtonElement).disabled).toBe(true)
  })

  it('unlocks a submission without a receipt and keeps the handwritten draft', async () => {
    const { saveSittingAnswer } = mount([QUESTIONS[1]!])
    saveSittingAnswer.mockImplementation(() => new Promise(() => {}))
    await screen.findByText('q2 的题干')
    const card = within(document.querySelector('[data-question="q2"]')!)
    fireEvent.click(card.getByRole('button', { name: '手写' }))
    draw(card.getByRole('img', { name: '手写区域' }) as SVGSVGElement)

    vi.useFakeTimers()
    try {
      fireEvent.click(card.getByRole('button', { name: '提交', exact: true }))
      expect((card.getByRole('button', { name: '提交中…' }) as HTMLButtonElement).disabled).toBe(true)
      await act(async () => { await vi.advanceTimersByTimeAsync(20_000) })
      expect(card.getByRole('alert').textContent).toContain('未收到保存确认')
      expect((card.getByRole('button', { name: '提交', exact: true }) as HTMLButtonElement).disabled).toBe(false)
      expect(saveSittingAnswer.mock.calls[0]![4].aborted).toBe(true)
      expect(loadQuizDraft('quiz-1')?.handwritings?.q2?.strokes).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('checks compact receipts after reconnect and ignores a different document and unconfirmed retries', async () => {
    vi.useFakeTimers()
    const digest = vi.fn(async () => new Uint8Array([17, 42]).buffer)
    vi.stubGlobal('crypto', { subtle: { digest } })
    try {
      const receipt = { documentSha256: 'deaf', revision: 3, submittedAt: '2026-01-03T00:00:00.000Z' }
      const read = vi.fn().mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline')).mockImplementation(() => ok({ receipt }))
      const { saveSittingAnswer, getSitting, savePhoto } = mount([QUESTIONS[1]!], { getHandwritingReceipt: read })
      saveSittingAnswer.mockImplementation(() => new Promise(() => {}))
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })
      const card = within(document.querySelector('[data-question="q2"]')!)
      fireEvent.click(card.getByRole('button', { name: '手写' }))
      draw(card.getByRole('img', { name: '手写区域' }) as SVGSVGElement)
      const submit = () => fireEvent.click(card.getByRole('button', { name: '提交', exact: true }))
      submit()
      await act(async () => { await vi.advanceTimersByTimeAsync(20_000) })
      submit()
      await act(async () => { await vi.advanceTimersByTimeAsync(2_000) })
      expect(read).toHaveBeenCalledTimes(3)
      expect(card.queryByRole('button', { name: '批阅本题' })).toBeNull()
      receipt.documentSha256 = '112a'
      window.dispatchEvent(new Event('online'))
      await act(async () => { await vi.advanceTimersByTimeAsync(5) })
      expect(screen.getByText('章节考 1/1')).toBeTruthy()
      expect(card.queryByRole('alert')).toBeNull()
      expect(digest).toHaveBeenCalledOnce()
      expect(savePhoto).toHaveBeenCalledOnce()
      expect(saveSittingAnswer).toHaveBeenCalledOnce()
      expect(getSitting.mock.calls.every(call => call[2] === undefined)).toBe(true)
    } finally {
      vi.unstubAllGlobals()
      vi.useRealTimers()
    }
  })

  it('cancels the in-flight check before a late receipt can replace new strokes', async () => {
    vi.useFakeTimers()
    try {
      let respond!: () => void
      let checking!: AbortSignal
      let completed!: LibrarySitting
      const { saveSittingAnswer, getSitting } = mount([QUESTIONS[1]!])
      saveSittingAnswer.mockImplementation((_projectId, _quizId, id, content) => {
        const submittedAt = '2026-01-02T00:00:00.000Z'
        completed = { assessmentId: 'quiz-1', answers: { [id]: { content, revision: 1, submittedAt } }, updatedAt: submittedAt }
        return new Promise(() => {})
      })
      let checks = 0
      getSitting.mockImplementation((_project, _quiz, signal) => {
        if (!signal || ++checks === 1) return ok({})
        checking = signal
        return new Promise(resolve => { respond = () => { resolve(ok({ sitting: completed })) } })
      })
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })
      const card = within(document.querySelector('[data-question="q2"]')!)
      fireEvent.click(card.getByRole('button', { name: '手写' }))
      const svg = card.getByRole('img', { name: '手写区域' }) as SVGSVGElement
      draw(svg)
      fireEvent.click(card.getByRole('button', { name: '提交', exact: true }))
      await act(async () => { await vi.advanceTimersByTimeAsync(22_000) })
      expect(checking.aborted).toBe(false)
      draw(svg)
      expect(checking.aborted).toBe(true)
      await act(async () => { respond(); await vi.advanceTimersByTimeAsync(35_000) })
      expect(checks).toBe(2)
      expect(card.queryByRole('button', { name: '批阅本题' })).toBeNull()
      expect(card.queryByRole('alert')).toBeNull()
      expect(loadQuizDraft('quiz-1')?.handwritings?.q2?.strokes).toHaveLength(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it.each(['timer', 'online', 'focus', 'baseline'] as const)('verifies a late receipt on %s without another upload', async trigger => {
    vi.useFakeTimers()
    try {
      let reconnect!: () => void
      let available = false
      const followAssessment = async function* () {
        yield { baseline: true, sittingVersion: null, latestAttempt: null }
        await new Promise<void>(resolve => { reconnect = resolve })
        yield { baseline: true, sittingVersion: null, latestAttempt: null }
      }
      const { saveSittingAnswer, savePhoto, getSitting, unmount } = mount([QUESTIONS[1]!], { followAssessment })
      let completed!: LibrarySitting
      saveSittingAnswer.mockImplementation((_projectId, _quizId, id, content) => {
        const submittedAt = '2026-01-02T00:00:00.000Z'
        completed = { assessmentId: 'quiz-1', answers: { [id]: { content, revision: 1, submittedAt } }, updatedAt: submittedAt }
        return new Promise(() => {})
      })
      getSitting.mockImplementation((_project, _assessment, signal) => {
        if (!signal) return ok({})
        if (!available) return Promise.reject(new Error('offline'))
        return ok({ sitting: completed })
      })
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })
      const card = within(document.querySelector('[data-question="q2"]')!)
      fireEvent.click(card.getByRole('button', { name: '手写' }))
      draw(card.getByRole('img', { name: '手写区域' }) as SVGSVGElement)
      fireEvent.click(card.getByRole('button', { name: '提交', exact: true }))
      await act(async () => { await vi.advanceTimersByTimeAsync(20_000) })
      expect(card.getByRole('alert').textContent).toContain('自动核对')
      available = true
      await act(async () => {
        if (trigger === 'baseline') reconnect()
        else if (trigger !== 'timer') window.dispatchEvent(new Event(trigger))
        await vi.advanceTimersByTimeAsync(trigger === 'timer' ? 2_000 : 10)
      })
      expect(screen.getByText('章节考 1/1')).toBeTruthy()
      expect(card.queryByRole('alert')).toBeNull()
      expect(savePhoto).toHaveBeenCalledOnce()
      expect(saveSittingAnswer).toHaveBeenCalledOnce()
      const reads = getSitting.mock.calls.length
      unmount()
      window.dispatchEvent(new Event('online'))
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
      expect(getSitting.mock.calls).toHaveLength(reads)
    } finally {
      vi.useRealTimers()
    }
  })

  it.each(['live', 'check'] as const)('accepts an exact host answer when the save reply is lost via %s sync', async mode => {
    vi.useFakeTimers()
    try {
      const options: { sitting?: LibrarySitting; checkedSitting?: LibrarySitting } = {}
      const { saveSittingAnswer, savePhoto, getSitting } = mount([QUESTIONS[1]!], options)
      const submittedAt = '2026-01-02T00:00:00.000Z'
      saveSittingAnswer.mockImplementation((_projectId, _quizId, id, content) => {
        const sitting = { assessmentId: 'quiz-1', answers: { [id]: { content, revision: 2, submittedAt } }, updatedAt: submittedAt }
        if (mode === 'live') options.sitting = sitting
        else options.checkedSitting = sitting
        return new Promise(() => {})
      })
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })
      expect(screen.getByText('q2 的题干')).toBeTruthy()
      const card = within(document.querySelector('[data-question="q2"]')!)
      fireEvent.click(card.getByRole('button', { name: '手写' }))
      draw(card.getByRole('img', { name: '手写区域' }) as SVGSVGElement)
      fireEvent.click(card.getByRole('button', { name: '提交', exact: true }))
      await act(async () => { await vi.advanceTimersByTimeAsync(mode === 'live' ? 3_000 : 20_000) })
      expect(card.getByRole('button', { name: '批阅本题' })).toBeTruthy()
      expect(card.queryByRole('alert')).toBeNull()
      expect(loadQuizDraft('quiz-1')?.answers.q2?.revision).toBe(2)
      expect(saveSittingAnswer).toHaveBeenCalledOnce()
      expect(savePhoto).toHaveBeenCalledOnce()
      if (mode === 'check') expect(getSitting).toHaveBeenCalledWith('p1', 'quiz-1', expect.any(AbortSignal))
    } finally {
      vi.useRealTimers()
    }
  })

  it.each(['pen', 'keyboard'] as const)('keeps newer %s edits when the host returns an older handwriting save', async input => {
    vi.useFakeTimers()
    try {
      const options: { sitting?: LibrarySitting } = {}
      const { saveSittingAnswer } = mount([QUESTIONS[1]!], options)
      let completed: LibrarySitting | undefined
      saveSittingAnswer.mockImplementation((_projectId, _quizId, id, content) => {
        const submittedAt = '2026-01-02T00:00:00.000Z'
        completed = { assessmentId: 'quiz-1', answers: { [id]: { content, revision: 2, submittedAt } }, updatedAt: submittedAt }
        return new Promise(() => {})
      })
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })
      const card = within(document.querySelector('[data-question="q2"]')!)
      fireEvent.click(card.getByRole('button', { name: '手写' }))
      const svg = card.getByRole('img', { name: '手写区域' }) as SVGSVGElement
      draw(svg)
      fireEvent.click(card.getByRole('button', { name: '提交', exact: true }))
      await act(async () => { await vi.advanceTimersByTimeAsync(20_000) })
      expect(completed).toBeDefined()
      expect(card.getByRole('alert')).toBeTruthy()
      if (input === 'pen') {
        draw(svg)
      } else {
        fireEvent.click(card.getByRole('button', { name: '键盘' }))
        fireEvent.change(card.getByRole('textbox'), { target: { value: '补充的新答案' } })
      }
      options.sitting = completed!
      await act(async () => { await vi.advanceTimersByTimeAsync(3_000) })
      expect(card.queryByRole('button', { name: '批阅本题' })).toBeNull()
      const draft = loadQuizDraft('quiz-1')
      if (input === 'pen') {
        expect(svg.querySelectorAll('path[d]')).toHaveLength(2)
        expect(draft?.handwritings?.q2?.strokes).toHaveLength(2)
      } else {
        expect(draft?.drafts.q2).toBe('补充的新答案')
      }
    } finally {
      vi.useRealTimers()
    }
  })

  it('restores a matching host save after reopening the paper, without a second submission', async () => {
    const { review: _review, ...answer } = reviewedSitting.answers.q2!
    if (answer.content.kind !== 'handwriting') throw new Error('expected handwriting')
    saveQuizDraft('quiz-1', {
      answers: {}, drafts: {}, handwritings: {
        q2: normalizeHandwritingDocument(answer.content.document),
      }, at: answer.submittedAt,
    })
    const sitting = { ...reviewedSitting, answers: { q2: answer } }
    const { saveSittingAnswer, sendPhoto } = mount([QUESTIONS[1]!], { sitting })
    expect(await screen.findByRole('button', { name: '批阅本题' })).toBeTruthy()
    expect(saveSittingAnswer).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '交卷' }))
    await waitFor(() => { expect(sendPhoto).toHaveBeenCalledOnce() })
  })

  it.each(['handwriting', 'keyboard'] as const)('shows all ten saved answers over a restored empty %s draft', async mode => {
    const questions = Array.from({ length: 10 }, (_, at) => question(`q${at + 1}`, 'free'))
    const { review: _review, ...saved } = reviewedSitting.answers.q2!
    const sitting = { ...reviewedSitting, answers: Object.fromEntries(questions.map(({ id }) => [id, saved])) }
    saveQuizDraft('quiz-1', {
      answers: {},
      drafts: mode === 'keyboard' ? { q1: ' ' } : {},
      handwritings: mode === 'handwriting' ? { q1: normalizeHandwritingDocument({}) } : {},
      at: '2026-01-03T00:00:00.000Z',
    })

    const { saveSittingAnswer } = mount(questions, { sitting })
    await screen.findByText('章节考 10/10')
    const card = document.querySelector('[data-question="q1"]')!
    expect(card.querySelector('[data-handwriting-preview]')).not.toBeNull()
    expect(saveSittingAnswer).not.toHaveBeenCalled()
  })

  it('shows another device’s saved answer while the local handwriting editor is still blank', async () => {
    vi.useFakeTimers()
    try {
      const options: { sitting?: LibrarySitting } = {}
      const { saveSittingAnswer } = mount([QUESTIONS[1]!], options)
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })
      fireEvent.click(screen.getByRole('button', { name: '手写' }))
      expect(screen.getByRole('img', { name: '手写区域' })).toBeTruthy()

      options.sitting = reviewedSitting
      await act(async () => { await vi.advanceTimersByTimeAsync(3_000) })
      expect(screen.getByText('章节考 1/1')).toBeTruthy()
      expect(document.querySelector('[data-handwriting-preview]')).not.toBeNull()
      expect(saveSittingAnswer).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('restores an unsubmitted handwriting document and its mode', async () => {
    const first = mount()
    await screen.findByText('q1 的题干')
    const card = document.querySelector('[data-question="q2"]')!
    fireEvent.click(within(card).getByRole('button', { name: '手写' }))
    draw(within(card).getByRole('img', { name: '手写区域' }) as SVGSVGElement)
    first.unmount()

    const second = mount()
    await screen.findByText('q1 的题干')
    const reopened = document.querySelector('[data-question="q2"]')!
    const svg = within(reopened).getByRole('img', { name: '手写区域' }) as SVGSVGElement
    expect(svg.querySelectorAll('path')).toHaveLength(1)
    expect(second.saveSittingAnswer).not.toHaveBeenCalled()
  })

  it('keeps ink editable and reports a failed local save until the next write succeeds', async () => {
    vi.useFakeTimers()
    const write = vi.spyOn(Storage.prototype, 'setItem')
    try {
      const { saveSittingAnswer } = mount([QUESTIONS[1]!])
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })
      const card = within(document.querySelector('[data-question="q2"]')!)
      fireEvent.click(card.getByRole('button', { name: '手写' }))
      const svg = card.getByRole('img', { name: '手写区域' }) as SVGSVGElement
      draw(svg)
      write.mockImplementationOnce(() => { throw new DOMException('full', 'QuotaExceededError') })
      await act(async () => { await vi.advanceTimersByTimeAsync(500) })
      expect(card.getByRole('status').textContent).toContain('未能在本机暂存')
      expect(svg.querySelectorAll('path')).toHaveLength(1)

      draw(svg)
      await act(async () => { await vi.advanceTimersByTimeAsync(500) })
      expect(card.getByRole('status').textContent).toContain('草稿自动暂存在此设备')
      expect(loadQuizDraft('quiz-1')?.handwritings?.q2?.strokes).toHaveLength(2)
      expect(saveSittingAnswer).not.toHaveBeenCalled()
    } finally {
      write.mockRestore()
      vi.useRealTimers()
    }
  })

  it('refreshes a submitted answer and its review from another client', async () => {
    const options: { sitting?: LibrarySitting } = {}
    mount([QUESTIONS[1]!], options)
    await screen.findByText('q2 的题干')
    expect(document.querySelector('[data-handwriting-preview]')).toBeNull()
    options.sitting = reviewedSitting
    expect(await screen.findByText('步骤正确', undefined, { timeout: 5000 })).toBeTruthy()
    expect(document.querySelector('[data-handwriting-preview]')).not.toBeNull()
  })

  it('shows coach feedback and finishes once without calling putAttempt directly', async () => {
    saveQuizDraft('quiz-1', { answers: { q1: { given: '乙选项', pass: true } }, drafts: {}, at: '2026-01-01T00:00:00.000Z' })
    const { finishSitting, putAttempt, actions } = mount([QUESTIONS[0]!, QUESTIONS[1]!], { sitting: reviewedSitting })
    expect(await screen.findByText('步骤正确')).toBeTruthy()
    expect(document.querySelector('[data-revision="1"]')).not.toBeNull()
    fireEvent.click(screen.getByText('交卷'))
    await waitFor(() => { expect(finishSitting).toHaveBeenCalledOnce() })
    expect(putAttempt).not.toHaveBeenCalled()
    expect(actions.replace).toHaveBeenCalledWith(expect.objectContaining({ view: 'result', result: expect.objectContaining({ attempt: expect.objectContaining({ id: 'attempt-finished' }) }) }))
  })

  it('invalidates old feedback when a reviewed answer is revised', async () => {
    const { saveSittingAnswer, sendPhoto } = mount([QUESTIONS[1]!], { sitting: reviewedSitting })
    expect(await screen.findByText('步骤正确')).toBeTruthy()
    const card = document.querySelector('[data-question="q2"]')!
    fireEvent.click(within(card).getByRole('button', { name: '改答案' }))
    draw(within(card).getByRole('img', { name: '手写区域' }) as SVGSVGElement)
    fireEvent.click(within(card).getByRole('button', { name: '提交', exact: true }))
    await waitFor(() => { expect(saveSittingAnswer).toHaveBeenCalledOnce() })
    fireEvent.click(within(card).getByRole('button', { name: '批阅本题' }))
    await waitFor(() => { expect(sendPhoto.mock.calls[0]![1]).toContain('revision 为 2') })
    expect(screen.queryByText('步骤正确')).toBeNull()
  })
})

it('opens a settled paper in one read and loads only the requested answer snapshot on demand', async () => {
  const grade = { id: 'a_one', assessmentId: 'q_one', verdicts: [], ratio: 1, at: '2026-01-03T00:00:00.000Z', hasAnswerSnapshot: true }
  const assessment = { id: 'q_one', type: 'quiz', scope: {}, questions: QUESTIONS }
  const getQuizPaper = vi.fn(() => ok({ assessment, attempts: [grade], sittingVersion: null, passRatio: 0.8, template: 'subject' }))
  const listAttempts = vi.fn(async () => ({ ok: true, value: { attempts: [{ ...grade,
    answers: { q2: { revision: 1, content: { kind: 'text', text: 'saved test answer' } } },
  }] } }))
  const p = {
    t, actions: { pop: vi.fn(), replace: vi.fn() }, getQuizPaper, getProject: vi.fn(), listAttempts,
    getAssessment: () => ok({ assessment }),
    useStore: (select: (s: { rev: number }) => unknown) => select({ rev: 0 }),
    async *followAssessment(_project: string, _quiz: string, signal: AbortSignal) {
      yield { baseline: true, sittingVersion: null, latestAttempt: { id: grade.id, at: grade.at } }
      await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
    },
  } as unknown as ViewProps['p']
  render(<QuizView p={p} projectId="p_one" resourceId={undefined} quizId="q_one" />)
  const review = await screen.findByRole('button', { name: zh['result.answers'] })
  expect(getQuizPaper).toHaveBeenCalledOnce()
  expect(p.getProject).not.toHaveBeenCalled()
  expect(listAttempts).not.toHaveBeenCalled()
  fireEvent.click(review)
  expect(await screen.findByText('saved test answer')).toBeTruthy()
  expect(listAttempts).toHaveBeenCalledExactlyOnceWith('p_one', undefined, 'q_one', 'a_one')
})
