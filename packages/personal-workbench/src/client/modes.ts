import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { Project, Registry, Workbench } from './registry.ts'
import type { zh } from './locales.ts'
import { Writing, Video as VideoIcon, Dev, Assets, Rooms as Team } from './ModeIcons.tsx'
import { PERSONAL } from '../personal.ts'

type Translate = (key: keyof typeof zh) => string
type Reply<T> = Promise<{ ok: true, value: T } | { ok: false }>
interface Board { id: string, title: string, genre?: string, archivedAt: string | null }
interface Canvas {
  listCanvases(): Reply<{ items: Board[] }>
  boundCanvas(id: string): Reply<string | null>
}
interface CanvasNav { go(params: { canvasId: string, face?: string }, id: string): void }
interface Video {
  bindingOverview(request: { sessionId: string }): Reply<{
    bound: { id: string, name: string } | null, projects: { id: string, name: string }[]
  }>
  bound(request: { sessionId: string }): Reply<string | null>
}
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

type Place = { objectId: string, title: string, subtitle?: string, actions: [string, () => void][] }
type Read = (ids: readonly string[], signal: AbortSignal) => Promise<(Place | undefined)[]>

/** Opening a card always re-resolves the destination, including changes to the project or workspace. */
export function linked(read: Read): Workbench['list'] {
  return async (ids, signal) => {
    const rows = await read(ids, signal)
    return rows.flatMap((row, index): Project[] => {
      const sessionId = ids[index]
      if (!row || !sessionId) return []
      const { objectId, title, subtitle } = row
      return [{
        id: JSON.stringify([objectId, sessionId]), objectId, sessionId, title, ...(subtitle && { subtitle }),
        actions: row.actions.map(([label], i) => ({
          label,
          async prepare(abort: AbortSignal) {
            const [fresh] = await read([sessionId], abort)
            if (abort.aborted || fresh?.objectId !== objectId || fresh.actions[i]?.[0] !== label) return null
            return fresh.actions[i][1]
          },
        })),
      }]
    })
  }
}

