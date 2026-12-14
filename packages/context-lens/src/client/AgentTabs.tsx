/** Keep the natural tab row measurable while a compact selector is visible. */
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { AgentScopeOverview, ListTurnsResult, RequestLink } from '../types.ts'
import { requestNumberText } from './aggregate.ts'
import { selfRoundLabel, unrecordedText } from './RoomRecords.tsx'
import type { InspectorTabProps } from './contract.ts'
import css from './AgentTabs.module.css'
type T = InspectorTabProps['t']

export interface AgentTabsProps {
  readonly scopes: readonly AgentScopeOverview[]
  readonly value: string
  readonly onSelect: (scopeId: string) => void
  readonly onOpenRequest: (link: RequestLink) => void
  readonly t: T
  /** The room's decision-model calls this turn: a 房间 tab after the agents when positive. */
  readonly roomCount?: number | undefined
}

function labelOf(scope: AgentScopeOverview, t: T): string {
  if (scope.kind === 'main') return t('scope.mainName')
  if (scope.kind === 'compaction') return t('tabs.compaction')
  // A member's self-started round beside the member in a room round: 「kimi · 后台任务完成后继续 2」.
  if (scope.kind === 'subagent' && scope.continues !== undefined) {
    return selfRoundLabel({ ...scope, continues: scope.continues }, t)
  }
  return scope.label ?? scope.scopeId
}

/** 289K / 44.7K: the stats line's compact count. */
function compactTokens(n: number): string {
  const scaled = (v: number): string => v >= 100 ? String(Math.round(v)) : String(Math.round(v * 10) / 10)
  if (n < 1_000) return String(n)
  if (n < 1_000_000) return `${scaled(n / 1_000)}K`
  return `${scaled(n / 1_000_000)}M`
}

function Mark({ scope }: { readonly scope: AgentScopeOverview }): ReactNode {
  // Success is the norm; only a failure earns a mark.
  if (scope.status === 'failed') return <span className={css.bad} aria-hidden="true">✗</span>
  return null
}

function Tab({ scope, selected, onSelect, t }: { readonly scope: AgentScopeOverview; readonly selected: boolean; readonly onSelect: (id: string) => void; readonly t: T }): ReactNode {
  return <button type="button" role="tab" aria-selected={selected} className={css.tab} data-event={scope.kind === 'compaction' || undefined} onClick={() => onSelect(scope.scopeId)} title={labelOf(scope, t)}>
    <span className={css.label}>{labelOf(scope, t)}</span>
    <Mark scope={scope} />
    <span className={css.count}>{scope.requests.length}</span>
  </button>
}

/** How the selected view relates to the main conversation: facts with a jump, no explanations. */
function Relation({ scope, onOpenRequest, t }: { readonly scope: AgentScopeOverview; readonly onOpenRequest: (link: RequestLink) => void; readonly t: T }): ReactNode {
  const back = (link: RequestLink) => <button type="button" onClick={() => onOpenRequest(link)}>{t('rel.back', { seq: requestNumberText(link) })}</button>
  const parts: ReactNode[] = []
  if (scope.kind === 'compaction') {
    const c = scope.compaction
    if (c?.replacedCount !== undefined) parts.push(<span key="n">{t('rel.compacted', { count: String(c.replacedCount) })}</span>)
    // An external CLI member's: who started it, and the occupancy it left.
    if (c?.member !== undefined) {
      const m = c.member
      // In the 未归轮 group the compaction belongs to no round: never say "this round".
      const loose = scope.scopeId.startsWith('compaction:unattributed:')
      parts.push(<span key="m">{t(m.source === 'auto' ? loose ? 'rel.memberAutoLoose' : 'rel.memberAuto' : 'rel.memberManual', { name: m.name ?? '' })}</span>)
      if (m.beforeTokens !== undefined && m.afterTokens !== undefined) parts.push(<span key="t">{t('rel.memberTokens', { before: compactTokens(m.beforeTokens), after: compactTokens(m.afterTokens) })}</span>)
      // What the source does not report, as local-agent marked it: never filled in.
      if (m.unrecorded !== undefined && m.unrecorded.length > 0) parts.push(<span key="u">{t('rel.memberUnrecorded', { items: unrecordedText(m.unrecorded, t) })}</span>)
    } else if (c?.betweenTurns) parts.push(<span key="w">{t('rel.betweenTurns')}</span>)
    else if (c?.after) parts.push(<span key="w">{t('rel.after', { seq: requestNumberText(c.after) })}</span>, <span key="b">{back(c.after)}</span>)
  } else if (scope.cliSubagent !== undefined && scope.delegatedBy) {
    // A member CLI's own subagent: the request of the view whose call started it.
    const by = scope.cliSubagent.parentName ?? t('scope.mainName')
    parts.push(<span key="by">{t('rel.spawnedBy', { name: by, seq: requestNumberText(scope.delegatedBy) })}</span>, <span key="b">{back(scope.delegatedBy)}</span>)
  } else if (scope.delegatedBy) {
    parts.push(<span key="by">{t('rel.delegatedBy', { seq: requestNumberText(scope.delegatedBy) })}</span>, <span key="b">{back(scope.delegatedBy)}</span>)
  } else if (scope.continues?.startedBy !== undefined) {
    // A self-started round: the request whose tool call started the task (or its round's first request).
    const start = scope.continues.startedBy
    parts.push(<span key="by">{t(start.viaTask ? 'rel.startedByTask' : 'rel.startedByRound', { seq: requestNumberText(start) })}</span>, <span key="b">{back(start)}</span>)
  }
  return parts.length === 0 ? null : <div className={css.relation}>{parts}</div>
}

