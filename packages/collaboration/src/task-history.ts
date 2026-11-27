import type { TaskRecord } from './task-mailbox.ts'

export interface HistoryFilter {
  sender?: string
  recipient?: string
  session?: string
  issues?: boolean
  offset?: number
  group?: string
}
export interface HistoryGroup {
  key: string
  incoming: boolean
  sessionId: string
  title: string
  latest: number
  count: number
  issues: number
}
export interface HistoryView {
  groups: HistoryGroup[]
  total: number
  latestReceived: number | null
  issues: number
  senders: string[]
  recipients: string[]
  details?: TaskRecord[]
}
export function taskHistory(
  incoming: TaskRecord[],
  outgoing: TaskRecord[],
  filter: HistoryFilter = {},
  now = Date.now(),
): HistoryView {
  let latestReceived: number | null = null,
    issues = 0
  const groups = new Map<string, HistoryGroup>(),
    details: TaskRecord[] = [],
    senders = new Set<string>(),
    recipients = new Set<string>()
  for (const [isIncoming, records] of [
    [true, incoming],
    [false, outgoing],
  ] as const) {
    for (const row of records) {
      const { task, receipt } = row
      if (isIncoming && receipt) latestReceived = Math.max(latestReceived ?? 0, receipt.receivedAt)
      const issue = !!receipt?.error || (receipt?.finishedAt === undefined && now - task.sentAt >= 120000)
      if (issue) issues++
      const from = (isIncoming ? 'peer' : 'self') + '/' + task.sender,
        to = (isIncoming ? 'self' : 'peer') + '/' + task.recipient
      senders.add(from)
      recipients.add(to)
      if (filter.sender && filter.sender !== from && filter.sender !== from.split('/')[0]) continue
      if (filter.recipient && filter.recipient !== to && filter.recipient !== to.split('/')[0]) continue
      if (
        filter.session &&
        !task.sessionId.toLowerCase().startsWith(filter.session.trim().toLowerCase()) &&
        !task.sessionId
          .replace(/^session-/, '')
          .toLowerCase()
          .startsWith(filter.session.trim().toLowerCase())
      )
        continue
      if (filter.issues && !issue) continue
      const activity = isIncoming && receipt ? receipt.receivedAt : task.sentAt
      const key = (isIncoming ? 'in/' : 'out/') + task.sessionId
      const group = groups.get(key) ?? {
        key,
        incoming: isIncoming,
        sessionId: task.sessionId,
        title: task.sessionTitle,
        latest: activity,
        count: 0,
        issues: 0,
      }
      group.count++
      if (issue) group.issues++
      if (activity >= group.latest) {
        group.latest = activity
        group.title = task.sessionTitle
      }
      groups.set(key, group)
      if (filter.group === key) details.push(row)
    }
  }
  const offset = Math.max(0, Number.isSafeInteger(filter.offset) ? Number(filter.offset) : 0)
  return {
    groups: [...groups.values()]
      .sort((a, b) => b.latest - a.latest || a.key.localeCompare(b.key))
      .slice(offset, offset + 25),
    total: groups.size,
    latestReceived,
    issues,
    senders: [...senders].sort(),
    recipients: [...recipients].sort(),
    ...(filter.group ? { details: details.sort((a, b) => b.task.sentAt - a.task.sentAt) } : {}),
  }
}
