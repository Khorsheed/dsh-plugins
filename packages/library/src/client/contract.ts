/**
 * Compile-time contract between the library's browser half and its host half.
 *
 * Nothing here executes: this module holds the shapes only, so a change in the
 * Remote surface or in the injected business face breaks compilation at the
 * components that consume them instead of at runtime.
 *
 * @module @khorsheed/dsh-library/client/contract
 */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { SpeechWatch } from '@khorsheed/dsh-client-ui-voice-input/src/speech.ts'
import type {
  GlobalStandardProps, InjectFace, PropsLocale, PropsStore,
} from '@deepseek-ai/dsh-client-ui-slots'
// Type-only: pulls the generated Remote API (ctx.remote merge + our namespace).
import type {} from '@khorsheed/dsh-library/remote'
// Type-only: pulls ui-session's GlobalStandardProps merge (`useSessions`).
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {
  LibraryAnswer,
  LibraryHandwritingReceipt,
  LibraryAssessResult,
  LibraryAssessment,
  LibraryAssessmentSync,
  LibraryAttachmentRef,
  LibraryAttempt,
  LibraryBinding,
  LibraryCard,
  LibraryCardQuery,
  LibraryProjectPatch,
  LibraryEvent,
  LibraryOutcome,
  LibraryPage,
  LibraryProject,
  LibraryProjectSummary,
  LibraryResource,
  LibraryReviewRating,
  LibraryRoadmap,
  LibraryRetakeProgress,
  LibrarySitting,
  LibraryTemplate,
  LibraryVerdict,
} from '../types.ts'
import type { createLibraryStore } from './store.ts'

export type { RemoteResult }

/** A Remote call's answer: the protocol envelope around a domain outcome. */
type Answer<T> = Promise<RemoteResult<LibraryOutcome<T>>>

/**
 * The business face every library surface receives from its registration:
 * the wire verbs straight off the Remote, plus the two session gestures the
 * pane cannot perform itself (priming the conversation, binding the session).
 */
