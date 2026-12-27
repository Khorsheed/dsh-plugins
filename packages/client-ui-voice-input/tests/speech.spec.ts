import { describe, expect, it } from 'vitest'
import { probeSpeechRemote, watchSpeechRemote, type SpeechRemote, type SpeechWatchScope } from '../src/speech.ts'

const FACE: SpeechRemote = {
  async catalog() { return { ok: false, error: { message: 'off' } } },
  async transcribe() { return { ok: false, error: { message: 'off' } } },
}

class FakeCtx implements SpeechWatchScope {
  readonly services = new Map<string, unknown>()
  private pending: Array<(scope: SpeechWatchScope) => void> = []
  private disposers: Array<() => void> = []
  get(name: string): unknown { return this.services.get(name) }
  effect(fn: () => unknown): void {
    const dispose = fn()
    if (typeof dispose === 'function') this.disposers.push(dispose as () => void)
  }
  inject(names: readonly string[], callback: (scope: SpeechWatchScope) => void): void {
    if (this.services.has(names[0]!)) callback(this)
    else this.pending.push(callback)
  }
  install(remote: SpeechRemote): void {
    this.services.set('remote:speech', remote)
    const callbacks = [...this.pending]
    this.pending = []
    for (const callback of callbacks) callback(this)
  }
  uninstall(): void {
    this.services.delete('remote:speech')
    for (const dispose of this.disposers.splice(0)) dispose()
  }
}

describe('probeSpeechRemote', () => {
  it('returns undefined for a missing or incomplete face', () => {
    const ctx = new FakeCtx()
    expect(probeSpeechRemote(ctx)).toBeUndefined()
    ctx.services.set('remote:speech', { catalog: () => undefined })
    expect(probeSpeechRemote(ctx)).toBeUndefined()
  })
})

describe('watchSpeechRemote', () => {
  it('publishes a late-installed namespace and clears on withdrawal', () => {
    const ctx = new FakeCtx()
    const watch = watchSpeechRemote(ctx)
    expect(watch.remote()).toBeUndefined()
    let notified = 0
    watch.subscribe(() => { notified += 1 })
    ctx.install(FACE)
    expect(watch.remote()).toBe(FACE)
    expect(notified).toBe(1)
    ctx.uninstall()
    expect(watch.remote()).toBeUndefined()
    expect(notified).toBe(2)
  })

  it('sees a namespace that is already installed at apply time', () => {
    const ctx = new FakeCtx()
    ctx.install(FACE)
    const watch = watchSpeechRemote(ctx)
    expect(watch.remote()).toBe(FACE)
  })
})
