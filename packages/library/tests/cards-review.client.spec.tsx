// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import { zh } from '../src/client/locales.ts'
import type { ViewProps } from '../src/client/ui.tsx'
import { CardsView } from '../src/client/views/cards.tsx'
import { PracticeSetupView } from '../src/client/views/practice.tsx'
import { ReviewView } from '../src/client/views/quiz.tsx'
import type { LibraryCard } from '../src/types.ts'

const t = ((key: keyof typeof zh, params?: Record<string, string>): string =>
  zh[key].replace(/\{(\w+)\}/g, (match, name: string) => params?.[name] ?? match)) as TranslateNS<'library'>

const ok = <T,>(value: T) => Promise.resolve({ ok: true, value })
const out = <T,>(value: T) => Promise.resolve({ ok: true, value: { ok: true, ...value } })

const card: LibraryCard = {
  id: 'c1', kind: 'concept', term: '链式法则的核心是什么？', gloss: '外函数导数乘内函数导数', aliases: [],
  contexts: [], sources: [{ type: 'chat', at: '2026-01-01T00:00:00.000Z' }, { type: 'chat', at: '2026-01-02T00:00:00.000Z' }],
  weakness: 2, favorite: true,
  mastery: { box: 1, dueAt: '2026-01-01T00:00:00.000Z', streak: 2, reviews: 3, recalled: 2 },
  status: 'active', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
}

function face(listCards = vi.fn(() => ok({ cards: [card], total: 1 }))) {
  const actions = { push: vi.fn(), replace: vi.fn(), pop: vi.fn(), refresh: vi.fn() }
  const p = {
    t, actions,
    useStore: (selector: (state: { rev: number }) => unknown) => selector({ rev: 0 }),
    getProject: () => out({ project: { name: '微积分' }, resources: [] }),
    listCards,
  } as unknown as ViewProps['p']
  return { p, actions, listCards }
}

afterEach(() => { cleanup() })

