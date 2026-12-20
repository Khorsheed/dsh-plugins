/**
 * The library Remote: the browser-facing wire face, and nothing else.
 *
 * Every method is a one-line delegation to {@link LibraryService}; the value it
 * returns is the BARE domain value (a refusal is a value inside the protocol's
 * own result envelope, never a second `{ ok }` object nested inside the first).
 * Session-bound methods take the calling session's id first (the canvas
 * precedent): that session is the one bound.
 *
 * v5: the shelf unified — books are resources (`getResource` / `putResource` /
 * `removeResource`), quizzes are assessments (`listAssessments` /
 * `getAssessment`), and every scope key is `resourceId`.
 *
 * @module @khorsheed/dsh-library/remote
 */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { LibraryService } from './service.ts'
import type {
  LibraryAnswer,
  LibraryHandwritingReceipt,
  LibraryAssessResult,
  LibraryAssessment,
  LibraryAttachmentRef,
  LibraryAttempt,
  LibraryBinding,
  LibraryBoundProject,
  LibraryBindingLabel,
  LibraryBookKind,
  LibraryCapabilities,
  LibraryCard,
  LibraryCardInput,
  LibraryCardQuery,
  LibraryCardWriteResult,
  LibraryColor,
  LibraryIcon,
  LibraryProjectPatch,
  LibraryEvent,
  LibraryEventType,
  LibraryMark,
  LibraryOutcome,
  LibraryPage,
  LibraryProject,
  LibraryProjectSummary,
  LibraryResource,
  LibraryResourceKind,
  LibraryResourceOrigin,
  LibraryReviewRating,
  LibraryRoadmap,
  LibraryRetakeProgress,
  LibrarySitting,
  LibraryTemplate,
  LibraryTocSource,
  LibraryVerdict,
} from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    libraryRemote: LibraryRemoteService
  }
}

/** Reserved for future config-driven knobs; the service owns today's config. */
export interface LibraryRemoteConfig {}

/** The wire namespace is `library`: the browser calls `remote.library.*`. */
export class LibraryRemoteService extends TypertRemoteService<LibraryRemoteConfig> {
  static inject = ['library']

  constructor(ctx: Context, _config: LibraryRemoteConfig = {}) {
    super(ctx, 'libraryRemote', { namespace: 'library' })
  }

  /** The service core this face delegates to. */
  private get core(): LibraryService {
    return this.ctx.library
  }

  /* -------------------------------------------------------- capabilities */

  /** What this composition can do: storage and attachments, with the reason — the display contract. */
  @Remote('capabilities')
  capabilities(): Promise<LibraryCapabilities> {
    return this.core.capabilities()
  }

  /* ------------------------------------------------------------ projects */

  /** Every project with its shelf progress and card tallies. */
  @Remote('listProjects')
  listProjects(): Promise<{ projects: LibraryProjectSummary[] }> {
    return this.core.listProjects()
  }

  /** One project's summary plus its resources. */
  @Remote('getProject')
  getProject(request: { id: string }): Promise<LibraryOutcome<{ project: LibraryProjectSummary; resources: LibraryResource[] }>> {
    return this.core.getProject(request)
  }

  /** Create a project. */
  @Remote('createProject')
  createProject(request: { name: string; template?: LibraryTemplate; templateNote?: string; goal?: string; color?: LibraryColor; icon?: LibraryIcon }): Promise<LibraryOutcome<{ project: LibraryProject }>> {
    return this.core.createProject(request)
  }

  /** Change a project's look, goal or name. */
  @Remote('updateProject')
  updateProject(request: { id: string; patch: LibraryProjectPatch }): Promise<LibraryOutcome<{ project: LibraryProject }>> {
    return this.core.updateProject(request)
  }

  /** Delete a project and everything it holds. */
  @Remote('deleteProject')
  deleteProject(request: { id: string }): Promise<LibraryOutcome<{ id: string }>> {
    return this.core.deleteProject(request)
  }

  /* ------------------------------------------------------------ resources */

  /** One shelf entry, whole. */
  @Remote('getResource')
  getResource(request: { projectId: string; resourceId: string }): Promise<LibraryOutcome<{ resource: LibraryResource }>> {
    return this.core.getResource(request)
  }

  /** A project's shelf: textbooks in study order, then links oldest first. */
  @Remote('listResources')
  listResources(request: { projectId: string }): Promise<{ resources: LibraryResource[] }> {
    return this.core.listResources(request)
  }

