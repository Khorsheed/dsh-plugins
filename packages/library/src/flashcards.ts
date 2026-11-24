import type { LibraryCard, LibraryStationRef } from './types.ts'
import { mintLibraryId } from './store.ts'

type Ask = { key: string; front: string; back: string }

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a flashcard object')
  return value as Record<string, unknown>
}

function required(value: unknown, name: string, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) throw new Error(`${name} needs 1–${max} characters`)
  return value.trim()
}

function asksOf(value: unknown): Ask[] {
  if (!Array.isArray(value)) throw new Error('asks takes [{key, front, back}]')
  return value.map(item => {
    const ask = object(item)
    return { key: required(ask.key, 'ask.key', 300), front: required(ask.front, 'front', 300), back: required(ask.back, 'back', 2000) }
  })
}

function render(template: string, fields: Record<string, string>, missing: Set<string>): string {
  return template.replace(/\{\{([^{}]+)\}\}/g, (_, token: string) => {
    const key = token.trim()
    if (Object.hasOwn(fields, key)) return fields[key]!
    missing.add(key)
    return ''
  })
}

export function inCardScope(card: LibraryCard, resourceId?: string, nodeId?: string): boolean {
  if (!resourceId && !nodeId) return true
  if (!nodeId && card.resourceId === resourceId) return true
  return [...(card.flash?.stations ?? []), ...card.contexts].some(ref =>
    (!resourceId || (ref.resourceId ?? card.resourceId) === resourceId) && (!nodeId || ref.nodeId === nodeId))
}

/** Plan the whole batch on a private snapshot. The caller commits once under the project lock. */
export function authorFlashcards(stored: LibraryCard[], entries: unknown[], asks: unknown, scope: {
  resourceId?: string; station?: LibraryStationRef; session?: string; pageId?: string
}) {
  const shared = asksOf(asks ?? [])
  const cards = new Map(stored.map(card => [card.id, card]))
  let added = 0
  const updated = new Set<string>()
  const skipped: { entry: string; ask: string; missing: string[] }[] = []
  const results: { entry: string; id: string; ask: string }[] = []
  const now = new Date().toISOString()
  for (const raw of entries) {
    const input = object(raw)
    const existing = typeof input.id === 'string' ? cards.get(input.id) : undefined
    if (input.id !== undefined && !existing?.flash) throw new Error('Unknown flashcard id. Find it with library_read cards.')
    const entry = existing?.flash?.entry ?? required(input.key ?? input.front, 'entry key', 300)
    const siblings = [...cards.values()].filter(card => card.flash?.entry === entry)
    let owner = siblings.find(card => card.flash?.fields !== undefined)
    const oldFields = owner?.flash?.fields ?? {}
    const fields = { ...oldFields }
    for (const [key, value] of Object.entries(object(input.fields ?? {}))) {
      if (!key.trim() || ['__proto__', 'constructor', 'prototype'].includes(key)) throw new Error('Invalid field name')
      const field = required(value, key, 2000)
      if (!existing && Object.hasOwn(oldFields, key) && oldFields[key] !== field) {
        throw new Error(`Entry ${entry} exists. To edit, resend with id ${owner!.id}; for a different meaning choose another key.`)
      }
      fields[key] = field
    }
    const requested = input.front !== undefined || input.back !== undefined
      ? asksOf([{ key: 'direct', front: input.front, back: input.back }])
      : input.asks === undefined ? shared : asksOf(input.asks)
    if (!requested.length && !siblings.length) throw new Error('A new entry needs asks or front and back')
    const templates = new Map<string, Ask>()
    for (const { flash } of siblings) if (flash) templates.set(flash.ask, { key: flash.ask, front: flash.front, back: flash.back })
    const selected = new Set<string>()
    for (const ask of requested) {
      if (selected.has(ask.key)) throw new Error(`Duplicate ask key: ${ask.key}`)
      selected.add(ask.key)
      const old = templates.get(ask.key)
      if (old && !existing && (old.front !== ask.front || old.back !== ask.back)) throw new Error(`To change ask ${ask.key}, resend with id ${owner!.id}`)
      templates.set(ask.key, ask)
    }
    for (const ask of templates.values()) {
      const old = siblings.find(card => card.flash!.ask === ask.key)
      const missing = new Set<string>()
      const front = render(ask.front, fields, missing)
      const back = render(ask.back, fields, missing)
      if (missing.size) {
        if (old) throw new Error(`Missing fields for existing ask ${ask.key}`)
        skipped.push({ entry, ask: ask.key, missing: [...missing] })
        continue
      }
      const term = required(front, 'rendered front', 300)
      const gloss = required(back, 'rendered back', 2000)
      const stations = [...(old?.flash?.stations ?? [])]
      const station = scope.station
      const link = selected.has(ask.key) || (!requested.length && existing && existing.id === old?.id)
      if (station && link && !stations.some(ref => ref.resourceId === station.resourceId && ref.nodeId === station.nodeId)) {
        stations.push(station)
      }
      const flash = { entry, ask: ask.key, front: ask.front, back: ask.back, ...(!owner || old?.id === owner.id ? { fields } : {}), stations }
      const addPhoto = scope.pageId && link && !old?.sources.some(source => source.type === 'photo' && source.ref === scope.pageId)
      const sources = addPhoto
        ? [...(old?.sources ?? []), { type: 'photo' as const, ref: scope.pageId!, at: now }]
        : old?.sources ?? [{ type: 'manual' as const, ...(scope.session ? { ref: scope.session } : {}), at: now }]
      const card: LibraryCard = old ? { ...old, term, gloss, flash, sources } : {
        id: mintLibraryId('c'), kind: 'concept', term, aliases: [], gloss, flash, contexts: [],
        ...(scope.resourceId ? { resourceId: scope.resourceId } : {}),
        sources,
        weakness: 0, mastery: { box: 0, dueAt: now, streak: 0, reviews: 0, recalled: 0 }, status: 'active', createdAt: now, updatedAt: now,
      }
      if (!owner) owner = card
      if (!old) {
        cards.set(card.id, card)
        added++
      } else if (addPhoto || old.term !== term || old.gloss !== gloss || JSON.stringify(old.flash) !== JSON.stringify(flash)) {
        cards.set(card.id, { ...card, updatedAt: now })
        updated.add(card.id)
      }
      results.push({ entry, ask: ask.key, id: card.id })
    }
  }
  return { cards: [...cards.values()], result: { added, updated: updated.size, skipped, questions: results } }
}
