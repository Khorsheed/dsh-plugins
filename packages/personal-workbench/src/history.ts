import { label, matches, page, type ProjectLink } from './catalog.ts'
import { PERSONAL } from './personal.ts'

interface Summary {
  sessionId: string
  updatedAt: number
  origin?: string
  blank: boolean
  projections?: { values?: { agentPreset?: string, title?: string } }
}
interface Content { type: string, text?: string }
interface Message {
  type: string
  seq: number
  time: number
  data: { source?: { kind?: string }, content?: Content[], message?: { content?: Content[] } }
}

export interface HistoryHost {
  controller?: undefined | { list(request: object, signal: AbortSignal): Promise<{ items: Summary[] }> }
  registry?: undefined | { archivedSessionIds: readonly string[] }
  query?: undefined | {
    readSurface(id: string): Promise<{ session: { id: string }, events: Message[] }>
    searchSessions(request: object, options: { signal: AbortSignal }): Promise<{
      items: readonly { header: { id: string }, bestMatch: { seq: number } }[]
      nextCursor?: unknown
    }>
  }
}

interface VisibleSession extends ProjectLink { title: string, updatedAt: number }

export async function visible(host: HistoryHost, self: string, signal: AbortSignal) {
  if (!host.controller?.list || !host.registry?.archivedSessionIds) return
  const { items } = await host.controller.list({}, signal)
  signal.throwIfAborted()
  const archived = new Set(host.registry.archivedSessionIds)
  const rows: VisibleSession[] = []
  for (const row of items) {
    const { sessionId: id, origin, updatedAt } = row
    const { agentPreset: preset, title } = row.projections?.values ?? {}
    if (id === self || archived.has(id) || origin === 'subagent' || origin === 'side' ||
        preset === PERSONAL || (row.blank && !title)) continue
    rows.push({ id, title: label(title ?? ''), updatedAt, ...(preset && { preset }) })
  }
  return rows
}

export interface HistoryRequest {
  query?: string
  sessionId?: string
  seq?: number
  offset?: number
}

function message(event: Message) {
  const assistant = event.type === 'assistant/message'
  if (!assistant && !(event.type === 'user/message' && event.data.source?.kind === 'user')) return
  const blocks = assistant ? event.data.message?.content : event.data.content
  const text = blocks?.filter(block => block.type === 'text').map(block => block.text).join('\n').trim()
  if (text) return { seq: event.seq, time: event.time, role: assistant ? 'assistant' : 'user', text }
}

/** Never render FTS snippets directly. Even an assistant event can contain tool arguments. */
function excerpt(text: string, query: string, limit: number) {
  const match = text.toLowerCase().indexOf(query.toLowerCase())
  const start = Math.max(0, match - Math.max(0, Math.min(80, Math.floor((limit - query.length) / 2))))
  return (start ? '…' : '') + text.slice(start, start + limit) + (text.length > start + limit ? '…' : '')
}

export async function history(host: HistoryHost, sessions: VisibleSession[], request: HistoryRequest, signal: AbortSignal) {
  const { query = '', sessionId, seq, offset = 0 } = request
  const service = host.query
  const rows = new Map(sessions.map(row => [row.id, row]))
  const allowed = (id: string) => rows.has(id) && host.registry && !host.registry.archivedSessionIds.includes(id)
  const unavailable = { error: 'Conversation unavailable.' }
  if (sessionId) {
    if (!allowed(sessionId) || !service?.readSurface) return unavailable
    const surface = await service.readSurface(sessionId)
    signal.throwIfAborted()
    if (!allowed(sessionId) || surface.session.id !== sessionId) return unavailable
    const messages = surface.events.map(message).filter(item => item !== undefined)
    if (seq !== undefined) {
      const hit = messages.find(item => item.seq === seq)
      if (!hit) return { error: 'Message unavailable.' }
      const end = offset + 3200
      return { session: rows.get(sessionId), ...hit, text: hit.text.slice(offset, end), ...(end < hit.text.length && { nextOffset: end }) }
    }
    const found = messages.reverse().filter(item => matches(query, item.text))
    const result = page(found, offset, 6)
    return { session: rows.get(sessionId), ...result, items: result.items.map(item =>
      ({ ...item, text: excerpt(item.text, query, 240) })) }
  }
  if (seq !== undefined) return { error: 'Specify sessionId for a message.' }
  if (!query) return page(sessions, offset)
  const titles = page(sessions.filter(row => matches(query, row.title, row.preset ?? '')), offset)
  if (!sessions.length) return { titles, messages: [] }
  if (!service?.searchSessions || !service.readSurface) return { titles, searchUnavailable: true }
  try {
    const hits = await service.searchSessions({
      query, limit: 50,
      sessionFilters: [{ kind: 'id', values: [...rows.keys()] }],
      eventFilters: [
        { kind: 'type', values: ['user/message', 'assistant/message'] },
        { kind: 'surface', values: ['current'] },
      ],
    }, { signal })
    // unicode61 treats a continuous Chinese sentence as one token. Rank index hits
    // first, then inspect a bounded page of recent conversations for substrings.
    const ranked = new Map(hits.items.filter(hit => allowed(hit.header.id)).map(hit => [hit.header.id, hit.bestMatch.seq]))
    const ids = [...new Set([...ranked.keys(), ...rows.keys()])]
    const messages = []
    let incomplete = false
    const end = offset + 10
    for (const id of ids.slice(offset, end)) {
      signal.throwIfAborted()
      if (!allowed(id)) continue
      try {
        const surface = await service.readSurface(id)
        if (surface.session.id !== id || !allowed(id)) continue
        const best = ranked.get(id)
        let item
        for (let index = surface.events.length - 1; index >= 0; index--) {
          const candidate = message(surface.events[index]!)
          if (candidate && matches(query, candidate.text)) {
            item ??= candidate
            if (best === undefined || candidate.seq === best) {
              item = candidate
              break
            }
          }
        }
        if (item) messages.push({ session: rows.get(id), ...item, text: excerpt(item.text, query, 140) })
      } catch {
        incomplete = true
      }
    }
    signal.throwIfAborted()
    return { titles, messages, incomplete, ...(end < ids.length && { nextOffset: end }) }
  } catch {
    signal.throwIfAborted()
    return { titles, searchUnavailable: true }
  }
}
