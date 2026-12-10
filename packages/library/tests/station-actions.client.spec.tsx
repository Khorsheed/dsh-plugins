// @vitest-environment jsdom
import { useSyncExternalStore } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import { zh } from '../src/client/locales.ts'
import { createLibraryStore } from '../src/client/store.ts'
import type { ViewProps } from '../src/client/ui.tsx'
import { NodeView } from '../src/client/views/station.tsx'
import { QuizTab } from '../src/client/views/station-quiz.tsx'
import { Path } from '../src/client/views/path.tsx'
import { LessonCard } from '../src/client/views/lesson.tsx'
import type { LibraryCard, LibraryResource, LibraryRoadmap, RoadmapNode } from '../src/types.ts'

const t = ((key: keyof typeof zh, params?: Record<string, string>): string =>
  zh[key].replace(/\{(\w+)\}/g, (match, name: string) => params?.[name] ?? match)) as TranslateNS<'library'>

const ok = <T,>(value: T) => Promise.resolve({ ok: true, value })

const RESOURCE: LibraryResource = {
  id: 'calculus', title: '微积分', kind: 'book', seq: 1, origin: 'learner', createdAt: '2026-01-01T00:00:00.000Z',
  toc: [{ n: 1, title: '极限' }, { n: 2, title: '连续性' }],
}

function node(id: string, title: string, extra: Partial<RoadmapNode> = {}): RoadmapNode {
  return { id, title, gate: 'quiz', state: 'current', goals: [], dependsOn: [], covers: [], ...extra }
}

function face(): { p: ViewProps['p']; actions: { push: ReturnType<typeof vi.fn>; replace: ReturnType<typeof vi.fn> }; primeConversation: ReturnType<typeof vi.fn> } {
  const instance = createLibraryStore().create('station-actions-test')
  const useStore = (selector: (state: never) => unknown) => useSyncExternalStore(instance.subscribe, () => selector(instance.getSnapshot() as never))
  const actions = { push: vi.fn(), replace: vi.fn(), pop: vi.fn() }
  const primeConversation = vi.fn(() => true)
  const p = {
    t, useStore, actions, primeConversation,
    listAssessments: () => ok({ assessments: [] }),
    listAttempts: () => ok({ attempts: [] }),
    bindTarget: vi.fn(() => ok({ binding: null })),
  } as unknown as ViewProps['p']
  return { p, actions, primeConversation }
}

function roadmap(nodes: readonly RoadmapNode[]): LibraryRoadmap {
  return { primaryResourceId: RESOURCE.id, status: 'adopted', generatedAt: '2026-01-01T00:00:00.000Z', nodes }
}

afterEach(() => { cleanup() })

