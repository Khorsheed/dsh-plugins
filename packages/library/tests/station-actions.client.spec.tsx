// @vitest-environment jsdom
import { useSyncExternalStore } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import { zh } from '../src/client/locales.ts'
import { createLibraryStore } from '../src/client/store.ts'
import type { ViewProps } from '../src/client/ui.tsx'
import { Path } from '../src/client/views/path.tsx'
import { LessonCard } from '../src/client/views/lesson.tsx'
import type { LibraryResource, LibraryRoadmap, RoadmapNode } from '../src/types.ts'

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
})
