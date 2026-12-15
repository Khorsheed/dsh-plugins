import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types'
import type { Project, Workbench } from './registry.ts'
import { assignmentRequest, newTaskPrefix, taskPreset } from '../personal.ts'

export type Mode = { id: string, label: string }

export interface Link {
  provider: Workbench
  project: Project
  label: string
  title: string
}

export type Task = {
  id: string
  time: number
  target: { sessionId: string, title: string, machine?: unknown }
  text: string
  state: 'queued' | 'running' | 'asking' | 'replied' | 'failed'
  error?: string
  messages: readonly { kind: string, text: string }[]
}

export interface RoomGateway {
  getState(request: { sessionId: SessionId }): Promise<{
    ok: boolean
    value?: { ok: boolean, value?: { helps?: readonly Task[] }, error?: { code: string } }
  }>
}

interface Host {
  gateway(): RoomGateway | undefined
  modes(): Promise<Mode[]>
  current(): string
  valid(id: string, link?: Link): boolean
  open(id: string): void
}

export class Assignments {
  private pending = false
  constructor(private readonly host: Host) {}

  available() { return typeof this.host.gateway()?.getState === 'function' }
  modes() { return this.host.modes() }
  async list(sessionId: SessionId): Promise<readonly Task[]> {
    const result = await this.host.gateway()?.getState({ sessionId })
    if (!result?.ok || !result.value) throw Error('unavailable')
    if (!result.value.ok && result.value.error?.code !== 'not-a-room') throw Error('unavailable')
    return [...(result.value.value?.helps ?? [])].reverse()
  }

  open(task: Task) {
    if (task.target.machine || !this.host.valid(task.target.sessionId)) return false
    this.host.open(task.target.sessionId)
    return true
  }

  /** Stay on the personal conversation. The native Room, not this button, reports delivery. */
  async send(ref: SessionReference, link: Link | Mode, heading: string, task: string, receipt: string, signal: AbortSignal) {
    const id = ref.sessionId
    const text = task.trim()
    const valid = () => !signal.aborted && this.available() && this.host.current() === id &&
      (!('project' in link) || this.host.valid(id, link))
    if (this.pending || !valid() || !text || text.length > 4000) return 'invalid'
    this.pending = true
    let submitted = false
    try {
      let address: string
      if ('project' in link) {
        const { provider, project } = link
        if (project.sessionId === id) return 'invalid'
        const rows = await provider.list([project.sessionId], signal)
        if (!rows.some(row => row.id === project.id && row.objectId === project.objectId &&
          row.sessionId === project.sessionId && row.title === project.title && row.actions.length)) return 'invalid'
        address = project.sessionId
      } else {
        if (!taskPreset(link.id) || !(await this.modes()).some(row => row.id === link.id && row.label === link.label)) return 'invalid'
        address = newTaskPrefix + link.id
      }
      if (!valid()) return 'invalid'
      const target = link.label.replace(/[\r\n]/gu, ' ')
      const request = assignmentRequest(address, receipt) as SessionRequestId
      const session = ref.binding.session
      submitted = true
      const result = await session.prompt([{ type: 'text', text: heading + ' ' + target + '\n' + text }], 'queue', undefined, request)
      return result.ok ? 'accepted' : 'unknown'
    } catch {
      return submitted ? 'unknown' : 'invalid'
    } finally { this.pending = false }
  }
}
