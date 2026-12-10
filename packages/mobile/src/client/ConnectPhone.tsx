import { useEffect, useRef, useState } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { CONNECT_PATH, TUNNEL_PATH, type MobileConnectInfo, type MobileTunnelStatus } from '../protocol.ts'

function LoginQR({ size, path, label }: { size: number; path: string; label: string }) {
  return <svg role="img" aria-label={label} viewBox={`0 0 ${size} ${size}`} width="256" height="256" shapeRendering="crispEdges"><rect width={size} height={size} fill="white"/><path d={path} fill="black"/></svg>
}

const TUNNEL_STATES = new Set(['off', 'starting', 'ready', 'recovering', 'error', 'unsupported'])

function formatOriginUpdatedAt(value: string | undefined): string | undefined {
  if (!value) return undefined
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? date.toLocaleString(undefined, { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : undefined
}

/** Settings owns this page's lifetime; no credential is persisted or put in the URL. */
export function ConnectPhone({ t }: PropsLocale<'mobile'>) {
  const [info, setInfo] = useState<MobileConnectInfo>()
  const [qr, setQR] = useState<{ origin: string; size: number; path: string }>()
  const [tunnel, setTunnel] = useState<MobileTunnelStatus>()
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState(false)
  const request = useRef<AbortController>(undefined), timer = useRef<ReturnType<typeof setTimeout>>(undefined), settling = useRef(false)
  const hide = () => { request.current?.abort(); clearTimeout(timer.current); setQR(undefined); setBusy(false) }
  const loadTunnel = async (signal?: AbortSignal) => {
    try {
      const response = await fetch(TUNNEL_PATH, { credentials: 'same-origin', cache: 'no-store', ...(signal ? { signal } : {}) })
      if (signal?.aborted) return
      const result = await response.json().catch(() => undefined) as MobileTunnelStatus | undefined
      setTunnel(response.ok && result && TUNNEL_STATES.has(result.state) ? result : undefined)
    } catch { if (!signal?.aborted) setTunnel(undefined) }
  }
  /** `background` reads come from the start-up poll: the tunnel's trust write reloads the
   * host connection mid-start, so one failed read there is expected and the next tick retries. */
  const load = async (generate = false, background = false) => {
    hide(); setFailed(false); setBusy(true)
    const controller = new AbortController(); request.current = controller
    try {
      const response = await fetch(CONNECT_PATH, { method: generate ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
        ...(generate ? { headers: { 'content-type': 'application/json' }, body: '{}' } : {}) })
      const result = await response.json()
      if (controller.signal.aborted) return
      if (!response.ok) {
        if (result.state === 'unreachable') { setInfo(result); return }
        throw new Error('unavailable')
      }
      if (generate) {
        const url = new URL(result.loginUrl)
        if (!info?.origin || url.origin !== info.origin || url.protocol !== 'https:' || !url.searchParams.get('token')) throw new Error('invalid')
        const { encodeLoginQR } = await import('./login-qr.ts')
        if (controller.signal.aborted) return
        setQR({ origin: url.origin, ...encodeLoginQR(url.href) })
        timer.current = setTimeout(hide, 120_000)
      } else setInfo(result)
    } catch { if (!controller.signal.aborted && !background) setFailed(true) }
    finally { if (!controller.signal.aborted) setBusy(false) }
  }
  const act = async (action: 'enable' | 'disable') => {
    hide(); setFailed(false); setBusy(true)
    try {
      const response = await fetch(TUNNEL_PATH, { method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action }) })
      if (!response.ok) throw new Error('unavailable')
      const result = await response.json().catch(() => undefined) as MobileTunnelStatus | undefined
      if (result && TUNNEL_STATES.has(result.state)) setTunnel(result)
    } catch { setFailed(true); setBusy(false); return }
    await load()
  }
  useEffect(() => {
    void load(); void loadTunnel()
    const conceal = () => { if (document.visibilityState === 'hidden') hide() }
    document.addEventListener('visibilitychange', conceal); window.addEventListener('pagehide', hide)
    return () => { request.current?.abort(); clearTimeout(timer.current); document.removeEventListener('visibilitychange', conceal); window.removeEventListener('pagehide', hide) }
  }, [])
  useEffect(() => {
    if (tunnel?.state !== 'starting' && tunnel?.state !== 'recovering') {
      // The poll stops on the tick that reads the settled state; its connect read may
      // predate the new origin, so read once more now that the tunnel has settled.
      if (settling.current) { settling.current = false; void load() }
      return
    }
    settling.current = true
    const poll = setInterval(() => { void loadTunnel(); void load(false, true) }, 5_000)
    return () => clearInterval(poll)
  }, [tunnel?.state])
  useEffect(() => {
    if (!qr) return
    const controller = new AbortController()
    let checking = false
    const poll = setInterval(async () => {
      if (checking) return
      checking = true
      try {
        const response = await fetch(CONNECT_PATH, { credentials: 'same-origin', cache: 'no-store', signal: controller.signal })
        if (!response.ok) throw new Error('unavailable')
        const next: MobileConnectInfo = await response.json()
        if (controller.signal.aborted) return
        setInfo(next)
        void loadTunnel(controller.signal)
        if (next.state !== 'ready' || next.origin !== qr.origin) hide()
      } catch { if (!controller.signal.aborted) { hide(); setFailed(true) } }
      finally { checking = false }
    }, 15_000)
    return () => { controller.abort(); clearInterval(poll) }
  }, [qr])
  const managed = !!tunnel && tunnel.state !== 'off' && tunnel.state !== 'unsupported'
  // Offer the one-click entry whenever the static path is not working —
  // enabling managed mode is also the recovery for a dead, untrusted or
  // missing static origin. A healthy static deployment sees no new chrome.
  const offerTunnel = managed || (info !== undefined && info.state !== 'ready')
  // The setup line is for a host with no one-click entry to point at: whenever the
  // tunnel status is readable, its own controls (or its unsupported reason) say what to do.
  const status = info && info.state !== 'ready' ? (info.state === 'unreachable' ? 'connectUnreachable' : info.state === 'untrusted-origin' ? 'connectUntrusted' : info.state === 'unsupported' ? 'connectUnsupported' : tunnel ? undefined : 'connectSetup') : undefined
  const originUpdatedAt = info?.origin && tunnel?.origin === info.origin ? tunnel.originUpdatedAt : undefined
  const formattedOriginUpdatedAt = formatOriginUpdatedAt(originUpdatedAt)
  return <section data-mobile-connect>
    <style>{styles}</style>
    <h2>{t('connectPhone')}</h2><p>{t('connectIntro')}</p>
    {info?.origin && <div data-connect-host><span>{t('server')}</span><div data-connect-host-value><strong>{new URL(info.origin).host}</strong>{formattedOriginUpdatedAt && <small data-connect-updated>{t('connectOriginUpdated')}<time dateTime={originUpdatedAt}>{formattedOriginUpdatedAt}</time></small>}</div></div>}
    {status && <div role="status"><p>{t(status)}</p></div>}
    {tunnel && offerTunnel && <div data-connect-tunnel>
      {tunnel.state === 'off' && <>
        <p data-connect-note>{t('tunnelExplainer')}</p>
        <button type="button" disabled={busy} onClick={() => { void act('enable') }}>{t('tunnelEnable')}</button>
      </>}
      {tunnel.state === 'starting' && <p role="status">{t('tunnelStarting')}</p>}
      {tunnel.state === 'recovering' && <p role="status">{t('tunnelRecovering')}</p>}
      {tunnel.state === 'error' && <p role="status">{t('tunnelError')}{tunnel.detail && <small data-connect-detail>{tunnel.detail}</small>}</p>}
      {tunnel.state === 'unsupported' && <p>{t(tunnel.reason === 'no-cloudflared' ? 'tunnelNoCloudflared' : 'tunnelUnsupportedHost')}</p>}
      {managed && <button type="button" disabled={busy} onClick={() => { void act('disable') }}>{t('tunnelDisable')}</button>}
    </div>}
    {failed && <p role="alert">{t('connectError')}</p>}
    {busy && <p role="status">{t('connectLoading')}</p>}
    {qr ? <div data-connect-code><LoginQR size={qr.size} path={qr.path} label={t('connectQR')}/><p>{t('connectConceal')}</p><button type="button" onClick={hide}>{t('connectHide')}</button></div>
      : <button type="button" disabled={busy} onClick={() => { void load(info?.state === 'ready') }}>{t(info?.state === 'ready' ? 'connectGenerate' : 'directoryRetry')}</button>}
    <ol><li>{t('connectStepOpen')}</li><li>{t('connectStepScan')}</li><li>{t('connectStepConfirm')}</li></ol>
    <p data-connect-note>{t('connectPrivacy')}</p><p data-connect-note>{t('connectNetwork')}</p>
  </section>
}