export function registerModes(ctx: Context, registry: Registry, t: Translate) {
  const session = (id: string) => ctx.sessions.list.getSnapshot().byId[id as SessionId]
  const mode = (id: string) => (session(id)?.projectionValues as { agentPreset?: string } | undefined)?.agentPreset
  const sidebar = ctx.sidebarRight as unknown as { openTab(kind: string, options: { params: object }): void }
  const action = (kind: string, label: string, params: object): [string, () => void] =>
    [label, () => sidebar.openTab(kind, { params })]
  const contribute = (services: string[], create: (scope: Context) => Workbench) => {
    ctx.inject(services as never[], scope => {
      const entry = create(scope)
      scope.effect(() => registry.register(entry), 'workbench: ' + entry.id)
    })
  }
  contribute(['remote.canvas', 'canvasNav'], scope => {
    const canvas = scope.get('remote.canvas' as never) as unknown as Canvas
    const nav = scope.get('canvasNav' as never) as unknown as CanvasNav
    return {
      id: 'writing', icon: Writing, owner: '@khorsheed/dsh-canvas', kind: 'canvas', title: () => t('writing'),
      list: linked(async (ids, signal) => {
        if (!ids.some(id => mode(id) === 'dsh-writing')) return []
        const { items } = await value(canvas.listCanvases())
        const boards = new Map(items.filter(b => !b.archivedAt).map(b => [b.id, b]))
        return bindings(ids, signal, async id => {
          if (!boards.size || mode(id) !== 'dsh-writing') return
          const canvasId = await value(canvas.boundCanvas(id))
          const board = canvasId && boards.get(canvasId)
          if (!canvasId || !board || mode(id) !== 'dsh-writing') return
          const actions: Place['actions'] = [
            [t('continueWriting'), () => nav.go({ canvasId }, id)],
            [t(board.genre === 'novel' ? 'chapters' : 'manuscripts'), () => nav.go({ canvasId, face: 'manuscripts' }, id)],
            [t(board.genre === 'novel' ? 'storySettings' : 'board'), () => nav.go({ canvasId, face: 'board' }, id)],
          ]
          return { objectId: canvasId, title: board.title, actions }
        })
      }),
    }
  })
  contribute(['remote.videoStudio'], scope => {
    const video = scope.get('remote.videoStudio' as never) as unknown as Video
    const kind = 'video-studio'
    return {
      id: 'video', icon: VideoIcon, owner: '@khorsheed/dsh-video-studio', kind, title: () => t('video'),
      list: linked(async (ids, signal) => {
        const first = ids.find(id => mode(id) === 'dsh-video')
        if (!first) return []
        const overview = await value(video.bindingOverview({ sessionId: first }))
        const projects = new Map(overview.projects.map(row => [row.id, row.name]))
        return bindings(ids, signal, async sessionId => {
          if (!projects.size || mode(sessionId) !== 'dsh-video') return
          const projectId = sessionId === first ? overview.bound?.id : await value(video.bound({ sessionId }))
          const title = projectId && projects.get(projectId)
          if (!projectId || !title || mode(sessionId) !== 'dsh-video') return
          return { objectId: projectId, title, actions: [
            action(kind, t('transcript'), { projectId, tab: 'transcript' }),
            action(kind, t('sources'), { projectId, tab: 'sources' }),
            action(kind, t('exportView'), { projectId, tab: 'export' }),
          ] }
        })
      }),
    }
  })
  contribute(['remote.worktrees'], () => {
    const kind = 'worktrees'
    return {
      id: 'dev', icon: Dev, owner: '@khorsheed/dsh-worktrees', kind, title: () => t('dev'),
      list: linked(async ids => {
        const spaces = new Map(ctx.workspaces.list.getSnapshot().items.flatMap(space =>
          space.sessionIds.map(id => [id, space] as const)))
        return ids.map(id => {
          if (mode(id) !== 'dsh-dev') return
          const space = spaces.get(id as SessionId)
          const path = session(id)?.cwd || space?.path
          if (!path) return
          const title = space?.title || path.split(/[\\/]/u).filter(Boolean).at(-1) || path
          return { objectId: JSON.stringify([space?.workspaceId, path]), title, actions: [
            action(kind, t('changes'), { mode: 'worktree' }),
            action(kind, t('commits'), { mode: 'commits' }),
            action(kind, t('repo'), { mode: 'repo' }),
          ] }
        })
      }),
    }
  })
  contribute(['remote.assetManager'], () => {
    const kind = 'asset-manager'
    return {
      id: 'assets', icon: Assets, owner: '@khorsheed/dsh-asset-manager', kind, title: () => t('assets'),
      list: linked(async ids => ids.map(id => mode(id) !== 'dsh-assets' ? undefined : ({
        objectId: 'ledger', title: t('ledger'), actions: [
          action(kind, t('overview'), { view: 'overview' }),
          action(kind, t('records'), { view: 'overview', tab: 'records' }),
        ],
      }))),
    }
  })
  contribute(['remote.room'], scope => {
    const rooms = scope.get('remote.room' as never) as unknown as Rooms
    const kind = 'room-tasks'
    return {
      id: 'room', icon: Team, owner: '@khorsheed/dsh-room', kind, title: () => t('rooms'),
      // A cold Room probe can inspect a session log. Only probe requested pages.
      pageSize: 16,
      list: linked((ids, signal) => bindings(ids, signal, async sessionId => {
        if (mode(sessionId) === PERSONAL || !await value(rooms.isRoom({ sessionId }))) return
        return { objectId: sessionId, title: session(sessionId)?.displayTitle || t('rooms'), actions: [
          action(kind, t('team'), { view: 'team' }),
          action(kind, t('tasks'), { view: 'tasks' }),
        ] }
      })),
    }
  })
  contribute(['remote.dshEval'], () => ({
    id: 'eval', owner: '@khorsheed/dsh-eval', kind: 'eval-lab', title: () => t('evaluation'),
    list: async () => [],
    launch: () => {
      if (!ctx.slots.entries('main').some(entry => entry.options.key === 'eval-lab')) return false
      ctx.layout.selectPanel('eval-lab' as MainPanelId)
      return true
    },
  }))
  contribute(['collaborationUi'], scope => ({
    id: 'devices', owner: '@khorsheed/dsh-collaboration', kind: 'collaboration', title: () => t('devices'),
    list: async () => [],
    launch: () => {
      const ui = scope.get('collaborationUi' as never) as { openHostSettings?(): void } | undefined
      if (!ui?.openHostSettings) return false
      ui.openHostSettings()
      return true
    },
  }))
}
