/** Resume a stale official follow generation, preserving live reply baselines.
 * Brief interruptions and duplicate native/browser signals leave healthy streams alone. */
export function installForegroundRecovery(win: Window, reconnect: () => void, getState: () => string | undefined = () => undefined, onResume: () => void = () => {}): () => void {
  let hiddenAt = win.document.visibilityState === 'hidden' ? Date.now() : undefined
  let lastReconnectAt = -Infinity
  let timer: number | undefined, needsRecovery = false
  const resume = (awayMs: number) => {
    if (win.document.visibilityState === 'hidden' || win.navigator.onLine === false) return
    const state = getState()
    needsRecovery ||= state !== 'connecting' && (awayMs >= 5000 || state !== 'connected')
    if (timer !== undefined) win.clearTimeout(timer)
    timer = win.setTimeout(() => {
      timer = undefined
      if (needsRecovery && getState() !== 'connecting' && Date.now() - lastReconnectAt >= 1000) { lastReconnectAt = Date.now(); reconnect() }
      needsRecovery = false
      onResume()
    }, 150)
  }
  // A scene can briefly become inactive while its document stays visible.
  // Time since the previous foreground notification is not time suspended.
  const native = () => resume(hiddenAt === undefined ? 0 : Date.now() - hiddenAt)
  const visibility = () => {
    if (win.document.visibilityState === 'hidden') {
      hiddenAt = Date.now(); needsRecovery = false
      if (timer !== undefined) win.clearTimeout(timer)
      timer = undefined; return
    }
    if (hiddenAt !== undefined) { const elapsed = Date.now() - hiddenAt; hiddenAt = undefined; resume(elapsed) }
  }
  const page = (event: PageTransitionEvent) => { if (event.persisted) resume(Infinity) }
  win.document.addEventListener('visibilitychange', visibility)
  win.addEventListener('pageshow', page)
  win.addEventListener('dsh-mobile-foreground', native)
  return () => { if (timer !== undefined) win.clearTimeout(timer); win.document.removeEventListener('visibilitychange', visibility); win.removeEventListener('pageshow', page); win.removeEventListener('dsh-mobile-foreground', native) }
}
