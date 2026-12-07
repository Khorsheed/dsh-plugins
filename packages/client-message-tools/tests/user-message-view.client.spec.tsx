// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import type { ReactNode } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { ChatConversationViewNode } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { ModelSelection } from '@deepseek-ai/dsh-api-remotes/client'
import type { ModelDirectoryState } from '@deepseek-ai/dsh-client-ui-model-selection/client'
import { UserMessageView } from '../src/client/UserMessageView.tsx'
import type { ChatSlice } from '../src/client/chat-hook.ts'
import type { UserMessageViewProps } from '../src/client/slots.ts'
import { zh } from '../src/client/locales.ts'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const t: UserMessageViewProps['t'] = makeTranslate(zh)

const COPY = { name: 'copy' }
const COPIED = { name: 'copied' }
const EDIT = { name: 'edit' }
const WITHDRAW = { name: '撤回' }

function chatNode(kind: string, seq: number, data: Record<string, unknown>): ChatConversationViewNode {
  return {
    key: `${kind}:${seq}`,
    kind,
    id: `${kind}:${seq}`,
    target: 'chat',
    anchorSeq: seq,
    location: { kind: 'unresolved' },
    visibility: 'visible',
    data,
  } as unknown as ChatConversationViewNode
}

/** A user-kind chat node; `kind`/`data` overrides cover the edited and restored rows. */
function userNode(
  content: readonly unknown[],
  over: { seq?: number; kind?: string; data?: Record<string, unknown> } = {},
): ChatConversationViewNode {
  const seq = over.seq ?? 5
  return chatNode(over.kind ?? 'user', seq, {
    seq, time: 1_700_000_000_000, content, source: { kind: 'user' }, ...over.data,
  })
}

/** One withdrawal divider node hiding [hiddenStartSeq, seq). */
function dividerNode(hiddenStartSeq: number, seq: number): ChatConversationViewNode {
  return chatNode('message-tools-withdrawn', seq, { seq, hiddenStartSeq })
}

function conversationWith(nodes: readonly ChatConversationViewNode[]): ChatSlice {
  return { nodes: { values: () => nodes } } as unknown as ChatSlice
}

/** Ready directory with the current route advertised, for the modelsAvailable seat. */
function directoryState(over: Partial<ModelDirectoryState> = {}): ModelDirectoryState {
  return {
    current: { provider: 'deepseek', model: 'deepseek-chat' },
    routable: true,
    groups: [{ id: 'deepseek', name: 'DeepSeek', models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }] }],
    failures: [],
    status: 'ready',
    error: null,
    ...over,
  }
}

/** Session-authorized loader stub; the gallery factory receives it verbatim. */
const loadImage = vi.fn(async () => 'blob:stub')

function props(over: {
  node?: ChatConversationViewNode
  snapshotNodes?: readonly ChatConversationViewNode[]
  renderFactorySlot?: (name: string, input: never) => ReactNode
  userTextAvailable?: boolean
  renderMessageImages?: (owner: { images: readonly { attachment?: { name?: string } }[]; align: 'start' | 'end' }) => ReactNode
  editMessage?: (seq: number, text: string) => Promise<void>
  withdrawMessage?: (seq: number) => Promise<void>
  backfillDraft?: (text: string) => void
  modelsAvailable?: boolean
  directory?: ModelDirectoryState
  loadModels?: () => void
  editModel?: ModelSelection | null
  loadEditModel?: (seq: number) => Promise<ModelSelection | null>
  selectModel?: (selection: ModelSelection) => Promise<boolean>
} = {}): UserMessageViewProps {
  const node = over.node ?? userNode([{ type: 'text', text: '你好' }])
  const chat = conversationWith(over.snapshotNodes ?? [node])
  const directory = over.directory ?? directoryState()
  return {
    node,
    loadImage,
    // The 0.2.1 factory seat; the null default mirrors the seat's
    // missing-factory result (a composition without ui-attachment).
    renderFactorySlot: over.renderFactorySlot ?? vi.fn(() => null),
    // The pre-0.2.1 owner prop stays absent unless a case exercises it.
    ...(over.renderMessageImages === undefined ? {} : { renderMessageImages: over.renderMessageImages }),
    t,
    useChat: (select: (snapshot: ChatSlice) => unknown) => select(chat),
    editMessage: over.editMessage ?? vi.fn(async () => {}),
    withdrawMessage: over.withdrawMessage ?? vi.fn(async () => {}),
    backfillDraft: over.backfillDraft ?? vi.fn(),
    foldScope: 'session-1',
    userTextAvailable: () => over.userTextAvailable ?? false,
    useModelDirectory: (select: (snapshot: ModelDirectoryState) => unknown) => select(directory),
    modelsAvailable: over.modelsAvailable ?? false,
    loadModels: over.loadModels ?? vi.fn(),
    loadEditModel: over.loadEditModel ?? vi.fn(async () => over.editModel === undefined ? directory.current : over.editModel),
    selectModel: over.selectModel ?? vi.fn(async () => true),
  } as unknown as UserMessageViewProps
}

