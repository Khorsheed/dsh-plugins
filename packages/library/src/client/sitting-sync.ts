import { useEffect, useState } from 'react'
import type { LibraryAssessmentSync, LibraryAttempt, LibrarySitting } from '../types.ts'
import { readWithInk } from './ink-delta.ts'
import type { QuizDraft } from './quiz-drafts.ts'
import { outcome, value, type ViewProps } from './ui.tsx'

interface SittingSync {
  readonly projectId: string
  readonly assessmentId: string
  readonly sitting: LibrarySitting | undefined
  readonly attempts: readonly LibraryAttempt[]
}

async function waitForInkPause(delay: () => number, signal: AbortSignal): Promise<void> {
  for (let remaining = delay(); remaining > 0 && !signal.aborted; remaining = delay()) {
    await new Promise<void>(resolve => {
      const finish = (): void => {
        clearTimeout(timer)
        signal.removeEventListener('abort', finish)
        resolve()
      }
      const timer = setTimeout(finish, remaining)
      signal.addEventListener('abort', finish, { once: true })
    })
  }
}

/** Follow the open paper when possible; poll only while the stream is unavailable. */
export function useSittingSync(p: ViewProps['p'], projectId: string, assessmentId: string | undefined, inkDelay?: () => number, onBaseline?: () => void,
  initial?: { sitting?: LibrarySitting | undefined; attempts: readonly LibraryAttempt[]; sittingVersion?: string | null },
  submitted?: () => QuizDraft['answers'],
): SittingSync | undefined {
  const [state, setState] = useState<SittingSync>()
  useEffect(() => {
    if (assessmentId === undefined) { setState(undefined); return }
    setState(undefined)
    const controller = new AbortController()
    let active = true
    let syncing = false
    let timer: number | undefined
    // Compare the first stream frame with the very same read that opened
    // this paper. A different frame still wins, including during reconnect.
    const seed = initial?.sittingVersion === undefined ? undefined : initial
    const latest = seed?.attempts[0]
    let last: Omit<LibraryAssessmentSync, 'baseline'> | undefined = seed ? {
      sittingVersion: seed.sittingVersion ?? null,
      latestAttempt: latest ? { id: latest.id, at: latest.at } : null,
    } : undefined

    let confirmed = seed?.sitting
    const read = async () => {
      const next = await readWithInk({ ...confirmed?.answers, ...submitted?.() },
        known => outcome(known ? p.getSitting(projectId, assessmentId, controller.signal, known)
          : p.getSitting(projectId, assessmentId)), controller.signal)
      confirmed = next.sitting
      return next
    }

    const sync = async (): Promise<void> => {
      if (!active || syncing) return
      syncing = true
      try {
        if (inkDelay !== undefined) await waitForInkPause(inkDelay, controller.signal)
        if (!active) return
        const [next, history] = await Promise.all([
          read(),
          value(p.listAttempts(projectId, undefined, assessmentId)),
        ])
        if (!active) return
        const nextVersion = {
          sittingVersion: next.sitting?.updatedAt ?? null,
          latestAttempt: history.attempts[0] === undefined ? null : { id: history.attempts[0].id, at: history.attempts[0].at },
        }
        if (last?.sittingVersion === nextVersion.sittingVersion
          && last.latestAttempt?.id === nextVersion.latestAttempt?.id
          && last.latestAttempt?.at === nextVersion.latestAttempt?.at) return
        if (inkDelay !== undefined) await waitForInkPause(inkDelay, controller.signal)
        if (!active) return
        last = nextVersion
        setState({ projectId, assessmentId, sitting: next.sitting, attempts: history.attempts })
      } catch {
        // A disconnected refresh keeps the last confirmed state and retries on the next tick.
      } finally {
        syncing = false
      }
    }
    const startPolling = (): void => {
      if (!active || timer !== undefined) return
      void sync()
      timer = window.setInterval(() => {
        if (document.visibilityState === 'visible') void sync()
      }, 3000)
    }
    const stopPolling = (): void => {
      if (timer !== undefined) window.clearInterval(timer)
      timer = undefined
    }
    const apply = async (frame: LibraryAssessmentSync): Promise<void> => {
      const previous = last
      // A new connection sends another baseline with the same content versions.
      const sittingChanged = previous === undefined || frame.sittingVersion !== previous.sittingVersion
      const attemptChanged = previous === undefined
        || frame.latestAttempt?.id !== previous.latestAttempt?.id
        || frame.latestAttempt?.at !== previous.latestAttempt?.at
      if (!sittingChanged && !attemptChanged) return
      if (inkDelay !== undefined) await waitForInkPause(inkDelay, controller.signal)
      if (!active) return
      const [next, history] = await Promise.all([
        sittingChanged ? read() : Promise.resolve(undefined),
        attemptChanged ? value(p.listAttempts(projectId, undefined, assessmentId)) : Promise.resolve(undefined),
      ])
      if (inkDelay !== undefined) await waitForInkPause(inkDelay, controller.signal)
      if (!active) return
      setState(current => ({
        projectId, assessmentId,
        sitting: sittingChanged ? next!.sitting : current ? current.sitting : seed?.sitting,
        attempts: attemptChanged ? history!.attempts : current?.attempts ?? seed?.attempts ?? [],
      }))
      last = frame
    }
    const run = async (): Promise<void> => {
      try {
        for await (const frame of p.followAssessment(projectId, assessmentId, controller.signal)) {
          if (!active) return
          if (frame.baseline) onBaseline?.()
          stopPolling()
          await apply(frame)
        }
      } catch {
        // The ordinary poll below covers missing methods, passive clients and terminal stream failures.
      }
      if (active) startPolling()
    }
    void run()
    const foreground = (): void => {
      if (timer !== undefined && document.visibilityState === 'visible') void sync()
    }
    window.addEventListener('focus', foreground)
    document.addEventListener('visibilitychange', foreground)
    return () => {
      active = false
      controller.abort()
      stopPolling()
      window.removeEventListener('focus', foreground)
      document.removeEventListener('visibilitychange', foreground)
    }
  }, [p, projectId, assessmentId, inkDelay, onBaseline, submitted, initial?.sittingVersion === undefined ? undefined : initial])
  return state?.projectId === projectId && state.assessmentId === assessmentId ? state : undefined
}
