import { mkdir, open, readFile, rename, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { PERMISSIONS, parseGrant, permissionBindings, type Binding, type PermissionGrant, type ResourceDirectory } from './permissions.ts'

export interface Account { providerId: string; tenantId: string; subjectId: string }
export interface Member { id: string; account: Account; name: string; grant: PermissionGrant; expiresAt: number | null }
export interface MemberState { version: 2; revision: number; enabled: boolean; members: Member[] }
export interface MemberPrincipal { kind: 'collaboration-member'; memberId: string; actor: Account & { displayName: string } }
export class MemberError extends Error {
  constructor(readonly code: string, message: string) { super(message) }
}
function text(value: unknown, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\x00-\x1f\x7f]/.test(value)) throw new MemberError('invalid-member', '成员信息不完整。')
  return value.trim()
}
export function accountOf(input: any): Account {
  const part = (value: unknown) => {
    const validated = text(value, 200)
    // Authentication identifiers must compare exactly; presentation trimming must not merge two accounts.
    if (validated !== value) throw new MemberError('invalid-member', '账号标识不能包含首尾空白。')
    return validated
  }
  return { providerId: part(input?.providerId), tenantId: part(input?.tenantId), subjectId: part(input?.subjectId) }
}
export const accountId = (account: Account) => [account.providerId, account.tenantId, account.subjectId].map(encodeURIComponent).join(':')
function expiry(input: unknown): number | null {
  if (input === null) return null
  if (!Number.isSafeInteger(input) || (input as number) <= 0) throw new MemberError('invalid-expiry', '授权到期时间无效。')
  return input as number
}
function parse(input: any): MemberState {
  if ((input?.version !== 1 && input?.version !== 2) || !Number.isSafeInteger(input.revision) || input.revision < 0 || typeof input.enabled !== 'boolean' || !Array.isArray(input.members) || input.members.length > 1000) throw Error('invalid-members')
  const ids = new Set<string>(), accounts = new Set<string>()
  const members = input.members.map((row: any): Member => {
    const id = text(row.id, 100), account = accountOf(row.account), key = accountId(account)
    if (ids.has(id) || accounts.has(key)) throw Error('duplicate-member')
    ids.add(id); accounts.add(key)
    // Import explicit roles and administrative scopes from the prototype store.
    // Old operation flags never imply workspace membership.
    const old = row.grant
    const grant = input.version === 1 ? parseGrant({ memberWorkspaces: old.memberWorkspaces, sharedSessions: old.sharedSessions,
      permissions: old.permissions.filter((p: string) => Object.hasOwn(PERMISSIONS, p)), settings: old.settings, credentials: old.credentials }) : parseGrant(old)
    return { id, account, name: text(row.name, 80), grant, expiresAt: expiry(row.expiresAt) }
  })
  return { version: 2, revision: input.revision, enabled: input.enabled, members }
}