/** Stub the async Clipboard API; jsdom omits it and writeClipboard falls back to a refused execCommand. */
function stubClipboard(writeText: () => Promise<void>): void {
  vi.stubGlobal('navigator', { clipboard: { writeText } })
}

describe('UserMessageView folding', () => {
  const long = `${'很长的一段需求。'.repeat(90)}\n\n末尾标记`

  it('the newest user message reads unfolded; an older long one folds with 展开全部', () => {
    const older = userNode([{ type: 'text', text: long }], { seq: 3 })
    const newer = userNode([{ type: 'text', text: '好的' }], { seq: 9 })
    render(<UserMessageView {...props({ node: older, snapshotNodes: [older, newer] })} />)
    expect(screen.getByRole('button', { name: zh['fold.expand'] }).getAttribute('aria-expanded')).toBe('false')
    cleanup()
    render(<UserMessageView {...props({ node: older, snapshotNodes: [older] })} />)
    expect(screen.getByRole('button', { name: zh['fold.collapse'] })).toBeTruthy()
    cleanup()
    // Short messages never fold.
    render(<UserMessageView {...props({ node: newer, snapshotNodes: [older, newer] })} />)
    expect(screen.queryByRole('button', { name: zh['fold.expand'] })).toBeNull()
  })

  it('remembers the human\'s choice per message; the fade expands too', () => {
    const older = userNode([{ type: 'text', text: long }], { seq: 4 })
    const newer = userNode([{ type: 'text', text: '好的' }], { seq: 9 })
    const { container } = render(<UserMessageView {...props({ node: older, snapshotNodes: [older, newer] })} />)
    fireEvent.click(container.querySelector('[aria-hidden][class*="fade"]')!)
    expect(screen.getByRole('button', { name: zh['fold.collapse'] })).toBeTruthy()
    cleanup()
    render(<UserMessageView {...props({ node: older, snapshotNodes: [older, newer] })} />)
    expect(screen.getByRole('button', { name: zh['fold.collapse'] })).toBeTruthy()
    globalThis.localStorage?.clear()
  })
})

describe('UserMessageView hidden spans', () => {
  it('renders nothing for a message inside a withdrawn span', () => {
    const node = userNode([{ type: 'text', text: '被撤回的' }], { seq: 5 })
    const { container } = render(<UserMessageView {...props({ node, snapshotNodes: [node, dividerNode(5, 10)] })} />)
    expect(container.textContent).toBe('')
  })

  it('renders messages outside the withdrawn span', () => {
    const node = userNode([{ type: 'text', text: '后来的' }], { seq: 20 })
    render(<UserMessageView {...props({ node, snapshotNodes: [node, dividerNode(5, 10)] })} />)
    expect(screen.getByText('后来的')).toBeTruthy()
  })
})

