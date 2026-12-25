import type { Workbench, Project, Destination } from './registry.ts'

export interface Place {
  provider: Workbench
  project: Project
  factory: string
  params: object
}

export interface Background {
  preset?(id: string): string | undefined
  ids(): readonly string[]
  refresh(): Promise<void>
  valid(provider: Workbench): boolean
  create(preset: string, project: Project, signal: AbortSignal): Promise<string>
}

/** Re-read the catalog inside the creation lock. A second tab can now reuse the first tab's binding. */
export async function resolveProject(host: Background, provider: Workbench, project: Project, action: Destination,
  signal: AbortSignal): Promise<Place> {
  const ensure = () => {
    signal.throwIfAborted()
    if (!host.valid(provider)) throw Error('unavailable')
  }
  const index = project.actions.indexOf(action)
  const factory = provider.factory
  if (!factory || index < 0) throw Error('unavailable')
  const resolve = async () => {
    ensure()
    let sessionId = project.sessionId
    if (!sessionId) {
      if (!provider.preset || !project.objectId) throw Error('unavailable')
      await host.refresh()
      ensure()
      const visible = host.ids()
      const fresh = await provider.list(visible, signal)
      ensure()
      const matches = fresh.filter(row => row.objectId === project.objectId && row.title === project.title)
      const linked = matches.find(row => row.sessionId && visible.includes(row.sessionId))
      const unbound = matches.find(row => !row.sessionId)
      if (linked) sessionId = linked.sessionId
      else if (unbound) sessionId = await host.create(provider.preset, unbound, signal)
      else throw Error('unavailable')
    }
    ensure()
    if (!host.ids().includes(sessionId)) throw Error('unavailable')
    const rows = await provider.list([sessionId], signal)
    ensure()
    const live = rows.find(row => row.sessionId === sessionId && row.objectId === project.objectId &&
      (!project.sessionId || row.id === project.id))
    // A resume shortcut may appear as the new binding loads. Match by destination in that case.
    const target = live?.actions[index]?.label === action.label ? live.actions[index]
      : live?.actions.find(item => item.label === action.label)
    if (!live || !target) throw Error('unavailable')
    const params = await target.prepare(signal)
    ensure()
    if (!params || typeof params !== 'object' || !host.ids().includes(sessionId)) throw Error('unavailable')
    return { provider, project: live, factory, params }
  }
  if (project.sessionId || !globalThis.navigator?.locks) return resolve()
  return navigator.locks.request('dsh.workbench.open.' + JSON.stringify([provider.id, project.objectId]), { signal }, resolve)
}
