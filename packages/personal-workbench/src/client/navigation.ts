import type { Destination, Project, Registry, Workbench } from './registry.ts'

export interface Host {
  visible(id: string): boolean
  inPicker(): boolean
  beginNavigation(): AbortSignal
  openSession(id: string): void
  mounted(): string | undefined
  registered(kind: string): boolean
  active(): string | undefined
  fullscreen(): void
  revealChat(): void
  returnToPicker(): void
  nextFrame(): Promise<void>
}

/** The main panel unmounts during openSession, so the navigation belongs to the plugin. */
export class Navigation {
  private pending?: AbortController
  constructor(private readonly providers: Registry, private readonly host: Host) {}
  cancel = () => this.pending?.abort()

  async open(provider: Workbench, project: Project, target: Destination, focus: boolean): Promise<'ok' | 'cancelled' | 'unavailable'> {
    this.cancel()
    const controller = this.pending = new AbortController()
    const { signal } = controller
    const { sessionId } = project
    const host = this.host
    const valid = () => host.visible(sessionId) && this.providers.snapshot().includes(provider)
    let switched = false
    try {
      if (!valid() || !host.inPicker()) return 'unavailable'
      const leaving = host.beginNavigation()
      const go = await target.prepare(AbortSignal.any([signal, leaving]))
      if (signal.aborted || leaving.aborted || !host.inPicker()) return 'cancelled'
      if (typeof go !== 'function' || !valid()) return 'unavailable'
      host.openSession(sessionId)
      switched = true
      // mounted changes ahead of React. The visibility toggle can also register one frame later.
      const deadline = performance.now() + 5000
      do {
        await host.nextFrame()
        if (signal.aborted || host.mounted() !== sessionId) return 'cancelled'
        if (!valid()) break
        if (!host.registered(provider.kind)) continue
        go()
        if (host.active() !== provider.kind) break
        if (focus) host.fullscreen()
        return 'ok'
      } while (performance.now() < deadline)
    } catch {
      if (signal.aborted) return 'cancelled'
    }
    if (switched && host.mounted() === sessionId) host.returnToPicker()
    return 'unavailable'
  }

  /** A project conversation is only valid while this exact binding still exists. */
  async chat(sessionId: string, link?: { provider: Workbench, project: Project }): Promise<'ok' | 'cancelled' | 'unavailable'> {
    this.cancel()
    const host = this.host
    const valid = () => host.visible(sessionId) && (!link || (
      link.project.sessionId === sessionId && this.providers.snapshot().includes(link.provider)
    ))
    if (!host.inPicker() || !valid()) return 'unavailable'
    const controller = this.pending = new AbortController()
    const signal = AbortSignal.any([controller.signal, host.beginNavigation()])
    if (link) {
      const { provider, project } = link
      try {
        const rows = await provider.list([sessionId], signal)
        if (signal.aborted || !host.inPicker()) return 'cancelled'
        if (!valid() || !rows.some(row => row.sessionId === sessionId && row.id === project.id &&
          row.objectId === project.objectId && row.actions.length)) return 'unavailable'
      } catch {
        return signal.aborted ? 'cancelled' : 'unavailable'
      }
    }
    // openSession selects the conversation, which itself invalidates beginNavigation().
    try {
      host.openSession(sessionId)
    } catch {
      return 'unavailable'
    }
    if (host.mounted() !== sessionId) return 'cancelled'
    host.revealChat()
    return 'ok'
  }
}
