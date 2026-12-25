import type { Policy, TaskRoute } from './dispatch.ts'
import { taskPreset } from './personal.ts'
export interface ProjectLink { id: string, preset?: string }
export interface ProjectEntry {
  id: string
  title: string
  detail?: string
  sessionIds?: readonly string[]
  task?: TaskRoute
  inspect?(request: ProjectRequest): Promise<unknown>
  outline?(): Promise<readonly { n: number, title: string }[]>
}
export interface ProjectSource {
  mode: string
  list(sessions: readonly ProjectLink[], signal: AbortSignal): Promise<readonly ProjectEntry[]>
}

export interface ProjectRequest {
  mode?: string
  query?: string
  id?: string
  offset?: number
  chapter?: number
  outline?: boolean
  station?: string
  quiz?: string
}

export function label(text: string) {
  return text.replace(/\s+/gu, ' ').trim().slice(0, 160)
}

function normalized(text: string) {
  return text.normalize('NFKC').toLowerCase().replace(/[\s·_-]/gu, '')
}

export function matches(query: string, ...fields: string[]) {
  return fields.some(field => normalized(field).includes(normalized(query)))
}

export function page<T>(items: T[], offset: number, size = 10) {
  const end = offset + size
  return { total: items.length, items: items.slice(offset, end), ...(end < items.length && { nextOffset: end }) }
}

export class ProjectCatalog {
  private readonly sources = new Map<string, ProjectSource>()

  private readonly seen = new WeakMap<object, { receipt: string, keys: Set<string> }>()

  record(session: object, receipt: string, rows: readonly { mode: string, id: string }[]) {
    const old = this.seen.get(session)
    const keys = old?.receipt === receipt ? old.keys : new Set<string>()
    for (const row of rows) keys.add(JSON.stringify([row.mode, row.id]))
    this.seen.set(session, { receipt, keys })
  }

  discovered(session: object, receipt: string, job: { mode: string, id: string }) {
    const item = this.seen.get(session)
    return item?.receipt === receipt && item.keys.has(JSON.stringify([job.mode, job.id]))
  }

  constructor(readonly policy: Policy = {}) {}

  async target(mode: string, id: string, sessions: readonly ProjectLink[], signal: AbortSignal) {
    const source = this.sources.get(mode)
    if (!source || !id) return
    const entries = (await source.list(sessions, signal)).filter(row => row.id === id)
    signal.throwIfAborted()
    const entry = entries[0]
    if (source === this.sources.get(mode) && entries.length === 1 && entry?.task && taskPreset(entry.task.preset)) return entry
  }

  register(source: ProjectSource): () => void {
    const mode = source.mode
    if (!/^[a-z][a-z0-9-]{0,63}$/u.test(mode) || this.sources.has(mode)) return () => {}
    this.sources.set(mode, source)
    return () => { if (this.sources.get(mode) === source) this.sources.delete(mode) }
  }

  async find(request: ProjectRequest, sessions: readonly ProjectLink[], signal: AbortSignal) {
    const { mode, query = '', id, chapter, offset = 0 } = request
    const modes = [...this.sources.keys()].sort()
    if ((request.station || request.quiz) && !id) return { error: 'Identify the book first.', modes }
    if ((id && !mode) || ((chapter || request.outline) && !id)) return { error: 'Specify mode and id for an outline.', modes }
    if (mode && !this.sources.has(mode)) return { error: 'Mode unavailable.', modes }
    const allowed = new Set(sessions.map(row => row.id))
    const results = await Promise.all((mode ? [mode] : modes).map(async key => {
      const source = this.sources.get(key)!
      try {
        const entries = await source.list(sessions, signal)
        signal.throwIfAborted()
        const rows = []
        for (const entry of entries) {
          if (!entry.id || !entry.title || entry.id.length > 512) continue
          const { title, detail = '', sessionIds = [] } = entry
          if (id ? id !== entry.id : !matches(query, title, detail, key)) continue
          const links = [...new Set(sessionIds.filter(sid => allowed.has(sid)))]
          const row = {
            mode: key, id: entry.id, title: label(title), ...(detail && { detail: label(detail) }),
            sessionIds: links.slice(0, 6), ...(links.length > 6 && { linkedCount: links.length }),
            ...(entry.task && this.policy.delegation !== 'manual' && { canDelegate: true,
              ...(this.policy.specialist && { specialistAvailable: true }) }),
            ...(entry.outline && { hasOutline: true }),
          }
          const inspect = !!(request.station || request.quiz)
          const outlineRequested = !!(request.outline || chapter || !entry.inspect)
          const context = id && (!outlineRequested || inspect) && entry.inspect ? await entry.inspect(request) : undefined
          if (inspect && !context) continue
          if (id && entry.outline && outlineRequested && !inspect) {
            const outline = (await entry.outline()).filter(line => !chapter || line.n === chapter)
              .map(line => ({ n: line.n, title: label(line.title) }))
            rows.push({ ...row, context, outline: page(outline, offset, 24) })
          } else rows.push(context ? { ...row, context } : row)
        }
        if (source === this.sources.get(key)) return { key, rows }
      } catch {
        signal.throwIfAborted()
      }
      return { key, failed: true, rows: [] }
    }))
    signal.throwIfAborted()
    const rows = results.flatMap(result => result.rows)
    const unavailable = results.filter(result => result.failed).map(result => result.key)
    return { modes, unavailable, ...page(rows, id ? 0 : offset) }
  }
}
