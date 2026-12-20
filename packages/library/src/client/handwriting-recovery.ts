import type { HandwritingDocument } from '@khorsheed/dsh-client-ui-handwriting/src/model.ts'

export interface PendingHandwritingSave {
  readonly draft: HandwritingDocument
  readonly encoded: string
  readonly received: Promise<void>
  readonly acknowledge: () => void
  readonly controller: AbortController
  digest?: Promise<string>
  checking?: Promise<Confirmation>
  wake?: () => void
}

export type Confirmation = 'saved' | 'different' | 'unknown'

export function pendingHandwriting(draft: HandwritingDocument, encoded: string): PendingHandwritingSave {
  const controller = new AbortController()
  let acknowledge!: () => void
  const received = new Promise<void>(resolve => { acknowledge = resolve })
  return { draft, encoded, controller, received, acknowledge: () => { acknowledge(); controller.abort() } }
}

export async function documentDigest(encoded: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(encoded))
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('')
}

// One read per pending answer at a time, including manual retries. A new
// baseline can arrive while an old carrier is still timing out.
export function followHandwritingSave(save: PendingHandwritingSave, check: () => Promise<Confirmation>, delayForInk: () => number): void {
  const signal = save.controller.signal
  if (signal.aborted || save.wake !== undefined) return
  let timer: number | undefined
  let attempt = 0
  let running = false
  let again = false
  const delays = [2_000, 5_000, 10_000, 20_000, 30_000]
  const schedule = (delay: number): void => {
    window.clearTimeout(timer)
    if (!signal.aborted) timer = window.setTimeout(run, delay)
  }
  const run = async (): Promise<void> => {
    if (signal.aborted || document.visibilityState === 'hidden' || navigator.onLine === false) return
    if (running) { again = true; return }
    const delay = delayForInk()
    if (delay > 0) { schedule(delay); return }
    running = true
    const result = await check()
    running = false
    if (signal.aborted || result === 'saved') return
    if (again) { again = false; schedule(0) }
    else if (attempt < delays.length) schedule(delays[attempt++]!)
  }
  // Keep listening after the bounded retry window, without a perpetual poll.
  const wake = (): void => { attempt = 0; schedule(0) }
  save.wake = wake
  window.addEventListener('online', wake)
  window.addEventListener('focus', wake)
  document.addEventListener('visibilitychange', wake)
  signal.addEventListener('abort', () => {
    window.clearTimeout(timer)
    window.removeEventListener('online', wake)
    window.removeEventListener('focus', wake)
    document.removeEventListener('visibilitychange', wake)
  }, { once: true })
  schedule(delays[attempt++]!)
}
