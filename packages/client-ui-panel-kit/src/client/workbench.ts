import type { ComponentType } from 'react'

export interface Destination {
  label: string
  /** Resolve the original panel's navigation parameters. Older Web-only entries return an opener. */
  prepare(signal: AbortSignal): Promise<object | null>
}

export interface Project {
  id: string
  objectId?: string
  /** Empty until a user explicitly opens a project without a conversation. */
  sessionId: string
  title: string
  subtitle?: string | undefined
  workspaceId?: string | undefined
  /** Only called for a newly allocated background session. */
  bind?(sessionId: string): Promise<void>
  /** Map a successful, correlated worker tool result to this object's own navigation. */
  result?(tool: string, content: readonly { type: string, text?: string }[]): Destination | undefined
  focus?(): { view: string, station?: string, quiz?: string } | undefined
  watchFocus?(refresh: () => void): () => void
  context?(signal: AbortSignal): Promise<readonly string[] | undefined>
  actions: readonly Destination[]
}

export interface Workbench {
  id: string
  owner: string
  kind: string
  title(): string
  factory?: string
  preset?: string
  utility?: boolean
  launch?(): boolean
  pageSize?: number
  icon?: ComponentType<{ size: number }>
  list(sessionIds: readonly string[], signal: AbortSignal): Promise<readonly Project[]>
}

interface Scope {
  slots: { registerFactory?(options: object, component: unknown): () => void }
  effect(run: () => () => void, label: string): void
  inject?(keys: string[], run: (scope: Scope) => void): void
  get(name: string): { register(entry: Workbench): () => void } | undefined
}

/** Optional service. Registration, rendering and disposal stay with the contributing plugin. */
export function offerWorkbench(context: unknown, entry: Workbench, panel?: { options: object, component: unknown }) {
  if ((globalThis as { __DSH_COLLABORATION_MEMBER__?: unknown }).__DSH_COLLABORATION_MEMBER__) return
  const ctx = context as Scope
  ctx.inject?.(['personalWorkbench'], scope => {
    const desk = scope.get('personalWorkbench')
    if (!desk?.register) return
    const factory = entry.factory ?? 'workbench.' + entry.id
    if (panel) {
      if (!ctx.slots.registerFactory) return
      scope.effect(() => ctx.slots.registerFactory!({ ...panel.options, name: factory, scope: 'session' }, panel.component),
        entry.id + ': project panel')
    }
    scope.effect(() => desk.register(panel ? { ...entry, factory } : entry), entry.id + ': project catalog')
  })
}

export function destination(label: string, params: object): Destination {
  return { label, async prepare(signal) { return signal.aborted ? null : params } }
}

/** Preserve the mode-owned order. Only conversations in the host-visible set can become targets. */
export function projectRows(objectId: string, sessionIds: readonly string[], data: Omit<Project, 'id' | 'objectId' | 'sessionId'>): Project[] {
  return (sessionIds.length ? sessionIds : ['']).map(sessionId => ({
    ...data, objectId, sessionId, id: JSON.stringify([objectId, sessionId]),
  }))
}