  /** Put one entry on the shelf (a thin link from the sidebar's add form). */
  @Remote('putResource')
  putResource(request: {
    projectId: string
    resourceId?: string
    title: string
    kind: LibraryResourceKind
    url?: string
    note?: string
    origin?: LibraryResourceOrigin
    seq?: number
    toc?: readonly { title: string; part?: string }[]
    tocSource?: LibraryTocSource
    bookKind?: LibraryBookKind
    short?: string
    extras?: readonly { title: string; note?: string; where?: string; when?: 'before' | 'reference' }[]
    author?: string
    edition?: string
    isbn?: string
    from?: { projectId: string; resourceId: string }
  }): Promise<LibraryOutcome<{ resource: LibraryResource }>> {
    return this.core.putResource(request)
  }

  /** Switch a textbook between 知识型 and 材料型. */
  @Remote('setBookKind')
  setBookKind(request: { projectId: string; resourceId: string; bookKind: 'knowledge' | 'material' }): Promise<LibraryOutcome<{ resource: LibraryResource }>> {
    return this.core.setBookKind(request)
  }

  /** Move a textbook to another place in the study order. */
  @Remote('moveResource')
  moveResource(request: { projectId: string; resourceId: string; seq: number }): Promise<LibraryOutcome<{ resources: LibraryResource[] }>> {
    return this.core.moveResource(request)
  }

  /** Remove a shelf entry (its cards stay, unhung). */
  @Remote('removeResource')
  removeResource(request: { projectId: string; resourceId: string }): Promise<LibraryOutcome<{ id: string }>> {
    return this.core.removeResource(request)
  }

  /* ------------------------------------------------------------- roadmap */

  /** One textbook's adopted roadmap and its pending draft. */
  @Remote('getRoadmap')
  getRoadmap(request: { projectId: string; resourceId: string }): Promise<{ roadmap?: LibraryRoadmap; draft?: LibraryRoadmap }> {
    return this.core.getRoadmap(request)
  }

  /** The learner's 采用. */
  @Remote('adoptRoadmap')
  adoptRoadmap(request: { projectId: string; resourceId: string }): Promise<LibraryOutcome<{ roadmap: LibraryRoadmap }>> {
    return this.core.adoptRoadmap(request)
  }

  /** Drop a draft. */
  @Remote('discardDraft')
  discardDraft(request: { projectId: string; resourceId: string }): Promise<LibraryOutcome<{ resourceId: string }>> {
    return this.core.discardDraft(request)
  }

  /** 「读完」 a read node. */
  @Remote('markNodeRead')
  markNodeRead(request: { projectId: string; resourceId?: string; nodeId: string }): Promise<LibraryOutcome<{ roadmap: LibraryRoadmap; unlocked: string[] }>> {
    return this.core.markNodeRead(request)
  }

  /* --------------------------------------------------------------- pages */

  /** One resource's pages, optionally one node's. */
  @Remote('listPages')
  listPages(request: { projectId: string; resourceId: string; nodeId?: string }): Promise<{ pages: LibraryPage[] }> {
    return this.core.listPages(request)
  }

  /** One page's photo, base64 — whitelisted to recorded pages. */
  @Remote('readPagePhoto')
  readPagePhoto(request: { projectId: string; pageId: string }): Promise<LibraryOutcome<{ data: string; mediaType: string }>> {
    return this.core.readPagePhoto(request)
  }

  /** Save a browser-uploaded photo into the attachment store. */
  @Remote('savePhoto')
  savePhoto(request: { data: string; mediaType: string }, signal?: AbortSignal): Promise<LibraryOutcome<{ attachment: LibraryAttachmentRef }>> {
    signal?.throwIfAborted()
    return this.core.savePhoto(request)
  }

  /** Record a recognized page and card its marks. */
  @Remote('recordPage')
  recordPage(request: {
    projectId: string
    resourceId: string
    nodeId?: string
    label?: string
    attachment: LibraryAttachmentRef
    text: string
    marks: readonly LibraryMark[]
  }): Promise<LibraryOutcome<{ page: LibraryPage; cards: LibraryCardWriteResult; uncertain: string[] }>> {
    return this.core.recordPage(request)
  }

  /* --------------------------------------------------------------- cards */

