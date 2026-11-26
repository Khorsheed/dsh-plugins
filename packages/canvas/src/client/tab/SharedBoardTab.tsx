import { useCallback, useEffect, useMemo, useState } from 'react'
import { PanelRoot } from '@khorsheed/dsh-client-ui-panel-kit/src/client/index.ts'
import { normalizeBoard, summarizeBoard, type SharedBoardSync, type SharedCanvas, type SharedCardEdit } from '../../types.ts'
import type { CanvasTabProps } from '../contract.ts'
import type { SharedBoardRemote } from '../remote-follow.ts'
import { CanvasTab } from './CanvasTab.tsx'
import css from './CanvasTab.module.css'

type Props = CanvasTabProps & { sharedApi?: SharedBoardRemote | undefined }

/** Supply the normal tab with the one board returned by the target's member endpoint. */
export function SharedBoardTab(props: Props) {
  return <SessionBoard key={props.sessionId} {...props} />
}

function SessionBoard(props: Props) {
  const { sessionId, sharedApi, t, useSessionAccess } = props
  const [snapshot, setSnapshot] = useState<SharedCanvas | null>()
  const [failed, setFailed] = useState(false)
  const [revision, refresh] = useState(0)
  const canEdit = useSessionAccess?.(sessionId, 'canvas/editSharedCard') ?? false
  useEffect(() => {
    if (!sharedApi || !sessionId) return
    const controller = new AbortController()
    let live = true
    let polling = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let last: Omit<SharedBoardSync, 'baseline'> | undefined
    async function read(): Promise<boolean> {
      try {
        const result = await sharedApi!.sharedBoard(sessionId)
        if (!live) return false
        setFailed(!result.ok)
        const next = result.ok ? result.value : null
        setSnapshot(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next)
        return result.ok
      } catch {
        if (live) { setFailed(true); setSnapshot(null) }
        return false
      }
    }
    async function poll() {
      await read()
      if (live && polling) timer = setTimeout(() => { void poll() }, 1500)
    }
    const startPolling = (): void => {
      if (!live || polling) return
      polling = true
      void poll()
    }
    const stopPolling = (): void => {
      polling = false
      if (timer !== undefined) clearTimeout(timer)
      timer = undefined
    }
    const apply = async (frame: SharedBoardSync): Promise<void> => {
      if (!frame.baseline && last?.canvasId === frame.canvasId && last.version === frame.version) return
      if (!await read()) throw new Error('shared board refresh failed')
      if (live) last = frame
    }
    const run = async (): Promise<void> => {
      try {
        for await (const frame of sharedApi!.followSharedBoard(sessionId, controller.signal)) {
          if (!live) return
          stopPolling()
          await apply(frame)
        }
      } catch {
        // Polling remains the compatibility path for raw streams and terminal failures.
      }
      if (live) startPolling()
    }
    void run()
    return () => {
      live = false
      controller.abort()
      stopPolling()
    }
  }, [sessionId, sharedApi, revision])
  const save = useCallback(async (request: SharedCardEdit) => {
    if (!canEdit || !sharedApi) return false
    const result = await sharedApi.editSharedCard(sessionId, request)
    refresh(n => n + 1)
    return result.ok && result.value
  }, [canEdit, sharedApi, sessionId])
  const face = useMemo(() => {
    if (!snapshot) return null
    const categories = [...new Map(snapshot.cards.map(c => [c.kind, { id: c.kind, label: c.category, enabled: true }])).values()]
    const board = normalizeBoard({ ...snapshot, categories }, snapshot.id, '')
    if (!board) return null
    // The text grant carries no question lifecycle, timestamps or attachments.
    for (const card of board.cards) delete card.question
    const version = JSON.stringify(snapshot)
    return {
      listCanvases: async () => ({ ok: true as const, value: { items: [summarizeBoard(board)] } }),
      readBoard: async ({ canvasId }: { canvasId: string }) => ({ ok: true as const, value: canvasId === board.id
        ? { ok: true as const, board, version } : { ok: false as const, error: 'missing' as const } }),
    }
  }, [snapshot])
  return face && snapshot
    ? <CanvasTab key={snapshot.id} {...props} {...face} sharedText={{ id: snapshot.id, canEdit, save }} />
    : <PanelRoot className={css.panel}><p className={css.notice} role="status">{t(failed || !sharedApi || !sessionId ? 'shared.denied' : snapshot === null ? 'shared.unbound' : 'shared.loading')}</p></PanelRoot>
}
