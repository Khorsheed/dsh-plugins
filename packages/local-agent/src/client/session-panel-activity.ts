import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { SessionPanelActivityItem } from '@deepseek-ai/dsh-client-ui-session-panel/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { LocalAgentMemberContext } from '../types.ts'
import type { MemberContextStore } from './member-tools.ts'
import type { NS } from './locales.ts'

export const LOCAL_AGENT_ACTIVITY_ID = 'local-agent-runs'

type CatalogEntry = NonNullable<SessionListState['projectionsBySession'][SessionId]['values']['subagentCatalog']>[number]
type ExternalEntry = Extract<CatalogEntry, { readonly mode: 'external' }>
type EntryRow = { readonly entry: ExternalEntry; readonly parentId: SessionId }

function externalEntries(list: SessionListState, rootId: SessionId, prepare?: (parentId: SessionId) => void): EntryRow[] {
  const rows = new Map<SessionId, EntryRow>()
  const catalogVisited = new Set<string>([rootId])
  const nativeChildren = new Set<SessionId>()
  const visitCatalog = (parentId: SessionId): void => {
    prepare?.(parentId)
    for (const entry of list.projectionsBySession[parentId]?.values.subagentCatalog ?? []) {
      if (catalogVisited.has(entry.id)) continue
      catalogVisited.add(entry.id)
      if (entry.mode === 'external') rows.set(entry.id, { entry, parentId })
      else {
        nativeChildren.add(entry.id)
        visitCatalog(entry.id)
      }
    }
  }
  visitCatalog(rootId)
  const summaryVisited = new Set<string>([rootId])
  const visitSummaries = (parentId: SessionId): void => {
    for (const summary of Object.values(list.byId)) {
      if (summary.origin !== 'subagent' || summary.parentId !== parentId) continue
      if (!rows.has(summary.id) && !nativeChildren.has(summary.id)) {
        rows.set(summary.id, {
          entry: {
            id: summary.id, mode: 'external',
            label: summary.displayTitle || summary.title || summary.id,
            createdAt: summary.updatedAt,
          },
          parentId,
        })
      }
      if (!summaryVisited.has(summary.id)) {
        summaryVisited.add(summary.id)
        visitSummaries(summary.id)
      }
    }
  }
  visitSummaries(rootId)
  return [...rows.values()]
}

function tokenTotal(summary: SessionListState['byId'][SessionId] | undefined): number | undefined {
  const usage = summary?.projectionValues?.tokenUsage
  return usage === undefined ? undefined
    : usage.uncachedInputTokens + usage.outputTokens + usage.cacheReadTokens + usage.cacheWriteTokens
}

type LocalAgentActivityItem = SessionPanelActivityItem & { readonly mergePriority?: number }

export interface LocalAgentActivityActions {
  readonly readContext: (childId: string) => LocalAgentMemberContext | null | undefined
  readonly openHandler: (childId: SessionId, parentId: SessionId) => () => void
  readonly stopHandler: (childId: SessionId) => () => Promise<boolean>
  readonly t: TranslateNS<typeof NS>
}

