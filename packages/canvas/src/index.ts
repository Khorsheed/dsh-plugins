/**
 * Inspiration canvas (灵感画布), host half: provides the pad's service core
 * (`ctx.canvasStore`) and the board's (`ctx.canvasBoard`), and mounts its
 * Remote data face.
 *
 * The pad is a workspace-level directory of plain markdown documents; the v2
 * board is deployment-level state at `$DSH_HOME/state/canvas/`. Every
 * mutation goes through the mounted `ctx.fs`, so the deployment's sandbox
 * mode fences each write and the observation policy sees it (the board's
 * fence re-roots at the plugin's own state dir — see the package Agent
 * Note). The main-session tools and their guidance section live in the
 * `./agent` composition entry (preset-scoped mounting; this root apply
 * registers none of them).
 *
 * Composing this plugin out of cordis.yml removes every surface it adds; the
 * operator's documents stay on disk.
 *
 * @module @khorsheed/dsh-canvas
 */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { panelSession } from './panel-session.ts'
import { CanvasService } from './service.ts'
import { CanvasBoardService, type CanvasBoardConfig } from './store.ts'
import { CanvasRemoteService } from './remote.ts'

export { CanvasService, canvasErrorOf } from './service.ts'
export { CanvasBoardService, resolveCanvasStateRoot } from './store.ts'
export type { CanvasBoardConfig } from './store.ts'
export { CanvasRemoteService } from './remote.ts'
export { canvasMainSessionToolDefinitions } from './tools.ts'
export * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The inspiration pad's service core (the Remote face delegates here). */
    canvasStore: CanvasService
    /** The canvas space's board service core (deployment-level state). */
    canvasBoard: CanvasBoardService
  }
}

/** Cordis plugin name used by loader diagnostics. */
export const name = 'canvas'

/** The service core cannot work without the mounted filesystem. */
export const inject = ['fs']

/**
 * Plugin body: provide the service cores and mount the Remote data face. The
 * main-session tools and the guidance section are NOT registered here — they
 * live in the `./agent` composition entry, so a deployment decides where the
 * canvas tools exist (profile-wide by the shipped patch, or one preset by
 * its own `agent.cordis.yml` — never both).
 * @param ctx - owning Cordis Context.
 * @param config - optional board config (state-root override).
 */
export function apply(ctx: Context, config: CanvasBoardConfig = {}): void {
  ctx.provide('canvasStore', new CanvasService(ctx))
  const board = new CanvasBoardService(ctx, config)
  ctx.provide('canvasBoard', board)
  const source = {
    mode: 'writing',
    async list(sessions: readonly { id: string }[]) {
      const [{ items }, links] = await Promise.all([
        board.listCanvases(), board.projectBindings(sessions.map(row => row.id)),
      ])
      return items.filter(row => !row.archivedAt).map(row => ({
        task: {
          preset: 'dsh-writing', sessions: links.filter(link => link.canvasId === row.id).map(link => link.sessionId),
          async bind(id: string) {
            return (await board.bindSession({ canvasId: row.id }, await panelSession(ctx, id as SessionId))).ok
          },
        },
        id: row.id, title: row.title, sessionIds: links.filter(link => link.canvasId === row.id).map(link => link.sessionId),
      }))
    },
  }
  ctx.inject?.(['personalProjects' as never], scope => {
    const catalog = scope.get('personalProjects' as never) as { register(entry: typeof source): () => void } | undefined
    if (catalog?.register) scope.effect(() => catalog.register(source), 'writing: project discovery')
  })
  ctx.plugin(CanvasRemoteService, {})
}