describe('UserMessageView bubble', () => {
  it('renders the message text', () => {
    render(<UserMessageView {...props()} />)
    expect(screen.getByText('你好')).toBeTruthy()
  })

  it('marks edit replacements with the edited badge', () => {
    const node = userNode([{ type: 'text', text: '改过的' }], {
      kind: 'message-tools-edited', data: { hiddenStartSeq: 4 },
    })
    render(<UserMessageView {...props({ node })} />)
    expect(screen.getByText('已编辑')).toBeTruthy()
    expect(screen.getByText('改过的')).toBeTruthy()
  })

  it('marks restore replays with the restored badge', () => {
    const node = userNode([{ type: 'text', text: '原文' }], {
      kind: 'message-tools-restored', data: { restoredFromSeq: 3, text: '原文' },
    })
    render(<UserMessageView {...props({ node })} />)
    expect(screen.getByText('已恢复')).toBeTruthy()
    expect(screen.getByText('原文')).toBeTruthy()
  })

  it('decorates /skill and @subagent tokens as chips and keeps the rest as text', () => {
    const node = userNode([{ type: 'text', text: '/plan 先规划，再让 @reviewer 检查' }])
    const { container, rerender } = render(<UserMessageView {...props({ node })} />)
    expect(container.querySelector('[data-ref-chip="skill"]')?.textContent).toBe('/plan')
    expect(container.querySelector('[data-ref-chip="subagent"]')?.textContent).toBe('@reviewer')
    expect(screen.getByText(/先规划/)).toBeTruthy()
    expect(screen.getByText(/检查/)).toBeTruthy()

    // A token at the very end leaves no trailing text part.
    rerender(<UserMessageView {...props({ node: userNode([{ type: 'text', text: '直接 @bot' }]) })} />)
    expect(container.querySelector('[data-ref-chip="subagent"]')?.textContent).toBe('@bot')
    expect(container.textContent).toContain('直接 ')
  })

  it('shows a session mention (the @ menu\'s session chip, sent as text) as a chip with its title', () => {
    const node = userNode([{ type: 'text', text: '@[游戏大师（游戏开发）](dsh-session:InNlc3Npb24i) 问问他在做什么， @reviewer 也看看' }])
    const { container } = render(<UserMessageView {...props({ node })} />)
    expect(container.querySelector('[data-ref-chip="session"]')?.textContent).toBe('@游戏大师（游戏开发）')
    expect(container.querySelector('[data-ref-chip="subagent"]')?.textContent).toBe('@reviewer')
    expect(container.textContent).not.toContain('dsh-session:')
    expect(container.textContent).toContain('问问他在做什么')
  })
})

describe('UserMessageView images and extra blocks', () => {
  const attachment = {
    attachmentId: 'a1', mediaType: 'image/png', bytes: 10, width: 200, height: 100, name: 'photo.png',
  }

  /** Stand-in for the official gallery: one <img> per owned image. */
  const galleryStub = (input: { images: readonly { attachment?: { name?: string } }[] }): ReactNode => (
    <>{input.images.map((image, index) => <img key={index} alt={image.attachment?.name ?? 'image'} />)}</>
  )

  it('renders image blocks through the conversation.images.content factory next to the bubble text', async () => {
    const renderFactorySlot = vi.fn((_name: string, input: { images: readonly { attachment?: { name?: string } }[] }) => galleryStub(input))
    const node = userNode([{ type: 'text', text: '看图' }, { type: 'image', attachment }])
    render(<UserMessageView {...props({ node, renderFactorySlot })} />)
    expect(screen.getByText('看图')).toBeTruthy()
    expect(renderFactorySlot).toHaveBeenCalledWith('conversation.images.content', { images: [{ attachment }], loadImage, align: 'end', compact: false })
    expect(await screen.findByRole('img', { name: 'photo.png' })).toBeTruthy()
  })

  it('prefers the pre-0.2.1 renderMessageImages owner prop when the host still passes it', async () => {
    const renderMessageImages = vi.fn(galleryStub)
    const renderFactorySlot = vi.fn(() => null)
    const node = userNode([{ type: 'image', attachment }])
    render(<UserMessageView {...props({ node, renderMessageImages, renderFactorySlot })} />)
    expect(renderMessageImages).toHaveBeenCalledWith({ images: [{ attachment }], align: 'end', compact: false })
    expect(renderFactorySlot).not.toHaveBeenCalled()
    expect(await screen.findByRole('img', { name: 'photo.png' })).toBeTruthy()
  })

  it('omits the bubble for an image-only message', async () => {
    const node = userNode([{ type: 'image', attachment }])
    render(<UserMessageView {...props({ node, renderFactorySlot: vi.fn((_n: string, input: { images: readonly { attachment?: { name?: string } }[] }) => galleryStub(input)) })} />)
    expect(await screen.findByRole('img')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /附加内容块/ })).toBeNull()
  })

  it('renders file blocks as file cards in attachment order, not JSON fallbacks', async () => {
    const file = { attachmentId: 'f1', name: 'notes.txt', bytes: 23 }
    const node = userNode([
      { type: 'file', attachment: file },
      { type: 'image', attachment },
      { type: 'text', text: '看图' },
    ])
    const renderFactorySlot = vi.fn((_name: string, input: { images: readonly { attachment?: { name?: string } }[] }) => galleryStub(input))
    const { container } = render(<UserMessageView {...props({ node, renderFactorySlot })} />)
    expect(screen.getByTitle('notes.txt')).toBeTruthy()
    expect(screen.getByText(/TXT/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /附加内容块/ })).toBeNull()
    expect(container.querySelector('[data-message-attachments]')?.firstElementChild?.getAttribute('title')).toBe('notes.txt')
    expect(renderFactorySlot).toHaveBeenCalledWith('conversation.images.content', {
      images: [{ attachment }], loadImage, align: 'end', compact: true,
    })
    expect(await screen.findByRole('img', { name: 'photo.png' })).toBeTruthy()
  })

  it('renders leftover blocks as collapsible JSON, capped with the truncation footer', () => {
    const node = userNode([
      { type: 'text' },
      { type: 'image' },
      { type: 'blob', data: 'x'.repeat(20_100) },
    ])
    render(<UserMessageView {...props({ node })} />)
    const toggles = screen.getAllByRole('button', { name: /附加内容块/ })
    expect(toggles).toHaveLength(3)
    fireEvent.click(toggles[2]!)
    expect(screen.getByText(/已截断/).textContent).toContain('已截断')
  })
})