  /** Cards, filtered and sorted. */
  @Remote('listCards')
  listCards(request: LibraryCardQuery): Promise<{ cards: LibraryCard[]; total: number }> {
    return this.core.listCards(request)
  }

  /** Due cards across projects (or one). */
  @Remote('dueCards')
  dueCards(request: { projectId?: string; resourceId?: string; nodeId?: string; limit?: number }): Promise<{ cards: (LibraryCard & { projectId: string })[] }> {
    return this.core.dueCards(request)
  }

  /** Record cards by hand. */
  @Remote('writeCards')
  writeCards(request: { projectId: string; resourceId?: string; cards: readonly LibraryCardInput[] }): Promise<LibraryOutcome<LibraryCardWriteResult>> {
    return this.core.writeCards(request)
  }

  /** Edit one card. */
  @Remote('editCard')
  editCard(request: {
    projectId: string
    cardId: string
    patch: { term?: string; gloss?: string; userGloss?: string; aliases?: readonly string[]; status?: LibraryCard['status']; favorite?: boolean; resourceId?: string | null }
  }): Promise<LibraryOutcome<{ card: LibraryCard }>> {
    return this.core.editCard(request)
  }

  /** The toast's 撤销. */
  @Remote('undoCards')
  undoCards(request: { projectId: string; ids: readonly string[]; at: string }): Promise<LibraryOutcome<{ removed: number; reverted: number }>> {
    return this.core.undoCards(request)
  }

  /** One flashcard review. */
  @Remote('reviewCard')
  reviewCard(request: { projectId: string; cardId: string; rating: LibraryReviewRating }): Promise<LibraryOutcome<{ card: LibraryCard }>> {
    return this.core.reviewCard(request)
  }

  /* ---------------------------------------------------------- assessments */

  /** A project's assessments, optionally one resource's / node's / one type's. */
  @Remote('listAssessments')
  listAssessments(request: { projectId: string; resourceId?: string; nodeId?: string; type?: 'quiz' | 'practice'; retakeFor?: { nodeId: string; resourceId?: string } }): Promise<{ assessments: LibraryAssessment[]; retake?: LibraryRetakeProgress }> {
    return this.core.listAssessments(request)
  }

  /** One assessment, whole. */
  @Remote('getAssessment')
  getAssessment(request: { projectId: string; assessmentId: string }): Promise<LibraryOutcome<{ assessment: LibraryAssessment }>> {
    return this.core.getAssessment(request)
  }

  @Remote('getQuizPaper')
  getQuizPaper(request: { projectId: string; assessmentId: string; resourceId?: string; knownInk?: Record<string, string> }, signal: AbortSignal): Promise<LibraryOutcome<import('./types.ts').LibraryQuizPaper>> {
    signal.throwIfAborted()
    return this.core.getQuizPaper(request)
  }

  @Remote('getSitting')
  getSitting(request: { projectId: string; assessmentId: string; knownInk?: Record<string, string> }, signal: AbortSignal): Promise<LibraryOutcome<{ sitting?: LibrarySitting }>> {
    signal.throwIfAborted()
    return this.core.getSitting(request)
  }

  @Remote({ mode: 'stream' })
  followAssessment(request: { projectId: string; assessmentId: string }, signal: AbortSignal): AsyncIterable<import('./types.ts').LibraryAssessmentSync> {
    return this.core.followAssessment(request, signal)
  }

  @Remote('getHandwritingReceipt')
  getHandwritingReceipt(request: { projectId: string; assessmentId: string; questionId: string }, signal: AbortSignal): Promise<LibraryOutcome<{ receipt?: LibraryHandwritingReceipt }>> {
    signal.throwIfAborted()
    return this.core.getHandwritingReceipt(request)
  }

  @Remote('putSittingAnswer')
  putSittingAnswer(request: { projectId: string; assessmentId: string; questionId: string; content: LibraryAnswer['content'] }): Promise<LibraryOutcome<{ sitting: LibrarySitting; answer: LibrarySitting['answers'][string] }>> {
    return this.core.putSittingAnswer(request)
  }

  /** The writer already has the submitted document, so only return its receipt. */
  @Remote('saveSittingAnswer')
  async saveSittingAnswer(request: { projectId: string; assessmentId: string; questionId: string; content: LibraryAnswer['content'] }, signal: AbortSignal): Promise<LibraryOutcome<{ revision: number; submittedAt: string }>> {
    const outcome = await this.core.putSittingAnswer(request, signal)
    if (!outcome.ok) return outcome
    return { ok: true, revision: outcome.answer.revision, submittedAt: outcome.answer.submittedAt }
  }

