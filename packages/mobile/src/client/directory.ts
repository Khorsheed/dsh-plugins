import type { UiWorkspace } from '@deepseek-ai/dsh-client-ui-workspace/client'

export type MobileDirectoryListing = Awaited<ReturnType<UiWorkspace['listDirectory']>>

/** Follow the adaptive picker advertisement. Leave unknown and native hosts untouched. */
export function canBrowseDirectories(page: object, workspace: Pick<UiWorkspace, 'listDirectory'>): boolean {
  const backend = (page as { __DSH_DIRECTORY_PICKER_BACKEND__?: { kind?: unknown } }).__DSH_DIRECTORY_PICKER_BACKEND__
  return backend?.kind === 'browse' && typeof workspace.listDirectory === 'function'
}

/** One pending path choice shared by every mobile caller of the Host picker. */
export class MobileDirectory {
  constructor(readonly list: (path: string | undefined, signal: AbortSignal) => Promise<MobileDirectoryListing>) {}

  private pending: { promise: Promise<string | null>; resolve: (path: string | null) => void } | undefined
  private listeners = new Set<() => void>()
  readonly getSnapshot = () => !!this.pending
  readonly subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  readonly pick = (): Promise<string | null> => {
    if (!this.pending) {
      let resolve!: (path: string | null) => void
      const promise = new Promise<string | null>(done => { resolve = done })
      this.pending = { promise, resolve }
      for (const listener of this.listeners) listener()
    }
    return this.pending.promise
  }
  readonly finish = (path: string | null) => {
    const pending = this.pending; this.pending = undefined
    pending?.resolve(path)
    for (const listener of this.listeners) listener()
  }
}

/** Checked public-method fallback until Host offers a pure path-selection UI slot.
 * Scoped to this browser; preserve desktop dispatch and restore only our own wrapper. */
export function installMobileDirectoryPicker(owner: { pickDirectory(): Promise<string | null> }, directory: MobileDirectory, active: () => boolean): () => void {
  const descriptor = Object.getOwnPropertyDescriptor(owner, 'pickDirectory')
  const original = owner.pickDirectory
  const wrapped = () => active() ? directory.pick() : original.call(owner)
  // A future read-only facade must not prevent the rest of mobile from loading.
  try { owner.pickDirectory = wrapped } catch { return () => { directory.finish(null) } }
  return () => {
    directory.finish(null)
    if (owner.pickDirectory !== wrapped) return
    if (descriptor) Object.defineProperty(owner, 'pickDirectory', descriptor)
    else Reflect.deleteProperty(owner, 'pickDirectory')
  }
}