export function localAgentActivityItems(
  list: SessionListState,
  rootId: SessionId,
  actions: LocalAgentActivityActions,
): LocalAgentActivityItem[] {
  return externalEntries(list, rootId).flatMap(({ entry, parentId }) => {
    const summary = list.byId[entry.id]
    const context = actions.readContext(entry.id)
    if (context === null) return []
    const running = context?.state === 'running' || context?.state === 'compacting'
    const timing = summary?.projectionValues?.subagentTiming
    const completed = !running && timing?.lastTurnCompleted === true
    const text = context?.label || entry.label || entry.name || summary?.title || context?.harnessDisplayName || entry.id
    const tokens = tokenTotal(summary)
    const durationMs = running || timing === undefined ? undefined
      : timing.active === undefined ? timing.settledMs
        : timing.settledMs + Math.max(0, timing.active.through - timing.active.since)
    const description = [
      ...entry.name === undefined || entry.name === text ? [] : [entry.name],
      ...context?.harnessDisplayName === undefined ? [] : [context.harnessDisplayName],
      ...context?.caller === 'room' ? [actions.t('activity.source.room')] : [],
    ]
    return {
      id: entry.id,
      mergePriority: 10,
      status: running ? 'running' : completed ? 'done' : 'inactive',
      text,
      time: running ? timing?.active?.since
        : completed ? timing?.lastTurnEndedAt ?? summary?.updatedAt ?? null
          : timing?.lastTurnEndedAt ?? null,
      ...running ? {} : { weight: 0 },
      action: { kind: 'goto', onClick: actions.openHandler(entry.id, parentId) },
      ...running && context !== null ? { onStop: actions.stopHandler(entry.id) } : {},
      details: {
        title: text,
        statusText: context?.state === 'compacting' ? actions.t('member.context.compacting')
          : running ? actions.t('inbox.status.running')
            : completed ? actions.t('inbox.status.done') : actions.t('activity.inactive'),
        ...description.length === 0 ? {} : { description },
        ...tokens === undefined && durationMs === undefined ? {} : { usage: { tokens, durationMs } },
      },
    }
  })
}

export interface LocalAgentActivityObservationOptions {
  readonly sessions: {
    readonly list: ObservableSnapshot<SessionListState>
    refreshProjections?: (parentId: SessionId) => Promise<void>
  }
  readonly contexts: Pick<MemberContextStore, 'get' | 'subscribe'>
  readonly locale: {
    getSnapshot(): { readonly revision: number }
    subscribe(listener: () => void): () => void
  }
  readonly openHandler: LocalAgentActivityActions['openHandler']
  readonly stopHandler: LocalAgentActivityActions['stopHandler']
  readonly t: LocalAgentActivityActions['t']
}

export function observeLocalAgentActivity(
  sessionId: SessionId,
  options: LocalAgentActivityObservationOptions,
): ObservableSnapshot<readonly SessionPanelActivityItem[]> {
  let cachedList: SessionListState | undefined
  let cachedRevision = -1
  let cachedContexts = -1
  let contextVersion = 0
  let cached: readonly SessionPanelActivityItem[] = []
  const read = (): SessionPanelActivityItem[] => localAgentActivityItems(options.sessions.list.getSnapshot(), sessionId, {
    readContext: options.contexts.get,
    openHandler: options.openHandler,
    stopHandler: options.stopHandler,
    t: options.t,
  })
  return {
    getSnapshot: () => {
      const list = options.sessions.list.getSnapshot()
      const revision = options.locale.getSnapshot().revision
      if (list !== cachedList || revision !== cachedRevision || contextVersion !== cachedContexts) {
        cachedList = list
        cachedRevision = revision
        cachedContexts = contextVersion
        cached = read()
      }
      return cached
    },
    subscribe: (listener) => {
      const prepared = new Set<SessionId>()
      const prepare = (parentId: SessionId): void => {
        if (prepared.has(parentId) || options.sessions.refreshProjections === undefined) return
        prepared.add(parentId)
        void options.sessions.refreshProjections(parentId).catch(() => {})
      }
      let subscriptions = new Map<SessionId, () => void>()
      const sync = (): void => {
        const next = new Map<SessionId, () => void>()
        for (const { entry } of externalEntries(options.sessions.list.getSnapshot(), sessionId, prepare)) {
          next.set(entry.id, subscriptions.get(entry.id) ?? options.contexts.subscribe(entry.id, () => {
            contextVersion += 1
            listener()
          }))
        }
        for (const [id, off] of subscriptions) if (!next.has(id)) off()
        subscriptions = next
      }
      let initializing = true
      const changed = (): void => {
        sync()
        if (!initializing) listener()
      }
      const offs = [options.sessions.list.subscribe(changed), options.locale.subscribe(listener)]
      sync()
      initializing = false
      return () => {
        for (const off of offs) off()
        for (const off of subscriptions.values()) off()
        subscriptions.clear()
      }
    },
  }
}
