/** Each side owns one workspace. The exchange carries its decision and the last outbound request. */
export type GrantStatus = 'none' | 'pending' | 'denied' | 'granted'
type Command = { seq: number; action: 'request' | 'release'; term: number }
export interface GrantWire {
  revision: number
  term: number
  status: GrantStatus
  seen: number
  workspace?: string
  command?: Command
}
export interface Grants {
  revision?: number
  term?: number
  decision?: 'pending' | 'denied'
  seen?: number
  command?: Command
  remote?: GrantWire
}
export interface GrantRecord { taskWorkspaceId?: string; nativeMembers?: true; grants?: Grants }
export type GrantAction = 'request' | 'release' | 'allow' | 'deny' | 'revoke'

export function grantWire(row: GrantRecord, workspace?: string): GrantWire {
  const g = row.grants ?? {}
  return { revision: g.revision ?? 0, term: g.term ?? 0, seen: g.seen ?? 0,
    status: row.taskWorkspaceId ? 'granted' : g.decision ?? 'none',
    ...(workspace ? { workspace } : {}), ...(g.command ? { command: g.command } : {}) }
}
export function validWire(value: GrantWire): boolean {
  const integer = (n: number) => Number.isSafeInteger(n) && n >= 0
  const c = value?.command
  return !!value && integer(value.revision) && integer(value.term) && integer(value.seen) &&
    ['none', 'pending', 'denied', 'granted'].includes(value.status) &&
    (value.workspace === undefined || typeof value.workspace === 'string' && value.workspace.length <= 4096) &&
    (c === undefined || !!c && integer(c.seq) && c.seq > 0 && integer(c.term) && ['request', 'release'].includes(c.action))
}
export function grantAction(row: GrantRecord, action: GrantAction, workspaceId?: string) {
  const g = row.grants ??= {}
  if (action === 'request' || action === 'release') {
    if (!g.remote) throw Error('请等待对端上线并支持任务授权。')
    if (g.command && g.command.seq > g.remote.seen) throw Error('等待对方处理。')
    if (action === 'request' ? ['pending', 'granted'].includes(g.remote.status) : g.remote.status !== 'granted') throw Error('授权状态已变化，请刷新。')
    g.command = { action, seq: (g.command?.seq ?? 0) + 1, term: g.remote.term }
  } else {
    if (action === 'allow') {
      if (!workspaceId) throw Error('请选择本机工作区。')
      row.taskWorkspaceId = workspaceId; row.nativeMembers = true
    } else {
      if (action === 'deny' && g.decision !== 'pending') throw Error('请求已处理。')
      delete row.taskWorkspaceId; delete row.nativeMembers
    }
    if (action === 'deny') g.decision = 'denied'
    else delete g.decision
    g.term = (g.term ?? 0) + 1
  }
  g.revision = (g.revision ?? 0) + 1
}
export function receiveGrant(row: GrantRecord, wire: GrantWire): boolean {
  const g = row.grants ??= {}
  if (g.remote && g.remote.revision >= wire.revision) return false
  g.remote = wire
  const c = wire.command
  if (c && c.seq > (g.seen ?? 0)) {
    g.seen = c.seq
    if (c.action === 'request' && !row.taskWorkspaceId) g.decision = 'pending'
    if (c.action === 'release' && c.term === (g.term ?? 0)) {
      delete row.taskWorkspaceId; delete row.nativeMembers; delete g.decision
      g.term = (g.term ?? 0) + 1
    }
    g.revision = (g.revision ?? 0) + 1
  }
  return true
}
export function outgoingStatus(g?: Grants) {
  if (g?.command && g.command.seq > (g.remote?.seen ?? 0)) return g.command.action === 'request' ? 'pending' : 'releasing'
  return g?.remote?.status ?? 'none'
}
