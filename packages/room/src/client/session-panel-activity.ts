import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { SessionPanelActivityItem } from '@deepseek-ai/dsh-client-ui-session-panel/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from './locales.ts'
import type { RoomState } from '../types.ts'
import { executionRows, type ExecutionRow } from './executions.ts'

export const ROOM_ACTIVITY_ID = 'room-runs'

export interface RoomActivityActions {
  readonly openHandler: (sessionId: SessionId) => () => void
  readonly stopHandler: (member: string) => () => Promise<boolean>
  readonly t: TranslateNS<'room'>
}

function activityStatus(row: ExecutionRow, waiting: boolean): SessionPanelActivityItem['status'] {
  if (waiting || row.status === 'submitted') return 'attention'
  switch (row.status) {
    case 'queued': return 'waiting'
    case 'running': return 'running'
    case 'done':
    case 'settled':
    case 'accepted': return 'done'
    case 'cancelled': return 'canceled'
    case 'failed':
    case 'uncertain': return 'failed'
  }
}

export function roomActivityItems(state: RoomState, sessionId: SessionId, actions: RoomActivityActions): SessionPanelActivityItem[] {
  return executionRows(state).map((row) => {
    const question = state.askLog?.find(ask => ask.state === 'pending' && ask.runId !== undefined
      && (ask.runId === row.id || ask.runId === row.execution?.runId))
    const status = activityStatus(row, question !== undefined)
    const active = row.status === 'queued' || row.status === 'running' || status === 'attention'
    const durationMs = row.status === 'running' || row.status === 'queued' ? undefined : row.elapsedMs
    const description = [row.member, row.provider, row.model, row.error]
      .filter((value): value is string => value !== undefined && value !== '')
    return {
      id: row.id,
      status,
      text: row.title || row.member,
      time: question?.time ?? (row.status === 'queued' ? row.queuedAt
        : row.status === 'running' ? row.startedAt
          : row.endedAt ?? (row.startedAt !== undefined && row.elapsedMs !== undefined ? row.startedAt + row.elapsedMs : null)) ?? null,
      ...active ? {} : { weight: 0 },
      action: { kind: 'goto', onClick: actions.openHandler(question === undefined ? row.childSessionId as SessionId | undefined ?? sessionId : sessionId) },
      ...row.status === 'running' ? { onStop: actions.stopHandler(row.member) } : {},
      details: {
        title: row.title || row.member,
        statusText: question !== undefined ? actions.t('question.waiting', { member: row.member })
          : actions.t(`activity.status.${row.status === 'settled' ? 'done' : row.status}`),
        ...description.length === 0 ? {} : { description },
        ...row.tokens === undefined && durationMs === undefined ? {} : { usage: { tokens: row.tokens, durationMs } },
      },
    }
  })
}

export interface RoomActivityObservationOptions {
  readonly store: {
    getCached(sessionId: SessionId): RoomState | undefined
    ensure(sessionId: SessionId): Promise<void>
    subscribe(listener: () => void): () => void
  }
  readonly locale: {
    getSnapshot(): { readonly revision: number }
    subscribe(listener: () => void): () => void
  }
  readonly visible: (sessionId: SessionId) => boolean
  readonly openHandler: RoomActivityActions['openHandler']
  readonly stopHandler: RoomActivityActions['stopHandler']
  readonly t: RoomActivityActions['t']
}

export function observeRoomActivity(
  sessionId: SessionId,
  options: RoomActivityObservationOptions,
): ObservableSnapshot<readonly SessionPanelActivityItem[]> {
  let cachedState: RoomState | undefined
  let cachedRevision = -1
  let cachedVisible: boolean | undefined
  let cached: readonly SessionPanelActivityItem[] = []
  return {
    getSnapshot: () => {
      const state = options.store.getCached(sessionId)
      const revision = options.locale.getSnapshot().revision
      const visible = options.visible(sessionId)
      if (state !== cachedState || revision !== cachedRevision || visible !== cachedVisible) {
        cachedState = state
        cachedRevision = revision
        cachedVisible = visible
        cached = state === undefined || !visible ? [] : roomActivityItems(state, sessionId, {
          openHandler: options.openHandler,
          stopHandler: options.stopHandler,
          t: options.t,
        })
      }
      return cached
    },
    subscribe: (listener) => {
      void options.store.ensure(sessionId).catch(() => {})
      const offs = [options.store.subscribe(listener), options.locale.subscribe(listener)]
      return () => { for (const off of offs) off() }
    },
  }
}
