// @vitest-environment jsdom
import { Context } from '@deepseek-ai/cordis'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QuoteChatActions, registerQuoteChatInteraction, type QuoteChatActionsProps } from '../src/client/chat-interaction.tsx'
import { zh } from '../src/client/locales.ts'

const SLOT = 'conversation.chat.text-interaction'
const ACTIONS = 'conversation.chat.selection-actions'
const OfficialQuoteAction = () => '引用文本'

async function compose(order: 'official-first' | 'community-first') {
  const root = new Context()
  const slots = new SlotRegistry(root)
  root.effect(() => root.slots.register({
    name: 'root',
    children: { [SLOT]: { kind: 'keyed', scope: 'session' } },
  }, (() => null) as never), 'test Chat frame')
  const official = () => root.plugin({
    name: 'official-quote',
    apply(ctx) {
      ctx.effect(() => ctx.slots.inject(SLOT, () => ctx.slots.register({
        name: SLOT, key: 'quote', children: { [ACTIONS]: { kind: 'list', scope: 'session' } },
      }, OfficialQuoteAction)), 'official quote')
    },
  })
  const community = () => root.plugin({ name: 'community-quote', apply: registerQuoteChatInteraction })
  if (order === 'official-first') await official()
  const communityFiber = await community()
  if (order === 'community-first') await official()
  return { root, slots, communityFiber }
}

afterEach(cleanup)

describe('the community Chat quotation actions', () => {
  for (const order of ['official-first', 'community-first'] as const) {
    it(`extends the official action with ${order}, then removes only those extensions on unload`, async () => {
      const { root, slots, communityFiber } = await compose(order)
      try {
        expect(slots.entriesOfSlot(SLOT)).toHaveLength(1)
        expect(slots.entriesOfSlot(SLOT)[0]).toMatchObject({ component: OfficialQuoteAction, options: { key: 'quote' } })
        expect(slots.entriesOfSlot(ACTIONS)).toHaveLength(1)
        expect(slots.entriesOfSlot(ACTIONS)[0]).toMatchObject({ component: QuoteChatActions })
        await communityFiber.dispose()
        expect(slots.entriesOfSlot(SLOT)[0]).toMatchObject({ component: OfficialQuoteAction })
        expect(slots.entriesOfSlot(ACTIONS)).toEqual([])
      } finally {
        await root.fiber.dispose()
      }
    })
  }

  it('stays absent when an older host has no Chat selection action seat', async () => {
    const root = new Context()
    const slots = new SlotRegistry(root)
    try {
      await root.plugin({ name: 'community-quote', apply: registerQuoteChatInteraction })
      expect(slots.entriesOfSlot(ACTIONS)).toEqual([])
    } finally {
      await root.fiber.dispose()
    }
  })

  it('adds side-chat and copy actions using only text supplied by the official interaction', async () => {
    const addSideChatRef = vi.fn(async () => true)
    const openSideChat = vi.fn()
    const copyText = vi.fn(async () => true)
    const dismiss = vi.fn()
    const clearSelection = vi.fn()
    const props = {
      useSession: (selector: (session: { sessionId: string }) => unknown) => selector({ sessionId: 's-1' }),
      useSessions: (selector: (sessions: { byId: Record<string, { displayTitle: string }> }) => unknown) => selector({ byId: { 's-1': { displayTitle: '主会话' } } }),
      readText: () => '选中文本', clearSelection, dismiss,
      sideChatAvailable: () => true, addSideChatRef, openSideChat, copyText,
      t: (key: keyof typeof zh) => zh[key],
    } as QuoteChatActionsProps
    render(<QuoteChatActions {...props} />)
    expect(screen.getByRole('button', { name: zh['menu.quoteToSideChat'] })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: zh['menu.quoteToSideChat'] }))
    await waitFor(() => expect(openSideChat).toHaveBeenCalledWith('s-1'))
    expect(addSideChatRef).toHaveBeenCalledWith('s-1', { label: '主会话', text: '选中文本' }, '主会话')
    fireEvent.click(screen.getByRole('button', { name: zh['menu.copy'] }))
    expect(copyText).toHaveBeenCalledWith('选中文本')
    expect(clearSelection).toHaveBeenCalledTimes(2)
    expect(dismiss).toHaveBeenCalledTimes(2)
  })

  it('does not invent a side-chat target after the official selection is invalidated', () => {
    const addSideChatRef = vi.fn(async () => true)
    const dismiss = vi.fn()
    const props = {
      useSession: (selector: (session: { sessionId: string }) => unknown) => selector({ sessionId: 's-1' }),
      useSessions: (selector: (sessions: { byId: Record<string, never> }) => unknown) => selector({ byId: {} }),
      readText: () => null, clearSelection: vi.fn(), dismiss,
      sideChatAvailable: () => true, addSideChatRef, openSideChat: vi.fn(), copyText: vi.fn(),
      t: (key: keyof typeof zh) => zh[key],
    } as QuoteChatActionsProps
    render(<QuoteChatActions {...props} />)
    fireEvent.click(screen.getByRole('button', { name: zh['menu.quoteToSideChat'] }))
    expect(addSideChatRef).not.toHaveBeenCalled()
    expect(dismiss).toHaveBeenCalledOnce()
  })
})
