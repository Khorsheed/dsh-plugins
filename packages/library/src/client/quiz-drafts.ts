/**
 * Quiz drafts: the learner's in-progress answers survive leaving the paper
 * (back to the station, a closed sidebar, a reload). A paper's status and
 * per-question records live in IndexedDB. Legacy localStorage entries are
 * migrated when opened and remain the fallback when IndexedDB is unavailable.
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
  /** A fill the learner explicitly marked correct after judgment. */
  readonly overruled?: boolean
  /** A subject fill the coach still needs to judge. */
  readonly unsure?: boolean
}

/** One paper's in-progress sitting. */
export interface QuizDraft {
  readonly answers: Readonly<Record<string, QuizDraftAnswer>>
  /** Open-answer text not yet submitted. */
  readonly drafts: Readonly<Record<string, string>>
  /** Unsubmitted vector handwriting documents. */
  readonly handwritings?: Readonly<Record<string, HandwritingDocument>>
  /** The whole sitting is with the coach, awaiting a graded attempt. */
  readonly handedOver?: boolean
  readonly at: string
}

export type QuizDraftStatus = Pick<QuizDraft, 'at' | 'handedOver'>

interface DraftQuestion {
  readonly quizId: string
  readonly questionId: string
  readonly answer: QuizDraftAnswer | undefined
  readonly text: string | undefined
  readonly handwriting: HandwritingDocument | undefined
}

interface DraftPaper extends QuizDraftStatus {
  readonly quizId: string
}

interface DraftRecovery {
  readonly paper: DraftPaper
  readonly questions: readonly DraftQuestion[]
}

export interface QuizDraftStore {
  readonly initial: QuizDraft | undefined
  save(draft: QuizDraft, changedQuestions: ReadonlySet<string>): Promise<boolean>
  protectOnExit(draft: QuizDraft, changedQuestions: ReadonlySet<string>): void
  clear(): Promise<void>
}

const DATABASE = 'dsh-library-quiz-drafts'
const PAPERS = 'papers'
const QUESTIONS = 'questions'
const BY_PAPER = 'quizId'
let connection: Promise<IDBDatabase | undefined> | undefined

function keyOf(quizId: string): string {
  return `dsh-library:quiz-draft:${quizId}`
}

function recoveryKey(quizId: string): string {
  return `dsh-library:quiz-draft-exit:${quizId}`
}

export function hasHandwritingContent(document: HandwritingDocument | undefined): boolean {
  return document !== undefined && (document.strokes.length > 0 || document.images.length > 0)
}

