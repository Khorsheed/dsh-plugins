import { useCallback, useEffect, useState } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { TUNNEL_PATH, type MobileTunnelState, type MobileTunnelStatus } from '../protocol.ts'
import type { zh } from './locales.ts'
import css from './TunnelConnectionSection.module.css'

const STATES = new Set<MobileTunnelState>(['off', 'starting', 'ready', 'recovering', 'error', 'unsupported'])
const LABELS: Record<MobileTunnelState, keyof typeof zh> = {
  off: 'tunnelEnable',
  starting: 'tunnelStarting',
  ready: 'tunnelDisable',
  recovering: 'tunnelRecovering',
  error: 'tunnelError',
  unsupported: 'tunnelUnsupportedHost',
}

function isStatus(value: unknown): value is MobileTunnelStatus {
  if (typeof value !== 'object' || value === null) return false
  const state = (value as { state?: unknown }).state
  return typeof state === 'string' && STATES.has(state as MobileTunnelState)
}

function originHost(origin: string | null): string | undefined {
  if (origin === null) return undefined
  try { return new URL(origin).host } catch { return undefined }
}

export function TunnelConnectionSection({ t }: PropsLocale<'mobile'>) {
  const [tunnel, setTunnel] = useState<MobileTunnelStatus>()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const load = useCallback(async (showError = false, signal?: AbortSignal) => {
    try {
      const response = await fetch(TUNNEL_PATH, { credentials: 'same-origin', cache: 'no-store', ...signal === undefined ? {} : { signal } })
      const result: unknown = await response.json().catch(() => undefined)
      if (signal?.aborted) return
      setTunnel(response.ok && isStatus(result) ? result : undefined)
      if (!response.ok && showError) setFailed(true)
      else setFailed(false)
    } catch {
      if (!signal?.aborted && showError) setFailed(true)
    }
  }, [])
  useEffect(() => {
    const controller = new AbortController()
    setBusy(true)
    void load(true, controller.signal).finally(() => { if (!controller.signal.aborted) setBusy(false) })
    return () => { controller.abort() }
  }, [load])
  useEffect(() => {
    if (tunnel?.state !== 'starting' && tunnel?.state !== 'recovering') return
    const controller = new AbortController()
    const poll = setInterval(() => { void load(false, controller.signal) }, 5_000)
    return () => { controller.abort(); clearInterval(poll) }
  }, [load, tunnel?.state])
  const act = async (action: 'enable' | 'disable') => {
    setBusy(true)
    setFailed(false)
    try {
      const response = await fetch(TUNNEL_PATH, {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action }),
      })
      const result: unknown = await response.json().catch(() => undefined)
      if (!response.ok || !isStatus(result)) throw new Error('unavailable')
      setTunnel(result)
      await load(true)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  const host = originHost(tunnel?.origin ?? null)
  const updated = tunnel?.originUpdatedAt === undefined ? undefined : new Date(tunnel.originUpdatedAt)
  const updatedText = updated !== undefined && Number.isFinite(updated.getTime())
    ? updated.toLocaleString(undefined, { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    : undefined
  const managed = tunnel !== undefined && tunnel.state !== 'off' && tunnel.state !== 'unsupported'
  const label = tunnel === undefined ? 'connectLoading' : LABELS[tunnel.state]
  const action = tunnel?.state === 'off'
    ? <button type="button" className={css.button} disabled={busy} onClick={() => { void act('enable') }}>{t('tunnelEnable')}</button>
    : managed
      ? <button type="button" className={css.button} disabled={busy} onClick={() => { void act('disable') }}>{t('tunnelDisable')}</button>
      : undefined
  return <section className={css.section} data-mobile-tunnel>
    <h3 className={css.heading}>{t('tunnelTitle')}</h3>
    <p className={css.description}>{t('tunnelExplainer')}</p>
    <div className={css.row}>
      <span className={css.rowTitle}>{t(label)}</span>
      {host !== undefined && <span className={css.rowMeta}>{host}</span>}
      {action !== undefined && <span className={css.rowAction}>{action}</span>}
    </div>
    {tunnel?.state === 'error' && tunnel.detail !== undefined && <p className={css.detail}>{tunnel.detail}</p>}
    {updatedText !== undefined && <p className={css.description}>{t('connectOriginUpdated')}<time dateTime={tunnel?.originUpdatedAt}>{updatedText}</time></p>}
    {failed && <p role="alert" className={css.error}>{t('connectError')}</p>}
    {busy && <p role="status" className={css.description}>{t('connectLoading')}</p>}
    {tunnel === undefined && !busy && <button type="button" className={css.button} onClick={() => { void load(true) }}>{t('directoryRetry')}</button>}
    {tunnel?.state === 'unsupported' && tunnel.reason === 'no-cloudflared' && <p className={css.description}>{t('tunnelNoCloudflared')}</p>}
  </section>
}
