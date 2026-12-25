/** Host-only discovery. Providers supply display data and an optional lazy outline, never actions. */
export interface ProjectLink { id: string, preset?: string }
export interface ProjectEntry {
  id: string
  title: string
  detail?: string
  sessionIds?: readonly string[]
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
    if ((id && !mode) || (chapter && !id)) return { error: 'Specify mode and id for an outline.', modes }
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
            ...(entry.outline && { hasOutline: true }),
          }
          const inspect = !!(request.station || request.quiz)
          const context = id && !chapter && entry.inspect ? await entry.inspect(request) : undefined
          if (inspect && !context) continue
          if (id && entry.outline && !inspect) {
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