/** The saved sitting of one paper, when one parses. */
function readLocal(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function parseLegacy(raw: string | null): QuizDraft | undefined {
  if (raw === null) return undefined
  try {
    const parsed = JSON.parse(raw) as QuizDraft
    if (typeof parsed !== 'object' || parsed === null || typeof parsed.answers !== 'object' || parsed.answers === null) return undefined
    const answers = Object.fromEntries(Object.entries(parsed.answers).map(([id, answer]) => [id, {
      ...answer,
      ...(answer.handwriting === undefined ? {} : { handwriting: normalizeHandwritingDocument(answer.handwriting) }),
    }]))
    const handwritings = parsed.handwritings === undefined ? undefined : Object.fromEntries(Object.entries(parsed.handwritings).map(([id, document]) => [id, normalizeHandwritingDocument(document)]))
    return { ...parsed, answers, drafts: parsed.drafts ?? {}, handedOver: parsed.handedOver === true && Object.keys(answers).length > 0, ...(handwritings === undefined ? {} : { handwritings }) }
  } catch {
    return undefined
  }
}

/** Read the old format when IndexedDB is unavailable. */
export function loadLegacyQuizDraft(quizId: string): QuizDraft | undefined {
  return parseLegacy(readLocal(keyOf(quizId)))
}

export function saveLegacyQuizDraft(quizId: string, draft: QuizDraft): boolean {
  try {
    localStorage.setItem(keyOf(quizId), JSON.stringify(draft))
    return true
  } catch {
    return false
  }
}

function removeLocal(key: string, expected?: string | null): void {
  try {
    if (expected === undefined || localStorage.getItem(key) === expected) localStorage.removeItem(key)
  } catch {
    // As above.
  }
}

function parseRecovery(raw: string | null, quizId: string): DraftRecovery | undefined {
  if (raw === null) return undefined
  try {
    const recovery = JSON.parse(raw) as DraftRecovery
    if (recovery?.paper?.quizId === quizId && typeof recovery.paper.at === 'string'
      && Array.isArray(recovery.questions) && recovery.questions.every(row => row?.quizId === quizId && typeof row.questionId === 'string')) return recovery
  } catch {
    // Ignore an unreadable exit record.
  }
  return undefined
}

function snapshot(quizId: string, draft: QuizDraft, ids: ReadonlySet<string>): DraftRecovery {
  const handedOver = draft.handedOver === true && Object.keys(draft.answers).length > 0
  return {
    paper: { quizId, at: draft.at, handedOver },
    questions: [...ids].map(questionId => ({
      quizId, questionId, answer: draft.answers[questionId], text: draft.drafts[questionId], handwriting: draft.handwritings?.[questionId],
    })),
  }
}

function restorePaper({ paper, questions }: DraftRecovery, base?: QuizDraft): QuizDraft {
  const answers = { ...base?.answers }
  const drafts = { ...base?.drafts }
  const handwritings = { ...base?.handwritings }
  for (const { questionId, answer, text, handwriting } of questions) {
    if (answer === undefined) delete answers[questionId]
    else answers[questionId] = answer
    if (text === undefined) delete drafts[questionId]
    else drafts[questionId] = text
    if (handwriting === undefined) delete handwritings[questionId]
    else handwritings[questionId] = handwriting
  }
  return { answers, drafts, handwritings, at: paper.at, handedOver: paper.handedOver === true }
}

function openDatabase(): Promise<IDBDatabase | undefined> {
  if (connection !== undefined) return connection
  const attempt = new Promise<IDBDatabase | undefined>(resolve => {
    try {
      if (typeof indexedDB === 'undefined') { resolve(undefined); return }
      const opening = indexedDB.open(DATABASE, 1)
      let blocked = false
      opening.onupgradeneeded = () => {
        const database = opening.result
        database.createObjectStore(PAPERS, { keyPath: 'quizId' })
        database.createObjectStore(QUESTIONS, { keyPath: ['quizId', 'questionId'] }).createIndex(BY_PAPER, 'quizId')
      }
      opening.onblocked = () => { blocked = true; resolve(undefined) }
      opening.onerror = () => { resolve(undefined) }
      opening.onsuccess = () => {
        const database = opening.result
        if (blocked) { database.close(); return }
        const forget = (): void => { if (connection === attempt) connection = undefined }
        database.onversionchange = () => { database.close(); forget() }
        database.onclose = forget
        resolve(database)
      }
    } catch {
      resolve(undefined)
    }
  })
  connection = attempt
  void attempt.then(database => {
    if (database === undefined && connection === attempt) connection = undefined
  })
  return attempt
}

// WebKit can close the handle during suspension, even before onclose fires.
// Each operation borrows the current handle. An old failure must not evict a
// replacement already opened by another paper.
async function withDatabase<T>(operation: (database: IDBDatabase) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const opening = openDatabase()
    const database = await opening
    if (!database) {
      if (!attempt) continue
      throw new Error('Draft database unavailable')
    }
    try {
      return await operation(database)
    } catch (error) {
      const name = error instanceof Error ? error.name : ''
      if (name === 'QuotaExceededError' || name === 'DataCloneError') throw error
      if (connection === opening) {
        connection = undefined
        database.close()
      }
      if (attempt) throw error
    }
  }
}

async function readDraft<T>(read: (database: IDBDatabase) => Promise<T>): Promise<{ value: T } | undefined> {
  try { return { value: await withDatabase(read) } }
  catch { return undefined }
}

// Reopening is asynchronous. Keep writes and discards in issue order even
// across a rapid unmount/remount of the same paper.
const pending = new Map<string, Promise<void>>()
function enqueue<T>(quizId: string, operation: () => Promise<T>): Promise<T> {
  const previous = pending.get(quizId)
  const result = previous ? previous.then(operation) : operation()
  const done = result.then(() => {}, () => {})
  pending.set(quizId, done)
  void done.then(() => { if (pending.get(quizId) === done) pending.delete(quizId) })
  return result
}

function requested<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => { resolve(request.result) }
    request.onerror = () => { reject(request.error) }
  })
}

function committed(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => { resolve() }
    transaction.onabort = () => { reject(transaction.error ?? new Error('Draft transaction aborted')) }
  })
}

async function readPaper(database: IDBDatabase, quizId: string): Promise<QuizDraft | undefined> {
  const transaction = database.transaction([PAPERS, QUESTIONS])
  const [paper, questions] = await Promise.all([
    requested<DraftPaper | undefined>(transaction.objectStore(PAPERS).get(quizId)),
    requested<DraftQuestion[]>(transaction.objectStore(QUESTIONS).index(BY_PAPER).getAll(quizId)),
  ])
  return paper === undefined ? undefined : restorePaper({ paper, questions })
}

function writePaper(database: IDBDatabase, { paper, questions: rows }: DraftRecovery, migrating = false): Promise<void> {
  const transaction = database.transaction([PAPERS, QUESTIONS], 'readwrite')
  const done = committed(transaction)
  const papers = transaction.objectStore(PAPERS)
  const questions = transaction.objectStore(QUESTIONS)
  const write = (): void => {
    try {
      papers.put(paper)
      for (const row of rows) {
        if (row.answer === undefined && row.text === undefined && row.handwriting === undefined) questions.delete([row.quizId, row.questionId])
        else questions.put(row)
      }
      transaction.commit?.()
    } catch {
      transaction.abort()
    }
  }
  if (migrating) {
    const existing = papers.get(paper.quizId)
    existing.onsuccess = () => { if (existing.result === undefined) write() }
  } else write()
  return done
}