export interface LibraryPaneInjected {
  rememberQuiz?: (projectId: string, quizId: string, open: boolean) => void
  /** The host's optional speech Remote, watched (it installs after apply): voice input hides itself without it. */
  voice?: SpeechWatch
  listProjects: () => Promise<RemoteResult<{ projects: LibraryProjectSummary[] }>>
  getProject: (id: string) => Answer<{ project: LibraryProjectSummary; resources: LibraryResource[] }>
  createProject: (request: { name: string; template: LibraryTemplate; goal?: string }) => Answer<{ project: LibraryProject }>
  updateProject: (projectId: string, patch: LibraryProjectPatch) => Answer<{ project: LibraryProject }>
  /** Delete a project and everything it holds (shelf, paths, pages, cards) — irreversible. */
  deleteProject: (projectId: string) => Answer<{ id: string }>
  /** Remove a shelf entry: its registration, roadmaps and pages go; its cards stay, unhung. */
  removeResource: (projectId: string, resourceId: string) => Answer<{ id: string }>
  /** Switch a textbook between 知识型 and 材料型. */
  setBookKind: (projectId: string, resourceId: string, bookKind: 'knowledge' | 'material') => Answer<{ resource: LibraryResource }>
  /** Move a textbook to another place in the study order (the rest shift). */
  moveResource: (projectId: string, resourceId: string, seq: number) => Answer<{ resources: LibraryResource[] }>
  getRoadmap: (projectId: string, resourceId: string) => Promise<RemoteResult<{ roadmap?: LibraryRoadmap; draft?: LibraryRoadmap }>>
  adoptRoadmap: (projectId: string, resourceId: string) => Answer<{ roadmap: LibraryRoadmap }>
  discardDraft: (projectId: string, resourceId: string) => Answer<{ resourceId: string }>
  markNodeRead: (projectId: string, resourceId: string | undefined, nodeId: string) => Answer<{ roadmap: LibraryRoadmap; unlocked: string[] }>
  listPages: (projectId: string, resourceId: string, nodeId?: string) => Promise<RemoteResult<{ pages: LibraryPage[] }>>
  readPagePhoto: (projectId: string, pageId: string) => Answer<{ data: string; mediaType: string }>
  /** A project's shelf, thick and thin. */
  listResources: (projectId: string) => Promise<RemoteResult<{ resources: LibraryResource[] }>>
  getQuizPaper?: (projectId: string, assessmentId: string, resourceId: string | undefined, signal: AbortSignal, knownInk?: Record<string, string>) => Answer<import('../types.ts').LibraryQuizPaper>
  /** Only an explicit review includes the historical answer snapshot. */
  listAttempts: (projectId: string, nodeId?: string, assessmentId?: string, attemptId?: string) => Promise<RemoteResult<{ attempts: LibraryAttempt[] }>>
  listCards: (query: LibraryCardQuery) => Promise<RemoteResult<{ cards: LibraryCard[]; total: number }>>
  dueCards: (projectId?: string, station?: import('../types.ts').LibraryStationRef) => Promise<RemoteResult<{ cards: (LibraryCard & { projectId: string })[] }>>
  editCard: (projectId: string, cardId: string, patch: { status?: LibraryCard['status']; favorite?: boolean; gloss?: string }) => Answer<{ card: LibraryCard }>
  undoCards: (projectId: string, ids: readonly string[], at: string) => Answer<{ removed: number; reverted: number }>
  reviewCard: (projectId: string, cardId: string, rating: LibraryReviewRating) => Answer<{ card: LibraryCard }>
  listAssessments: (projectId: string, resourceId?: string, nodeId?: string, type?: 'quiz' | 'practice', retakeFor?: { nodeId: string; resourceId?: string }) => Promise<RemoteResult<{ assessments: LibraryAssessment[]; retake?: LibraryRetakeProgress }>>
  getAssessment: (projectId: string, assessmentId: string) => Answer<{ assessment: LibraryAssessment }>
  getSitting: (projectId: string, assessmentId: string, signal?: AbortSignal, knownInk?: Record<string, string>) => Answer<{ sitting?: LibrarySitting }>
  followAssessment: (projectId: string, assessmentId: string, signal: AbortSignal) => AsyncIterable<LibraryAssessmentSync>
  getHandwritingReceipt?: (projectId: string, assessmentId: string, questionId: string, signal: AbortSignal) => Answer<{ receipt?: LibraryHandwritingReceipt }>
  saveSittingAnswer: (projectId: string, assessmentId: string, questionId: string, content: LibraryAnswer['content'], signal: AbortSignal) => Answer<{ revision: number; submittedAt: string }>
  finishSitting: (projectId: string, assessmentId: string, verdicts: readonly LibraryVerdict[]) => Answer<LibraryAssessResult>
  savePhoto: (data: string, mediaType: string, signal?: AbortSignal) => Answer<{ attachment: LibraryAttachmentRef }>
  readAnswerPhoto: (projectId: string, assessmentId: string, questionId: string, attemptId?: string) => Answer<{ data: string; mediaType: string }>
  putAttempt: (projectId: string, assessmentId: string, verdicts: readonly LibraryVerdict[]) => Answer<LibraryAssessResult>
  /** The newest knowledge-point state changes (今日 「最近的变化」). */
  recentChanges: () => Promise<RemoteResult<{ changes: (LibraryEvent & { projectId: string; projectName: string })[] }>>
  /** 订正: a retake paper over a station's open misses (all, or the keys named). */
  /** No station: the whole project's open misses (今日复习). */
  createRetake: (projectId: string, resourceId?: string, nodeId?: string, keys?: readonly string[]) => Answer<{ assessment: LibraryAssessment }>
  recentRecords: () => Promise<RemoteResult<{ records: (LibraryEvent & { projectId: string; projectName: string })[] }>>
  /** The newest event's timestamp anywhere — the pane's change poll (host-side writes otherwise surface only on remount). */
  /** The session's binding, when it has one. */
  boundTarget: () => Promise<RemoteResult<LibraryBinding | null>>
  /** Bind the session (null unbinds). */
  bindTarget: (binding: LibraryBinding | null) => Answer<{ binding: LibraryBinding | null }>
  /**
   * Prime the session's conversation with a request (the coach does the
   * work; the pane drafts the ask). False when the session has no input.
   */
  primeConversation: (text: string) => boolean
  /**
   * Send a message in the session for the learner (it shows in the chat as
   * theirs). False when the session has no input or is busy admitting.
   */
  sendMessage: (text: string) => boolean
  /** Send only this photo and prompt, preserving the composer's existing draft; resolves to host acceptance. */
  sendPhoto: (file: File, text: string) => Promise<boolean>
}

/** Full props of the library pane: the seat's session + store + locale + face. */
export type LibraryPaneProps =
  & { sessionId: SessionId }
  & GlobalStandardProps
  & PropsStore<ReturnType<typeof createLibraryStore>>
  & InjectFace<LibraryPaneInjected>
  & PropsLocale<'library'>
