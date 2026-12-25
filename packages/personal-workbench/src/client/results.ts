import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { Assistant } from './assistant.ts'
import type { Task } from './tasks.ts'
import type { Background, Place } from './project.ts'
import type { Workbench } from './registry.ts'

interface Event {
  type: string
  data: {
    source?: { kind?: string, help?: string, room?: string }
    name?: string
    callId?: string
    message?: { source?: { callId?: string }, isError?: boolean, content?: { type: string, text?: string }[] }
  }
}
export interface Delivery {
  tool: string
  content: { type: string, text?: string }[]
}

/** Never guess by time, prose or last activity. Discard a turn containing more than one help request. */
export function deliveries(events: readonly Event[], room: string, help: string) {
  const found: Delivery[] = []
  const calls = new Map<string, string>()
  let active = false
  let sources = 0
  let batch: Delivery[] = []
  function flush() {
    if (active && sources === 1) found.push(...batch)
    calls.clear()
    sources = 0
    active = false
    batch = []
  }
  for (const { type, data } of events) {
    if (type === 'turn/start' || type === 'turn/end') { flush(); continue }
    if (type === 'user/message' && data.source?.kind === 'room-help') {
      sources++
      active = data.source.room === room && data.source.help === help
    }
    if (!active) continue
    if (type === 'tool/call' && data.name && data.callId) calls.set(data.callId, data.name)
    if (type !== 'tool/result') continue
    const msg = data.message
    const tool = calls.get(msg?.source?.callId ?? '')
    if (tool && msg && !msg.isError && Array.isArray(msg.content)) batch.push({ tool, content: msg.content })
  }
  flush()
  return found.reverse()
}

export async function resolveDelivery(host: Background, entries: readonly Workbench[], assistant: Assistant,
  task: Task, signal: AbortSignal): Promise<Place & { label: string } | undefined> {
  const id = task.target.sessionId
  const room = assistant.current()
  if (task.target.machine || task.state !== 'replied' || !room || !host.ids().includes(id)) return
  const ref = assistant.retain(id as SessionId)
  try {
    await ref.ready
    signal.throwIfAborted()
    const events = ref.binding.eventSource.getSnapshot().entries
      .flatMap(entry => entry.type === 'event' ? [entry.event] : []) as unknown as Event[]
    const writes = deliveries(events, room, task.id)
    if (!writes.length) return
    for (const provider of entries) {
      const factory = provider.factory
      if (!factory || !provider.preset || provider.utility || !host.valid(provider) ||
        provider.preset !== host.preset?.(id)) continue
      const rows = await provider.list([id], signal)
      for (const { tool, content } of writes) {
        for (const project of rows) {
          if (project.sessionId !== id || !project.result) continue
          const dest = project.result(tool, content)
          if (!dest) continue
          const params = await dest.prepare(signal)
          if (params && !signal.aborted && host.valid(provider) && host.ids().includes(id) &&
            host.preset?.(id) === provider.preset && assistant.current() === room) {
            return { project, provider, factory, params, label: dest.label }
          }
        }
      }
    }
  } finally { ref.release() }
}
