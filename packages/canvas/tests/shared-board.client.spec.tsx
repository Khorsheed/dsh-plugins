// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { CanvasRemote, CanvasTabProps } from '../src/client/contract.ts'
import type { SharedBoardSync, SharedCanvas } from '../src/types.ts'
import { SharedBoardTab } from '../src/client/tab/SharedBoardTab.tsx'
import { withSharedBoardFollow, type SharedBoardRemote } from '../src/client/remote-follow.ts'

vi.mock('../src/client/tab/CanvasTab.tsx', () => ({
  CanvasTab: ({ sharedText }: { sharedText: { id: string; save: (request: unknown) => Promise<boolean> } }) => (
    <button
      data-testid="shared-board"
      onClick={() => { void sharedText.save({ canvasId: 'canvas_shared', cardId: 'card1', expectedText: 'First', text: 'Edited' }) }}
    >
      {sharedText.id}
    </button>
  ),
}))

const BOARD: SharedCanvas = { id: 'canvas_shared', title: 'Shared', cards: [{ id: 'card1', kind: 'fragment', category: '', text: 'First' }] }

async function *frames(signal: AbortSignal, values: readonly SharedBoardSync[]): AsyncIterable<SharedBoardSync> {
  for (const value of values) yield value
  await new Promise<void>(resolve => { signal.addEventListener('abort', resolve, { once: true }) })
}

function props(api: CanvasRemote): CanvasTabProps & { sharedApi: SharedBoardRemote } {
  const remote = new Proxy(api, { set: () => false })
  const sharedApi = withSharedBoardFollow(remote, api.followSharedBoard)
  return { sessionId: 's1', sharedApi, t: ((key: string) => key) as CanvasTabProps['t'] } as CanvasTabProps & { sharedApi: SharedBoardRemote }
}

afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('SharedBoardTab live state', () => {
  it('reads on version changes without running the old poll', async () => {
    const sharedBoard = vi.fn(async () => ({ ok: true as const, value: BOARD }))
    const followSharedBoard = vi.fn((_sessionId: string, signal: AbortSignal) => frames(signal, [
      { baseline: true, canvasId: BOARD.id, version: 'v1' },
      { baseline: false, canvasId: BOARD.id, version: 'v2' },
    ]))
    const api = { sharedBoard, followSharedBoard } as unknown as CanvasRemote
    const view = render(<SharedBoardTab {...props(api)} />)
    await waitFor(() => {
      expect(sharedBoard).toHaveBeenCalledTimes(2)
      expect(screen.getByTestId('shared-board').textContent).toBe(BOARD.id)
    })
    await new Promise(resolve => setTimeout(resolve, 1600))
    expect(sharedBoard).toHaveBeenCalledTimes(2)
    view.unmount()
  })

  it('keeps the timed read as a failure fallback', async () => {
    const sharedBoard = vi.fn(async () => ({ ok: true as const, value: BOARD }))
    const api = {
      sharedBoard,
      followSharedBoard: async function *(): AsyncIterable<SharedBoardSync> { throw new Error('offline') },
    } as unknown as CanvasRemote
    const view = render(<SharedBoardTab {...props(api)} />)
    await waitFor(() => expect(sharedBoard).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(sharedBoard).toHaveBeenCalledTimes(2), { timeout: 3000 })
    view.unmount()
  })

  it('retries when the payload read fails after a version frame', async () => {
    let reads = 0
    const sharedBoard = vi.fn(async () => {
      reads += 1
      if (reads === 1) throw new Error('read failed')
      return { ok: true as const, value: BOARD }
    })
    const api = {
      sharedBoard,
      followSharedBoard: (_sessionId: string, signal: AbortSignal) => frames(signal, [
        { baseline: true, canvasId: BOARD.id, version: 'v1' },
      ]),
    } as unknown as CanvasRemote
    const view = render(<SharedBoardTab {...props(api)} />)
    await waitFor(() => expect(sharedBoard).toHaveBeenCalledTimes(2))
    view.unmount()
  })

  it('forwards shared-board writes and refreshes the readable board', async () => {
    const sharedBoard = vi.fn(async () => ({ ok: true as const, value: BOARD }))
    const editSharedCard = vi.fn(async () => ({ ok: true as const, value: true }))
    const api = {
      sharedBoard,
      editSharedCard,
      followSharedBoard: (_sessionId: string, signal: AbortSignal) => frames(signal, [
        { baseline: true, canvasId: BOARD.id, version: 'v1' },
      ]),
    } as unknown as CanvasRemote
    const view = render(<SharedBoardTab {...props(api)} useSessionAccess={() => true} />)
    await screen.findByTestId('shared-board')
    fireEvent.click(screen.getByTestId('shared-board'))
    await waitFor(() => {
      expect(editSharedCard).toHaveBeenCalledWith('s1', {
        canvasId: BOARD.id,
        cardId: 'card1',
        expectedText: 'First',
        text: 'Edited',
      })
      expect(sharedBoard).toHaveBeenCalledTimes(2)
    })
    view.unmount()
  })
})