/** Target-owned membership; account verification belongs to the admission adapter, never this JSON file. */
export class TargetMembers {
  private state: MemberState = { version: 2, revision: 0, enabled: false, members: [] }
  private ready = false
  private stamp = ''
  private fault: MemberError | undefined
  private tail: Promise<unknown> = Promise.resolve()
  constructor(private directory: string, private resources: ResourceDirectory, private changed: (ids: readonly string[]) => Promise<void> = async () => {}) {}
  private get file() { return join(this.directory, 'members.json') }
  async load(): Promise<void> {
    await mkdir(this.directory, { recursive: true, mode: 0o700 })
    this.ready = true
    this.refresh()
    if (this.fault) throw this.fault
  }
  /** A second process may share DSH_HOME. Never authorize from an obsolete in-memory revision. */
  refresh(): void {
    if (!this.ready) return
    try {
      const metadata = statSync(this.file, { bigint: true })
      const stamp = `${metadata.ino}:${metadata.mtimeNs}:${metadata.size}`
      if (stamp === this.stamp && !this.fault) return
      const next = parse(JSON.parse(readFileSync(this.file, 'utf8')))
      const ids = [...new Set([...this.state.members, ...next.members].map(member => member.id))].filter(id =>
        this.state.enabled !== next.enabled || JSON.stringify(this.state.members.find(m => m.id === id)) !== JSON.stringify(next.members.find(m => m.id === id)))
      const initial = !this.stamp
      this.state = next; this.stamp = stamp; this.fault = undefined
      if (!initial) void this.changed(ids).catch(() => {})
    } catch (error: any) {
      if (error.code === 'ENOENT' && !this.stamp && !this.state.members.length && !this.state.enabled) return
      const ids = this.state.members.map(member => member.id)
      this.state = { ...this.state, enabled: false, members: [] }
      this.fault = new MemberError('storage-unavailable', '成员授权无法读取，已停止协作接入；请检查存储。')
      if (ids.length) void this.changed(ids).catch(() => {})
    }
  }
  snapshot(): MemberState {
    if (!this.ready) throw new MemberError('not-ready', '成员授权正在加载。')
    this.refresh()
    if (this.fault) throw this.fault
    return structuredClone(this.state)
  }
  /** Skip local queue inspection only on a pristine host. Disabled/revoked or damaged stores still require cancellation. */
  get needsQueueSweep(): boolean {
    return this.ready && (!!this.fault || this.state.revision > 0 || this.state.enabled || this.state.members.length > 0)
  }
  private active(member: Member | undefined): member is Member {
    return this.ready && this.state.enabled && !!member && (member.expiresAt === null || member.expiresAt > Date.now())
  }
  /** In-process only. Call exclusively after authenticating this account through a trusted adapter. */
  principalForVerifiedAccount(account: Account): MemberPrincipal {
    this.refresh()
    const key = accountId(accountOf(account)), member = this.state.members.find(row => accountId(row.account) === key)
    if (!this.active(member)) throw new MemberError('not-admitted', '成员授权不存在、已到期或已撤销。')
    return { kind: 'collaboration-member', memberId: member.id, actor: { ...member.account, displayName: member.name } }
  }
  bindings(principal: MemberPrincipal): Binding[] {
    this.refresh()
    const member = this.state.members.find(row => row.id === principal.memberId)
    if (!this.active(member) || accountId(member.account) !== accountId(principal.actor)) return []
    return permissionBindings(member.grant, this.resources)
  }
  /** Owner-only mutation facade. The RPC layer separately checks delegate authority. */
  update(input: any, authorize: (current: MemberState) => void = () => {}): Promise<MemberState> {
    const result = this.tail.then(async () => {
      if (!this.ready) throw new MemberError('not-ready', '成员授权正在加载。')
      this.refresh()
      if (this.fault) throw this.fault
      const lockPath = join(this.directory, 'members.lock')
      let lock
      try { lock = await open(lockPath, 'wx', 0o600) }
      catch { throw new MemberError('storage-busy', '成员授权正在被修改，请稍后重试。') }
      try {
        let current = this.state
        try { current = parse(JSON.parse(await readFile(this.file, 'utf8'))) } catch (error: any) { if (error.code !== 'ENOENT') throw new MemberError('storage-unavailable', '成员授权存储不可用。') }
        if (input?.revision !== current.revision) throw new MemberError('conflict', '授权已更新，请刷新后重试。')
        authorize(structuredClone(current))
        const next = structuredClone(current), changed = new Set<string>()
        if (input.action === 'enable' && typeof input.enabled === 'boolean') {
          next.enabled = input.enabled
          for (const member of next.members) changed.add(member.id)
        } else if (input.action === 'put') {
          const account = accountOf(input.account), key = accountId(account)
          const previous = next.members.find(row => accountId(row.account) === key)
          if (!previous && next.members.length >= 1000) throw new MemberError('limit', '成员数量已达上限。')
          let grant: PermissionGrant
          try { grant = parseGrant(input.grant) } catch { throw new MemberError('invalid-grant', '授权范围无效；不能通过设置或凭据修改协作自身的权限。') }
          const member: Member = { id: previous?.id ?? randomUUID(), account, name: text(input.name, 80), grant, expiresAt: expiry(input.expiresAt) }
          next.members = [...next.members.filter(row => row.id !== member.id), member]
          changed.add(member.id)
        } else if (input.action === 'revoke') {
          if (!next.members.some(row => row.id === input.id)) throw new MemberError('not-found', '成员已移除。')
          next.members = next.members.filter(row => row.id !== input.id); changed.add(input.id)
        } else throw new MemberError('invalid-action', '不支持的授权操作。')
        next.revision++
        const temp = this.file + '.' + randomUUID() + '.next'
        try {
          const file = await open(temp, 'wx', 0o600)
          try { await file.writeFile(JSON.stringify(next)); await file.sync() } finally { await file.close() }
          await rename(temp, this.file)
        } finally { await unlink(temp).catch(() => {}) }
        // Publish revocation before awaiting peer disposal. Every subsequent decision sees the new grant.
        this.state = next
        // Refresh the file stamp without triggering an additional change notification for our own write.
        this.stamp = ''
        this.refresh()
        await this.changed([...changed])
        return this.snapshot()
      } finally { await lock.close(); await unlink(lockPath) }
    })
    this.tail = result.catch(() => {})
    return result
  }
}
