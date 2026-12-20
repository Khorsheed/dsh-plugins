import type { Workbench } from '@khorsheed/dsh-client-ui-panel-kit/src/client/workbench.ts'
export type { Workbench, Project, Destination } from '@khorsheed/dsh-client-ui-panel-kit/src/client/workbench.ts'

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
