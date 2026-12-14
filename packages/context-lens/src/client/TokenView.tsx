/** Request navigation and the selected capture's structured / JSON detail. */
import { Fragment, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { AgentScopeOverview, CapturedRequest, MemberRun, RequestLink, RequestListItem } from '../types.ts'
import { requestNumberText, aggregateCategories, cachePct, duplicateStats, fmt, fmtSpan, fmtK, inputTotal, summaryText, type CompositionFilter } from './aggregate.ts'
import type { InspectorTabProps } from './contract.ts'
import { CacheFacts, RequestFacts } from './RequestFacts.tsx'
import { SearchFacts } from './SearchFacts.tsx'
import { RawView } from './RawView.tsx'
import { Exchange, SegmentBlocks, categoryLabelKey, type SegmentBlocksProps } from './SegmentBlocks.tsx'
import { groupRuns, LegacyFacts, RunOrigin, RunPicker, type RunGroup } from './RunPicker.tsx'
import css from './TokenView.module.css'
type T = InspectorTabProps['t']

function RequestCard({ request: r, selected, onSelect, t }: {
  readonly request: RequestListItem; readonly selected: boolean
  readonly onSelect: (seq: number) => void; readonly t: T
}) {
  const card = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const item = card.current, rail = item?.parentElement
    if (!selected || !item || !rail) return
    const viewport = rail.getBoundingClientRect(), rect = item.getBoundingClientRect()
    if (rect.left < viewport.left) rail.scrollLeft += rect.left - viewport.left
    else if (rect.right > viewport.right) rail.scrollLeft += rect.right - viewport.right
    if (rect.top < viewport.top) rail.scrollTop += rect.top - viewport.top
    else if (rect.bottom > viewport.bottom) rail.scrollTop += rect.bottom - viewport.bottom
  }, [selected, r.seq])
  const pct = r.usage === undefined ? null : cachePct(r.usage)
  return <button ref={card} type="button" className={selected ? css.reqItemSel : css.reqItem} title={r.requestNumber === undefined && r.responseSummary.kind !== 'compaction' ? t('req.numberUnknown') : undefined} aria-label={`${r.responseSummary.kind === 'compaction' ? '' : `#${requestNumberText(r)} · `}${summaryText(r.responseSummary, t('resp.directAnswer'), t('compaction.title'), t('resp.thinking'))}`} aria-pressed={selected} onClick={() => onSelect(r.seq)}>
    <span className={css.reqName}>{r.responseSummary.kind !== 'compaction' && <span>#{requestNumberText(r)} · </span>}{summaryText(r.responseSummary, t('resp.directAnswer'), t('compaction.title'), t('resp.thinking'))}</span>
    <span className={css.reqHit} data-low={pct === 0}>{pct === null ? '—' : `${pct.toFixed(1)}%`}</span>
    {/* No usage on a settled ok row is a mirror fold (e.g. a pure-thinking segment), not a failure — only an actual failed status earns the label. */}
    <span className={css.reqIo}>{r.usage ? `${fmtK(inputTotal(r.usage))} → ${fmtK(r.usage.outputTokens)}` : r.status === 'streaming' ? t('req.streaming') : r.status === 'failed' ? t('req.failed') : '—'}</span>
    <span className={css.reqTime} title={r.startUnrecorded === true ? t('req.startUnrecorded') : undefined}>{r.totalMs === undefined ? '—' : fmtSpan(r.totalMs)}</span>
    {/* Only a whole-round usage exists (codex exec): it is not this call's. */}
    {r.roundTotal === true && <span className={css.reqFlag}>{t('req.roundTotal')}</span>}
    {(r.toolErrors ?? 0) > 0 && <span className={css.reqFlag}>{t('tool.failures')} {r.toolErrors}</span>}
    {r.status === 'failed' && <span className={css.reqFlag}>{t('req.failed')}</span>}
  </button>
}

/** The CLI subagents a request's tool calls started: 「派出 探索 →」, each opening its view. */
export function SpawnLinks({ spawns, onOpenScope, t }: { readonly spawns: RequestListItem['spawns']; readonly onOpenScope?: ((scopeId: string) => void) | undefined; readonly t: T }): ReactNode {
  if (spawns === undefined || spawns.length === 0 || onOpenScope === undefined) return null
  return <span className={css.spawns}>
    {spawns.map(spawn => <button key={spawn.scopeId} type="button" className={css.spawn} onClick={() => onOpenScope(spawn.scopeId)}>{t('req.spawn', { name: spawn.name })}</button>)}
  </span>
}

export interface TokenViewProps {
  readonly emptyRun?: MemberRun | undefined
  readonly onEmptyRun?: (run: MemberRun) => void
  readonly scopes?: readonly AgentScopeOverview[]
  readonly turnSeq?: number
  readonly scope: AgentScopeOverview
  /** Open another view of this turn (a CLI subagent this scope's request started). */
  readonly onOpenScope?: ((scopeId: string) => void) | undefined
  readonly onOpenRequest?: ((link: RequestLink) => void) | undefined
  /** Show a tool call in the conversation on the left; absent when this scope's calls are not there. */
  readonly onLocateCall?: ((callId: string, sourceTurn: number | undefined) => void) | undefined
  /** `onLocateCall` leaves for a room member's own session (the button says so). */
  readonly locateInMember?: boolean
  readonly onReturn?: (() => void) | undefined
  readonly selectedSeq: number | null
  readonly request: CapturedRequest | null
  readonly filterCat: CompositionFilter
  readonly previousResponseNumber: number | null
  readonly onSelect: (seq: number) => void
  readonly onToggleFilter: (category: Exclude<CompositionFilter, null>) => void
  /** A row to open and bring into view once (passed through to the composition). */
  readonly focus?: SegmentBlocksProps['focus']
  readonly onFocusApplied?: SegmentBlocksProps['onFocusApplied']
  readonly onFocusChange?: SegmentBlocksProps['onFocusChange']
  readonly t: T
}

export function TokenView({ scope, scopes = [], turnSeq = 0, emptyRun, onEmptyRun, selectedSeq, request, filterCat, previousResponseNumber, onSelect, onOpenRequest, onOpenScope, onLocateCall, locateInMember, onReturn, onToggleFilter, focus, onFocusApplied, onFocusChange, t }: TokenViewProps): ReactNode {
  const [raw, setRaw] = useState(false)
  const selectedItem = scope.requests.find(r => r.seq === selectedSeq) ?? scope.requests[0]
  const groups = useMemo(() => groupRuns(scope), [scope])
  const active = groups.find(g => emptyRun ? g.run === emptyRun : g.requests.some(r => r.seq === selectedSeq)) ?? groups[0]
  const pick = (group: RunGroup, seq: number | undefined) => {
    if (seq === undefined) onEmptyRun?.(group.run)
    else onSelect(seq)
  }
  const cats = request === null ? [] : aggregateCategories(request).filter(c => c.chars > 0)
  const totalChars = cats.reduce((n, c) => n + c.chars, 0)
  const duplicates = duplicateStats(request ? [...request.segments.system, ...request.segments.history, ...request.segments.added] : [])
  return <div className={css.md}>
    <div className={css.rail}>
      {active && <RunPicker groups={groups} index={groups.indexOf(active)} selected={selectedSeq} count={scope.requests.length} onPick={pick} t={t} />}
      <nav className={css.reqList} aria-label={t('view.token')}>
        {(active?.requests ?? scope.requests).map(r => <Fragment key={r.seq}>
          <RequestCard request={r} selected={selectedItem?.seq === r.seq} onSelect={onSelect} t={t} />
          <SpawnLinks spawns={r.spawns} onOpenScope={onOpenScope} t={t} />
        </Fragment>)}
      </nav>
    </div>
    <div className={css.reqDetail} key={active?.run.id} data-lens-detail="">
      {onReturn && <button type="button" className={css.jsonToggle} onClick={onReturn}>← {t('compaction.return')}</button>}
      {active ? <RunOrigin group={active} scope={scope} scopes={scopes} turnSeq={turnSeq} onOpen={onOpenRequest} t={t} /> : <LegacyFacts scope={scope} t={t} />}
      {active && !active.requests.length ? <div className={css.stateNote}>{t('state.noRequests')}</div>
        : request === null || selectedItem === undefined || request.seq !== selectedItem.seq ? <div className={css.stateNote} role="status">{t('state.loading')}</div> : <>
        <RequestFacts request={request} t={t} raw={raw} onToggleRaw={() => setRaw(v => !v)} />
        <SearchFacts requests={scope.searchRequests ?? []} t={t} />
        {raw ? <RawView request={request} t={t} /> : <>
          {request.compaction && <div className={css.prefix}>
            <b>{t('compaction.title')}{request.compaction.hostTurn === undefined ? '' : ` · ${t('lens.sourceTurn', { turn: String(request.compaction.hostTurn) })}`}</b>
            {request.compaction.replacedCount !== undefined && <span>{t(request.compaction.applied ? 'compaction.replaced' : 'compaction.selected', { count: String(request.compaction.replacedCount) })}</span>}
            {request.compaction.source !== undefined && request.compaction.beforeTokens !== undefined && request.compaction.afterTokens !== undefined
              && <span>{t('compaction.cliTokens', { before: fmt(request.compaction.beforeTokens), after: fmt(request.compaction.afterTokens) })}</span>}
            {request.compaction.inputPartial && (request.compaction.source !== undefined
              ? <span title={t('compaction.cliPartial')}>{t(request.compaction.source === 'auto' ? 'compaction.cliAuto' : 'compaction.cliManual')} ⓘ</span>
              : <span title={t('compaction.partial')}>{t('compaction.partialShort')} ⓘ</span>)}
            {request.compaction.before && onOpenRequest && <button type="button" className={css.jsonToggle} onClick={() => onOpenRequest(request.compaction!.before!)}>{t('compaction.before')} ↗</button>}
          </div>}
          <CacheFacts request={request} onOpenRequest={onOpenRequest} onShowCategory={category => { if (filterCat !== category) onToggleFilter(category) }} t={t} />
          <Exchange key={`${request.scopeId}-${request.seq}`} request={request} previousResponseNumber={previousResponseNumber} onOpenRequest={onOpenRequest} t={t}
            outputExtra={<SpawnLinks spawns={selectedItem.spawns} onOpenScope={onOpenScope} t={t} />} />
          <section aria-label={t('lens.composition')}>
            <div className={css.sectionTitle}><h3>{t(request.compaction?.inputPartial ? 'compaction.region' : 'lens.composition')}</h3><span>{t('chain.chars', { count: fmt(totalChars) })}</span><abbr className={css.info} title={t('lens.compositionHint')}>i</abbr></div>
            <div className={css.stack}>
              <div className={css.catbar} aria-hidden="true">
                {cats.map(c => <i key={c.category} data-cat={c.category} data-off={filterCat !== null && filterCat !== '__dup' && filterCat !== c.category} style={{ flex: `${c.chars} 1 0` }} />)}
              </div>
              <div className={css.legend}>
                {cats.map(c => <button key={c.category} type="button" className={css.legendItem} data-off={filterCat !== null && filterCat !== c.category} aria-pressed={filterCat === c.category} onClick={() => onToggleFilter(c.category)}>
                  <i className={css.dot} data-cat={c.category} />{t(categoryLabelKey(c.category))}<span>{(c.chars / totalChars * 100).toFixed(1)}%</span>
                </button>)}
                {duplicates.extraChars > 0 && <button type="button" className={css.legendItem} data-off={filterCat !== null && filterCat !== '__dup'} aria-pressed={filterCat === '__dup'} onClick={() => onToggleFilter('__dup')}>
                  <span className={css.badge}>×N</span>{t('lens.duplicates')}<span>{fmtK(duplicates.extraChars)}</span>
                </button>}
              </div>
              <SegmentBlocks key={`${request.scopeId}-${request.seq}`} request={request} filterCat={filterCat} onClearFilter={() => { if (filterCat !== null) onToggleFilter(filterCat) }} onRestoreFilter={filter => {
                if (filter === filterCat) return
                if (filter !== null) onToggleFilter(filter)
                else if (filterCat !== null) onToggleFilter(filterCat)
              }} previousResponseNumber={previousResponseNumber} onOpenRequest={onOpenRequest} onLocateCall={onLocateCall} locateInMember={locateInMember} focus={focus} onFocusApplied={onFocusApplied} onFocusChange={onFocusChange} t={t} />
            </div>
          </section>
        </>}
      </>}
    </div>
  </div>
}
