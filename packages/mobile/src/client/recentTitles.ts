import type { SessionSummary } from '@deepseek-ai/dsh-api-session-controller/client'
import { BRIDGE_VERSION } from '../protocol.ts'
import { MOBILE_STARTUP_MARK, markMobileStartup } from './performance.ts'

declare global {
  interface Window {
    __dshMobileTakeRecent?: () => { controller: AbortController; result: Promise<unknown> }
  }
}

type Title = { id: SessionSummary['id']; title: string }

export async function readTitles(signal: AbortSignal): Promise<Title[]> {
  if (window.__DSH_MOBILE_SHELL__?.bridgeVersion !== BRIDGE_VERSION || typeof window.fetch !== 'function') return []
  try {
    if (signal.aborted) return []
    const early = window.__dshMobileTakeRecent?.()
    let rows: unknown
    if (early) {
      const abort = () => early.controller.abort()
      signal.addEventListener('abort', abort, { once: true })
      try { rows = await early.result } finally { signal.removeEventListener('abort', abort) }
    }
    if (!Array.isArray(rows) && !signal.aborted) {
      markMobileStartup(MOBILE_STARTUP_MARK.recentStart)
      const response = await window.fetch('/dsh-mobile/recent', { cache: 'no-store', signal })
      if (!response.ok || signal.aborted) return []
      rows = await response.json()
    }
    if (!Array.isArray(rows) || signal.aborted) return []
    markMobileStartup(MOBILE_STARTUP_MARK.recentReady)
    return rows.slice(0, 16).filter(row => typeof row?.id === 'string' && typeof row?.title === 'string')
  } catch { return [] }
}

// One native startup. The first sidebar takes ownership, including cancellation.
// An unmounted sidebar or an already-ready catalog must never retain titles.
export class RecentTitles {
  private pending?: { controller: AbortController; result: Promise<Title[]>; timer: number } | undefined

  start(): void {
    this.clear()
    if (window.__DSH_MOBILE_SHELL__?.bridgeVersion !== BRIDGE_VERSION) return
    const controller = new AbortController()
    this.pending = { controller, result: readTitles(controller.signal), timer: window.setTimeout(this.clear, 30_000) }
  }

  readonly clear = (): void => {
    if (!this.pending) return
    window.clearTimeout(this.pending.timer)
    this.pending.controller.abort()
    this.pending = undefined
  }

  async take(signal: AbortSignal): Promise<Title[]> {
    const first = this.pending
    if (!first) return readTitles(signal)
    window.clearTimeout(first.timer)
    this.pending = undefined
    const abort = () => first.controller.abort()
    signal.addEventListener('abort', abort, { once: true })
    try {
      return await first.result
    } finally { signal.removeEventListener('abort', abort) }
  }
}
