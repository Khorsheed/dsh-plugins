import type { ISessions, SessionListState, SessionSummary } from '@deepseek-ai/dsh-api-session-controller/client'
import type { IWorkspaces } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { UiWorkspace } from '@deepseek-ai/dsh-client-ui-workspace/client'

type SessionId = SessionSummary['id']

/** The session the main view shows: the row the main view retains. */
export function mainSessionId(list: SessionListState): SessionId | undefined {
  return Object.values(list.byId).find(summary =>
    ((summary.retainedBy as { mainView?: number } | undefined)?.mainView ?? 0) > 0)?.id
}

export interface NavigationCapabilities {
  recentTitles?: import('./recentTitles.ts').RecentTitles
  sessions: ISessions
  workspaces: IWorkspaces
  workspace: UiWorkspace
}

export type LibraryGrouping = 'time' | 'workspace'
export const GROUPING_KEY = 'dsh.mobile.grouping'
export const SESSION_PAGE_SIZE = 50
export interface SessionGroup { key: string; label: string; rows: SessionSummary[]; total: number }

/** Group an ordered projection without joining different directories with the same basename. */
export function groupSessions(rows: SessionSummary[], mode: LibraryGrouping, labels: { today: string; yesterday: string; earlier: string; workspace: string }, now = new Date()): SessionGroup[] {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime()
  const groups = new Map<string, SessionGroup>()
  for (const row of rows) {
    const key = mode === 'workspace' ? row.cwd || '' : row.updatedAt >= today ? 'today' : row.updatedAt >= yesterday ? 'yesterday' : 'earlier'
    let group = groups.get(key)
    if (!group) {
      const label = mode === 'workspace' ? key.split(/[\\/]/).filter(Boolean).at(-1) || labels.workspace : labels[key as 'today' | 'yesterday' | 'earlier']
      group = { key, label, rows: [], total: 0 }; groups.set(key, group)
    }
    group.rows.push(row)
    group.total++
  }
  if (mode === 'workspace') {
    const counts = new Map<string, number>()
    for (const group of groups.values()) counts.set(group.label, (counts.get(group.label) ?? 0) + 1)
    for (const group of groups.values()) if ((counts.get(group.label) ?? 0) > 1 && group.key) group.label = group.key
  }
  return [...groups.values()]
}

export function pageSessionGroups(groups: SessionGroup[], limit: number): SessionGroup[] {
  let remaining = limit
  return groups.flatMap(group => {
    const rows = group.rows.slice(0, remaining)
    remaining -= rows.length
    return rows.length ? [{ ...group, rows }] : []
  })
}

/** Optional official services can disappear without removing basic mobile presentation. */
export class OptionalCapability<T> {
  private value: T | undefined
  private listeners = new Set<() => void>()
  readonly getSnapshot = () => this.value
  readonly subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  set(value: T | undefined) {
    this.value = value
    for (const listener of this.listeners) listener()
  }
}

export class MobileNavigation extends OptionalCapability<NavigationCapabilities> {}

export interface WorkbenchLink {
  title(): string
  open(): void
  active: boolean
}

/** The Host owns metadata and membership; this projection only orders visible ordinary sessions. */
export function recentSessions(state: SessionListState, archived: readonly string[], query: string): SessionSummary[] {
  const hidden = new Set(archived)
  const term = query.trim().toLocaleLowerCase()
  const current = mainSessionId(state)
  return state.ids.flatMap(id => {
    const row = state.byId[id]
    if (!row || hidden.has(id) || row.origin === 'subagent' || (row.blank && id !== current)) return []
    if (term && !`${row.title ?? ''} ${row.displayTitle} ${row.cwd ?? ''}`.toLocaleLowerCase().includes(term)) return []
    return [row]
  }).sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id))
}
