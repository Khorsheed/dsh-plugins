// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import { zh } from '../src/client/locales.ts'
import { LessonView, lessonSections } from '../src/client/views/lesson.tsx'
import type { ViewProps } from '../src/client/ui.tsx'
import type { LibraryResource, RoadmapNode } from '../src/types.ts'

const t = ((key: keyof typeof zh, params?: Record<string, string>): string =>
  zh[key].replace(/\{(\w+)\}/g, (match, name: string) => params?.[name] ?? match)) as TranslateNS<'library'>

const ok = <T,>(value: T) => Promise.resolve({ ok: true, value })
const done = <T extends object>(value: T) => ok({ ok: true, ...value })

const RESOURCE: LibraryResource = { id: 'book', title: '认知神经科学', kind: 'book', createdAt: '2026-01-01T00:00:00.000Z' }
const TEXT = [
  '核心问题：我们怎样认出同一个物体？', '',
  '## 第一考点', '第一节正文。', '### 节内小标题', '小标题正文。', '',
  '## 第二考点', '第二节正文。', '',
  '## 小结', '合上页面，回答核心问题。',
].join('\n')
const NODE: RoadmapNode = {
  id: 'station', title: '物体识别', gate: 'quiz', state: 'current', goals: [], dependsOn: [], covers: [],
  points: [{ id: 'p1', title: '第一考点' }, { id: 'p2', title: '第二考点' }],
  notes: { text: TEXT, updatedAt: '2026-01-01T00:00:00.000Z', revisions: 1 },
}

function mount(): { unmount: () => void } {
  const p = {
    t,
    actions: { pop: vi.fn(), replace: vi.fn() },
    getProject: () => done({ project: { name: '神经科学' }, resources: [RESOURCE] }),
    getRoadmap: () => ok({ roadmap: { primaryResourceId: RESOURCE.id, status: 'adopted', generatedAt: '2026-01-01T00:00:00.000Z', nodes: [NODE] } }),
    listAssessments: () => ok({ assessments: [] }),
    listAttempts: () => ok({ attempts: [] }),
    useStore: (selector: (state: { rev: number }) => unknown) => selector({ rev: 0 }),
    bindTarget: vi.fn(),
  } as unknown as ViewProps['p']
  const view = render(<LessonView p={p} projectId="project" resourceId={RESOURCE.id} nodeId={NODE.id} />)
  return { unmount: view.unmount }
}

beforeEach(() => {
  localStorage.clear()
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(() => { cleanup() })

describe('lesson contents', () => {
  it('opens a compact section menu and jumps without a permanent tree', async () => {
    mount()
    expect(await screen.findByRole('heading', { name: '第一考点', level: 2 })).toBeTruthy()
    expect(screen.getByRole('heading', { name: '节内小标题', level: 3 })).toBeTruthy()
    const trigger = screen.getByRole('button', { name: '讲义目录' })
    expect(trigger.textContent).toContain('1/4 · 这一课学什么')
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('menuitem', { name: '第二考点' })).toBeNull()

    fireEvent.click(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(await screen.findByRole('menuitem', { name: '第二考点' }))
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledOnce()
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(trigger.textContent).toContain('3/4 · 第二考点')
    expect(screen.queryByRole('menuitem', { name: '第二考点' })).toBeNull()
  })

  it('keeps deeper headings in their point section', () => {
    expect(lessonSections(TEXT).map(section => section.title)).toEqual([undefined, '第一考点', '第二考点', '小结'])
    expect(lessonSections(TEXT)[1]?.body).toContain('### 节内小标题')
  })
})
