export interface OriginRecoverySource {
  readonly getSnapshot: () => boolean
  readonly subscribe: (listener: () => void) => () => void
}

export class MobileOriginRecovery implements OriginRecoverySource {
  private changed = false
  private readonly listeners = new Set<() => void>()

  readonly getSnapshot = (): boolean => this.changed
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  report(changed: boolean): void {
    if (this.changed === changed) return
    this.changed = changed
    for (const listener of [...this.listeners]) listener()
  }
}

/** Surface only this host's 530 responses; third-party failures stay with their owners. */
export function installOriginRecovery(win: Window, recovery: MobileOriginRecovery): () => void {
  const original = win.fetch
  const call = original.bind(win)
  const wrapped: typeof win.fetch = async (input, init) => {
    const response = await call(input, init)
    const url = typeof input === 'string' || input instanceof URL ? String(input) : input.url
    if (new URL(url, win.location.href).origin === win.location.origin) recovery.report(response.status === 530)
    return response
  }
  win.fetch = wrapped
  return () => {
    if (win.fetch === wrapped) win.fetch = original
    recovery.report(false)
  }
}
