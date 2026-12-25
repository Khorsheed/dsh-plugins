import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { ContextPressureProjection } from '@deepseek-ai/dsh-token-meter/client'
import type {} from '@deepseek-ai/dsh-token-meter/client'
import type { SessionContextSectionProps } from './contract.ts'
import css from './SessionContextSection.module.css'

interface ContextOccupancy {
  percent: number
  usedTokens: number
  contextWindow: number
}

function occupancyOf(pressure: ContextPressureProjection | undefined): ContextOccupancy | null {
  const usedTokens = pressure?.projectedTokens ?? pressure?.pressureTokens
  if (usedTokens === undefined || pressure?.contextWindow === undefined) return null
  return {
    percent: Math.min(100, Math.round(usedTokens / pressure.contextWindow * 100)),
    usedTokens,
    contextWindow: pressure.contextWindow,
  }
}

/** Format a compact token count without inventing extra precision. */
export function formatContextTokens(value: number): string {
  const scaled = (candidate: number): string => candidate >= 100
    ? String(Math.round(candidate))
    : String(Math.round(candidate * 10) / 10)
  if (value < 1_000) return String(value)
  if (value < 1_000_000) return `${scaled(value / 1_000)}k`
  return `${scaled(value / 1_000_000)}M`
}

/** Live context occupancy and composition for the host's session panel. */
export function SessionContextSection({
  sessionId, useProjection, canCompact, compactNow, openLatest, dismissOverlay, t,
}: SessionContextSectionProps): ReactNode {
  const pressure = useProjection('contextPressure')
  const breakdown = useProjection('contextBreakdown')
  const occupancy = occupancyOf(pressure)
  const unavailable = occupancy === null
  const [compactAvailable, setCompactAvailable] = useState(false)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const operation = useRef(0)

  useEffect(() => {
    const current = ++operation.current
    setCompactAvailable(false)
    setBusy(false)
    setDone(false)
    setError(null)
    if (unavailable) return () => { operation.current += 1 }
    void canCompact().then(
      available => { if (operation.current === current) setCompactAvailable(available) },
      () => { if (operation.current === current) setCompactAvailable(false) },
    )
    return () => { operation.current += 1 }
  }, [sessionId, canCompact, unavailable])

  if (occupancy === null) return null
  const rows = breakdown === undefined ? [] : [
    { key: 'systemTokens' as const, label: t('context.system'), className: css.system },
    { key: 'toolsTokens' as const, label: t('context.tools'), className: css.tools },
    { key: 'messageTokens' as const, label: t('context.messages'), className: css.messages },
  ]
  const breakdownTotal = rows.reduce((sum, row) => sum + breakdown![row.key], 0)
  const segments = breakdownTotal === 0
    ? [{ key: 'total', className: css.total, width: occupancy.percent }]
    : rows.map(row => ({ key: row.key, className: row.className, width: occupancy.percent * breakdown![row.key] / breakdownTotal }))
  const percent = t('context.used', { percent: String(occupancy.percent) })

  const compact = (): void => {
    if (busy) return
    const current = ++operation.current
    setBusy(true)
    setDone(false)
    setError(null)
    void compactNow().then(failure => {
      if (operation.current !== current) return
      setBusy(false)
      if (failure === null) setDone(true)
      else setError(failure)
    }, (cause: unknown) => {
      if (operation.current !== current) return
      setBusy(false)
      setError(cause instanceof Error ? cause.message : String(cause))
    })
  }

  return (
    <div className={css.root}>
      <div className={css.headline}>
        <strong>{percent}</strong>
        <span>~{formatContextTokens(occupancy.usedTokens)} / {formatContextTokens(occupancy.contextWindow)}</span>
      </div>
      <div className={css.track} role="img" aria-label={t('context.aria', { percent: String(occupancy.percent) })} title={t('context.hint')}>
        {segments.filter(segment => segment.width > 0).map(segment => (
          <i key={segment.key} className={segment.className} style={{ width: `${segment.width}%` }} />
        ))}
      </div>
      {rows.length > 0 && (
        <div className={css.rows}>
          {rows.map(row => (
            <div className={css.row} key={row.key}>
              <span className={css.label}><i className={row.className} />{row.label}</span>
              <span>~{formatContextTokens(breakdown![row.key])}</span>
            </div>
          ))}
        </div>
      )}
      <div className={css.actions} data-single={!compactAvailable}>
        {compactAvailable && (
          <button type="button" className={css.button} disabled={busy} aria-busy={busy} onClick={compact}>
            {t(busy ? 'context.compacting' : 'context.compact')}
          </button>
        )}
        <button type="button" className={`${css.button} ${css.details}`} onClick={() => { dismissOverlay(); openLatest() }}>
          {t('context.details')}
        </button>
      </div>
      {done && <div className={css.success} role="status">{t('context.compactDone')}</div>}
      {error !== null && <div className={css.error} role="alert">{t('context.compactFailed')}<span>{error}</span></div>}
    </div>
  )
}
