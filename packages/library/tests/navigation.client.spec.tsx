// @vitest-environment jsdom
import { useSyncExternalStore } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import { LibraryPane } from '../src/client/LibraryPane.tsx'
import type { LibraryPaneProps } from '../src/client/contract.ts'
import { zh } from '../src/client/locales.ts'
import { createLibraryStore } from '../src/client/store.ts'

vi.mock('@khorsheed/dsh-client-ui-panel-kit/src/client/index.ts', () => ({
  PanelRoot: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))
vi.mock('../src/client/views/home.tsx', () => ({
  TodayView: () => <div>图书馆主页</div>,
  NewProjectView: () => null,
  ProjectView: () => null,
}))
vi.mock('../src/client/views/quiz.tsx', () => ({
  QuizView: ({ quizId }: { quizId: string }) => <div>试卷 {quizId}</div>,
  ResultView: () => null,
  ReviewView: () => null,
}))

const t = ((key: keyof typeof zh, params?: Record<string, string>): string =>
  zh[key].replace(/\{(\w+)\}/g, (match, name: string) => params?.[name] ?? match)) as TranslateNS<'library'>

function mount(scope: string, navigation?: { params: unknown; revision: number }) {
  const instance = createLibraryStore().create(scope)
  const props = {
    sessionId: scope,
    t,
    useStore: (selector: (state: ReturnType<typeof instance.getSnapshot>) => unknown) => useSyncExternalStore(
      instance.subscribe,
      () => selector(instance.getSnapshot()),
    ),
    actions: instance.actions,
    useTabInfo: () => ({ tab: { navigation: navigation ?? { params: undefined, revision: 0 } } }),
    recentRecords: () => Promise.resolve({ ok: true, value: { records: [] } }),
    recentChanges: () => Promise.resolve({ ok: true, value: { changes: [] } }),
  } as unknown as LibraryPaneProps
  const view = render(<LibraryPane {...props} />)
  return { ...view, actions: instance.actions }
}

beforeEach(() => { localStorage.clear() })
afterEach(() => { cleanup() })

describe('library navigation restoration', () => {
  it('restores the current page after the tab body remounts', () => {
    const first = mount('restore-route')
    act(() => { first.actions.push({ view: 'quiz', projectId: 'p1', quizId: 'q-current' }) })
    expect(screen.getByText('试卷 q-current')).toBeTruthy()
    first.unmount()

    mount('restore-route')
    expect(screen.queryByText('图书馆主页')).toBeNull()
    expect(screen.getByText('试卷 q-current')).toBeTruthy()
  })

  it('does not let an old navigation revision overwrite a newer in-pane page', () => {
    const navigation = { params: { view: 'quiz', projectId: 'p1', quizId: 'q-from-card' }, revision: 1 }
    const first = mount('restore-after-navigation', navigation)
    expect(screen.getByText('试卷 q-from-card')).toBeTruthy()
    act(() => { first.actions.push({ view: 'quiz', projectId: 'p1', quizId: 'q-current' }) })
    first.unmount()

    mount('restore-after-navigation', navigation)
    expect(screen.getByText('试卷 q-current')).toBeTruthy()
  })
})