function deletePaper(database: IDBDatabase, quizId: string): Promise<void> {
  const transaction = database.transaction([PAPERS, QUESTIONS], 'readwrite')
  const done = committed(transaction)
  transaction.objectStore(PAPERS).delete(quizId)
  const questions = transaction.objectStore(QUESTIONS)
  const keys = questions.index(BY_PAPER).openKeyCursor(quizId)
  keys.onsuccess = () => {
    const cursor = keys.result
    if (cursor === null) return
    questions.delete(cursor.primaryKey)
    cursor.continue()
  }
  return done
}

/** The station only needs handover status and can leave the ink on disk. */
export async function loadQuizDraftStatus(quizId: string): Promise<QuizDraftStatus | undefined> {
  await pending.get(quizId)
  const stored = await readDraft(database =>
    requested<DraftPaper | undefined>(database.transaction(PAPERS).objectStore(PAPERS).get(quizId)))
  const recovery = parseRecovery(readLocal(recoveryKey(quizId)), quizId)?.paper
  const paper = stored?.value
  if (paper !== undefined && (recovery === undefined || recovery.at < paper.at)) return paper
  const legacy = loadLegacyQuizDraft(quizId)
  if (recovery !== undefined && (legacy === undefined || recovery.at >= legacy.at)) return recovery
  return legacy === undefined ? undefined : { at: legacy.at, handedOver: legacy.handedOver === true }
}

export async function openQuizDraft(quizId: string): Promise<QuizDraftStore> {
  await pending.get(quizId)
  const stored = await readDraft(database => readPaper(database, quizId))
  const rawRecovery = readLocal(recoveryKey(quizId))
  const recovery = parseRecovery(rawRecovery, quizId)
  if (stored !== undefined) {
    const { value } = stored
    try {
      let initial = value
      const uncommittedRecovery = new Set<string>()
      if (initial === undefined) {
        const raw = readLocal(keyOf(quizId))
        const legacy = parseLegacy(raw)
        if (legacy !== undefined) {
          const ids = new Set([...Object.keys(legacy.answers), ...Object.keys(legacy.drafts ?? {}), ...Object.keys(legacy.handwritings ?? {})])
          await withDatabase(db => writePaper(db, snapshot(quizId, legacy, ids), true))
          removeLocal(keyOf(quizId), raw)
          initial = await withDatabase(db => readPaper(db, quizId))
        }
      }
      if (recovery !== undefined) {
        if (initial === undefined || recovery.paper.at >= initial.at) {
          initial = restorePaper(recovery, initial)
          try {
            await withDatabase(db => writePaper(db, recovery))
            removeLocal(recoveryKey(quizId), rawRecovery)
          } catch {
            // Retain the exit copy when the database rejects its write.
            for (const row of recovery.questions) uncommittedRecovery.add(row.questionId)
          }
        } else removeLocal(recoveryKey(quizId), rawRecovery)
      }
      let backup = uncommittedRecovery.size ? rawRecovery : null
      let protectedDraft: QuizDraft | undefined
      function protect(draft: QuizDraft, ids: ReadonlySet<string>): void {
        try {
          const raw = JSON.stringify(snapshot(quizId, draft, new Set([...uncommittedRecovery, ...ids])))
          localStorage.setItem(recoveryKey(quizId), raw)
          protectedDraft = draft
          backup = raw
        } catch {
          // Keep the previous copy and the dirty flag if storage is full.
        }
      }
      return {
        initial,
        save(draft, changedQuestions) {
          return enqueue(quizId, async () => {
            const ids = new Set([...uncommittedRecovery, ...changedQuestions])
            const batch = snapshot(quizId, draft, ids)
            try {
              await withDatabase(db => writePaper(db, batch))
              uncommittedRecovery.clear()
              if (backup && (!protectedDraft || protectedDraft === draft || protectedDraft.at < draft.at)) {
                removeLocal(recoveryKey(quizId), backup)
                backup = null
                protectedDraft = undefined
              }
              return true
            } catch {
              for (const id of ids) uncommittedRecovery.add(id)
              if (!protectedDraft || protectedDraft.at < draft.at) protect(draft, ids)
              return false
            }
          })
        },
        protectOnExit: protect,
        async clear() {
          await enqueue(quizId, () => withDatabase(db => deletePaper(db, quizId)))
          removeLocal(keyOf(quizId))
          removeLocal(recoveryKey(quizId))
        },
      }
    } catch {
      // If migration fails, the legacy entry is still available.
    }
  }
  const legacy = loadLegacyQuizDraft(quizId)
  return {
    initial: recovery !== undefined && (legacy === undefined || recovery.paper.at >= legacy.at) ? restorePaper(recovery, legacy) : legacy,
    async save(draft) {
      const saved = saveLegacyQuizDraft(quizId, draft)
      if (saved) removeLocal(recoveryKey(quizId), rawRecovery)
      return saved
    },
    protectOnExit() {}, // The legacy flush is synchronous.
    async clear() { removeLocal(keyOf(quizId)); removeLocal(recoveryKey(quizId)) },
  }
}
