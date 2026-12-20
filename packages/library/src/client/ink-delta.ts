import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { LibrarySitting, LibrarySittingAnswer } from '../types.ts'
import type { QuizDraftAnswer } from './quiz-drafts.ts'
import { documentDigest } from './handwriting-recovery.ts'

// Submitted documents are immutable. Editing creates a new document in the
// separate draft field. Keep digests only as long as the document is alive.
const digests = new WeakMap<object, Promise<string>>()
type Answers = Readonly<Record<string, QuizDraftAnswer | LibrarySittingAnswer>>

export async function readWithInk<T extends { sitting?: LibrarySitting }>(
  answers: Answers | undefined,
  read: (known?: Record<string, string>) => Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  const documents = new Map<string, JsonValue>()
  const known: Record<string, string> = Object.create(null)
  if (answers && globalThis.crypto?.subtle) {
    await Promise.all(Object.entries(answers).slice(0, 200).map(async ([id, answer]) => {
      const document = 'content' in answer
        ? answer.content.kind === 'handwriting' ? answer.content.document : undefined
        : answer.handwriting
      if (!document || typeof document !== 'object' || signal.aborted) return
      try {
        let digest = digests.get(document)
        if (!digest) {
          digest = documentDigest(JSON.stringify(document))
          digests.set(document, digest)
        }
        known[id] = await digest
        documents.set(id, document as JsonValue)
      } catch { digests.delete(document) }
    }))
  }
  signal.throwIfAborted()
  const result = await read(documents.size ? known : undefined)
  const sitting = result.sitting
  if (!sitting?.reusedInk) return result
  const { reusedInk, ...full } = sitting
  const restored = { ...sitting.answers }
  for (const [id, digest] of Object.entries(reusedInk)) {
    const answer = restored[id]
    const document = documents.get(id)
    if (!document || known[id] !== digest || answer?.content.kind !== 'handwriting' || answer.content.document !== null) {
      signal.throwIfAborted()
      const retry = await read()
      if (retry.sitting?.reusedInk) throw new Error('Incomplete handwriting response')
      return retry
    }
    restored[id] = { ...answer, content: { ...answer.content, document } }
  }
  return { ...result, sitting: { ...full, answers: restored } }
}