describe('station learning and quiz actions', () => {
  it('keeps the pass record and shows a read failure without marking points untested', async () => {
    const { p: base } = face()
    const station = node('limits', '极限', {
      state: 'done',
      points: [{ id: 'point', title: '极限的定义' }],
      quizStats: { attempts: 3, bestRatio: 0.97, lastRatio: 0.92 },
    })
    const refresh = vi.fn()
    const p = {
      ...base,
      actions: { ...base.actions, refresh },
      listCards: () => ok({ cards: [], total: 0 }),
      listAttempts: () => Promise.resolve({ ok: false, error: { message: '读取超时' } }),
    } as unknown as ViewProps['p']
    render(<QuizTab p={p} projectId="math" resourceId={RESOURCE.id} node={station} passRatio={0.8} onPrime={vi.fn()} onReplace={vi.fn()} />)

    expect(screen.getByText(/最好 97%.*考过 3 次/)).toBeTruthy()
    expect(screen.queryByText('未考')).toBeNull()
    expect(await screen.findByText(/读取超时/)).toBeTruthy()
    expect(screen.queryByText('还没考到过它')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '刷新' }))
    expect(refresh).toHaveBeenCalledOnce()
  })

  it('browses questions inline and reviews only the station', async () => {
    const { p: base, actions, primeConversation } = face()
    const next = node('limits', '极限')
    const station = { resourceId: RESOURCE.id, nodeId: next.id }
    const card = {
      id: 'c', kind: 'concept', term: '什么是极限？', gloss: '函数趋近的值', aliases: [], contexts: [], sources: [], weakness: 0,
      mastery: { box: 0, dueAt: '2026-01-01T00:00:00.000Z', streak: 0, reviews: 0, recalled: 0 },
      status: 'active', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    } as LibraryCard
    const listCards = vi.fn(() => ok({ cards: [card], total: 1 }))
    const p = {
      ...base, getProject: () => ok({ ok: true, project: { name: '数学' }, resources: [RESOURCE] }),
      getRoadmap: () => ok({ roadmap: roadmap([next]) }), listCards, listPages: () => ok({ pages: [] }),
    } as unknown as ViewProps['p']
    render(<NodeView p={p} projectId="math" resourceId={RESOURCE.id} nodeId={next.id} tab="pages" />)
    expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['学习', '章节考', '我的记录'])
    fireEvent.click(await screen.findByRole('button', { name: /什么是极限？/ }))
    expect(screen.getAllByText(card.gloss)).toHaveLength(2)
    expect(actions.push).not.toHaveBeenCalled()
    expect(listCards).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'math', ...station }))
    fireEvent.click(screen.getByRole('button', { name: '到期复习 1 张' }))
    expect(actions.push).toHaveBeenCalledWith({ view: 'review', projectId: 'math', station })
    fireEvent.click(screen.getByRole('button', { name: '批量练习' }))
    expect(actions.push).toHaveBeenCalledWith({ view: 'practice', projectId: 'math', station, filter: 'all' })
    fireEvent.click(screen.getByRole('button', { name: '新增卡片' }))
    fireEvent.click(screen.getByRole('button', { name: '从对话整理' }))
    expect(primeConversation.mock.calls[0]![0]).toContain('站点 limits')
  })

  it('collects an optional focus and sends a chosen photo to the empty station', async () => {
    const { p: base } = face()
    const next = node('limits', '极限')
    const sendPhoto = vi.fn(async () => true)
    const p = {
      ...base, getProject: () => ok({ ok: true, project: { name: '数学' }, resources: [RESOURCE] }),
      getRoadmap: () => ok({ roadmap: roadmap([next]) }), listCards: () => ok({ cards: [], total: 0 }),
      listPages: () => ok({ pages: [] }), sendPhoto,
    } as unknown as ViewProps['p']
    render(<NodeView p={p} projectId="math" resourceId={RESOURCE.id} nodeId={next.id} tab="pages" />)
    fireEvent.click(await screen.findByRole('button', { name: '添加第一张卡片' }))
    const photo = new File(['photo'], '词表.jpg', { type: 'image/jpeg' })
    fireEvent.change(screen.getByLabelText('从照片提取', { selector: 'input' }), { target: { files: [photo] } })
    expect(sendPhoto).not.toHaveBeenCalled()
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '只练英文名' } })
    fireEvent.click(screen.getByRole('button', { name: '发给教练' }))
    expect(sendPhoto).toHaveBeenCalledWith(photo, expect.stringMatching(/站点 limits.*只练英文名/))
  })

  it('the next path station offers direct quiz entry without replacing the learning action', () => {
    const { p } = face()
    const next = node('limits', '极限的概念')
    const onOpen = vi.fn()
    const onLesson = vi.fn()
    const onQuiz = vi.fn()
    render(<Path p={p} projectId="math" resource={RESOURCE} roadmap={roadmap([node('preflight', '预备知识', { state: 'done' }), next])} onOpen={onOpen} onLesson={onLesson} onQuiz={onQuiz} onRetake={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: '直接考试' }))
    expect(onQuiz).toHaveBeenCalledWith(next)
    expect(onOpen).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '开始学习' }))
    expect(onOpen).toHaveBeenCalledWith(next)
    expect(onLesson).not.toHaveBeenCalled()
  })

  it('recommends the first station that still needs work instead of stopping on mastered points', async () => {
    const { p: base } = face()
    const mastered = node('implicit', '隐函数求导', {
      points: [{ id: 'implicit-point', title: '隐函数' }],
      quizStats: { attempts: 2, bestRatio: 1, lastRatio: 1 },
    })
    const passed = node('exponents', '指数与对数', { state: 'done' })
    const next = node('graphs', '导数与函数图像', { points: [{ id: 'graph-point', title: '图像' }] })
    const paper = {
      id: 'paper-implicit', type: 'quiz' as const, scope: { resourceId: RESOURCE.id, nodeId: mastered.id }, createdAt: '2026-01-01T00:00:00.000Z',
      questions: ['q1', 'q2', 'q3'].map(id => ({ id, kind: 'choice' as const, prompt: id, answer: '对', options: ['对', '错'], point: 'implicit-point', target: { kind: 'topic' as const }, evidence: { kind: 'knowledge' as const } })),
    }
    const sitting = (id: string, at: string, tasks: string[]) => ({
      id, assessmentId: paper.id, at, ratio: 1,
      verdicts: tasks.map(task => ({ task, criterion: task, pass: true, evidence: 'e', by: 'self' as const })),
    })
    const p = {
      ...base,
      listAssessments: () => ok({ assessments: [paper] }),
      listAttempts: () => ok({ attempts: [sitting('a1', '2026-01-01T00:00:00.000Z', ['q1', 'q2']), sitting('a2', '2026-01-02T00:00:00.000Z', ['q3'])] }),
    } as unknown as ViewProps['p']
    render(<Path p={p} projectId="math" resource={RESOURCE} roadmap={roadmap([mastered, passed, next])} onOpen={vi.fn()} onLesson={vi.fn()} onQuiz={vi.fn()} onRetake={vi.fn()} />)

    await screen.findByTitle('隐函数 · 掌握')
    expect(screen.getByText('隐函数求导').closest('li')?.dataset.next).toBeUndefined()
    const recommended = document.querySelectorAll('li[data-next="true"]')
    expect(recommended).toHaveLength(1)
    expect(recommended[0]?.textContent).toContain('导数与函数图像')
    expect([...document.querySelectorAll('b')].map(el => el.parentElement?.textContent)).toContain('1 / 3 站过关')
  })

  it('a prepared path station keeps its lesson and quiz as separate destinations', () => {
    const { p } = face()
    const next = node('continuity', '连续性与可导性', { notes: { text: '## 连续性', updatedAt: '2026-01-01T00:00:00.000Z', revisions: 1 } })
    const onOpen = vi.fn()
    const onLesson = vi.fn()
    const onQuiz = vi.fn()
    render(<Path p={p} projectId="math" resource={RESOURCE} roadmap={roadmap([next])} onOpen={onOpen} onLesson={onLesson} onQuiz={onQuiz} onRetake={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: '继续学习' }))
    expect(onLesson).toHaveBeenCalledWith(next)
    fireEvent.click(screen.getByRole('button', { name: '直接考试' }))
    expect(onQuiz).toHaveBeenCalledWith(next)
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('the unprepared lesson card replaces ask-the-coach with direct quiz entry', () => {
    const { p, actions, primeConversation } = face()
    const current = node('continuity', '连续性与可导性')
    render(<LessonCard p={p} projectId="math" resourceId={RESOURCE.id} node={current} resource={RESOURCE} />)

    expect(screen.queryByRole('button', { name: '问教练' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '直接考试' }))
    expect(actions.replace).toHaveBeenCalledWith({ view: 'node', projectId: 'math', resourceId: RESOURCE.id, nodeId: current.id, tab: 'quiz' })
    expect(primeConversation).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: '开始学习' }))
    expect(primeConversation).toHaveBeenCalledOnce()
    expect(primeConversation.mock.calls[0]![0]).toContain('连续性与可导性')
  })

  it('a prepared lesson card keeps direct quiz entry beside opening the lesson', () => {
    const { p, actions, primeConversation } = face()
    const current = node('continuity', '连续性与可导性', { notes: { text: '## 连续性', updatedAt: '2026-01-01T00:00:00.000Z', revisions: 1 } })
    render(<LessonCard p={p} projectId="math" resourceId={RESOURCE.id} node={current} resource={RESOURCE} />)

    expect(screen.queryByRole('button', { name: '问教练' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '打开讲义' }))
    expect(actions.push).toHaveBeenCalledWith({ view: 'lesson', projectId: 'math', resourceId: RESOURCE.id, nodeId: current.id })
    fireEvent.click(screen.getByRole('button', { name: '直接考试' }))
    expect(actions.replace).toHaveBeenCalledWith({ view: 'node', projectId: 'math', resourceId: RESOURCE.id, nodeId: current.id, tab: 'quiz' })
    expect(primeConversation).not.toHaveBeenCalled()
  })

  it('ignores another textbook\'s paper and misses on the same station id', async () => {
    const { p: base } = face()
    const current = node('s18', '复向量', { points: [{ id: 'fft', title: 'FFT' }] })
    const foreign = {
      id: 'foreign-paper', type: 'quiz' as const, scope: { resourceId: 'other-book', nodeId: 's18' }, createdAt: '2026-01-01T00:00:00.000Z',
      questions: [{ id: 'q1', kind: 'free' as const, prompt: '微分方程', answer: 'x', point: 'fft', target: { kind: 'topic' as const }, evidence: { kind: 'knowledge' as const } }],
    }
    const attempt = {
      id: 'foreign-attempt', assessmentId: foreign.id, at: '2026-01-01T01:00:00.000Z', ratio: 0,
      verdicts: [{ task: 'q1', criterion: 'c', pass: false, evidence: 'e', by: 'self' as const }],
    }
    const p = {
      ...base,
      listAssessments: () => ok({ assessments: [foreign] }),
      listAttempts: () => ok({ attempts: [attempt] }),
      listCards: () => ok({ cards: [], total: 0 }),
    } as unknown as ViewProps['p']
    const { unmount } = render(<QuizTab p={p} projectId="math" resourceId={RESOURCE.id} node={current} passRatio={0.8} onPrime={vi.fn()} onReplace={vi.fn()} />)

    expect(await screen.findByText('未考')).toBeTruthy()
    expect(screen.queryByText('待订正 · 1 题')).toBeNull()
    expect(screen.queryByRole('button', { name: '开始订正' })).toBeNull()
    expect(screen.queryByText(/之前的考卷/)).toBeNull()
    expect(screen.getByText('出一套新题')).toBeTruthy()

    unmount()
    render(<Path p={p} projectId="math" resource={RESOURCE} roadmap={roadmap([current])} onOpen={vi.fn()} onLesson={vi.fn()} onQuiz={vi.fn()} onRetake={vi.fn()} />)
    expect(await screen.findByRole('button', { name: '开始学习' })).toBeTruthy()
    expect(screen.queryByText('学习中 · 1 题待订正')).toBeNull()
  })
})
