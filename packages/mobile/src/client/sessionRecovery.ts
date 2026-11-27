import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client'
import { mainSessionId } from './navigation.ts'

export type MobileRecoverySessions = Pick<ISessions, 'list' | 'refresh' | 'binding' | 'retain'>

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap { mobileRecovery: unknown }
}

/** Serialize foreground reconciliation without losing a request made during an earlier read. */
export function createMobileSessionRecovery(read: () => MobileRecoverySessions | undefined): () => Promise<void> {
  let active: Promise<void> | undefined, queued = false
  const run = async () => {
    do {
      queued = false
      const sessions = read()
      if (!sessions) return
      await sessions.refresh()
      if (read() !== sessions) continue
      const current = mainSessionId(sessions.list.getSnapshot())
      if (current !== undefined && sessions.binding(current)?.session.getSnapshot().openState === 'error') {
        const reference = sessions.retain(current, { source: 'mobileRecovery' })
        try { await reference.ready } finally { reference.release() }
      }
    } while (queued)
  }
  return () => {
    queued = true
    active ??= run().finally(() => { active = undefined })
    return active
  }
}
