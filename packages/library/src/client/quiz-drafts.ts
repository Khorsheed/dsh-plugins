/**
 * Quiz drafts: the learner's in-progress answers survive leaving the paper
 * (back to the station, a closed sidebar, a reload). Stored in localStorage
 * per quiz id as the local cache of the host Sitting plus unsubmitted edits;
 * the entry clears when the sitting settles.
 *
 * @module @khorsheed/dsh-library/client/quiz-drafts
 */
import { normalizeHandwritingDocument, type HandwritingDocument } from '@khorsheed/dsh-client-ui-handwriting/src/model.ts'
import type { LibraryAnswerReview } from '../types.ts'

/** One question's saved state in the draft. */
export interface QuizDraftAnswer {
  readonly given: string
  /** Judged on the spot (choice / keyboard fill); open and handwritten answers stay undefined until reviewed. */
  readonly pass?: boolean
  readonly void?: boolean
  readonly handwriting?: HandwritingDocument
  readonly revision?: number
  readonly review?: LibraryAnswerReview
}

/** One paper's in-progress sitting. */
export interface QuizDraft {
  readonly answers: Readonly<Record<string, QuizDraftAnswer>>
  /** Open-answer text not yet submitted. */
  readonly drafts: Readonly<Record<string, string>>
  /** Unsubmitted handwriting documents; PNG bytes never enter localStorage. */
  readonly handwritings?: Readonly<Record<string, HandwritingDocument>>
  /** The whole sitting is with the coach, awaiting a graded attempt. */
  readonly handedOver?: boolean
  readonly at: string
}

function keyOf(quizId: string): string {
  return `dsh-library:quiz-draft:${quizId}`
}

export function hasHandwritingContent(document: HandwritingDocument | undefined): boolean {
  return document !== undefined && (document.strokes.length > 0 || document.images.length > 0)
}

/** The saved sitting of one paper, when one parses. */
export function loadQuizDraft(quizId: string): QuizDraft | undefined {
  let raw: string | null
  try {
    raw = localStorage.getItem(keyOf(quizId))
  } catch {
    return undefined // storage blocked (private mode) — a draft is a nicety, never a failure
  }
  if (raw === null) return undefined
  try {
    const parsed = JSON.parse(raw) as QuizDraft
    if (typeof parsed !== 'object' || parsed === null || typeof parsed.answers !== 'object' || parsed.answers === null) return undefined
    const answers = Object.fromEntries(Object.entries(parsed.answers).map(([id, answer]) => [id, {
      ...answer,
      ...(answer.handwriting === undefined ? {} : { handwriting: normalizeHandwritingDocument(answer.handwriting) }),
    }]))
    const handwritings = parsed.handwritings === undefined ? undefined : Object.fromEntries(Object.entries(parsed.handwritings).map(([id, document]) => [id, normalizeHandwritingDocument(document)]))
    return { ...parsed, answers, handedOver: parsed.handedOver === true && Object.keys(answers).length > 0, ...(handwritings === undefined ? {} : { handwritings }) }
  } catch {
    return undefined
  }
}

/** Save the sitting (every answer / keystroke; the write is a full replace). */
export function saveQuizDraft(quizId: string, draft: QuizDraft): void {
  try {
    localStorage.setItem(keyOf(quizId), JSON.stringify(draft))
  } catch {
    // Quota or privacy mode — the sitting stays in memory for this mount.
  }
}

/** Drop the draft (the sitting landed, or the paper was superseded under it). */
export function clearQuizDraft(quizId: string): void {
  try {
    localStorage.removeItem(keyOf(quizId))
  } catch {
    // As above.
  }
}
