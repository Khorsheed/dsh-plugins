/** Transient member output, with bounded followers and incremental durable checkpoints. */
import { appendLocalAgentEvent } from './append-record.ts'
import type { Session } from '@deepseek-ai/dsh-session'
import type { LocalAgentStreamFrame, LocalAgentStreamItem } from './types.ts'

/** Shared process-local output registry. No Agent impersonation or durable token events. */
export class LocalAgentStreams {
  private readonly items = new Map<string, Map<string, LocalAgentStreamItem>>()
  private readonly listeners = new Map<string, Set<() => void>>()
  private revision = 0
  private disposed = false

  publish(sessionId: string, item: Omit<LocalAgentStreamItem, 'revision'>): void {
    if (this.disposed) return
    let items = this.items.get(sessionId)
    if (items === undefined) this.items.set(sessionId, items = new Map())
    items.set(item.id, { ...item, revision: ++this.revision })
    this.notify(sessionId)
  }

  finish(sessionId: string, id: string): void {
    const items = this.items.get(sessionId)
    if (!items?.delete(id)) return
    if (items.size === 0) this.items.delete(sessionId)
    this.notify(sessionId)
  }

  private notify(sessionId: string): void {
    for (const listener of this.listeners.get(sessionId) ?? []) listener()
  }

  /**
   * Opening baseline followed by coalesced suffix patches. Each follower keeps
   * only its last delivered state; a slow browser cannot accumulate a queue.
   */
  async *follow(sessionId: string, signal: AbortSignal): AsyncIterable<LocalAgentStreamFrame> {
    let wake: (() => void) | undefined
    let dirty = true
    let baseline = true
    const previous = new Map<string, LocalAgentStreamItem>()
    const notify = (): void => { dirty = true; wake?.(); wake = undefined }
    let listeners = this.listeners.get(sessionId)
    if (listeners === undefined) this.listeners.set(sessionId, listeners = new Set())
    listeners.add(notify)
    signal.addEventListener('abort', notify, { once: true })
    try {
      while (!signal.aborted && !this.disposed) {
        if (!dirty) await new Promise<void>(resolve => { wake = resolve })
        if (signal.aborted || this.disposed) return
        dirty = false
        const items = this.items.get(sessionId) ?? new Map<string, LocalAgentStreamItem>()
        const updates: LocalAgentStreamFrame['updates'][number][] = []
        const removed: string[] = []
        for (const [id, item] of items) {
          const old = previous.get(id)
          if (old?.revision === item.revision) continue
          const append = old !== undefined && item.text.startsWith(old.text)
          updates.push({ ...item, text: append ? item.text.slice(old.text.length) : item.text, append })
          previous.set(id, item)
        }
        for (const id of previous.keys()) {
          if (!items.has(id)) { previous.delete(id); removed.push(id) }
        }
        if (baseline || updates.length > 0 || removed.length > 0) {
          const frame = { baseline, updates, removed }
          baseline = false
          yield frame
        }
      }
    } finally {
      signal.removeEventListener('abort', notify)
      listeners.delete(notify)
      if (listeners.size === 0) this.listeners.delete(sessionId)
    }
  }

  dispose(): void {
    this.disposed = true
    this.items.clear()
    for (const listeners of this.listeners.values()) for (const notify of listeners) notify()
    this.listeners.clear()
  }
}

/** Durable cadence is independent of browser cadence; checkpoint bytes are suffixes. */
export const LIVE_CHECKPOINT_INTERVAL_MS = 1_000

/** One round's producer. Final native messages replace its presentation nodes by coordinate. */
export class LiveStreamPublisher {
  private readonly states = new Map<string, { item: Omit<LocalAgentStreamItem, 'revision'>; durable: string; timer?: ReturnType<typeof setTimeout> }>()
  /** Items shown live but not yet in the log: their step cannot open before the earlier steps close. */
  private readonly previews = new Map<string, Omit<LocalAgentStreamItem, 'revision'>>()
  constructor(
    private readonly streams: LocalAgentStreams,
    private readonly session: Session,
    private readonly turn: number,
    private readonly persist: () => void,
    private readonly onError: (error: unknown) => void,
  ) {}