  @Remote('recordQuestionVerdict')
  recordQuestionVerdict(request: { projectId: string; assessmentId: string; questionId: string; revision: number; verdict: LibraryVerdict; feedback: string }): Promise<LibraryOutcome<{ sitting: LibrarySitting; answer: LibrarySitting['answers'][string] }>> {
    return this.core.recordQuestionVerdict(request)
  }

  @Remote('finishSitting')
  finishSitting(request: { projectId: string; assessmentId: string; verdicts: readonly LibraryVerdict[] }): Promise<LibraryOutcome<LibraryAssessResult>> {
    return this.core.finishSitting(request)
  }

  @Remote('readAnswerPhoto')
  readAnswerPhoto(request: { projectId: string; assessmentId: string; questionId: string; attemptId?: string }): Promise<LibraryOutcome<{ data: string; mediaType: string }>> {
    return this.core.readAnswerPhoto(request)
  }

  /** Grade a sitting answered in the sidebar (choice / fill judged in the page). */
  @Remote('putAttempt')
  putAttempt(request: { projectId: string; assessmentId?: string; quizId?: string; nodeId?: string; resourceId?: string; verdicts: readonly LibraryVerdict[] }): Promise<LibraryOutcome<LibraryAssessResult>> {
    return this.core.putAttempt(request)
  }

  /** Graded sittings, newest first. Aggregates can omit answer snapshots. */
  @Remote('listAttempts')
  listAttempts(request: { projectId: string; nodeId?: string; assessmentId?: string; attemptId?: string; includeAnswers?: boolean }): Promise<{ attempts: LibraryAttempt[] }> {
    return this.core.listAttempts(request)
  }

  /* ------------------------------------------------------------- bindings */

  /** The calling session's binding, or null. */
  @Remote('boundTarget')
  async boundTarget(sessionId: SessionId): Promise<LibraryBinding | null> {
    return this.core.getBinding(String(sessionId)) ?? null
  }

  /** Only address metadata for Sessions supplied by the current Web catalog. */
  @Remote('boundProjects')
  async boundProjects(request: { sessionIds: string[] }): Promise<{ projects: LibraryBoundProject[] }> {
    return { projects: this.core.boundProjects(request.sessionIds) }
  }

  @Remote('bindingLabel')
  async bindingLabel(sessionId: SessionId): Promise<LibraryBindingLabel | null> {
    return this.core.getBindingLabel(String(sessionId))
  }

  /** Bind the calling session to a project / resource (null unbinds). */
  @Remote('bindTarget')
  bindTarget(sessionId: SessionId, request: { binding: LibraryBinding | null }): Promise<LibraryOutcome<{ binding: LibraryBinding | null }>> {
    return this.core.setBinding(String(sessionId), request.binding)
  }

  /* --------------------------------------------------------------- events */

  /** One project's audit trail, newest first. */
  @Remote('listEvents')
  listEvents(request: { projectId: string; limit?: number; types?: readonly LibraryEventType[] }): Promise<{ events: LibraryEvent[] }> {
    return this.core.listEvents(request)
  }

  /** 「教练最近记下」 across projects. */
  /** The newest knowledge-point state changes (今日 「最近的变化」). */
  @Remote('recentChanges')
  recentChanges(request: { limit?: number }): Promise<{ changes: (LibraryEvent & { projectId: string; projectName: string })[] }> {
    return this.core.recentChanges(request)
  }

  /** 订正: a retake paper over a station's open misses (all, or the keys named). */
  @Remote('createRetake')
  createRetake(request: { projectId: string; resourceId?: string; nodeId?: string; keys?: readonly string[] }): Promise<LibraryOutcome<{ assessment: LibraryAssessment }>> {
    return this.core.createRetake(request)
  }

  @Remote('recentRecords')
  recentRecords(request: { limit?: number }): Promise<{ records: (LibraryEvent & { projectId: string; projectName: string })[] }> {
    return this.core.recentRecords(request)
  }

  /** The whole-library tally. */
  @Remote('stats')
  stats(): Promise<{ projects: number; books: number; cards: number; due: number; quizzes: number; attempts: number }> {
    return this.core.stats()
  }
}

export default LibraryRemoteService