describe('card catalog and flashcard practice', () => {
  it('uses learner-state filters and opens practice with the current filter', async () => {
    const { p, actions, listCards } = face()
    render(<CardsView p={p} projectId="math" filter="favorite" />)

    expect(await screen.findByText('答对 2/3 次')).toBeTruthy()
    expect(screen.getByText('问过 2 次')).toBeTruthy()
    expect(screen.getByRole('button', { name: '取消收藏' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '已到期' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '薄弱' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '已掌握' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '我问过的' })).toBeNull()
    expect(listCards).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'math', favorite: true, includeMastered: true, sort: 'recent' }))

    fireEvent.click(screen.getByRole('button', { name: '批量练习' }))
    expect(actions.push).toHaveBeenCalledWith({ view: 'practice', projectId: 'math', filter: 'favorite' })
  })

  it('configures an active-only round with bookmarks first', async () => {
    const { p, actions, listCards } = face()
    render(<PracticeSetupView p={p} projectId="math" filter="all" />)

    fireEvent.click(await screen.findByRole('button', { name: '收藏优先' }))
    await waitFor(() => { expect(listCards).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'math', status: 'active', sort: 'favorite', limit: 20 })) })
    fireEvent.click(screen.getByRole('button', { name: '开始翻卡 1 张' }))
    expect(actions.push).toHaveBeenCalledWith({
      view: 'review', projectId: 'math',
      practice: expect.objectContaining({ status: 'active', sort: 'favorite', limit: 20 }),
    })
  })

  it('offers no round for the mastered filter and hides range choices in a station', async () => {
    const { p, listCards } = face()
    const first = render(<PracticeSetupView p={p} projectId="math" filter="mastered" />)
    expect(await screen.findByText('当前范围没有可练卡片，请调整范围或恢复复习')).toBeTruthy()
    expect(screen.getByRole('button', { name: '开始翻卡 0 张' })).toHaveProperty('disabled', true)
    expect(listCards).not.toHaveBeenCalled()
    first.unmount()

    render(<PracticeSetupView p={p} projectId="math" filter="all" station={{ resourceId: 'calculus', nodeId: 'implicit' }} />)
    expect(await screen.findByText('本章未掌握卡片 · 已掌握不参与')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '跟随列表筛选' })).toBeNull()
  })

  it('practices without moving the schedule', async () => {
    const { p } = face()
    const dueCards = vi.fn()
    const reviewCard = vi.fn()
    const reviewProps = { ...p, dueCards, reviewCard } as unknown as ViewProps['p']
    render(<ReviewView p={reviewProps} projectId="math" practice={{ sort: 'favorite', limit: 20 }} />)

    fireEvent.click(await screen.findByRole('button', { name: '翻面' }))
    fireEvent.click(screen.getByRole('button', { name: /记得/ }))
    expect(await screen.findByText('练习完成')).toBeTruthy()
    expect(reviewCard).not.toHaveBeenCalled()
    expect(dueCards).not.toHaveBeenCalled()
  })

  it('keeps scheduled review on the same flip flow and records the rating', async () => {
    const { p } = face()
    const reviewCard = vi.fn(() => out({ card }))
    const reviewProps = {
      ...p,
      dueCards: () => ok({ cards: [{ ...card, projectId: 'math' }] }),
      reviewCard,
    } as unknown as ViewProps['p']
    render(<ReviewView p={reviewProps} projectId="math" />)

    fireEvent.click(await screen.findByRole('button', { name: '翻面' }))
    fireEvent.click(screen.getByRole('button', { name: /记得/ }))
    await waitFor(() => { expect(reviewCard).toHaveBeenCalledWith('math', 'c1', 'recalled') })
    expect(await screen.findByText('复习完成')).toBeTruthy()
  })

  it('primes the coach with hints before the flip and both sides after it', async () => {
    const { p } = face()
    const primeConversation = vi.fn((text: string) => true)
    const bindTarget = vi.fn()
    const reviewCard = vi.fn()
    const reviewProps = {
      ...p,
      primeConversation,
      bindTarget,
      reviewCard,
      dueCards: () => ok({ cards: [{ ...card, projectId: 'math' }] }),
    } as unknown as ViewProps['p']
    render(<ReviewView p={reviewProps} projectId="math" station={{ resourceId: 'calculus', nodeId: 'implicit' }} />)

    fireEvent.click(await screen.findByRole('button', { name: '问教练' }))
    expect(bindTarget).toHaveBeenCalledWith({ projectId: 'math', resourceId: 'calculus' })
    const before = primeConversation.mock.calls[0]![0]
    expect(before).toContain(card.term)
    expect(before).toContain('先不要直接给出答案')
    expect(before).not.toContain(card.gloss)
    expect(await screen.findByText('已经把请求填进会话输入框，发送后教练会处理')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '翻面' }))
    fireEvent.click(screen.getByRole('button', { name: '问教练' }))
    const after = primeConversation.mock.calls[1]![0]
    expect(after).toContain(card.term)
    expect(after).toContain(card.gloss)
    expect(primeConversation).toHaveBeenCalledTimes(2)
    expect(reviewCard).not.toHaveBeenCalled()
    expect(screen.getByText('复习 1/1')).toBeTruthy()
  })

  it('keeps the current card when no conversation is available', async () => {
    const { p } = face()
    const primeConversation = vi.fn(() => false)
    const reviewProps = {
      ...p,
      primeConversation,
      bindTarget: vi.fn(),
      dueCards: () => ok({ cards: [{ ...card, projectId: 'math' }] }),
    } as unknown as ViewProps['p']
    render(<ReviewView p={reviewProps} projectId="math" />)

    fireEvent.click(await screen.findByRole('button', { name: '问教练' }))
    expect(await screen.findByText('这个会话没有输入框，请在学习模式会话里打开图书馆')).toBeTruthy()
    expect(screen.getByText('复习 1/1')).toBeTruthy()
    expect(screen.getByRole('button', { name: '翻面' })).toBeTruthy()
  })

  it('marks a card mastered during practice without recording a rating', async () => {
    const { p } = face()
    const editCard = vi.fn(() => out({ card: { ...card, status: 'mastered' } }))
    const reviewCard = vi.fn()
    const dueCards = vi.fn()
    const reviewProps = { ...p, editCard, reviewCard, dueCards } as unknown as ViewProps['p']
    render(<ReviewView p={reviewProps} projectId="math" practice={{ sort: 'favorite', limit: 20 }} />)

    fireEvent.click(await screen.findByRole('button', { name: '翻面' }))
    fireEvent.click(screen.getByRole('button', { name: '已掌握，不再复习' }))
    await waitFor(() => { expect(editCard).toHaveBeenCalledWith('math', 'c1', { status: 'mastered' }) })
    expect(await screen.findByText('练习完成')).toBeTruthy()
    expect(screen.getByText('标记已掌握（1 张）')).toBeTruthy()
    expect(screen.getByText('0/0')).toBeTruthy()
    expect(screen.getByText('答对 · 最长连对 0')).toBeTruthy()
    expect(screen.queryByText('升了一格（1 张）')).toBeNull()
    expect(reviewCard).not.toHaveBeenCalled()
    expect(dueCards).not.toHaveBeenCalled()
  })

  it('marks a due card mastered without moving its review schedule', async () => {
    const { p } = face()
    const editCard = vi.fn(() => out({ card: { ...card, status: 'mastered' } }))
    const reviewCard = vi.fn(() => out({ card }))
    const reviewProps = {
      ...p,
      editCard,
      reviewCard,
      dueCards: () => ok({ cards: [{ ...card, projectId: 'math' }] }),
    } as unknown as ViewProps['p']
    render(<ReviewView p={reviewProps} projectId="math" />)

    fireEvent.click(await screen.findByRole('button', { name: '翻面' }))
    fireEvent.click(screen.getByRole('button', { name: '已掌握，不再复习' }))
    await waitFor(() => { expect(editCard).toHaveBeenCalledWith('math', 'c1', { status: 'mastered' }) })
    expect(await screen.findByText('复习完成')).toBeTruthy()
    expect(screen.getByText('标记已掌握（1 张）')).toBeTruthy()
    expect(screen.queryByText('升了一格（1 张）')).toBeNull()
    expect(reviewCard).not.toHaveBeenCalled()
  })
})