  /**
   * Show an item live without writing it to the session: a step may open in
   * the log only after every earlier step has closed, so a later item that
   * streams first waits here (browser-only) until the driver can open it.
   */
  preview(step: number, kind: 'think' | 'text', text: string, options: { itemId?: string; receivedAt?: number } = {}): void {
    const id = `${this.turn}:${step}${options.itemId === undefined ? '' : `:${options.itemId}`}`
    const previous = this.previews.get(id)
    if (previous?.text === text && previous.kind === kind) return
    const item = { id, turn: this.turn, step, kind, text, receivedAt: previous?.receivedAt ?? options.receivedAt ?? Date.now() }
    this.previews.set(id, item)
    this.streams.publish(String(this.session.id), item)
  }

  /**
   * Withdraw an item's preview once its own step opens in the log: the
   * driver then streams it under the durable step, and a preview left
   * standing until the item finishes shows the same text twice (the frozen
   * preview above the live copy).
   */
  dropPreview(step: number, itemId?: string): void {
    const id = `${this.turn}:${step}${itemId === undefined ? '' : `:${itemId}`}`
    if (!this.previews.delete(id)) return
    this.streams.finish(String(this.session.id), id)
  }

  update(step: number, kind: 'think' | 'text', text: string, options: { itemId?: string; receivedAt?: number } = {}): void {
    const id = `${this.turn}:${step}${options.itemId === undefined ? '' : `:${options.itemId}`}`
    this.previews.delete(id)
    let state = this.states.get(id)
    if (state?.item.text === text && state.item.kind === kind) return
    const receivedAt = options.receivedAt ?? Date.now()
    if (state === undefined) {
      const item = { id, turn: this.turn, step, kind, text, receivedAt }
      state = { item, durable: text }
      this.states.set(id, state)
      appendLocalAgentEvent(this.session, 'local-agent/stream', { ...item, sessionId: String(this.session.id), opening: true, append: false })
      this.persist()
    } else {
      state.item = { ...state.item, kind, text, receivedAt }
    }
    this.streams.publish(String(this.session.id), state.item)
    if (state.timer === undefined) {
      state.timer = setTimeout(() => {
        delete state.timer
        try { this.checkpoint(id) } catch (error) { this.onError(error) }
      }, LIVE_CHECKPOINT_INTERVAL_MS)
      state.timer.unref?.()
    }
  }

  private checkpoint(id: string): void {
    const state = this.states.get(id)
    if (state === undefined || state.durable === state.item.text) return
    const append = state.item.text.startsWith(state.durable)
    appendLocalAgentEvent(this.session, 'local-agent/stream', {
      ...state.item,
      sessionId: String(this.session.id),
      text: append ? state.item.text.slice(state.durable.length) : state.item.text,
      append,
    })
    state.durable = state.item.text
    this.persist()
  }

  /** Call only after the corresponding native final message has been appended. */
  finish(step: number): void {
    for (const [id, item] of this.previews) {
      if (item.step !== step) continue
      this.previews.delete(id)
      this.streams.finish(String(this.session.id), id)
    }
    for (const [id, state] of this.states) {
      if (state.item.step !== step) continue
      if (state.timer !== undefined) clearTimeout(state.timer)
      // Native final events identify the whole step. Subitems additionally
      // close their own anchors so replay cannot resurrect a duplicate block.
      if (id !== `${this.turn}:${step}`) {
        appendLocalAgentEvent(this.session, 'local-agent/stream', { ...state.item, sessionId: String(this.session.id), text: '', append: true, closed: true })
        this.persist()
      }
      this.states.delete(id)
      this.streams.finish(String(this.session.id), id)
    }
  }

  /** A producer failure keeps a durable partial, without claiming completion. */
  dispose(): void {
    for (const id of this.previews.keys()) this.streams.finish(String(this.session.id), id)
    this.previews.clear()
    for (const [id, state] of this.states) {
      this.checkpoint(id)
      if (state.timer !== undefined) clearTimeout(state.timer)
      this.streams.finish(String(this.session.id), id)
    }
    this.states.clear()
  }
}
