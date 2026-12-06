import { useCallback, useEffect, useRef, useState } from 'react'
import type { SessionTrend } from '../types.ts'
import type { InspectorTabProps } from './contract.ts'
import { requestNumberText, cachePct, fmtK, fmtSpan, gapShown, inputTotal, turnNumber, type TurnGap } from './aggregate.ts'
import css from './InspectorPanel.module.css'

type TrendRequest = SessionTrend['requests'][number]

/** The bar scale: the 95th percentile of the inputs (at least 1). */
export function scaleOf(values: readonly number[]): number {
  const sorted = values.filter(v => v > 0).sort((a, b) => a - b)
  if (sorted.length === 0) return 1
  return Math.max(1, sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)]!)
}
type TrendTurn = SessionTrend['turns'][number]
const isCompaction = (scopeId: string) => scopeId.startsWith('compaction:')
/** Smallest cell a turn may shrink to (one label); below it the map scrolls. */
const MIN_CELL = 22
/** A turn's cell grows with its request count past this many. */
const CELL_SHARE = 3

/** Bar width that fits every request across the map (2–6px). */
function fitWidth(box: number, requests: number, turns: number): number {
  if (requests === 0 || box === 0) return 6
  return Math.max(2, Math.min(6, Math.floor((box - turns * 8) / requests) - 2))
}

/**
 * The session map: the main conversation's requests across turns, filling
 * the panel width on one baseline. Each turn is a cell (wider when it holds
 * more requests); the current turn is a tinted band with its number in
 * bold. A run of turns not loaded shows as a narrow cell with its range;
 * clicking it loads 30 turns in that direction. A dashed line marks where a
 * compaction happened and opens it; the
 * turn's other participants show as tabs below the map, not on it.
 */
