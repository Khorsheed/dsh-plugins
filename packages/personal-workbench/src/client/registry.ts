import type { ComponentType } from 'react'

/** Contributions live only as long as both plugins. No content or credentials are cached here. */
export interface Destination {
  label: string
  /** Re-read the binding and access before opening. A refusal leaves the current view alone. */
  prepare(signal: AbortSignal): Promise<(() => void) | null>
}

export interface Project {
  /** Same logical object in multiple conversations, unique within this provider. */
  objectId?: string
  id: string
  sessionId: string
  title: string
  subtitle?: string
  /** Optional short public outline, read only when the user asks about this project. */
  context?(signal: AbortSignal): Promise<readonly string[] | undefined>
  actions: readonly Destination[]
}

export interface Workbench {
  id: string
  owner: string
  kind: string
  title(): string
  /** A deployment-wide surface can open without inventing a conversation. */
  launch?(): boolean
  /** Session-log-backed providers load one explicit page at a time. */
  pageSize?: number
  icon?: ComponentType<{ size: number }>
  list(sessionIds: readonly string[], signal: AbortSignal): Promise<readonly Project[]>
}

export class Registry {
  private entries: readonly Workbench[] = []
  private readonly listeners = new Set<() => void>()
  constructor(private readonly warn: (message: string) => void) {}

  snapshot = () => this.entries
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  register(entry: Workbench): () => void {
    const held = this.entries.find(item => item.id === entry.id)
    if (held) {
      this.warn(`Ignoring ${entry.owner} workbench ${entry.id} already registered by ${held.owner}`)
      return () => {}
    }
    this.entries = [...this.entries, entry]
    this.listeners.forEach(listener => listener())
    return () => {
      if (!this.entries.includes(entry)) return
      this.entries = this.entries.filter(item => item !== entry)
      this.listeners.forEach(listener => listener())
    }
  }
}
