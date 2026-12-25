/**
 * Game mode, host half: provides the service core (`ctx.gameStore`), mounts
 * its Remote face, and runs the end-of-turn check loop for sessions bound to
 * a project. The model tools, their guidance and the skills live in the
 * `./agent` composition entry (preset-scoped).
 * @module @khorsheed/dsh-game
 */
import type { Context } from '@deepseek-ai/cordis'
import { registerTurnHooks } from './hooks.ts'
import { GameRemoteService } from './remote.ts'
import { GameService, type GameConfig } from './store.ts'

export { GameService, resolveGameStateRoot } from './store.ts'
export type { GameConfig } from './store.ts'
export { GameRemoteService } from './remote.ts'
export * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The game mode's service core. */
    gameStore: GameService
  }
}

/** Cordis plugin name used by loader diagnostics. */
export const name = 'game'

/** The service core writes through the mounted filesystem. */
export const inject = ['fs']

/**
 * Plugin body.
 * @param ctx - owning Cordis Context.
 * @param config - plugin config.
 */
export function apply(ctx: Context, config: GameConfig = {}): void {
  const store = new GameService(ctx, config)
  ctx.provide('gameStore', store)
  const source = {
    mode: 'gamedev',
    async list(sessions: readonly { id: string }[]) {
      const rows = await store.boundProjects(sessions.map(row => row.id), true)
      const projects = new Map<string, { id: string, title: string, detail: string, sessionIds: string[] }>()
      for (const row of rows) {
        const entry = projects.get(row.projectId) ?? {
          id: row.projectId, title: row.title, detail: 'live: ' + (row.current ?? '–') + ', candidate: ' + (row.candidate ?? '–'),
          sessionIds: [] as string[],
        }
        if (row.sessionId) entry.sessionIds.push(row.sessionId)
        projects.set(row.projectId, entry)
      }
      return [...projects.values()].map(project => ({ ...project, task: {
        preset: 'dsh-gamedev', sessions: project.sessionIds,
        async bind(id: string) { return (await store.bind(id, project.id)).ok },
      } }))
    },
  }
  ctx.inject?.(['personalProjects' as never], scope => {
    const catalog = scope.get('personalProjects' as never) as { register(entry: typeof source): () => void } | undefined
    if (catalog?.register) scope.effect(() => catalog.register(source), 'gamedev: project discovery')
  })
  ctx.effect(() => () => { void store.dispose() }, 'game: checker browser')
  ctx.plugin(GameRemoteService, {})
  registerTurnHooks(ctx, store)
}
