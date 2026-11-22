// @vitest-environment jsdom
/**
 * The paper's 交卷 hold-back: 交卷 stays clickable; pressed early it jumps to
 * the first unsubmitted question, marks every one on the paper and lists a
 * capped few by number (written-but-unsubmitted ones named); an open answer goes back to editing until the sitting is handed
 * to the coach, a judged one never does.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import { zh } from '../src/client/locales.ts'
import { loadQuizDraft, saveQuizDraft } from '../src/client/quiz-drafts.ts'
import { QuizView } from '../src/client/views/quiz.tsx'
import { QuizTab } from '../src/client/views/station-quiz.tsx'
import type { ViewProps } from '../src/client/ui.tsx'
import type { LibraryAssessment, LibraryAttempt, LibraryQuizQuestion, RoadmapNode } from '../src/types.ts'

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

function mount(questions: readonly LibraryQuizQuestion[] = QUESTIONS, options: { attempts?: LibraryAttempt[] } = {}): { primeConversation: ReturnType<typeof vi.fn>; actions: { pop: ReturnType<typeof vi.fn>; replace: ReturnType<typeof vi.fn> }; unmount: () => void } {
  const primeConversation = vi.fn(() => true)
  const actions = { pop: vi.fn(), replace: vi.fn() }
  const p = {
    t,
    actions,
    getAssessment: () => ok({ assessment: { id: 'quiz-1', type: 'quiz', scope: {}, questions } }),
    getProject: () => ok({ project: { template: undefined } }),
    listAttempts: () => Promise.resolve({ ok: true, value: { attempts: options.attempts ?? [] } }),
    useStore: (selector: (state: { rev: number }) => unknown) => selector({ rev: 0 }),
    bindTarget: vi.fn(),
    primeConversation,
  } as unknown as ViewProps['p']
  const view = render(<QuizView p={p} projectId="p1" resourceId={undefined} quizId="quiz-1" />)
  return { primeConversation, actions, unmount: view.unmount }
}

const PAPER: LibraryAssessment = { id: 'quiz-1', type: 'quiz', scope: { resourceId: 'r1', nodeId: 'n1' }, questions: QUESTIONS, createdAt: '2026-01-01T00:00:00.000Z' }
const NODE: RoadmapNode = { id: 'n1', title: '一站', gate: 'quiz', state: 'current', goals: [], dependsOn: [], covers: [] }

function mountTab(attempts: LibraryAttempt[] = []): { push: ReturnType<typeof vi.fn> } {
  const actions = { push: vi.fn(), replace: vi.fn(), setQuizSettings: vi.fn() }
  const p = {
    t,
    actions,
    listAssessments: () => Promise.resolve({ ok: true, value: { assessments: [PAPER] } }),
    listAttempts: () => Promise.resolve({ ok: true, value: { attempts } }),
    listCards: () => Promise.resolve({ ok: true, value: { cards: [], total: 0 } }),
    useStore: (selector: (state: { rev: number; quiz: Record<string, never> }) => unknown) => selector({ rev: 0, quiz: {} }),
  } as unknown as ViewProps['p']
  render(<QuizTab p={p} projectId="p1" resourceId="r1" node={NODE} passRatio={0.8} onPrime={vi.fn()} onReplace={vi.fn()} />)
  return actions
}

beforeEach(() => {
  localStorage.clear()
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(() => { cleanup() })

describe('QuizView 交卷 with questions still unsubmitted', () => {
  it('stays quiet until 交卷 is pressed, then jumps to the first, lists the numbers and marks the cards', async () => {
    const { primeConversation } = mount()
    await screen.findByText('q1 的题干')
    fireEvent.click(screen.getByText('乙选项'))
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
    expect(screen.queryByRole('status')).toBeNull()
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
    expect(screen.getAllByText('改答案')).toHaveLength(1)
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
    expect(screen.getAllByText('改答案')).toHaveLength(2)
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

  it('does not turn a history paper with no local draft into a fresh result', async () => {
    const { actions } = mount(QUESTIONS, { attempts: [attempt('2026-01-02T00:00:00.000Z')] })
    await screen.findByText('q1 的题干')
    expect(actions.replace).not.toHaveBeenCalled()
    expect(screen.getByText('交卷')).toBeTruthy()
  })
})
