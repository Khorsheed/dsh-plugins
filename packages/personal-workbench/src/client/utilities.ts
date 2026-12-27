import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { destination } from '@khorsheed/dsh-client-ui-panel-kit/src/client/workbench.ts'
import type { Registry, Workbench } from './registry.ts'
import type { zh } from './locales.ts'
import { Rooms as Team } from './ModeIcons.tsx'
import { PERSONAL } from '../personal.ts'

type Translate = (key: keyof typeof zh) => string
type Reply<T> = Promise<{ ok: true, value: T } | { ok: false }>
interface Rooms { isRoom(request: { sessionId: string }): Reply<boolean> }

async function value<T>(reply: Reply<T>) {
  const result = await reply
  if (!result.ok) throw Error('unavailable')
  return result.value
}

/** Older providers expose one read per binding. Keep requests bounded and ordered. */
export async function bindings<T>(ids: readonly string[], signal: AbortSignal, read: (id: string) => Promise<T>) {
  const rows: T[] = []
  let next = 0
  let failed = false
  const worker = async () => {
    while (next < ids.length && !signal.aborted && !failed) {
      const index = next++
      try { rows[index] = await read(ids[index]!) } catch (error) { failed = true; throw error }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, ids.length) }, worker))
  signal.throwIfAborted()
  return rows
}

export function registerUtilities(ctx: Context, registry: Registry, t: Translate) {
  const session = (id: string) => ctx.sessions.list.getSnapshot().byId[id as SessionId]
  const mode = (id: string) => (session(id)?.projectionValues as { agentPreset?: string } | undefined)?.agentPreset
  const contribute = (services: string[], create: (scope: Context) => Workbench) => {
    ctx.inject(services as never[], scope => {
      const entry = create(scope)
      scope.effect(() => registry.register(entry), 'workbench: ' + entry.id)
    })
  }
  contribute(['remote:room'], scope => {
    const rooms = scope.get('remote:room' as never) as unknown as Rooms
    const kind = 'room-tasks'
    return {
      id: 'room', icon: Team, owner: '@khorsheed/dsh-room', kind, title: () => t('rooms'),
      // A cold Room probe can inspect a session log. Only probe requested pages.
      utility: true, pageSize: 16, factory: 'room.tasks',
      async list(ids, signal) {
        const rows = await bindings(ids, signal, async sessionId => {
          if (mode(sessionId) === PERSONAL || !await value(rooms.isRoom({ sessionId }))) return []
          return [{
            id: sessionId, sessionId, objectId: sessionId,
            title: session(sessionId)?.displayTitle || t('rooms'),
            actions: [destination(t('team'), { view: 'team' }), destination(t('tasks'), { view: 'tasks' })],
          }]
        })
        return rows.flat()
      },
    }
  })
  contribute(['collaborationUi'], scope => ({
    id: 'devices', utility: true, owner: '@khorsheed/dsh-collaboration', kind: 'collaboration', title: () => t('devices'),
    list: async () => [],
    launch: () => {
      const ui = scope.get('collaborationUi' as never) as { openHostSettings?(): void } | undefined
      if (!ui?.openHostSettings) return false
      ui.openHostSettings()
      return true
    },
  }))
}
