import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-api-remotes/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import type { TypertRemoteNamespaceMap } from '@deepseek-ai/dsh-typert-protocol'
import type { GameBoundProject } from '../types.ts'
import type { GameNavParams } from './contract.ts'
import type { GameTabVisibility } from './preset-visibility.ts'
import { GAME_KIND, GAME_TAB_ID, GameGlyph } from './definition.tsx'

type View = GameNavParams['view']
interface Picker {
  register(entry: {
    id: string
    owner: string
    kind: string
    icon: typeof GameGlyph
    title(): string
    list(ids: readonly string[], signal: AbortSignal): Promise<readonly unknown[]>
  }): () => void
}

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
  t: TranslateNS<'game'>, go: (params: GameNavParams) => void) {
  if (!remote) return
  ctx.inject(['personalWorkbench' as never], scope => {
    const picker = scope.get('personalWorkbench' as never) as Picker | undefined
    if (!picker) return
    const allowed = (id: string) => visibility.show(id as SessionId)
    async function lookup(sessionIds: string[]) {
      const result = await remote.boundProjects({ sessionIds })
      if (!result.ok) throw new Error('game: unavailable')
      return result.value.projects
    }
    function item({ projectId, sessionId, title, current, candidate }: GameBoundProject) {
      const action = (view: View) => ({
        label: t(`tabs.${view}` as const),
        async prepare(signal: AbortSignal) {
          if (signal.aborted || !allowed(sessionId)) return null
          const [bound] = await lookup([sessionId])
          if (signal.aborted || !allowed(sessionId) || bound?.projectId !== projectId || bound.sessionId !== sessionId) return null
          return () => go({ projectId, view })
        },
      })
      const last = previousView(projectId)
      const versions = [
        current === null ? '' : t('play.live') + ' v' + current,
        candidate === null ? '' : t('play.candidateShort') + ' v' + candidate,
      ].filter(Boolean)
      return {
        id: JSON.stringify([projectId, sessionId]), objectId: projectId, sessionId, title,
        subtitle: versions.join(' · ') || t('meta.noVersion'),
        actions: [action(last), action(last === 'play' ? 'versions' : 'play')],
      }
    }
    scope.effect(() => picker.register({
      id: 'gamedev', owner: GAME_TAB_ID, kind: GAME_KIND, icon: GameGlyph,
      title: () => t('guide.title'),
      async list(ids, signal) {
        const eligible = ids.filter(allowed)
        if (!eligible.length || signal.aborted) return []
        const rows = await lookup(eligible)
        return signal.aborted ? [] : rows.filter(row => allowed(row.sessionId)).map(item)
      },
    }), 'game: project picker')
  })
}
