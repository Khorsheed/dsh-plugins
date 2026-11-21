import type { OwnerProfile } from '../profile.ts'
export interface PeopleSnapshot {
  ownerProfiles?: readonly OwnerProfile[]
  available: boolean
  accessEnabled?: boolean
  people: readonly { identityKey: string; label: string; avatar?: string; mode: 'view' | 'write' }[]
  additionalAccess: boolean
  currentIdentityKey?: string
}
export interface HumanAuthor { key?: string; name: string; host: boolean }

/** Identity comparisons use the complete authenticated tuple, never display names. */
export function actorKey(actor: any): string | undefined {
  const parts = [actor?.providerId, actor?.tenantId, actor?.subjectId]
  return parts.every(part => typeof part === 'string' && part.length > 0) ? parts.map(encodeURIComponent).join(':') : undefined
}
export function humanAuthor(source: any): HumanAuthor | undefined {
  if (source?.kind !== 'user') return
  if (!source.principal || source.principal.kind === 'owner') return { name: '管理员', host: true }
  if (!['share-viewer', 'collaboration-member'].includes(source.principal.kind)) return
  const key = actorKey(source.principal.actor)
  if (!key) return
  const actor = source.principal.actor
  return { key, name: typeof actor.displayName === 'string' && actor.displayName.trim() ? actor.displayName : actor.subjectId, host: false }
}
export function authorSide(author: HumanAuthor, viewer: boolean, currentIdentityKey?: string): 'self' | 'other' | 'unknown' {
  if (!viewer) return author.host ? 'self' : 'other'
  if (author.host) return 'other'
  if (!currentIdentityKey) return 'unknown'
  return author.key === currentIdentityKey ? 'self' : 'other'
}

/** One live read per Session, shared by the members page and all attribution rows. */
export class PeopleStore {
  private states = new Map<string, PeopleSnapshot>()
  private reads = new Map<string, Promise<void>>()
  private listeners = new Set<() => void>()
  constructor(private read: (sessionId: string) => Promise<PeopleSnapshot>) {}
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  snapshot = (id: string) => this.states.get(id)
  invalidate() {
    const pending = [...this.reads.keys()]
    this.states.clear()
    this.reads.clear()
    for (const id of pending) void this.refresh(id)
    this.listeners.forEach(listener => listener())
  }
  refresh(id: string): Promise<void> {
    const pending = this.reads.get(id)
    if (pending) return pending
    const task = this.read(id).catch((): PeopleSnapshot => ({ available: false, people: [], additionalAccess: false })).then(state => {
      if (this.reads.get(id) !== task) return
      this.states.set(id, state)
      this.reads.delete(id)
      this.listeners.forEach(listener => listener())
    })
    this.reads.set(id, task)
    return task
  }
}
