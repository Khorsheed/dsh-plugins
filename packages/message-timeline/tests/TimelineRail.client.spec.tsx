// @vitest-environment jsdom
/**
 * The header-utilities entry: the flat timeline panel (rows, reading-position
 * highlight, hover/focus brightening hooks, keyboard and click jumps,
 * scroll-top paging), and the conditions that keep the panel hidden.
 */
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { bindSnapshotSelector } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {
  ChatConversationViewNode,
} from '@deepseek-ai/dsh-client-ui-chat/client'
import { en } from '../src/client/locales.ts'
import { TimelineRail } from '../src/client/TimelineRail.tsx'
import type { TimelineRailProps, TimelineRailState } from '../src/client/slots.ts'

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
  scrollIntoViewMock.mockClear()
})

// jsdom does not implement scrollIntoView; the opening-position effect calls
// it on a real element.
const scrollIntoViewMock = vi.fn()
Element.prototype.scrollIntoView = scrollIntoViewMock as never

function node(key: string, kind: 'user' | 'steering', text: string, anchorSeq = 1): ChatConversationViewNode {
  return {
    key, kind, target: 'chat', anchorSeq,
    data: { time: 1_700_000_000_000, content: [{ type: 'text', text }] },
  } as unknown as ChatConversationViewNode
}

const NODES: Record<string, ChatConversationViewNode> = {
  k1: node('k1', 'user', '你好'),
  k2: node('k2', 'steering', '继续'),
  k3: node('k3', 'user', '谢谢'),
}

/** A ChatNodeStore stub exposing both `get` and `values` (the rail reads values). */
function nodeStore(...list: ChatConversationViewNode[]): { get: (key: string) => ChatConversationViewNode | undefined; values: () => readonly ChatConversationViewNode[] } {
  const byKey = new Map(list.map(n => [n.key, n]))
  return { get: (key: string) => byKey.get(key), values: () => list }
}

const ALL_NODES = Object.values(NODES)

/** The useChat slice: the visible order plus the node store. */
function chatSnapshot(overrides: { order?: readonly string[]; nodes?: ReturnType<typeof nodeStore> } = {}) {
  return {
    order: overrides.order ?? ['k1', 'k2', 'k3'],
    nodes: overrides.nodes ?? nodeStore(...ALL_NODES),
  }
}

/** The useSession slice: history paging state (chat data lives in useChat). */
function sessionSnapshot(overrides: { hasMore?: boolean; loadingOlder?: boolean } = {}) {
  return {
    hasMore: overrides.hasMore ?? false,
    loadingOlder: overrides.loadingOlder ?? false,
  }
}

const RAIL: TimelineRailState = {
  sessionId: 's1', ready: true, left: 10, top: 20, height: 300, scrollportWidth: 1200, flowLeft: 400,
  activeKey: 'k3', chatView: true,
}

function renderRail(overrides: Partial<TimelineRailProps> = {}) {
  const chatStore = createSnapshotStore(chatSnapshot())
  const sessionStore = createSnapshotStore(sessionSnapshot())
  const railStore = createSnapshotStore(RAIL)
  const jumpTo = vi.fn(() => true)
  const loadOlder = vi.fn(() => Promise.resolve())
  const loadThrough = vi.fn(() => Promise.resolve())
  const props = {
    sessionId: 's1',
    useSession: bindSnapshotSelector(sessionStore),
    useChat: bindSnapshotSelector(chatStore),
    useRail: bindSnapshotSelector(railStore),
    // No projection seat: the baseline exercises the window-paging fallback.
    useProjection: () => undefined,
    jumpTo,
    loadOlder,
    loadThrough,
    includeSteering: true,
    panelWidth: 320,
    initialPages: 5,
    t: (key: keyof typeof en, params?: Record<string, unknown>) =>
      String(en[key]).replace(/\{(\w+)\}/g, (match, name) =>
        params !== undefined && name in params ? String(params[name]) : match),
  } as unknown as TimelineRailProps
  const view = render(<TimelineRail {...{ ...props, ...overrides }} />)
  return { view, sessionStore, chatStore, railStore, jumpTo, loadOlder, loadThrough }
}

function items(): HTMLElement[] {
  return Array.from(document.body.querySelectorAll<HTMLElement>('[data-item-key]'))
}

function panel(): HTMLElement {
  return document.body.querySelector<HTMLElement>('[data-timeline-panel]')!
}

function item(key: string): HTMLElement {
  return document.body.querySelector<HTMLElement>(`[data-item-key="${key}"]`)!
}