describe('UserMessageView copy', () => {
  it('keeps the copy affordance when the host refuses the write (jsdom has no clipboard)', async () => {
    render(<UserMessageView {...props()} />)
    fireEvent.click(screen.getByRole('button', COPY))
    await act(async () => {})
    expect(screen.getByRole('button', COPY)).toBeTruthy()
  })

  it('swaps to a short-lived check after a successful write and ignores repeat clicks meanwhile', async () => {
    vi.useFakeTimers()
    const writeText = vi.fn(async () => {})
    stubClipboard(writeText)
    render(<UserMessageView {...props()} />)
    fireEvent.click(screen.getByRole('button', COPY))
    expect(writeText).toHaveBeenCalledWith('你好')
    await act(async () => {})
    expect(screen.getByRole('button', COPIED)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', COPIED))
    expect(writeText).toHaveBeenCalledTimes(1)
    act(() => { vi.advanceTimersByTime(1000) })
    expect(screen.getByRole('button', COPY)).toBeTruthy()
  })

  it('ignores a second click while a write is in flight and settles silently after unmount', async () => {
    let settle!: () => void
    const writeText = vi.fn(() => new Promise<void>((resolve) => { settle = resolve }))
    stubClipboard(writeText)
    const { unmount } = render(<UserMessageView {...props()} />)
    const copy = screen.getByRole('button', COPY)
    fireEvent.click(copy)
    fireEvent.click(copy)
    expect(writeText).toHaveBeenCalledTimes(1)
    unmount()
    settle()
    await act(async () => {})
  })

  it('clears the check-revert timer when the row unmounts while the check shows', async () => {
    vi.useFakeTimers()
    stubClipboard(vi.fn(async () => {}))
    const { unmount } = render(<UserMessageView {...props()} />)
    fireEvent.click(screen.getByRole('button', COPY))
    await act(async () => {})
    unmount()
    act(() => { vi.advanceTimersByTime(2000) })
  })
})

describe('UserMessageView edit', () => {
  it('gives the text field a distinct theme-aware surface and a neutral focus border', () => {
    const stylesheet = readFileSync('src/client/UserMessageView.module.css', 'utf8')
    const field = stylesheet.split('}').find(rule => rule.trim().startsWith('.editorInput {'))
    expect(field).toContain('background: color-mix(in srgb, var(--dsw-alias-bg-layer-1, #ffffff) 96%, var(--dsw-alias-label-primary, #1f2329) 4%)')
    expect(field).toContain('border: 0.5px solid var(--dsw-alias-border-l2')
    expect(stylesheet).toMatch(/\.editorInput:focus-visible\s*\{[^}]*--dsw-alias-border-l4/)
  })

  it('opens the editor backfilled with the original text and closes on cancel', () => {
    render(<UserMessageView {...props()} />)
    fireEvent.click(screen.getByRole('button', EDIT))
    const input = screen.getByRole('textbox', { name: '编辑消息' }) as HTMLTextAreaElement
    expect(input.value).toBe('你好')
    fireEvent.click(screen.getByRole('button', { name: 'cancel' }))
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.getByText('你好')).toBeTruthy()
  })

  it('saves through editMessage and closes on success', async () => {
    const editMessage = vi.fn(async () => {})
    render(<UserMessageView {...props({ editMessage })} />)
    fireEvent.click(screen.getByRole('button', EDIT))
    fireEvent.change(screen.getByRole('textbox', { name: '编辑消息' }), { target: { value: '改后' } })
    fireEvent.click(screen.getByRole('button', { name: '保存并重新发送' }))
    expect(editMessage).toHaveBeenCalledWith(5, '改后')
    await act(async () => {})
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('keeps the editor open with the failure hint when editMessage rejects', async () => {
    const editMessage = vi.fn(async () => { throw new Error('boom') })
    render(<UserMessageView {...props({ editMessage })} />)
    fireEvent.click(screen.getByRole('button', EDIT))
    fireEvent.change(screen.getByRole('textbox', { name: '编辑消息' }), { target: { value: '改后' } })
    fireEvent.click(screen.getByRole('button', { name: '保存并重新发送' }))
    expect((await screen.findByRole('status')).textContent).toBe('编辑失败，请重试')
    expect(screen.getByRole('textbox', { name: '编辑消息' })).toBeTruthy()
  })

  it('disables the editor controls while the save is in flight', async () => {
    let settle!: () => void
    const editMessage = vi.fn(() => new Promise<void>((resolve) => { settle = resolve }))
    render(<UserMessageView {...props({ editMessage })} />)
    fireEvent.click(screen.getByRole('button', EDIT))
    fireEvent.change(screen.getByRole('textbox', { name: '编辑消息' }), { target: { value: '忙' } })
    fireEvent.click(screen.getByRole('button', { name: '保存并重新发送' }))
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '保存并重新发送' }).disabled).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'cancel' }).disabled).toBe(true)
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: '编辑消息' }).disabled).toBe(true)
    await act(async () => { settle() })
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('keeps save disabled for an empty draft and never submits it', () => {
    const editMessage = vi.fn(async () => {})
    render(<UserMessageView {...props({ editMessage })} />)
    fireEvent.click(screen.getByRole('button', EDIT))
    fireEvent.change(screen.getByRole('textbox', { name: '编辑消息' }), { target: { value: '   ' } })
    const save = screen.getByRole('button', { name: '保存并重新发送' }) as HTMLButtonElement
    expect(save.disabled).toBe(true)
    fireEvent.click(save)
    expect(editMessage).not.toHaveBeenCalled()
  })

  it('renders the historical model, not the session default, without selecting it on open or cancel', async () => {
    const selectModel = vi.fn(async () => true)
    const directory = directoryState({
      groups: [
        { id: 'deepseek', name: 'DeepSeek', models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }] },
        { id: 'moonshot', name: 'Moonshot', models: [{ id: 'k3', name: 'K3 Pro' }] },
      ],
    })
    render(<UserMessageView {...props({ modelsAvailable: true, directory, editModel: { provider: 'moonshot', model: 'k3' }, selectModel })} />)
    fireEvent.click(screen.getByRole('button', EDIT))
    expect(await screen.findByRole('button', { name: '切换模型，当前 K3 Pro' })).toBeTruthy()
    expect(selectModel).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'cancel' }))
    expect(selectModel).not.toHaveBeenCalled()
  })

  it('selects the historical model before editing and skips the write when it is already current', async () => {
    const selectModel = vi.fn(async () => true)
    const editMessage = vi.fn(async () => {})
    render(<UserMessageView {...props({ modelsAvailable: true, editModel: { provider: 'moonshot', model: 'k3' }, selectModel, editMessage })} />)
    fireEvent.click(screen.getByRole('button', EDIT))
    await screen.findByRole('button', { name: '切换模型，当前 k3' })
    fireEvent.click(screen.getByRole('button', { name: '保存并重新发送' }))
    await act(async () => {})
    expect(selectModel).toHaveBeenCalledWith({ provider: 'moonshot', model: 'k3' })
    expect(editMessage).toHaveBeenCalledWith(5, '你好')
    expect(selectModel.mock.invocationCallOrder[0]!).toBeLessThan(editMessage.mock.invocationCallOrder[0]!)

    cleanup()
    const currentSelect = vi.fn(async () => true)
    const currentEdit = vi.fn(async () => {})
    render(<UserMessageView {...props({ modelsAvailable: true, selectModel: currentSelect, editMessage: currentEdit })} />)
    fireEvent.click(screen.getByRole('button', EDIT))
    await screen.findByRole('button', { name: '切换模型，当前 DeepSeek Chat' })
    fireEvent.click(screen.getByRole('button', { name: '保存并重新发送' }))
    await act(async () => {})
    expect(currentSelect).not.toHaveBeenCalled()
    expect(currentEdit).toHaveBeenCalledWith(5, '你好')
  })

  it('saves a model chosen in the editor instead of the historical default', async () => {
    const selectModel = vi.fn(async () => true)
    const editMessage = vi.fn(async () => {})
    const directory = directoryState({
      groups: [
        { id: 'deepseek', name: 'DeepSeek', models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }] },
        { id: 'moonshot', name: 'Moonshot', models: [{ id: 'k3', name: 'K3 Pro' }] },
      ],
    })
    render(<UserMessageView {...props({ modelsAvailable: true, directory, selectModel, editMessage })} />)
    fireEvent.click(screen.getByRole('button', EDIT))
    fireEvent.click(await screen.findByRole('button', { name: '切换模型，当前 DeepSeek Chat' }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'K3 Pro' }))
    expect(selectModel).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '保存并重新发送' }))
    await act(async () => {})
    expect(selectModel).toHaveBeenCalledWith({ provider: 'moonshot', model: 'k3' })
    expect(editMessage).toHaveBeenCalledWith(5, '你好')
  })

  it('does not edit when the model selection is rejected', async () => {
    const selectModel = vi.fn(async () => false)
    const editMessage = vi.fn(async () => {})
    render(<UserMessageView {...props({ modelsAvailable: true, editModel: { provider: 'moonshot', model: 'k3' }, selectModel, editMessage })} />)
    fireEvent.click(screen.getByRole('button', EDIT))
    await screen.findByRole('button', { name: '切换模型，当前 k3' })
    fireEvent.click(screen.getByRole('button', { name: '保存并重新发送' }))
    expect((await screen.findByRole('status')).textContent).toBe('编辑失败，请重试')
    expect(editMessage).not.toHaveBeenCalled()
  })

  it('omits the chip and saves without a native selection when no request evidence exists', async () => {
    const selectModel = vi.fn(async () => true)
    const editMessage = vi.fn(async () => {})
    render(<UserMessageView {...props({ modelsAvailable: true, editModel: null, selectModel, editMessage })} />)
    fireEvent.click(screen.getByRole('button', EDIT))
    await act(async () => {})
    expect(screen.queryByRole('button', { name: /切换模型/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '保存并重新发送' }))
    await act(async () => {})
    expect(selectModel).not.toHaveBeenCalled()
    expect(editMessage).toHaveBeenCalledWith(5, '你好')
  })

  it('disables save until historical model resolution settles', async () => {
    let resolveModel!: (selection: ModelSelection) => void
    const loadEditModel = vi.fn(() => new Promise<ModelSelection>((resolve) => { resolveModel = resolve }))
    render(<UserMessageView {...props({ modelsAvailable: true, loadEditModel })} />)
    fireEvent.click(screen.getByRole('button', EDIT))
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '保存并重新发送' }).disabled).toBe(true)
    await act(async () => { resolveModel({ provider: 'deepseek', model: 'deepseek-chat' }) })
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '保存并重新发送' }).disabled).toBe(false)
  })

  it('omits the model chip when the session has no model directory', () => {
    render(<UserMessageView {...props()} />)
    fireEvent.click(screen.getByRole('button', EDIT))
    expect(screen.queryByRole('button', { name: /切换模型/ })).toBeNull()
  })
})

