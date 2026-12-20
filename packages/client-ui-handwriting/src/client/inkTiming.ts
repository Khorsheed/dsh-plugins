// Local diagnostics only. Observe the first input awaiting the next frame,
// including quick taps that end before a frame. Keep no events or coordinates.
export class InkTiming {
  private input = 0
  private frame = 0
  private slow = 0
  private pending: number | undefined
  private longestTask = 0
  private observer?: PerformanceObserver

  private since = 0
  private readonly visibility = () => {
    if (this.pending !== undefined) cancelAnimationFrame(this.pending)
    this.pending = undefined
    this.since = performance.now()
    this.input = this.frame = this.slow = this.longestTask = 0
  }

  begin(): void {
    document.addEventListener('visibilitychange', this.visibility)
    if (typeof PerformanceObserver === 'undefined' || !PerformanceObserver.supportedEntryTypes?.includes('longtask')) return
    this.observer = new PerformanceObserver(list => {
      for (const entry of list.getEntries()) if (!document.hidden && entry.startTime >= this.since) this.longestTask = Math.max(this.longestTask, entry.duration)
    })
    this.observer.observe({ entryTypes: ['longtask'] })
  }

  sample(stamp: number): void {
    if (document.hidden || (stamp > 0 && stamp < this.since)) return
    const now = performance.now()
    if (stamp > 0 && stamp <= now) this.input = Math.max(this.input, now - stamp)
    if (this.pending !== undefined || typeof requestAnimationFrame !== 'function') return
    this.pending = requestAnimationFrame(() => {
      this.pending = undefined
      if (document.hidden) return
      const elapsed = performance.now() - now
      this.frame = Math.max(this.frame, elapsed)
      if (elapsed >= 50) this.slow++
    })
  }

  summary(): string {
    const task = this.observer ? ` · 最长任务 ${Math.round(this.longestTask)} ms` : ''
    return `本次前台 · 最大输入延迟 ${Math.round(this.input)} ms · 最长等帧 ${Math.round(this.frame)} ms · 等帧 ≥50 ms 共 ${this.slow} 次${task}`
  }

  dispose(): void {
    document.removeEventListener('visibilitychange', this.visibility)
    this.observer?.disconnect()
    if (this.pending !== undefined) cancelAnimationFrame(this.pending)
    this.pending = undefined
  }
}
