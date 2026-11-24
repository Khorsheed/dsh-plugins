import { useEffect, useRef, useState } from 'react'
import type { LibraryAttempt, LibrarySitting } from '../types.ts'
import { outcome, value, type ViewProps } from './ui.tsx'

interface SittingSync {
  readonly sitting: LibrarySitting | undefined
  readonly attempts: readonly LibraryAttempt[]
}

/** Keep the open paper current across clients without reloading the course. */
export function useSittingSync(p: ViewProps['p'], projectId: string, assessmentId: string | undefined): SittingSync | undefined {
  const [state, setState] = useState<SittingSync>()
  const syncing = useRef(false)
  useEffect(() => {
    if (assessmentId === undefined) { setState(undefined); return }
    let active = true
    const sync = async (): Promise<void> => {
      if (!active || syncing.current) return
      syncing.current = true
      try {
        const [next, history] = await Promise.all([
          outcome(p.getSitting(projectId, assessmentId)),
          value(p.listAttempts(projectId, undefined, assessmentId)),
        ])
        if (active) setState({ sitting: next.sitting, attempts: history.attempts })
      } catch {
        // A disconnected refresh keeps the last confirmed state and retries on the next tick.
      } finally {
        syncing.current = false
      }
    }
    void sync()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void sync()
    }, 3000)
    const foreground = (): void => { void sync() }
    window.addEventListener('focus', foreground)
    document.addEventListener('visibilitychange', foreground)
    return () => {
      active = false
      syncing.current = false
      window.clearInterval(timer)
      window.removeEventListener('focus', foreground)
      document.removeEventListener('visibilitychange', foreground)
    }
  }, [p, projectId, assessmentId])
  return state
}
