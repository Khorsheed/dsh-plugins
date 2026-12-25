import type { Assignments, Link } from './tasks.ts'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import { PERSONAL } from '../personal.ts'

export interface Catalog {
  ids: readonly SessionId[]
  byId: Readonly<Record<string, {
    parentId?: unknown
    origin?: string
    blank: boolean
    projectionValues?: unknown
  } | undefined>>
}

/** The host can also make blank drafts from the preset picker. They never shadow history. */
function candidates(ids: SessionId[], blank: (id: SessionId) => boolean) {
  const started = ids.filter(id => !blank(id))
  return started.length ? started : ids.sort().slice(0, 1)
}

export function personalIds(list: Catalog, archived: readonly SessionId[]) {
  const matches = list.ids.filter(id => {
    const row = list.byId[id]
    if (!row || row.parentId || row.origin === 'side' || row.origin === 'subagent' || archived.includes(id)) return false
    const values = row.projectionValues as { agentPreset?: unknown } | undefined
    return values?.agentPreset === PERSONAL
  })
  return candidates(matches, id => list.byId[id]!.blank)
}

export interface HostRow {
  sessionId: SessionId
  blank: boolean
  parentSessionId?: SessionId
  origin?: string
  projections?: { values?: { agentPreset?: string } }
}

export function findPersonal(rows: readonly HostRow[], archived: readonly SessionId[]) {
  const matches = rows.filter(row => row.projections?.values?.agentPreset === PERSONAL &&
    !row.parentSessionId && row.origin !== 'side' && row.origin !== 'subagent' && !archived.includes(row.sessionId))
  const blanks = new Set(matches.filter(item => item.blank).map(item => item.sessionId))
  const ids = candidates(matches.map(item => item.sessionId), id => blanks.has(id))
  if (ids.length > 1) throw Error('ambiguous')
  return ids[0]
}

export interface Assistant {
  tasks: Assignments
  current(): string
  connect(): Promise<SessionId>
  retain(id: SessionId): SessionReference
  expand(id: SessionId): void
  watchDraft(id: SessionId, refresh: () => void): () => void
  quote(id: SessionId, link: Link | string, signal: AbortSignal): Promise<boolean>
}

type Host = {
  available(): Promise<boolean>
  lookup(): Promise<SessionId | undefined>
  refresh(): Promise<void>
  ids(): SessionId[]
  create(): Promise<SessionId>
  rename(id: SessionId): Promise<void>
}

export class PersonalSession {
  private pending: Promise<SessionId> | undefined
  constructor(private readonly host: Host) {}

  connect = (): Promise<SessionId> => {
    if (!this.pending) {
      const run = () => this.resolve()
      const locks = globalThis.navigator?.locks
      const request = locks ? locks.request('dsh.workbench.personal', run) : run()
      this.pending = request.finally(() => { this.pending = undefined })
    }
    return this.pending
  }

  private async resolve(): Promise<SessionId> {
    const host = this.host
    if (!await host.available()) throw Error('unavailable')
    // Client refresh may join a pending startup request or swallow a transport error.
    // Only an explicit successful host lookup can authorize a new identity.
    let id = await host.lookup()
    if (!id) {
      if (host.ids().length) throw Error('unavailable')
      id = await host.create()
      await host.rename(id).catch(() => { /* title is cosmetic */ })
    }
    await host.refresh()
    const current = host.ids()
    if (current.length > 1) throw Error('ambiguous')
    if (current[0] !== id) throw Error('unavailable')
    return id
  }
}