describe('the flat timeline panel', () => {
  it('renders one row per included user message, each a tick plus a one-line preview', () => {
    renderRail()
    expect(items()).toHaveLength(3)
    expect(panel().textContent).toContain('你好')
    expect(panel().textContent).toContain('继续')
    expect(panel().textContent).toContain('谢谢')
  })

  it('keeps the ordinary-session baseline: a normal session renders exactly its order rows', () => {
    // Regression guard: the fix must not change an ordinary (non-edited)
    // session. A plain order + store with no message-tools nodes renders the
    // three user/steering rows and nothing else.
    const sessionStore = createSnapshotStore(sessionSnapshot())
    renderRail({ useSession: bindSnapshotSelector(sessionStore) })
    expect(items()).toHaveLength(3)
    expect(panel().textContent).toContain('你好')
    expect(panel().textContent).toContain('继续')
    expect(panel().textContent).toContain('谢谢')
  })

  it('keeps the edited bubble when the host order omits it (an edit never drains the rail)', () => {
    // An in-place edit replaces the surface tail; the host's visible order can
    // come back without the `message-tools-edited` bubble even though it is in
    // the store and renders in the flow. The rail must surface it — editing the
    // first message must not drain the rail to zero rows.
    const edited = {
      key: 'ke', kind: 'message-tools-edited', target: 'chat', anchorSeq: 9, visibility: 'visible',
      data: { seq: 9, hiddenStartSeq: 5, content: [{ type: 'text', text: '改过的内容' }] },
    } as unknown as ChatConversationViewNode
    const withdrawn = {
      key: 'k2', kind: 'user', target: 'chat', anchorSeq: 5, visibility: 'hidden',
      data: { content: [{ type: 'text', text: '被撤回的原消息' }] },
    } as unknown as ChatConversationViewNode
    renderRail({
      useChat: bindSnapshotSelector(createSnapshotStore({
        // The host order no longer surfaces any user bubble (all withdrawn /
        // replaced); the edited bubble lives only in the store.
        order: [],
        nodes: nodeStore(edited, withdrawn),
      })),
    })

    expect(items()).toHaveLength(1)
    expect(panel().textContent).toContain('改过的内容')
    expect(panel().textContent).not.toContain('被撤回的原消息')
  })

  it('keeps the edited bubble and the still-visible user rows when the order surfaces both', () => {
    // A middle-message edit: order still lists the pre-edit user messages and
    // the appended edited bubble follows them.
    const edited = {
      key: 'ke', kind: 'message-tools-edited', target: 'chat', anchorSeq: 9, visibility: 'visible',
      data: { seq: 9, hiddenStartSeq: 5, content: [{ type: 'text', text: '改过的内容' }] },
    } as unknown as ChatConversationViewNode
    renderRail({
      useChat: bindSnapshotSelector(createSnapshotStore({
        order: ['k1', 'k3'],
        nodes: nodeStore(NODES.k1, NODES.k3, edited),
      })),
    })

    expect(items()).toHaveLength(3)
    expect(panel().textContent).toContain('你好')
    expect(panel().textContent).toContain('谢谢')
    expect(panel().textContent).toContain('改过的内容')
  })

  it('orders an appended bubble by its anchorSeq, not by store iteration order (the newest row stays last)', () => {
    // An in-place edit of an OLDER message materializes a `message-tools-edited`
    // bubble in the store; its anchorSeq is older than the newest user row.
    // The append loop walks the store, whose iteration order is not seq order,
    // so without a final sort the bubble would land AFTER the newer row. The
    // rail must keep transcript order: the old edited bubble first, the newer
    // user row last.
    const edited = {
      key: 'ke', kind: 'message-tools-edited', target: 'chat', anchorSeq: 5, visibility: 'visible',
      data: { seq: 5, hiddenStartSeq: 3, content: [{ type: 'text', text: '旧消息(编辑后)' }] },
    } as unknown as ChatConversationViewNode
    const newest = {
      key: 'k3', kind: 'user', target: 'chat', anchorSeq: 20, visibility: 'visible',
      data: { content: [{ type: 'text', text: '最新消息' }] },
    } as unknown as ChatConversationViewNode
    renderRail({
      useChat: bindSnapshotSelector(createSnapshotStore({
        // The host order surfaces only the newest user row; the edited bubble
        // lives only in the store (store iteration yields the bubble first,
        // the newest row second — the order loop keeps the row, the append
        // adds the bubble).
        order: ['k3'],
        nodes: nodeStore(edited, newest),
      })),
    })

    expect(items()).toHaveLength(2)
    expect(item('ke').compareDocumentPosition(item('k3')) & Node.DOCUMENT_POSITION_FOLLOWING)
      .toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('drops a withdrawn original that still sits in the order (its row is hidden, so it cannot be jumped to)', () => {
    // A withdraw leaves the original user message visible in the host order and
    // a sibling `message-tools-withdrawn` divider carrying the span; the DOM
    // hider hides that row, so a rail row for it is a dead row. The rail must
    // skip it, while the untouched user message after the span still renders.
    const withdrawn = {
      key: 'kw', kind: 'user', target: 'chat', anchorSeq: 5, visibility: 'visible',
      data: { seq: 5, content: [{ type: 'text', text: '被撤回的消息' }] },
    } as unknown as ChatConversationViewNode
    const divider = {
      key: 'kd', kind: 'message-tools-withdrawn', target: 'chat', anchorSeq: 20, visibility: 'visible',
      data: { seq: 20, hiddenStartSeq: 5 },
    } as unknown as ChatConversationViewNode
    renderRail({
      useChat: bindSnapshotSelector(createSnapshotStore({
        // The host still lists the withdrawn original (no suppression seam),
        // plus one untouched user message and the divider.
        order: ['k1', 'kw', 'kd'],
        nodes: nodeStore(NODES.k1, withdrawn, divider),
      })),
    })

    expect(items()).toHaveLength(1)
    expect(panel().textContent).toContain('你好')
    expect(panel().textContent).not.toContain('被撤回的消息')
  })

  it('keeps an edited bubble anchored at the span end but drops the withdrawn original in the same span', () => {
    // The live edit replacement anchors at the span's exclusive end (its seq),
    // which is OUTSIDE the span, so it renders. The withdrawn original user
    // message — which the host order still lists — sits INSIDE the span and is
    // dropped. This is the withdraw path in one picture: one dead row removed,
    // the live replacement and untouched rows kept.
    const edited = {
      key: 'ke', kind: 'message-tools-edited', target: 'chat', anchorSeq: 9, visibility: 'visible',
      data: { seq: 9, hiddenStartSeq: 5, content: [{ type: 'text', text: '改过的内容' }] },
    } as unknown as ChatConversationViewNode
    const withdrawn = {
      key: 'kw', kind: 'user', target: 'chat', anchorSeq: 7, visibility: 'visible',
      data: { seq: 7, content: [{ type: 'text', text: '被撤回的原文' }] },
    } as unknown as ChatConversationViewNode
    renderRail({
      useChat: bindSnapshotSelector(createSnapshotStore({
        order: ['kw', 'ke'],
        nodes: nodeStore(withdrawn, edited),
      })),
    })

    expect(items()).toHaveLength(1)
    expect(panel().textContent).toContain('改过的内容')
    expect(panel().textContent).not.toContain('被撤回的原文')
  })

  it('degrades to the order rows when the store read fails (ordinary session still renders)', () => {
    // A store whose `values()` throws must not break the rail: the primary
    // order loop still renders, the append silently drops.
    const badStore = {
      get: (key: string) => NODES[key],
      values: () => { throw new Error('boom') },
    }
    renderRail({
      useChat: bindSnapshotSelector(createSnapshotStore({
        order: ['k1', 'k3'],
        nodes: badStore,
      })),
    })

    expect(items()).toHaveLength(2)
    expect(panel().textContent).toContain('你好')
    expect(panel().textContent).toContain('谢谢')
  })

  it('hides the panel when the useChat seat is absent (degrade, never a throw)', () => {
    // A host without the ui-chat standard prop leaves the rail an empty slice:
    // no rows, so the portal never mounts — the plugin stays invisible rather
    // than crashing the entry.
    renderRail({ useChat: undefined })
    expect(items()).toHaveLength(0)
    expect(document.body.querySelector('[data-timeline-panel]')).toBeNull()
  })

  it('drops steering rows when includeSteering is off', () => {
    renderRail({ includeSteering: false })
    expect(items()).toHaveLength(2)
  })

  it('lights the reading position the tracker publishes', () => {
    renderRail()
    expect(item('k3').className).toContain('itemCurrent')
    expect(item('k3').getAttribute('aria-current')).toBe('true')
    expect(item('k3').querySelector('[aria-hidden]')!.className).toContain('tickCurrent')
    expect(item('k1').className).not.toContain('itemCurrent')
  })

  it('selects the latest message by default before the tracker answers', () => {
    renderRail({ useRail: bindSnapshotSelector(createSnapshotStore({ ...RAIL, activeKey: null })) })
    expect(item('k3').className).toContain('itemCurrent')
  })

  it('jumps when a row is clicked and the highlight follows the tracker', () => {
    const { jumpTo, railStore } = renderRail()
    fireEvent.click(item('k1'))
    expect(jumpTo).toHaveBeenCalledWith('k1')

    // The jump writes scrollTop; the tracker republishes the reading position
    // and the lit row settles on the jumped message.
    act(() => { railStore.set({ ...RAIL, activeKey: 'k1' }) })
    expect(item('k1').className).toContain('itemCurrent')
    expect(item('k3').className).not.toContain('itemCurrent')
  })

  it('positions itself at the reading position when it opens', () => {
    renderRail()
    expect(scrollIntoViewMock).toHaveBeenCalled()
  })

  it('follows the reading position as it moves', () => {
    const { railStore } = renderRail()
    scrollIntoViewMock.mockClear()

    // The tracker publishes a new reading position (e.g. a sent message
    // bottom-follows the chat); the panel scrolls the lit row into view.
    act(() => { railStore.set({ ...RAIL, activeKey: 'k1' }) })

    expect(item('k1').className).toContain('itemCurrent')
    expect(scrollIntoViewMock).toHaveBeenCalled()
  })

  it('does not yank the list while a row is hovered', () => {
    const { railStore } = renderRail()
    fireEvent.mouseEnter(item('k1'))
    scrollIntoViewMock.mockClear()

    // The tracker moving elsewhere does not move the highlight or the scroll:
    // the hovered row is the current one.
    act(() => { railStore.set({ ...RAIL, activeKey: 'k2' }) })

    expect(item('k1').className).toContain('itemFocused')
    expect(scrollIntoViewMock).not.toHaveBeenCalled()
  })

  it('moves a bold focus while hovering and jumps on click', () => {
    const { jumpTo } = renderRail()

    fireEvent.mouseEnter(item('k1'))

    expect(item('k1').className).toContain('itemFocused')
    expect(item('k1').className).not.toContain('itemCurrent')

    fireEvent.click(item('k1'))

    expect(jumpTo).toHaveBeenCalledWith('k1')
    // The click clears the preselection; the highlight returns to the reading
    // position until the tracker republishes.
    expect(item('k3').className).toContain('itemCurrent')
  })

  it('settles the highlight back on the reading position when the hover leaves', () => {
    renderRail()
    fireEvent.mouseEnter(item('k1'))

    // The pointer leaves the row but stays inside the panel.
    fireEvent.mouseOut(item('k1'), { relatedTarget: panel() })

    expect(item('k3').className).toContain('itemCurrent')
  })

  it('keeps the focus when leaving a different row', () => {
    renderRail()
    fireEvent.mouseEnter(item('k1'))
    fireEvent.mouseOut(item('k2'), { relatedTarget: item('k1') })

    expect(item('k1').className).toContain('itemFocused')
  })

  it('moves the focus with arrow keys and jumps with Enter', () => {
    const { jumpTo } = renderRail()

    // The reading position is k3; ArrowUp preselects k2 in bold.
    fireEvent.keyDown(panel(), { key: 'ArrowUp' })
    expect(item('k2').className).toContain('itemFocused')

    // ArrowDown returns to k3.
    fireEvent.keyDown(panel(), { key: 'ArrowDown' })
    expect(item('k3').className).toContain('itemFocused')

    // Enter confirms the preselected row and jumps.
    fireEvent.keyDown(panel(), { key: 'ArrowUp' })
    fireEvent.keyDown(panel(), { key: 'Enter' })
    expect(jumpTo).toHaveBeenCalledWith('k2')
  })

  it('jumps to the reading position with Enter and accepts Space', () => {
    const { jumpTo } = renderRail()

    // Enter without moving jumps to the reading position (k3).
    fireEvent.keyDown(panel(), { key: 'Enter' })
    expect(jumpTo).toHaveBeenCalledWith('k3')

    // Space confirms the moved preselection too.
    fireEvent.keyDown(panel(), { key: 'ArrowUp' })
    fireEvent.keyDown(panel(), { key: ' ' })
    expect(jumpTo).toHaveBeenLastCalledWith('k2')
  })

  it('clears the focus when the panel loses focus', () => {
    renderRail()
    fireEvent.keyDown(panel(), { key: 'ArrowUp' })
    expect(item('k2').className).toContain('itemFocused')

    fireEvent.blur(panel())

    expect(item('k2').className).not.toContain('itemFocused')
  })

  it('ignores unrelated keys on the panel', () => {
    const { jumpTo } = renderRail()

    fireEvent.keyDown(panel(), { key: 'x' })

    expect(jumpTo).not.toHaveBeenCalled()
  })

  it('skips nodes that do not resolve', () => {
    renderRail({
      useChat: bindSnapshotSelector(createSnapshotStore({
        order: ['missing', 'k1', 'k3'],
        nodes: { get: (key: string) => NODES[key] },
      })),
    })
    // 'missing' has no node: only k1 and k3 produce rows.
    expect(items()).toHaveLength(2)
  })

  it('shows a textless loaded message with the empty-preview label and keeps it jumpable', () => {
    const contentless = node('kc', 'user', '')
    ;(contentless.data as { content?: unknown }).content = undefined
    const { jumpTo } = renderRail({
      useChat: bindSnapshotSelector(createSnapshotStore({
        order: ['k1', 'kc', 'k3'],
        nodes: { get: (key: string) => (key === 'kc' ? contentless : NODES[key]) },
      })),
    })
    // An image/attachment-only message still gets a row (labelled, not a
    // phantom empty one) and clicking it jumps like any other loaded row.
    expect(items()).toHaveLength(3)
    expect(item('kc').textContent).toContain(en['rail.empty'])
    fireEvent.click(item('kc'))
    expect(jumpTo).toHaveBeenCalledWith('kc')
  })

  it('labels an image-only message as an image message and a file-only one as an attachment', () => {
    const image = {
      key: 'ki', kind: 'user', target: 'chat', anchorSeq: 12, visibility: 'visible',
      data: { content: [{ type: 'image', url: 'data:image/png;base64,x' }] },
    } as unknown as ChatConversationViewNode
    const file = {
      key: 'kf', kind: 'user', target: 'chat', anchorSeq: 25, visibility: 'visible',
      data: { content: [{ type: 'file', name: 'notes.pdf' }] },
    } as unknown as ChatConversationViewNode
    renderRail({
      useChat: bindSnapshotSelector(createSnapshotStore({
        order: ['ki', 'kf'],
        nodes: nodeStore(image, file),
      })),
    })
    expect(item('ki').textContent).toBe(en['rail.image'])
    expect(item('kf').textContent).toBe(en['rail.attachment'])
  })

  it('keeps a lone textless message listed (no panel-wide hiding)', () => {
    const contentless = node('kc', 'user', '')
    ;(contentless.data as { content?: unknown }).content = undefined
    renderRail({
      useChat: bindSnapshotSelector(createSnapshotStore({
        order: ['kc'],
        nodes: { get: (key: string) => (key === 'kc' ? contentless : undefined) },
      })),
    })
    expect(items()).toHaveLength(1)
    expect(item('kc').textContent).toContain(en['rail.empty'])
  })

  it('renders no load-more chrome: older history pages on scroll alone', () => {
    renderRail({
      useSession: bindSnapshotSelector(createSnapshotStore(sessionSnapshot({ hasMore: true }))),
    })
    expect(Array.from(panel().children).every(child => child.hasAttribute('data-item-key'))).toBe(true)
  })

  it('prefetches recent history up to initialPages when more exists', () => {
    // The component subscribes to the store passed through useSession, so the
    // test owns that store to drive the arriving-page pulses.
    const sessionStore = createSnapshotStore(sessionSnapshot({ hasMore: true }))
    const { loadOlder } = renderRail({ useSession: bindSnapshotSelector(sessionStore) })
    // The panel opens and pulls the first page immediately.
    expect(loadOlder).toHaveBeenCalledTimes(1)

    // Each arriving page (loadingOlder pulse) keeps pulling until initialPages.
    for (let page = 2; page <= 5; page += 1) {
      act(() => { sessionStore.set(sessionSnapshot({ hasMore: true, loadingOlder: true })) })
      act(() => { sessionStore.set(sessionSnapshot({ hasMore: true })) })
      expect(loadOlder).toHaveBeenCalledTimes(page)
    }

    // The cap stops further prefetching.
    act(() => { sessionStore.set(sessionSnapshot({ hasMore: true, loadingOlder: true })) })
    act(() => { sessionStore.set(sessionSnapshot({ hasMore: true })) })
    expect(loadOlder).toHaveBeenCalledTimes(5)
  })

  it('does not prefetch when the session has no older history', () => {
    const { loadOlder } = renderRail()
    expect(loadOlder).not.toHaveBeenCalled()
  })

  it('bootstraps history pages until the first user message materializes', () => {
    // A huge assistant turn can push every user message past the loaded
    // event window: no rows render, but paging must still run.
    const assistant = {
      key: 'a1', kind: 'assistant', target: 'chat', anchorSeq: 1, data: {},
    } as unknown as ChatConversationViewNode
    const pagedChat = (withUser: boolean) => ({
      order: withUser ? ['k1', 'a1'] : ['a1'],
      nodes: { get: (key: string) => (key === 'k1' ? NODES.k1 : assistant) },
    })
    const pagedSession = (loading = false) => ({ hasMore: true, loadingOlder: loading })
    const chatStore = createSnapshotStore(pagedChat(false))
    const sessionStore = createSnapshotStore(pagedSession())
    const { loadOlder } = renderRail({
      useChat: bindSnapshotSelector(chatStore),
      useSession: bindSnapshotSelector(sessionStore),
    })

    expect(items()).toHaveLength(0)
    expect(loadOlder).toHaveBeenCalledTimes(1)

    // While no user message has materialized the initialPages cap does not
    // apply: more arrivals than the cap keep paging.
    for (let page = 2; page <= 7; page += 1) {
      act(() => { sessionStore.set(pagedSession(true)) })
      act(() => { sessionStore.set(pagedSession()) })
      expect(loadOlder).toHaveBeenCalledTimes(page)
    }

    // A user message materializes: the panel appears and the capped
    // prefetch stops (the bootstrap pages already exceed initialPages).
    act(() => { chatStore.set(pagedChat(true)) })
    act(() => { sessionStore.set(pagedSession(true)) })
    act(() => { sessionStore.set(pagedSession()) })
    expect(items()).toHaveLength(1)
    expect(loadOlder).toHaveBeenCalledTimes(7)
  })

  it('loads an older page when the panel is scrolled to its top', () => {
    const { loadOlder } = renderRail({
      useSession: bindSnapshotSelector(createSnapshotStore(sessionSnapshot({ hasMore: true }))),
    })
    loadOlder.mockClear()

    fireEvent.scroll(panel())

    expect(loadOlder).toHaveBeenCalledTimes(1)
  })

  it('does not page when the panel is scrolled away from its top', () => {
    const { loadOlder } = renderRail({
      useSession: bindSnapshotSelector(createSnapshotStore(sessionSnapshot({ hasMore: true }))),
    })
    loadOlder.mockClear()

    panel().scrollTop = 40
    fireEvent.scroll(panel())

    expect(loadOlder).not.toHaveBeenCalled()
  })

  it('does not page on scroll while a page is already loading', () => {
    const { loadOlder } = renderRail({
      useSession: bindSnapshotSelector(createSnapshotStore(sessionSnapshot({ hasMore: true, loadingOlder: true }))),
    })
    loadOlder.mockClear()

    fireEvent.scroll(panel())

    expect(loadOlder).not.toHaveBeenCalled()
  })

  it('does not page on scroll when no older history exists', () => {
    const { loadOlder } = renderRail()

    fireEvent.scroll(panel())

    expect(loadOlder).not.toHaveBeenCalled()
  })
})

describe('width policy', () => {
  function railWith(overrides: Partial<TimelineRailState>): TimelineRailState {
    return { ...RAIL, ...overrides }
  }

  function renderWith(overrides: Partial<TimelineRailState>) {
    return renderRail({ useRail: bindSnapshotSelector(createSnapshotStore(railWith(overrides))) })
  }

  it('caps the width to the left gutter so the panel never covers the flow', () => {
    // flowLeft 300, panel left 10: the budget is 300 - 10 - 8 (padding) - 16 (gap) = 266.
    renderWith({ flowLeft: 300 })
    expect(panel().style.width).toBe('266px')
  })

  it('keeps the configured width when the gutter is wider than the panel', () => {
    renderWith({ flowLeft: 1200 })
    expect(panel().style.width).toBe('320px')
  })

  it('renders at the minimum width when the gutter exactly fits it', () => {
    // flowLeft 154, panel left 10: budget = 154 - 10 - 8 - 16 = 120.
    renderWith({ flowLeft: 154 })
    expect(panel().style.width).toBe('120px')
  })

  it('degrades to a tick strip instead of hiding when the gutter cannot hold the minimum width', () => {
    // flowLeft 153 would leave 119px — one pixel below the floor. The rail
    // must not disappear: it rests as a narrow strip and expands on hover.
    renderWith({ flowLeft: 153 })
    const el = panel()
    expect(el.className).toContain('panelNarrow')
    expect(el.style.width).toBe('24px')
    expect(el.style.getPropertyValue('--panel-wide')).not.toBe('')
  })

  it('fits the box to its rows, centered on the rail midline and capped at the rail height', () => {
    // RAIL top 20, height 300: the midline sits at 170. No fixed height, so
    // the narrow-mode hover background wraps the rows, not the whole column.
    renderWith({ flowLeft: 153 })
    const el = panel()
    expect(el.style.top).toBe('170px')
    expect(el.style.maxHeight).toBe('300px')
    expect(el.style.height).toBe('')
    expect(el.style.transform).toBe('translateY(-50%)')
  })

  it('degrades to a scrollport fraction while the flow probe is unanswered', () => {
    // 40% of a 1200px scrollport (480) exceeds the configured 320px.
    renderWith({ flowLeft: null, scrollportWidth: 1200 })
    expect(panel().style.width).toBe('320px')
  })

  it('keeps the degraded floor while the flow probe is unanswered on a narrow scrollport', () => {
    // 40% of 200px (80) floors at the minimum panel width.
    renderWith({ flowLeft: null, scrollportWidth: 200 })
    expect(panel().style.width).toBe('120px')
  })
})

describe('touch input', () => {
  it('hides the whole floating rail when the primary pointer is coarse', () => {
    const stylesheet = readFileSync('src/client/TimelineRail.module.css', 'utf8')
    expect(stylesheet).toMatch(/@media \(pointer: coarse\)\s*\{\s*\.panel\s*\{[^}]*\bdisplay:\s*none;/)
  })
})

describe('hidden conditions', () => {
  it('tolerates a null active marker', () => {
    renderRail({ useRail: bindSnapshotSelector(createSnapshotStore({ ...RAIL, activeKey: null })) })
    expect(items()).toHaveLength(3)
  })

  it('renders nothing while a non-chat view is active', () => {
    renderRail({ useRail: bindSnapshotSelector(createSnapshotStore({ ...RAIL, chatView: false })) })
    expect(items()).toHaveLength(0)
  })

  it('renders nothing when the probe is not ready', () => {
    renderRail({ useRail: bindSnapshotSelector(createSnapshotStore({ ...RAIL, ready: false })) })
    expect(items()).toHaveLength(0)
  })

  it('renders nothing when the panel belongs to another session', () => {
    renderRail({ useRail: bindSnapshotSelector(createSnapshotStore({ ...RAIL, sessionId: 'other' })) })
    expect(items()).toHaveLength(0)
  })

  it('renders nothing when the session has no user messages', () => {
    renderRail({
      useChat: bindSnapshotSelector(createSnapshotStore(chatSnapshot({ order: ['a1'] }))),
      useRail: bindSnapshotSelector(createSnapshotStore({ ...RAIL, activeKey: null })),
    })
    expect(items()).toHaveLength(0)
  })
})

describe('the turnOutline projection', () => {
  // Two started turns: turn 0 spans [10, 20), turn 1 [20, ∞). The chat window
  // fixtures below load only turn 1 (its prompt anchors at seq 25).
  const OUTLINE = [
    { turn: 0, seq: 10, prompt: '最早的问题', response: '' },
    { turn: 1, seq: 20, prompt: '谢谢', response: '好的' },
    { turn: 2, seq: 30, prompt: '', response: '' },
  ]
  const useProjection = (key: string): unknown => (key === 'turnOutline' ? OUTLINE : undefined)

  /** The chat window holding only turn 2's prompt (anchorSeq 35). */
  function tailWindow() {
    return createSnapshotStore({
      order: ['k3'],
      nodes: nodeStore(node('k3', 'user', '最新的问题', 35)),
    })
  }

  function itemIds(): string[] {
    return items().map(el => el.getAttribute('data-item-key')!)
  }

  it('defers to the native turn navigator supplied by the same projection', () => {
    const { loadOlder, loadThrough } = renderRail({
      deferToNative: true,
      useProjection,
      useChat: bindSnapshotSelector(tailWindow()),
      useSession: bindSnapshotSelector(createSnapshotStore(sessionSnapshot({ hasMore: true }))),
    })
    expect(document.body.querySelector('[data-timeline-panel]')).toBeNull()
    expect(loadOlder).not.toHaveBeenCalled()
    expect(loadThrough).not.toHaveBeenCalled()
  })

  it('lists every turn from the outline without paging history', () => {
    const sessionStore = createSnapshotStore(sessionSnapshot({ hasMore: true }))
    const { loadOlder } = renderRail({
      useProjection,
      useChat: bindSnapshotSelector(tailWindow()),
      useSession: bindSnapshotSelector(sessionStore),
    })

    // The two older turns render as outline rows ahead of the loaded row —
    // the first message of the session is visible without a single page.
    expect(itemIds()).toEqual(['turn:0', 'turn:1', 'k3'])
    expect(panel().textContent).toContain('最早的问题')
    expect(loadOlder).not.toHaveBeenCalled()

    // Panel-top scrolls stay inert: the list is already complete.
    fireEvent.scroll(panel())
    expect(loadOlder).not.toHaveBeenCalled()
  })

  it('styles outline rows like loaded rows at rest — selection alone stands out', () => {
    // The default window (k1–k3) predates the outline's first turn, so every
    // outline row renders beside loaded rows; k3 is the reading position.
    renderRail({ useProjection })
    expect(item('turn:0').className).toBe(item('k1').className)
    expect(item('k3').className).toContain('itemCurrent')
    expect(item('turn:0').className).not.toContain('itemCurrent')
  })

  it('labels outline turns whose prompt has no text instead of filtering them', () => {
    // An empty window keeps every turn outline-only; turn 2's prompt is ''
    // (an images-only or automated turn) and is labelled by its turn number.
    renderRail({
      useProjection,
      useChat: bindSnapshotSelector(createSnapshotStore({ order: [], nodes: nodeStore() })),
    })
    expect(itemIds()).toEqual(['turn:0', 'turn:1', 'turn:2'])
    expect(item('turn:2').textContent).toBe('Turn 2')
  })

  it('shows an automated turn as a first-class row with its trigger text and jumps to it', () => {
    // A watchdog-restart turn renders a `turn-trigger` card. It is now a
    // first-class loaded row (trigger text as the preview), so clicking jumps
    // straight to the card — no pending jump, no fallback to a later row.
    const trigger = {
      key: 'kt', kind: 'turn-trigger', target: 'chat', anchorSeq: 12, visibility: 'visible',
      data: { content: [{ type: 'text', text: '[ankh-guard] 服务于…重启…' }] },
    } as unknown as ChatConversationViewNode
    const { jumpTo } = renderRail({
      useProjection,
      useChat: bindSnapshotSelector(createSnapshotStore({
        order: ['kt', 'k3'],
        nodes: nodeStore(trigger, node('k3', 'user', '最新的问题', 35)),
      })),
    })

    expect(item('kt').textContent).toContain('[ankh-guard] 服务于…重启…')
    fireEvent.click(item('kt'))
    expect(jumpTo).toHaveBeenCalledWith('kt')
  })

  it('pages history through the outline row seq and lands on the loaded row', async () => {
    const chatStore = tailWindow()
    let releaseJump: (() => void) | undefined
    const loadThrough = vi.fn(() => new Promise<void>((resolve) => { releaseJump = resolve }))
    const { jumpTo } = renderRail({
      useProjection,
      loadThrough,
      useChat: bindSnapshotSelector(chatStore),
      useSession: bindSnapshotSelector(createSnapshotStore(sessionSnapshot({ hasMore: true }))),
    })

    fireEvent.click(item('turn:0'))

    // The jump loader pages toward the turn's turn/start seq; the row shows
    // its paging state while the request is in flight.
    expect(loadThrough).toHaveBeenCalledWith(10)
    expect(item('turn:0').getAttribute('aria-busy')).toBe('true')
    expect(item('turn:0').className).toContain('itemPending')

    // The page arrives: the turn's prompt materializes and takes over the row,
    // and the rail lands on it without waiting for the loader loop to settle.
    act(() => {
      chatStore.set({
        order: ['k0', 'k3'],
        nodes: nodeStore(node('k0', 'user', '最早的问题', 12), node('k3', 'user', '最新的问题', 35)),
      })
    })
    expect(jumpTo).toHaveBeenCalledWith('k0')
    expect(item('k0').getAttribute('aria-busy')).toBeNull()

    // The loader settling afterward is a no-op (the jump already completed).
    await act(async () => { releaseJump?.() })
    expect(jumpTo).toHaveBeenCalledTimes(1)
  })

  it('lands on the nearest later loaded row when the turn never materializes', async () => {
    // The loader settles without moving the window head (a stalled page): the
    // rail lands approximately instead of paging forever.
    const { jumpTo } = renderRail({
      useProjection,
      useChat: bindSnapshotSelector(tailWindow()),
      useSession: bindSnapshotSelector(createSnapshotStore(sessionSnapshot({ hasMore: true }))),
    })

    fireEvent.click(item('turn:0'))
    await act(async () => {})

    expect(jumpTo).toHaveBeenCalledWith('k3')
  })

  it('never pages when history is exhausted and the turn is unreachable', async () => {
    const loadThrough = vi.fn(() => Promise.resolve())
    renderRail({
      useProjection,
      loadThrough,
      // An empty window (a session whose first page holds no user message):
      // the outline alone keeps the list populated.
      useChat: bindSnapshotSelector(createSnapshotStore({ order: [], nodes: nodeStore() })),
    })
    expect(itemIds()).toEqual(['turn:0', 'turn:1', 'turn:2'])

    fireEvent.click(item('turn:0'))
    await act(async () => {})

    expect(loadThrough).not.toHaveBeenCalled()
  })

  it('keeps steering rows of a loaded turn beside its prompt', () => {
    renderRail({
      useProjection,
      useChat: bindSnapshotSelector(createSnapshotStore({
        order: ['k3', 'k2'],
        nodes: nodeStore(node('k3', 'user', '最新的问题', 35), node('k2', 'steering', '补充一句', 36)),
      })),
    })
    expect(itemIds()).toEqual(['turn:0', 'turn:1', 'k3', 'k2'])
  })

  it('moves the focus onto outline rows and arms the jump with Enter', () => {
    const loadThrough = vi.fn(() => Promise.resolve())
    renderRail({
      useProjection,
      loadThrough,
      useChat: bindSnapshotSelector(tailWindow()),
      useSession: bindSnapshotSelector(createSnapshotStore(sessionSnapshot({ hasMore: true }))),
    })

    // The reading position is k3 (the loaded tail row); ArrowUp preselects
    // the outline row above it, and Enter pages its history in.
    fireEvent.keyDown(panel(), { key: 'ArrowUp' })
    expect(item('turn:1').className).toContain('itemFocused')
    fireEvent.keyDown(panel(), { key: 'Enter' })

    expect(loadThrough).toHaveBeenCalledWith(20)
  })
})
