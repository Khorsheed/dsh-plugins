// @vitest-environment jsdom
import { Context } from '@deepseek-ai/cordis'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QuoteChatActions, registerQuoteChatInteraction, type QuoteChatActionsProps } from '../src/client/chat-interaction.tsx'
import { zh } from '../src/client/locales.ts'

const SLOT = 'conversation.chat.text-interaction'
const ACTIONS = 'conversation.chat.selection-actions'
const OfficialQuoteAction = () => '引用文本'
const OfficialSidechatAction = () => '侧边对话'

async function compose(order: 'official-first' | 'community-first') {
  const root = new Context()
  const slots = new SlotRegistry(root)
  root.effect(() => root.slots.register({
    name: 'root',
    children: { [SLOT]: { kind: 'keyed', scope: 'session' } },
  }, (() => null) as never), 'test Chat frame')
  const official = () => root.plugin({
    name: 'official-quote-and-sidechat',
    apply(ctx) {
      ctx.effect(() => ctx.slots.inject(SLOT, () => ctx.slots.register({
        name: SLOT, key: 'quote', children: { [ACTIONS]: { kind: 'list', scope: 'session' } },
      }, OfficialQuoteAction)), 'official quote')
      ctx.effect(() => ctx.slots.inject(ACTIONS, () => ctx.slots.register({
        name: ACTIONS, id: 'sidechat.selection', order: 100,
      }, OfficialSidechatAction)), 'official sidechat')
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
    it(`coexists with official Quote and Side conversation with ${order}, then removes only Copy on unload`, async () => {
      const { root, slots, communityFiber } = await compose(order)
      try {
        expect(slots.entriesOfSlot(SLOT)).toHaveLength(1)
        expect(slots.entriesOfSlot(SLOT)[0]).toMatchObject({ component: OfficialQuoteAction, options: { key: 'quote' } })
        expect(slots.entriesOfSlot(ACTIONS)).toHaveLength(2)
        expect(slots.entriesOfSlot(ACTIONS).map(entry => entry.component)).toEqual([
          QuoteChatActions, OfficialSidechatAction,
        ])
        await communityFiber.dispose()
        expect(slots.entriesOfSlot(SLOT)[0]).toMatchObject({ component: OfficialQuoteAction })
        expect(slots.entriesOfSlot(ACTIONS)).toHaveLength(1)
        expect(slots.entriesOfSlot(ACTIONS)[0]).toMatchObject({ component: OfficialSidechatAction })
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

  it('adds Copy using only text supplied by the official interaction', () => {
    const copyText = vi.fn(async () => true)
    const dismiss = vi.fn()
    const clearSelection = vi.fn()
    const props = {
      readText: () => '选中文本', clearSelection, dismiss, copyText,
      t: (key: keyof typeof zh) => zh[key],
    } as QuoteChatActionsProps
    render(<QuoteChatActions {...props} />)
    expect(screen.getAllByRole('button')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: zh['menu.copy'] }))
    expect(copyText).toHaveBeenCalledWith('选中文本')
    expect(clearSelection).toHaveBeenCalledOnce()
    expect(dismiss).toHaveBeenCalledOnce()
  })

  it('does not copy after the official selection is invalidated', () => {
    const copyText = vi.fn(async () => true)
    const dismiss = vi.fn()
    const clearSelection = vi.fn()
    const props = {
      readText: () => null, clearSelection, dismiss, copyText,
      t: (key: keyof typeof zh) => zh[key],
    } as QuoteChatActionsProps
    render(<QuoteChatActions {...props} />)
    fireEvent.click(screen.getByRole('button', { name: zh['menu.copy'] }))
    expect(copyText).not.toHaveBeenCalled()
    expect(clearSelection).not.toHaveBeenCalled()
    expect(dismiss).toHaveBeenCalledOnce()
  })
})