export function Trend({
  data,
  turnSeq,
  selectedSeq,
  scopeId,
  scopeLabel,
  onSelect,
  gaps = [],
  onLoadGap,
  t,
}: {
  readonly data: SessionTrend
  readonly turnSeq: number | null
  readonly selectedSeq: number | null
  readonly scopeId: string
  readonly scopeLabel: string
  readonly onSelect: (turnSeq: number, seq: number, scopeId: string) => void
  /** Runs of turns the log holds but the panel has not loaded. */
  readonly gaps?: readonly TurnGap[]
  readonly onLoadGap?: ((gap: TurnGap) => void) | undefined
  readonly t: InspectorTabProps['t']
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [scroll, setScroll] = useState({ left: 0, max: 0 })
  const updateScroll = useCallback(() => {
    const el = ref.current
    if (!el) return
    const max = Math.max(0, el.scrollWidth - el.clientWidth)
    const left = Math.max(0, Math.min(max, el.scrollLeft))
    setScroll(previous => previous.left === left && previous.max === max ? previous : { left, max })
  }, [])
  useEffect(() => {
    const el = ref.current
    if (!el) return
    setWidth(el.clientWidth)
    updateScroll()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(entries => {
      setWidth(entries[0]?.contentRect.width ?? el.clientWidth)
      updateScroll()
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [updateScroll])
  useEffect(() => {
    const el = ref.current,
      current = el?.querySelector<HTMLElement>('[data-current="true"]')
    if (el && current && el.scrollWidth > el.clientWidth)
      el.scrollLeft = current.offsetLeft - el.clientWidth / 2 + current.offsetWidth / 2
    updateScroll()
  }, [turnSeq, scopeId, data, width, updateScroll])

  const main = scopeId === 'main'
  // On the session map a room round's member runs stand where the main turn would.
  const rounds = new Set(main ? data.turns.filter(turn => turn.room !== undefined).map(turn => turn.turnSeq) : [])
  // A member CLI's subagents called from this view count in its turns' bars, drawn apart (dashed).
  const requests = data.requests.filter(r => r.scopeId === scopeId || r.spawnedFrom === scopeId || rounds.has(r.turnSeq))
  const compactions = main ? data.requests.filter(r => isCompaction(r.scopeId)) : []
  const turns = data.turns.filter(turn => requests.some(r => r.turnSeq === turn.turnSeq))
  // The scale is the 95th percentile, not the maximum: one outlier (a
  // mis-accounted request) no longer flattens every other bar. Bars above it
  // stop at full height with a cap mark; the title keeps the real value.
  const max = scaleOf(requests.map(r => (r.usage ? inputTotal(r.usage) : 0)))
  const barWidth = fitWidth(width, requests.length, turns.length)
  /** Compactions of this turn that happened right before `next` (or at the turn's end). */
  const dividersBefore = (turn: number, next: TrendRequest | undefined, previous: TrendRequest | undefined) =>
    compactions.filter(c => c.turnSeq === turn
      && (previous === undefined || c.startedAt >= previous.startedAt)
      && (next === undefined || c.startedAt < next.startedAt))
  const firstLoaded = Math.min(...turns.map(turn => turn.hostTurn ?? Number.POSITIVE_INFINITY))
  const gapCell = (gap: TurnGap) => {
    const shown = gapShown(gap)
    const label = t(gap.to < firstLoaded ? 'trend.loadOlder' : 'trend.loadNewer', { from: String(shown.from), to: String(shown.to) })
    return <button key={`gap-${gap.from}`} type="button" className={css.trendGap} title={label} aria-label={label} onClick={() => onLoadGap?.(gap)}>
      <span className={css.trendGapBars} aria-hidden="true">⋯</span>
      <span className={css.trendTurn}>{shown.from === shown.to ? shown.from : `${shown.from}–${shown.to}`}</span>
    </button>
  }
  /**
   * Coordinator handoffs, drawn before the first turn after them. Several in
   * one gap share ONE marker (side-by-side markers stack their labels):
   * it names who holds the room by that turn; the tooltip keeps the chain.
   */
  const handoffs = main ? [...data.handoffs ?? []].sort((a, b) => a.at - b.at) : []
  const handoffsBefore = (turn: TrendTurn) => {
    const batch: { at: number; name: string }[] = []
    while (handoffs.length > 0 && handoffs[0]!.at <= turn.startedAt) batch.push(handoffs.shift()!)
    const last = batch.at(-1)
    if (last === undefined) return []
    const label = batch.length === 1
      ? t('trend.handoff', { name: last.name })
      : t('trend.handoffMany', { name: last.name, count: String(batch.length - 1) })
    const title = batch.map(h => t('trend.handoff', { name: h.name })).join(' → ')
    return [<span key={`handoff-${last.at}`} className={css.trendHandoff} title={title} aria-label={title}><span>{label}</span></span>]
  }
  /** Gap cells that sit before a turn (all gaps ending before its number). */
  const placed = new Set<number>()
  const gapsBefore = (n: number | undefined) => n === undefined ? [] : gaps.filter(gap => !placed.has(gap.from) && gapShown(gap).to < n).map(gap => { placed.add(gap.from); return gapCell(gap) })
  const divider = (turn: number, c: TrendRequest) => <button key={c.seq} type="button" className={css.trendCompaction} title={t('trend.compaction')} aria-label={t('trend.compaction')} onClick={() => onSelect(turn, c.seq, c.scopeId)} />
  const officialUsage = data.official?.tokenUsage
  const usageUnreported = officialUsage !== undefined
    && officialUsage.uncachedInputTokens === 0 && officialUsage.outputTokens === 0
    && (officialUsage.cacheReadTokens ?? 0) === 0 && (officialUsage.cacheWriteTokens ?? 0) === 0
    && requests.length > 0 && requests.every(request => request.usage === undefined)

  return (
    <section aria-label={t('lens.trendScope', { scope: scopeLabel })}>
      <div ref={ref} className={css.trend} style={{ ['--trend-bar' as string]: `${barWidth}px` }} onScroll={updateScroll}>
        {turns.map((turn) => {
          const rows = requests.filter(r => r.turnSeq === turn.turnSeq)
          const minWidth = Math.max(MIN_CELL, rows.length * (barWidth + 3) + 8)
          return [
            ...gapsBefore(turnNumber(turn)),
            ...handoffsBefore(turn),
            <div key={turn.turnSeq} className={css.trendGroup} data-current={turnSeq === turn.turnSeq}
              style={{ flex: `${Math.max(1, rows.length / CELL_SHARE)} 1 ${minWidth}px`, minWidth }}>
              <div className={css.trendBars}>
                {rows.map((r, i) => {
                  const total = r.usage ? inputTotal(r.usage) : 0,
                    hit = r.usage ? cachePct(r.usage) : null
                  return [
                    ...dividersBefore(turn.turnSeq, r, rows[i - 1]).map(c => divider(turn.turnSeq, c)),
                    <button
                      key={r.seq}
                      type="button"
                      className={css.trendTarget}
                      data-selected={r.seq === selectedSeq}
                      aria-pressed={r.seq === selectedSeq}
                      aria-label={`${t('turn.label', { seq: String(turnNumber(turn) ?? turn.turnSeq) })} #${requestNumberText(r)} · ${hit ?? '—'}%`}
                      title={`#${requestNumberText(r)} · ${r.usage === undefined ? t('usage.unreported') : `${total} tok`} · ${hit ?? '—'}%`}
                      onClick={() => onSelect(turn.turnSeq, r.seq, r.scopeId)}
                    >
                      <span className={css.trendBar} data-unknown={hit === null} data-clipped={total > max} data-sub={r.spawnedFrom !== undefined || undefined} aria-hidden="true" style={{ height: `${Math.max(3, Math.min(1, total / max) * 40)}px` }}>
                        <i style={{ height: `${hit ?? 0}%` }} />
                      </span>
                    </button>,
                  ]
                })}
                {dividersBefore(turn.turnSeq, undefined, rows.at(-1)).map(c => divider(turn.turnSeq, c))}
              </div>
              <span className={css.trendTurn}>{turnNumber(turn) ?? '·'}</span>
            </div>,
          ]
        })}
        {gaps.filter(gap => !placed.has(gap.from)).map(gapCell)}
      </div>
      {scroll.max > 0 && <input
        type="range"
        className={css.trendScroll}
        aria-label={t('trend.scroll')}
        min={0}
        max={Math.round(scroll.max)}
        step={1}
        value={Math.round(scroll.left)}
        style={{ ['--trend-thumb' as string]: `${Math.max(24, Math.round(width * width / (width + scroll.max)))}px` }}
        onChange={event => {
          const left = Number(event.currentTarget.value)
          if (ref.current) ref.current.scrollLeft = left
          setScroll(previous => ({ ...previous, left }))
        }}
      />}
      {requests.length === 0 && <span className={css.trendLabel}>{t('lens.trendEmpty')}</span>}
      {data.official !== undefined && <span className={css.trendLabel} role="note">{t(usageUnreported ? 'trend.officialTotalsUnreported' : 'trend.officialTotals', {
        turns: data.official.session?.turns ?? '—',
        steps: data.official.session?.steps ?? '—',
        input: fmtK((data.official.tokenUsage?.uncachedInputTokens ?? 0) + (data.official.tokenUsage?.cacheReadTokens ?? 0) + (data.official.tokenUsage?.cacheWriteTokens ?? 0)),
        output: fmtK(data.official.tokenUsage?.outputTokens ?? 0),
        model: data.official.session === undefined ? '—' : fmtSpan(data.official.session.llmMs),
        tools: data.official.session === undefined ? '—' : fmtSpan(data.official.session.toolMs),
      })}</span>}
    </section>
  )
}