/** A member CLI's own subagents right after the view that called them (the order the response gave them). */
function afterCallers(agents: readonly AgentScopeOverview[]): AgentScopeOverview[] {
  const out = agents.filter(scope => scope.cliSubagent === undefined || !agents.some(other => other.scopeId === scope.cliSubagent!.parentScopeId))
  const placed = agents.filter(scope => !out.includes(scope))
  for (const child of placed) {
    const at = out.findIndex(scope => scope.scopeId === child.cliSubagent!.parentScopeId)
    let end = at + 1
    while (end < out.length && out[end]!.cliSubagent?.parentScopeId === child.cliSubagent!.parentScopeId) end += 1
    out.splice(end, 0, child)
  }
  return out
}

/** The 房间 tab's value (no agent scope carries it). */
export const ROOM_TAB = 'room:decisions'

export function AgentTabs({ scopes, value, onSelect, onOpenRequest, roomCount, t }: AgentTabsProps): ReactNode {
  const selected = scopes.find(scope => scope.scopeId === value) ?? scopes[0]
  const main = scopes.filter(scope => scope.kind === 'main')
  const others = [
    ...afterCallers(scopes.filter(scope => scope.kind === 'subagent').sort((a, b) => a.startedAt - b.startedAt)),
    ...scopes.filter(scope => scope.kind === 'compaction'),
  ]
  const items = [...main, ...others]
  const hasRoom = roomCount !== undefined && roomCount > 0
  const row = useRef<HTMLDivElement>(null)
  const [compact, setCompact] = useState(false)
  useLayoutEffect(() => {
    const element = row.current
    if (!element) return
    const measure = () => setCompact(element.clientWidth > 0 && element.scrollWidth > element.clientWidth + 1)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    for (const child of element.children) observer.observe(child)
    return () => observer.disconnect()
  }, [scopes, roomCount, value, t])
  return <div className={css.root}>
    <div ref={row} className={css.row} role="tablist" aria-label={t('tab.title')} aria-hidden={compact} data-compact={compact}>
      {items.map(scope => <Tab key={scope.scopeId} scope={scope} selected={value !== ROOM_TAB && scope.scopeId === selected?.scopeId} onSelect={onSelect} t={t} />)}
      {hasRoom && <button type="button" role="tab" data-event="true" aria-selected={value === ROOM_TAB} className={css.tab} onClick={() => onSelect(ROOM_TAB)}>
        <span className={css.label}>{t('room.tab')}</span>
        <span className={css.count}>{roomCount}</span>
      </button>}
    </div>
    {compact && <select className={css.select} aria-label={t('run.participants')} value={value} onChange={e => onSelect(e.target.value)}>
      {items.map(scope => <option key={scope.scopeId} value={scope.scopeId}>
        {labelOf(scope, t)}{scope.status === 'failed' ? ' ✗' : ''} · {scope.requests.length}
        {scope.delegatedBy ? ' · ' + t('rel.delegatedBy', { seq: requestNumberText(scope.delegatedBy) }) : ''}
      </option>)}
      {hasRoom && <option value={ROOM_TAB}>{t('room.tab')} · {roomCount}</option>}
    </select>}
    {selected && value !== ROOM_TAB && <Relation scope={selected} onOpenRequest={onOpenRequest} t={t} />}
  </div>
}

/** A session opened on its own that is another session's child. */
export function ParentLine({ parent, t }: { readonly parent: NonNullable<ListTurnsResult['parent']>; readonly t: T }): ReactNode {
  return <div className={css.parent}>
    <span className={css.muted}>{t('rel.parent')}</span>
    <b>{parent.title ?? parent.sessionId}</b>
    {parent.hostTurn !== undefined && <span className={css.muted}>· {t('rel.parentTurn', { turn: String(parent.hostTurn) })}</span>}
    {parent.label !== undefined && <span className={css.muted}>· {t('rel.parentLabel', { label: parent.label })}</span>}
  </div>
}
