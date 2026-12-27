import { readDestinations } from '@khorsheed/dsh-client-ui-agent-nav/src/destination.ts'
import { reading, watchReading } from './reading.ts'
import { offerWorkbench, type Project } from '@khorsheed/dsh-client-ui-panel-kit/src/client/workbench.ts'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import type { LibraryBoundProject, LibraryProjectSummary, LibraryTocEntry } from '../types.ts'
import type { LibraryNavParams } from '../nav-line.ts'
import { LIBRARY_KIND, LIBRARY_TAB_ID } from './definition.tsx'
import { IconBookOutlineMedium } from './icons-local.tsx'
import type { LibraryTabVisibility } from './preset-visibility.ts'

/** Optional structural service. Neither plugin imports the other. */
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

export function contribute(ctx: Context, visibility: LibraryTabVisibility, t: TranslateNS<'library'>, panel: { options: object, component: unknown }) {
  const remote = ctx.get('remote:library')
  if (!remote) return
  const api = remote as NonNullable<typeof remote>
  const allowed = (id: string) => visibility.show(id as SessionId)
  async function lookup(sessionIds: string[]): Promise<LibraryBoundProject[]> {
    const result = await api.boundProjects({ sessionIds })
    if (!result.ok) throw new Error('library: unavailable')
    return result.value.projects
  }
  function item(row: LibraryBoundProject): Project {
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
          paper ? api.getAssessment({ projectId, assessmentId: paper }) : undefined,
        ])
        if (signal.aborted || !allowed(sessionId) || !sameAddress(row, current[0])) return null
        if (!paper) return destination
        if (!quiz?.ok || (!quiz.value.ok && quiz.value.error !== 'not-found')) return null
        const data = quiz.value.ok ? quiz.value.assessment : undefined
        if (!data || data.id !== paper || data.type === 'practice' || data.supersededBy ||
          (resourceId !== undefined && data.scope.resourceId !== resourceId)) {
          rememberPaper(sessionId, projectId, paper, false)
          return null
        }
        const book = data.scope.resourceId
        return { view: 'quiz', projectId, quizId: paper, ...(book ? { resourceId: book } : {}) }
      },
    })
    return {
      id: JSON.stringify([projectId, resourceId, sessionId]), objectId: JSON.stringify([projectId, resourceId]),
      sessionId, title: projectName,
      subtitle: resourceTitle === projectName ? undefined : resourceTitle,
      async bind(id) {
        const result = await api.bindTarget(id as SessionId, { binding: { projectId, ...(resourceId && { resourceId }) } })
        if (!result.ok || !result.value.ok) throw Error('library: could not bind')
      },
      result(tool, content) {
        if (tool !== 'library_quiz') return
        const hit = readDestinations(content).findLast(d => d.kind === LIBRARY_KIND && d.params.view === 'quiz' &&
          d.params.projectId === projectId && d.params.resourceId === resourceId)
        const paper = hit?.params.quizId
        if (typeof paper === 'string' && paper) return action(t('workbench.quiz'), paper)
      },
      focus: () => resourceId ? reading(sessionId, projectId, resourceId) : undefined,
      watchFocus: refresh => watchReading(sessionId, refresh),
      async context(signal: AbortSignal) {
        if (!resourceId || signal.aborted || !allowed(sessionId)) return
        const result = await api.getResource({ projectId, resourceId })
        if (signal.aborted || !allowed(sessionId) || !result.ok || !result.value.ok ||
          result.value.resource.title !== resourceTitle) throw Error('library: unavailable')
        return result.value.resource.toc?.map((entry: LibraryTocEntry) => entry.n + ' · ' + entry.title)
      },
      actions: [...(quizId ? [action(t('workbench.quiz'), quizId)] : []), action(t('workbench.open'))],
    }
  }
  offerWorkbench(ctx, {
    id: 'learning', owner: LIBRARY_TAB_ID, kind: LIBRARY_KIND, icon: IconBookOutlineMedium, preset: 'dsh-learning',
    title: () => t('workbench.title'),
    async list(ids, signal) {
      const eligible = ids.filter(allowed)
      const [shelf, linked] = await Promise.all([api.listProjects(), eligible.length ? lookup(eligible) : []])
      if (!shelf.ok) throw Error('library: unavailable')
      if (signal.aborted) return []
      const rows: Project[] = []
      for (const project of shelf.value.projects as LibraryProjectSummary[]) {
        const matches = linked.filter(row => row.projectId === project.id && allowed(row.sessionId))
        const books = project.resources.filter(resource => resource.kind === 'book' || resource.seq !== undefined)
        rows.push(...matches.map(item))
        for (const book of books) {
          if (!matches.some(row => row.resourceId === book.id)) rows.push(item({
            sessionId: '', projectId: project.id, projectName: project.name, resourceId: book.id, resourceTitle: book.title,
          }))
        }
        if (!books.length && !matches.length) rows.push(item({ sessionId: '', projectId: project.id, projectName: project.name }))
      }
      if (rows.length) return rows
      const sessionId = eligible.find(id => visibility.grants(id as SessionId))
      return sessionId ? [{
        id: 'home', sessionId, title: t('tab.label'),
        actions: [{ label: t('workbench.home'), async prepare() {
          return visibility.grants(sessionId as SessionId) ? { view: 'today' } : null
        } }],
      }] : []
    },
  }, panel)
}
