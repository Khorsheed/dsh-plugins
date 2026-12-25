import type { ProjectCatalog, ProjectLink } from './catalog.ts'

export interface TaskRoute {
  preset: string
  /** Only exact project bindings. Discovery may also return general-purpose conversations. */
  sessions: readonly string[]
  bind(id: string): Promise<boolean>
  continuity?: { tool: string, field: string, value: string }
  prepare?(station?: string): Promise<string | undefined>
}
export interface Policy {
  delegation?: 'manual' | 'project'
  specialist?: { provider: string, model: string }
}
export interface Job {
  mode: string
  id: string
  station?: string
  specialist?: boolean
}
export interface ProjectTask {
  label: string
  request: string
  validate(): Promise<boolean>
}
interface Runtime {
  list(): Promise<ProjectLink[] | undefined>
  create(preset: string, title: string, model?: Policy['specialist']): Promise<string>
  hasWork?(id: string, hint: NonNullable<TaskRoute['continuity']>): Promise<boolean>
  send(id: string, text: string, review: ProjectTask): Promise<string>
}

/** A host-side route never accepts a model-supplied session address, prompt, preset or model ID. */
export async function dispatch(catalog: ProjectCatalog, job: Job, request: string, host: Runtime, signal: AbortSignal) {
  const unavailable = 'No verified target. Do not claim delivery or retry. Ask the owner to open the intended project.'
  const specialist = job.specialist ? catalog.policy.specialist : undefined
  if (catalog.policy.delegation === 'manual' || (job.specialist && !specialist)) return unavailable
  const resolve = async () => {
    const rows = await host.list()
    signal.throwIfAborted()
    if (!rows) return
    const entry = await catalog.target(job.mode, job.id, rows, signal)
    const route = entry?.task
    if (!entry || !route) return
    const ids = route.sessions.filter(id => rows.some(r => r.id === id && r.preset === route.preset))
    const label = [entry.title, entry.detail].filter(Boolean).join(' · ').replace(/\s+/gu, ' ').slice(0, 280)
    return { route, title: entry.title, label, ids }
  }
  const found = await resolve()
  if (!found) return unavailable
  const { route, title, ids } = found
  const instructions = route.prepare ? await route.prepare(job.station) : job.station ? undefined : ''
  if (instructions === undefined) return 'Station unavailable or ambiguous. Verify the station and gate before asking again.'
  let selected = ids[0]
  if (!specialist && ids.length > 1) {
    const hint = route.continuity
    const matches: string[] = []
    if (hint && (!job.station || job.station === hint.value) && host.hasWork && ids.length <= 6) {
      for (const id of ids) {
        signal.throwIfAborted()
        if (await host.hasWork(id, hint)) matches.push(id)
      }
    }
    selected = matches.length === 1 ? matches[0] : undefined
    if (!selected) return 'Multiple project agents. Use explicit assignment to choose a conversation.'
  }
  const text = [instructions, 'Owner request for this bound project:', request].filter(Boolean).join('\n')
  if (text.length > 4000) return 'Request too long. Ask for a shorter task.'
  signal.throwIfAborted()
  let id = specialist ? undefined : selected
  if (!id) {
    id = await host.create(route.preset, title, specialist)
    if (!id || !await route.bind(id)) return unavailable
  }
  const worker = id
  const validate = async () => {
    const current = await resolve()
    if (!current || current.route.preset !== route.preset || !current.ids.includes(worker) ||
      current.title !== title || current.label !== found.label ||
      (!specialist && current.ids.length !== Math.max(1, ids.length))) return false
    const now = current.route.prepare ? await current.route.prepare(job.station) : ''
    signal.throwIfAborted()
    return now === instructions
  }
  if (!await validate()) return unavailable
  return host.send(worker, text, { label: found.label, request, validate })
}

/** readSurface contains assistant tool-call blocks plus tool/result, never the raw tool/call log event. */
export function hasWork(events: readonly { type: string, data: unknown }[], hint: NonNullable<TaskRoute['continuity']>) {
  const matching = new Set<string>()
  for (const { type, data } of events) {
    const message = (data as { message?: { source?: { callId?: string }, isError?: boolean,
      content?: { type: string, name?: string, arguments?: string, id?: string }[] } }).message
    if (type === 'assistant/message') {
      for (const b of message?.content ?? []) {
        if (b.type !== 'tool-call' || b.name !== hint.tool || !b.id || !b.arguments) continue
        try {
          if (JSON.parse(b.arguments)?.[hint.field] === hint.value) matching.add(b.id)
        } catch { /* Malformed calls cannot prove continuity. */ }
      }
    }
    if (type === 'tool/result' && message?.source?.callId && matching.delete(message.source.callId) && !message.isError) return true
  }
  return false
}