describe('UserMessageView withdraw', () => {
  it('gates confirmation behind the acknowledgement, then withdraws and backfills the original text', async () => {
    const withdrawMessage = vi.fn(async () => {})
    const backfillDraft = vi.fn()
    render(<UserMessageView {...props({ withdrawMessage, backfillDraft })} />)
    fireEvent.click(screen.getByRole('button', WITHDRAW))
    expect(screen.getByRole('dialog', { name: '撤回这条消息？' })).toBeTruthy()
    const confirm = screen.getByRole('button', { name: '确认撤回' }) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    fireEvent.click(screen.getByRole('checkbox', { name: '我已了解撤回的影响' }))
    expect(confirm.disabled).toBe(false)
    fireEvent.click(confirm)
    expect(withdrawMessage).toHaveBeenCalledWith(5)
    await act(async () => {})
    expect(backfillDraft).toHaveBeenCalledWith('你好')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('shows the failure hint and backfills nothing when withdrawMessage rejects', async () => {
    const withdrawMessage = vi.fn(async () => { throw new Error('boom') })
    const backfillDraft = vi.fn()
    render(<UserMessageView {...props({ withdrawMessage, backfillDraft })} />)
    fireEvent.click(screen.getByRole('button', WITHDRAW))
    fireEvent.click(screen.getByRole('checkbox', { name: '我已了解撤回的影响' }))
    fireEvent.click(screen.getByRole('button', { name: '确认撤回' }))
    expect((await screen.findByRole('status')).textContent).toBe('撤回失败，请重试')
    expect(backfillDraft).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('closes the confirmation without withdrawing on cancel', () => {
    const withdrawMessage = vi.fn(async () => {})
    render(<UserMessageView {...props({ withdrawMessage })} />)
    fireEvent.click(screen.getByRole('button', WITHDRAW))
    fireEvent.click(screen.getByRole('button', { name: 'cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(withdrawMessage).not.toHaveBeenCalled()
  })
})

describe('UserMessageView text (the official user-text pipeline)', () => {
  it('renders the bubble text through conversation.user.text with the node\'s facts', () => {
    const text = '> 引用的一句\n> —— 引用\n 我的问题'
    const node = userNode([{ type: 'text', text }], { data: { referenceLabels: ['会话甲'], skillNames: ['plan'] } })
    const renderFactorySlot = vi.fn((name: string) => name === 'conversation.user.text' ? <span data-testid="user-text" /> : null)
    render(<UserMessageView {...props({ node, renderFactorySlot, userTextAvailable: true })} />)
    expect(screen.getByTestId('user-text')).toBeTruthy()
    expect(renderFactorySlot).toHaveBeenCalledWith('conversation.user.text', {
      text,
      facts: { sessionLabels: ['会话甲'], skillNames: ['plan'] },
      interactive: true,
    })
  })

  it('preserves source newlines around the official user-text pipeline', () => {
    const text = '【房间变动】\n- dsh 改名\n\n**一、这段现在的问题**'
    const node = userNode([{ type: 'text', text }])
    const renderFactorySlot = vi.fn((name: string) => name === 'conversation.user.text' ? <span data-testid="user-text">{text}</span> : null)
    render(<UserMessageView {...props({ node, renderFactorySlot, userTextAvailable: true })} />)
    const rendered = screen.getByTestId('user-text')
    expect(rendered.textContent).toBe(text)
    expect(rendered.parentElement?.className).toContain('bubble')
    const stylesheet = readFileSync('src/client/UserMessageView.module.css', 'utf8')
    expect(stylesheet).toMatch(/\.bubble\s*\{[^}]*\bwhite-space:\s*pre-wrap;/)
  })

  it('wraps long official-pipeline runs at the bubble boundary', () => {
    const text = 'Expected artifacts: ["game/elements/zhaoyao.json","game/design/quests/paths.json","game/tests/zhaoyao-rules.test.mjs"].'
    const node = userNode([{ type: 'text', text }])
    const renderFactorySlot = vi.fn((name: string) => name === 'conversation.user.text' ? <span data-testid="user-text">{text}</span> : null)
    render(<UserMessageView {...props({ node, renderFactorySlot, userTextAvailable: true })} />)
    expect(screen.getByTestId('user-text').parentElement?.className).toContain('bubble')
    const stylesheet = readFileSync('src/client/UserMessageView.module.css', 'utf8')
    expect(stylesheet).toMatch(/\.bubble\s*\{[^}]*\bword-break:\s*break-word;/)
  })

  it('keeps the local token projection on a host without the factory', () => {
    const node = userNode([{ type: 'text', text: '用 /plan 拆一下' }])
    const renderFactorySlot = vi.fn(() => null)
    render(<UserMessageView {...props({ node, renderFactorySlot, userTextAvailable: false })} />)
    expect(screen.getByText('/plan')).toBeTruthy()
    expect(renderFactorySlot).not.toHaveBeenCalledWith('conversation.user.text', expect.anything())
  })
})
