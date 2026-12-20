export const MOBILE_STARTUP_MARK = {
  applyStart: 'dsh-mobile:apply:start',
  applyEnd: 'dsh-mobile:apply:end',
  layoutActive: 'dsh-mobile:layout:active',
  recentStart: 'dsh-mobile:recent:start',
  recentReady: 'dsh-mobile:recent:ready',
  sessionsReady: 'dsh-mobile:sessions:ready',
  libraryPaint: 'dsh-mobile:library:paint',
} as const

export function markMobileStartup(name: string): void {
  try { globalThis.performance?.mark?.(name) } catch { /* Profiling never owns startup. */ }
}

export function afterMobilePaint(effect: () => void): () => void {
  let timer: number | undefined
  if (typeof globalThis.requestAnimationFrame !== 'function') {
    timer = globalThis.setTimeout(effect, 0)
    return () => { globalThis.clearTimeout(timer) }
  }
  const frame = globalThis.requestAnimationFrame(() => { timer = globalThis.setTimeout(effect, 0) })
  return () => {
    globalThis.cancelAnimationFrame(frame)
    if (timer !== undefined) globalThis.clearTimeout(timer)
  }
}
