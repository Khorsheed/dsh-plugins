import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import type { LibraryBoundProject, LibraryTocEntry } from '../types.ts'
import type { LibraryNavParams } from '../nav-line.ts'
import { LIBRARY_KIND, LIBRARY_TAB_ID } from './definition.tsx'
import { IconBookOutlineMedium } from './icons-local.tsx'
import type { LibraryTabVisibility } from './preset-visibility.ts'

/** Optional structural service. Neither plugin imports the other. */
interface Picker {
  register(entry: {
    id: string
    owner: string
    kind: string
    icon: typeof IconBookOutlineMedium
    title(): string
    list(ids: readonly string[], signal: AbortSignal): Promise<readonly unknown[]>
  }): () => void
}

const key = (id: string, project: string) => 'dsh.library.lastPaper.' + JSON.stringify([id, project])

/** A pointer only. A quiz can be resumed only through its live project and binding. */
export function rememberPaper(sessionId: string, projectId: string, quizId: string, open: boolean): void {
  const name = key(sessionId, projectId)
  try {
    if (open) localStorage.setItem(name, quizId)
    else if (localStorage.getItem(name) === quizId) localStorage.removeItem(name)
  } catch { /* Storage is optional. */ }
}

function lastPaper(row: LibraryBoundProject): string | null {
  try { return localStorage.getItem(key(row.sessionId, row.projectId)) } catch { return null }
}

export function sameAddress(a: LibraryBoundProject, b?: LibraryBoundProject): boolean {
  return b !== undefined && a.sessionId === b.sessionId && a.projectId === b.projectId && a.resourceId === b.resourceId
}

export function contribute(ctx: Context, visibility: LibraryTabVisibility, t: TranslateNS<'library'>, go: (where: LibraryNavParams) => void) {
  const remote = ctx.get('remote.library')
  if (!remote) return
  ctx.inject(['personalWorkbench' as never], scope => {
    const picker = scope.get('personalWorkbench' as never) as Picker | undefined
    if (!picker) return
    const allowed = (id: string) => visibility.show(id as SessionId)
    async function lookup(sessionIds: string[]) {
      const result = await remote.boundProjects({ sessionIds })
      if (!result.ok) throw new Error('library: unavailable')
      return result.value.projects
    }
    function item(row: LibraryBoundProject) {
      const { projectId, projectName, resourceId, resourceTitle, sessionId } = row
      const quizId = lastPaper(row)
      const action = (label: string, paper?: string) => ({
        label,
        async prepare(signal: AbortSignal) {
          if (!allowed(sessionId) || signal.aborted) return null
          const destination: LibraryNavParams = resourceId === undefined
            ? { view: 'project', projectId } : { view: 'book', projectId, resourceId }
          const [current, quiz] = await Promise.all([
            lookup([sessionId]),
            paper ? remote.getAssessment({ projectId, assessmentId: paper }) : undefined,
          ])
          if (signal.aborted || !allowed(sessionId) || !sameAddress(row, current[0])) return null
          if (!paper) return () => go(destination)
          if (!quiz?.ok || (!quiz.value.ok && quiz.value.error !== 'not-found')) return null
          const data = quiz.value.ok ? quiz.value.assessment : undefined
          if (!data || data.id !== paper || data.type === 'practice' || data.supersededBy ||
            (resourceId !== undefined && data.scope.resourceId !== resourceId)) {
            rememberPaper(sessionId, projectId, paper, false)
            return null
          }
          const book = data.scope.resourceId
          return () => go({ view: 'quiz', projectId, quizId: paper, ...(book ? { resourceId: book } : {}) })
        },
      })
      return {
        id: JSON.stringify([projectId, resourceId, sessionId]), objectId: JSON.stringify([projectId, resourceId]),
        sessionId, title: projectName,
        subtitle: resourceTitle === projectName ? undefined : resourceTitle,
        async context(signal: AbortSignal) {
          if (!resourceId || signal.aborted || !allowed(sessionId)) return
          const result = await remote.getResource({ projectId, resourceId })
          if (signal.aborted || !allowed(sessionId) || !result.ok || !result.value.ok ||
            result.value.resource.title !== resourceTitle) throw Error('library: unavailable')
          return result.value.resource.toc?.map((entry: LibraryTocEntry) => entry.n + ' · ' + entry.title)
        },
        actions: [...(quizId ? [action(t('workbench.quiz'), quizId)] : []), action(t('workbench.open'))],
      }
    }
    scope.effect(() => picker.register({
      id: 'learning', owner: LIBRARY_TAB_ID, kind: LIBRARY_KIND, icon: IconBookOutlineMedium,
      title: () => t('workbench.title'),
      async list(ids, signal) {
        const eligible = ids.filter(allowed)
        const rows = eligible.length ? await lookup(eligible) : []
        if (signal.aborted) return []
        if (rows.length) return rows.map(item)
        // Only offer the unbound Library home where the preset positively grants it.
        const sessionId = eligible.find(id => visibility.grants(id as SessionId))
        if (!sessionId) return []
        return [{
          id: 'home', sessionId, title: t('tab.label'),
          actions: [{ label: t('workbench.home'), async prepare() {
            return visibility.grants(sessionId as SessionId) ? () => go({ view: 'today' }) : null
          } }],
        }]
      },
    }), 'library: project picker')
  })
}
