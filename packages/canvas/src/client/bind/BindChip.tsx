/**
 * The canvas adapter for the shared session-binding chip.
 * @module @khorsheed/dsh-canvas/client
 */
import { useCallback, type ReactNode } from 'react'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import { SessionBindingChip } from '@khorsheed/dsh-client-ui-panel-kit/src/client/SessionBindingChip.tsx'
import type { BoardBindResult, BoardListResult } from '../../types.ts'
import type {} from '../locales.ts'
import { subscribeWrites } from '@khorsheed/dsh-client-ui-agent-nav/src/client/index.ts'
import { CANVAS_KIND } from '../definition.ts'

export interface CanvasBindInjected {
  sessionId: string
  offered: () => boolean
  subscribe: (listener: () => void) => () => void
  boundCanvas: () => Promise<RemoteResult<string | null>>
  bindCanvas: (canvasId: string | null) => Promise<RemoteResult<BoardBindResult>>
  listCanvases: () => Promise<RemoteResult<BoardListResult>>
  openCanvas: (canvasId: string) => void
}

export interface CanvasBindChipProps extends CanvasBindInjected {
  readonly t: TranslateNS<'canvas'>
}

export function CanvasBindChip(props: CanvasBindChipProps): ReactNode {
  const { t, sessionId, offered, subscribe, boundCanvas, bindCanvas, listCanvases, openCanvas } = props
  const subscribeChanges = useCallback((listener: () => void) => {
    const off = subscribe(listener)
    const offWrites = subscribeWrites(CANVAS_KIND, listener)
    return () => { off(); offWrites() }
  }, [subscribe])
  const read = useCallback(async () => {
    const current = await boundCanvas()
    if (!current.ok) throw new Error(current.error.message)
    return current.value === null ? null : { id: current.value }
  }, [boundCanvas])
  const list = useCallback(async () => {
    const result = await listCanvases()
    if (!result.ok) throw new Error(result.error.message)
    return result.value.items.filter(row => row.archivedAt === null).map(row => ({ id: row.id, label: row.title }))
  }, [listCanvases])
  const bind = useCallback(async (canvasId: string | null) => {
    const result = await bindCanvas(canvasId)
    if (!result.ok) throw new Error(result.error.message)
    if (!result.value.ok) throw new Error(result.value.error)
  }, [bindCanvas])

  return <SessionBindingChip
    sessionId={sessionId}
    offered={offered}
    subscribe={subscribeChanges}
    read={read}
    list={list}
    bind={bind}
    open={openCanvas}
    labels={{
      aria: t('bind.aria'),
      heading: t('bind.heading'),
      unbound: t('bind.unbound'),
      bound: title => t('bind.bound', { title }),
      empty: t('bind.empty'),
      loading: t('state.loading'),
      readFailed: t('bind.readFailed'),
      missing: t('bind.missing'),
      failed: t('bind.failed'),
      unbind: t('bind.unbind'),
      open: t('bind.open'),
    }}
  />
}
