/**
 * Whalesong client plugin: sync the plugin config from the host anchor
 * (`GET /whalesong/config`, polled) and drive the runtime controller with it —
 * the whale whalesong overlay plus completion/blocked chimes when enabled,
 * zero residue when disabled. Dispose (hot unload via `entry.update({disabled})`
 * or fiber teardown) unwinds everything through the same controller path.
 * @module @khorsheed/dsh-whalesong/client
 */
import type { Context } from '@deepseek-ai/cordis'
// Type-only: pulls the Controller service merge (ctx.sessions).
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
// Type-only: pulls the uiSession service merge (probed via ctx.get).
import type { SessionStatusSnapshot } from '@deepseek-ai/dsh-client-ui-session-status/client'
import { createConfigSync } from './config.ts'
import { createWhalesongRuntime } from './controller.ts'
import { sessionStatusFromLegacyPending, type LegacyPendingInteractionSnapshot } from './status.ts'

/** Required services: the global session list snapshot feed. */
export const inject = ['sessions']

/**
 * Mount the whalesong client half.
 * @param ctx - Client root context.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => {
    // Prefer the nested status service; the legacy feed is an optional fallback.
    // A missing feed disables only the blocked chime, not the rest of the runtime.
    const uiSession = ctx.get('uiSession') as {
      sessionStatus?: ObservableSnapshot<SessionStatusSnapshot>
      pendingInteractions?: ObservableSnapshot<LegacyPendingInteractionSnapshot>
    } | undefined
    let stop = (): void => {}
    const mount = (scope: Context, status?: ObservableSnapshot<SessionStatusSnapshot>): void => {
      stop()
      stop = scope.effect(() => {
        const runtime = createWhalesongRuntime({
          doc: document, win: window, list: ctx.sessions.list,
          ...status === undefined ? {} : { pending: status },
        })
        const sync = createConfigSync(window)
        const unsubscribe = sync.subscribe((config) => { runtime.applyConfig(config) })
        runtime.applyConfig(sync.get())
        return () => {
          unsubscribe()
          sync.dispose()
          runtime.dispose()
        }
      }, 'whalesong: config sync + session-state runtime')
    }
    if (uiSession?.sessionStatus !== undefined) mount(ctx, uiSession.sessionStatus)
    else if (uiSession?.pendingInteractions !== undefined) mount(ctx, sessionStatusFromLegacyPending(uiSession.pendingInteractions))
    else {
      mount(ctx)
      ctx.inject(['uiSession.sessionStatus'], statusCtx => {
        mount(statusCtx, statusCtx.get('uiSession.sessionStatus'))
      })
    }
    return () => stop()
  }, 'whalesong: config sync + session-state runtime')
}
