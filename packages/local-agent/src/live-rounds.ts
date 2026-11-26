import type { SubagentRun } from '@deepseek-ai/dsh-subagent'

/** In-memory per-member round serialization, shared by live protocol drivers. */
export class LiveRoundScheduler {
  private readonly chains = new Map<string, Promise<unknown>>()
  private readonly inFlight = new Map<string, number>()

  start(key: string, body: () => Promise<SubagentRun>): Promise<SubagentRun> {
    const round = (this.chains.get(key) ?? Promise.resolve()).catch(() => {}).then(body)
    this.inFlight.set(key, (this.inFlight.get(key) ?? 0) + 1)
    this.chains.set(key, round.then(
      handle => handle.result.catch(() => ({})),
      () => ({}),
    ).finally(() => { this.settle(key) }))
    return round
  }

  /** Queue a self-opened round; its owner calls settle immediately before releasing it. */
  hold(key: string, until: Promise<unknown>): void {
    this.chains.set(key, this.tail(key).catch(() => {}).then(() => until))
    this.inFlight.set(key, (this.inFlight.get(key) ?? 0) + 1)
  }

  settle(key: string): void {
    const left = (this.inFlight.get(key) ?? 1) - 1
    if (left > 0) this.inFlight.set(key, left)
    else this.inFlight.delete(key)
  }

  /** Queue a non-round operation without changing the public in-flight count. */
  link(key: string, operation: Promise<unknown>): void {
    this.chains.set(key, this.tail(key).catch(() => {}).then(() => operation))
  }

  running(key: string): number { return this.inFlight.get(key) ?? 0 }
  tail(key: string): Promise<unknown> { return this.chains.get(key) ?? Promise.resolve() }
  keys(): IterableIterator<string> { return this.chains.keys() }
}
