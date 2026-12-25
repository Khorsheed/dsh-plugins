/**
 * Library plugin, host half: provides the service core and mounts its Remote
 * face. Composing this plugin out of a profile removes every surface it adds.
 *
 * The host half owns the two things the browser cannot do: persisting state
 * next to the deployment (`$DSH_HOME/state/dsh-library`, plain `node:fs` — the
 * reader precedent; `ctx.fs` is the session-fenced sandbox and refuses it) and
 * the attachment store (saving sidebar photos, reading page photos back). The
 * browser half renders.
 *
 * The model face (library_read, one library_<noun> tool per write,
 * library_assess, the coach prompt section, the per-turn bound context) is
 * deliberately NOT here: it is the `./tool` composition entry
 * (`src/tool.ts`), which an agent preset names — the evaluation-family fold
 * pattern.
 *
 * @module @khorsheed/dsh-library
 */
import type { Context } from '@deepseek-ai/cordis'
import { studyContext } from './personal.ts'
import { LibraryService } from './service.ts'
import { LibraryRemoteService } from './remote.ts'
import { libraryErrorMessage } from './types.ts'

export { LibraryService, LibraryDisposedError, leitnerDueAt, unlockReady, validateRoadmapShape, coversVerbatimBlocker } from './service.ts'
export { cardKey, cardKeys, cardMatchesQuery, exactMatch, keySimilarity, nearMatches, NEAR_DUPLICATE } from './cards.ts'
export { LibraryRemoteService } from './remote.ts'
export type { LibraryRemoteConfig } from './remote.ts'
export {
  acquireLibraryLock,
  assertLibraryId,
  emptyLibraryIndex,
  LibraryStore,
  LibraryStoreError,
  mintLibraryId,
  normalizeAssessment,
  normalizeAttachmentRef,
  normalizeAttempt,
  normalizeBindings,
  normalizeCard,
  normalizeEvent,
  normalizeNodeCover,
  normalizePage,
  normalizeLibraryIndex,
  normalizeProject,
  normalizeResource,
  normalizeRoadmap,
  resolveLibraryStateRoot,
} from './store.ts'
export * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The library plugin's service core. */
    library: LibraryService
  }
}

/** Cordis plugin name used by loader diagnostics. */
export const name = 'library'

/** Optional state-root override, for deployments that keep state elsewhere. */
export interface LibraryConfig {
  /** Directory holding `state.json`; defaults to `$DSH_HOME/state/dsh-library`. */
  readonly stateRoot?: string
}

/**
 * Plugin body: provide the service core, then mount the Remote data face.
 *
 * No `static inject`: every optional capability (`attachments`) is probed at
 * the point of use, so the row boots in any composition and degrades —
 * `unavailable`/`storage-unavailable` refusals instead of a boot failure.
 *
 * @param ctx - owning Cordis context.
 * @param config - optional plugin config.
 */
export function apply(ctx: Context, config: LibraryConfig = {}): void {
  const service = new LibraryService(ctx, config)
  ctx.provide('library', service)
  const source = {
    mode: 'learning',
    async list(sessions: readonly { id: string }[]) {
      const { projects } = await service.listProjects()
      const links = service.boundProjects(sessions.map(row => row.id))
      return projects.flatMap(project => {
        const books = project.resources.filter(row => row.kind === 'book' || row.seq !== undefined)
        const linked = links.filter(row => row.projectId === project.id)
        const general = linked.filter(row => !row.resourceId).map(row => row.sessionId)
        if (!books.length) return [{ id: project.id, title: project.name, sessionIds: general }]
        return books.map(book => ({
          id: project.id + '/' + book.id, title: project.name,
          detail: [book.title, book.current?.title, book.roadmap && book.roadmap.done + '/' + book.roadmap.total].filter(Boolean).join(' · '),
          sessionIds: [...linked.filter(row => row.resourceId === book.id).map(row => row.sessionId), ...general],
          task: {
            preset: 'dsh-learning',
            sessions: linked.filter(row => row.resourceId === book.id).map(row => row.sessionId),
            async bind(id: string) {
              return (await service.setBinding(id, { projectId: project.id, resourceId: book.id })).ok
            },
            ...(book.current && { continuity: { tool: 'library_notes', field: 'node', value: book.current.id } }),
            async prepare(station?: string) {
              const scope = { projectId: project.id, resourceId: book.id }
              const selected = station ?? book.current?.id
              const node = selected && (await service.getRoadmap(scope)).roadmap?.nodes.find(n => n.id === selected)
              if (station && !node) return
              return [
                'Work only in Library ' + JSON.stringify({ ...scope, ...(node && { node: node.id, title: node.title, gate: node.gate }) }),
                'Check the binding and read the requested station, lesson and points with library_read. For a requested station quiz, use library_quiz with that node and resource. Check for an existing open paper first. Do not substitute chat questions or claim success without a saved paper. Ask if the target or gate conflicts.',
              ].join('\n')
            },
          },
          inspect: studyContext(service, project.id, book.id),
          async outline() {
            const data = await service.getResource({ projectId: project.id, resourceId: book.id })
            if (!data.ok || data.resource.title !== book.title) throw Error('Book unavailable')
            return data.resource.toc ?? []
          },
        }))
      })
    },
  }
  ctx.inject?.(['personalProjects' as never], scope => {
    const catalog = scope.get('personalProjects' as never) as { register(entry: typeof source): () => void } | undefined
    if (catalog?.register) scope.effect(() => catalog.register(source), 'learning: project discovery')
  })
  ctx.plugin(LibraryRemoteService, {})
  // Migrate a v2 state root to v3 (roadmap nodes' chapterRanges → covers).
  // Fire-and-forget: reads tolerate v2 until it lands, and a failed pass (a
  // read-only root) only means the files stay v2 — never a boot failure.
  void service.store.migrateState().catch((error: unknown) => {
    ctx.logger.warn(`library: state migration did not run — ${libraryErrorMessage(error)}`)
  })
}