const styles = `
[data-mobile-connect]{max-width:640px;color:var(--dsw-alias-label-primary);font-size:15px;line-height:1.6}
[data-mobile-connect] h2{font-size:20px;margin:0 0 12px}
[data-mobile-connect] p{margin:12px 0}
[data-connect-host]{display:flex;gap:16px;justify-content:space-between;flex-wrap:wrap;padding:16px 0;margin:16px 0;border-block:1px solid var(--dsw-alias-border-l2)}
[data-connect-host-value]{text-align:right;overflow-wrap:anywhere}[data-connect-host-value] strong,[data-connect-host-value] small{display:block}
[data-connect-updated]{margin-top:4px;font-size:12px;color:var(--dsw-alias-label-secondary)}[data-connect-updated] time{margin-left:4px}
[data-mobile-connect] button{font:inherit;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-fill-secondary,transparent);border:1px solid var(--dsw-alias-border-l2);border-radius:12px;padding:10px 18px;min-height:44px;cursor:pointer}
[data-mobile-connect] button:disabled{opacity:.5;cursor:default}
[data-mobile-connect] button:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#527cff);outline-offset:3px}
[data-connect-code]{display:flex;align-items:center;flex-direction:column;gap:8px;padding:24px 0}
[data-connect-code] svg{max-width:100%;height:auto;border:12px solid white;border-radius:12px;box-sizing:content-box}
[data-connect-tunnel]{display:flex;align-items:center;gap:16px;flex-wrap:wrap;padding:16px 0;margin:16px 0;border-block:1px solid var(--dsw-alias-border-l2)}
[data-connect-tunnel] p{margin:0;flex:1 1 320px}
[data-mobile-connect] ol{padding-left:24px;margin:24px 0}[data-mobile-connect] li{padding:5px 0}
[data-connect-note]{font-size:13px;color:var(--dsw-alias-label-secondary)}
[data-connect-detail]{display:block;font-size:12px;color:var(--dsw-alias-label-secondary);word-break:break-word}
`
