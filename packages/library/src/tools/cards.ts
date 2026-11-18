/**
 * The `library_cards` tool (moved verbatim from tool-definition.ts; the shared
 * helpers and schemas are in `tools/kit.ts`).
 *
 * @module @khorsheed/dsh-library/tools/cards
 */
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { type LibraryCardInput } from '../types.ts'
import { profileOf } from '../profiles.ts'
import {
  arrival,
  jsonOutput,
  landed,
  payload,
  payloadList,
  pickString,
  sessionIdOf,
  unwrap,
  type ToolKit,
} from './kit.ts'
import { RECORD_KIND } from '../nav-line.ts'

/** Build the `library_cards` tool over the shared kit. */
export function libraryCardsTool(kit: ToolKit): ToolDefinition {
  const { service, bindingOf, bindingSummaryOf, projectOf, scopeParams } = kit
  return defineTool({
    name: 'library_cards',
    description:
      'Make requested flashcards: cards [{front,back}] or [{key,fields}] with shared asks [{key,front,back}] using {{field}}. Reuse keys to add questions; use a returned card id to edit fields. Pass node for a known station. For learner difficulty: subject {point,gloss}, language {term,gloss,sentence?}.',
    parameters: {
      ...scopeParams,
      resource: { type: 'string', description: 'The textbook (defaults to the binding\'s).' },
      node: { type: 'string', description: 'Station id for this batch.' },
      page: { type: 'string', description: 'Source photo page id for requested flashcards.' },
      asks: { type: 'array', items: { type: 'object', additionalProperties: true }, description: 'Shared question templates.' },
      cards: {
        oneOf: [
          { type: 'array', items: { type: 'object', additionalProperties: true, properties: {
            point: { type: 'string', description: 'Subject: the knowledge point id.' },
            term: { type: 'string', description: 'What they stuck on, in a few words.' },
            gloss: { type: 'string', description: 'What they got wrong, or the meaning.' },
            sentence: { type: 'string', description: 'Language: the sentence it came from.' },
            mergeInto: { type: 'string' },
            asNew: { type: 'boolean' },
          } } },
          { type: 'string', description: 'The same list as JSON text.' },
        ],
        required: true,
      },
    },
    output: jsonOutput(),
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const list = payloadList(args.cards)
      if (!list?.length) {
        throw new Error(`library_cards takes cards: [{ point, gloss }] (subject) or [{ term, gloss, sentence? }] (language) — ${arrival('cards', args.cards)}`)
      }
      // The source session (a card's jump back to the talk, a point note's
      // session) is the caller's OWN — a room member's, never the room's; the
      // station it lands on follows the binding it reads (../desk.ts).
      const sessionId = sessionIdOf(exec)
      const binding = bindingOf(exec)
      const resource = pickString(args.resource, (args as Record<string, unknown>).book) ?? (args.project && args.project !== binding?.projectId ? undefined : binding?.resourceId)
      const projectId = projectOf(args.project, exec, resource)
      const isFlash = (item: unknown) => item !== null && typeof item === 'object' && ['key', 'id', 'front', 'back', 'fields'].some(key => Object.hasOwn(item, key))
      if (args.asks !== undefined || list.some(isFlash)) {
        if (!list.length || !list.every(isFlash)) throw new Error('Send flashcards and weak-point notes in separate batches')
        const result = unwrap(await service.writeFlashcards({ projectId, entries: list, asks: args.asks, ...(args.page ? { pageId: args.page } : {}),
          ...(resource ? { resourceId: resource } : {}), ...(args.node ? { nodeId: args.node } : {}), ...(sessionId ? { session: sessionId } : {}),
        }))
        const destination = args.node && resource
          ? { view: 'station' as const, projectId, resourceId: resource, nodeId: args.node, tab: 'pages' as const }
          : { view: 'cards' as const, projectId }
        return landed(exec, result, destination, '记忆卡') as unknown as JsonValue
      }
      const project = profileOf(unwrap(await service.getProject({ id: projectId })).project.template)
      const cards = (list as Record<string, unknown>[]).map(card => {
        const source = payload(card.source) ?? { type: 'chat' }
        // A flat sentence is the context; a card from the chat weakens unless told otherwise.
        const context = payload(card.context) ?? (pickString(card.sentence) === undefined ? undefined : { sentence: card.sentence })
        return {
          ...card,
          kind: card.kind === 'word' || card.kind === 'concept' ? card.kind : project.markKind,
          ...(card.weaken === undefined && source.type === 'chat' ? { weaken: true } : {}),
          source: { ...source, ...(source.type === 'chat' && source.ref === undefined && sessionId !== undefined ? { ref: sessionId } : {}) },
          ...(context === undefined ? {} : { context: { sentence: String(context.sentence ?? ''), ...(typeof context.node === 'string' ? { nodeId: context.node } : {}) } }),
        } as unknown as LibraryCardInput
      })
      // A subject project's weak point with a knowledge point lands on the point.
      const pointed = project.pointsDriven
        ? (list as Record<string, unknown>[]).filter(card => pickString(card.point) !== undefined)
        : []
      const noted = []
      for (const card of pointed) {
        const station = pickString(card.node, payload(card.context)?.node) ?? bindingSummaryOf(exec)?.station?.id
        if (station === undefined) throw new Error('a point note needs its station: node (library_read station lists its points)')
        const term = pickString(card.term)
        const text = [term, pickString(card.gloss, card.userGloss)].filter(Boolean).join(' — ')
        const written = unwrap(await service.notePoint({
          projectId,
          ...(resource === undefined ? {} : { resourceId: resource }),
          nodeId: station,
          pointId: pickString(card.point)!,
          text: text === '' ? String(card.gloss ?? '') : text,
          ...(term === undefined ? {} : { term }),
          ...(sessionId === undefined ? {} : { session: sessionId }),
        }))
        noted.push({ point: written.point.title, state: written.point.state, ...(written.changes.length === 0 ? {} : { changed: written.changes.map(change => `${change.title}: ${change.from} → ${change.to}`) }) })
      }
      const rest = cards.filter((_card, index) => !pointed.includes((list as Record<string, unknown>[])[index]!))
      // In a points-driven project a weak point from the conversation lands on
      // a knowledge point or nowhere: a free-floating chat card is how the
      // coach's own slips and the learner's feedback leaked in as 「弱点」.
      if (project.pointsDriven) {
        const loose = rest.filter(card => (card as { source?: { type?: string } }).source?.type === 'chat')
        if (loose.length > 0) {
          const points = bindingSummaryOf(exec)?.station?.mastery.points ?? []
          throw new Error(`in a subject project a weak point from the conversation lands on the station's knowledge point — add point (+ node) to: ${loose.map(card => (card as { term?: string }).term ?? '?').join(', ')}${points.length === 0 ? '' : `; this station's points: ${points.map(point => `${point.id} (${point.title})`).join(', ')}`}. Record only what the LEARNER got wrong about the material — never your own slip (a wrong answer key: fix the quiz) and never feedback on a question or the tools. If none of that applies, record nothing.`)
        }
      }
      const recorded = rest.length === 0 ? undefined : unwrap(await service.writeCards({
        projectId,
        ...(resource === undefined ? {} : { resourceId: resource }),
        cards: rest,
      }))
      const answer = { ...(recorded ?? { ok: true }), ...(noted.length === 0 ? {} : { pointNotes: noted }) }
      // Where the notes landed — the cards list, under the record kind the
      // follower never opens by itself (the learner is mid-reading).
      const named = [...noted.map(note => note.point), ...rest.map(card => pickString((card as { term?: unknown }).term) ?? '').filter(Boolean)]
      return landed(exec, answer, { view: 'cards', projectId }, `记下：${named.join('、') || '薄弱点'}`, RECORD_KIND) as unknown as JsonValue
    },
  })
}
