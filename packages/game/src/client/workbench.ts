import { readDestinations } from '@khorsheed/dsh-client-ui-agent-nav/src/destination.ts'
import { offerWorkbench, type Project } from '@khorsheed/dsh-client-ui-panel-kit/src/client/workbench.ts'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-api-remotes/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import type { TypertRemoteNamespaceMap } from '@deepseek-ai/dsh-typert-protocol'
import type { GameBoundProject } from '../types.ts'
import type { GameNavParams } from './contract.ts'
import type { GameTabVisibility } from './preset-visibility.ts'
import { GAME_KIND, GAME_TAB_ID, GameGlyph } from './definition.tsx'

type View = GameNavParams['view']
const storageKey = (id: string) => 'dsh.game.lastView.' + id

/** Only remember a public tab name. Preview frames and draft versions need an explicit choice. */
export function rememberView(id: string, view: View): void {
  try { localStorage.setItem(storageKey(id), view) } catch { /* Storage is optional. */ }
}

export function previousView(id: string): View {
  try {
    const view = localStorage.getItem(storageKey(id))
    if (view === 'elements' || view === 'design' || view === 'versions') return view
  } catch { /* Fall through to Play. */ }
  return 'play'
}

export function contribute(ctx: Context, remote: TypertRemoteNamespaceMap['game'], visibility: GameTabVisibility,
  t: TranslateNS<'game'>, panel: { options: object, component: unknown }) {
  if (!remote) return
  const allowed = (id: string) => visibility.show(id as SessionId)
  async function lookup(sessionIds: string[]) {
    const result = await remote.boundProjects({ sessionIds })
    if (!result.ok) throw new Error('game: unavailable')
    return result.value.projects
  }
  function item({ projectId, sessionId, title, current, candidate }: GameBoundProject): Project {
    const action = (view: View) => ({
      label: t(`tabs.${view}` as const),
      async prepare(signal: AbortSignal) {
        if (signal.aborted || !allowed(sessionId)) return null
        const [bound] = await lookup([sessionId])
        if (signal.aborted || !allowed(sessionId) || bound?.projectId !== projectId || bound.sessionId !== sessionId) return null
        return { projectId, view }
      },
    })
    const last = previousView(projectId)
    const versions = [
      current === null ? '' : t('play.live') + ' v' + current,
      candidate === null ? '' : t('play.candidateShort') + ' v' + candidate,
    ].filter(Boolean)
    return {
      id: JSON.stringify([projectId, sessionId]), objectId: projectId, sessionId, title,
      result(tool, content) {
        if (!tool.startsWith('game_')) return
        const hit = readDestinations(content).findLast(d => d.kind === GAME_KIND && d.params.projectId === projectId)
        if (!hit || !['play', 'elements', 'design', 'versions'].includes(String(hit.params.view))) return
        return { label: hit.label, async prepare(signal) {
          return await action(hit.params.view as View).prepare(signal) ? hit.params : null
        } }
      },
      async bind(id) {
        const result = await remote.bind(id as SessionId, { projectId })
        if (!result.ok || !result.value.ok) throw Error('game: could not bind')
      },
      subtitle: versions.join(' · ') || t('meta.noVersion'),
      actions: [action(last), action(last === 'play' ? 'versions' : 'play')],
    }
  }
  offerWorkbench(ctx, {
    id: 'gamedev', owner: GAME_TAB_ID, kind: GAME_KIND, icon: GameGlyph, preset: 'dsh-gamedev',
    title: () => t('guide.title'),
    async list(ids, signal) {
      const result = await remote.projectCatalog({ sessionIds: ids.filter(allowed) })
      if (!result.ok) throw Error('game: unavailable')
      return signal.aborted ? [] : result.value.filter(row => !row.sessionId || allowed(row.sessionId)).map(item)
    },
  }, panel)
}
