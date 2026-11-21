import { avatarChoices, type Profile, type OwnerProfile } from '../profile.ts'
import { mkdir, open, readFile, rename, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { emptyGrant, PERMISSIONS, parseGrant, permissionBindings, type Binding, type PermissionGrant, type ResourceDirectory } from './permissions.ts'

export interface Account { providerId: string; tenantId: string; subjectId: string }
export type Applicant = Account & { displayName?: string }
export interface Member { id: string; account: Account; name: string; avatar?: string; grant: PermissionGrant; expiresAt: number | null }
export interface WorkspaceInvite {
  id: string; kind: 'workspace' | 'session'; resource: string; title: string
  recipient: Account | null; applicants: Applicant[]; memberId: string | null
  singleUse?: true; claimUntil: number; expiresAt: number | null; revoked: boolean
}
export interface MemberState { version: 2; revision: number; enabled: boolean; members: Member[]; ownerProfiles?: OwnerProfile[]; invites?: WorkspaceInvite[] }
export interface MemberPrincipal { kind: 'collaboration-member'; memberId: string; actor: Account & { displayName: string } }
export class MemberError extends Error {
  constructor(readonly code: string, message: string) { super(message) }
}
function text(value: unknown, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\x00-\x1f\x7f]/.test(value)) throw new MemberError('invalid-member', '成员信息不完整。')
  return value.trim()
}
function profileOf(value: any): Profile {
  if (!avatarChoices.some(avatar => avatar === value?.avatar)) throw new MemberError('invalid-avatar', '请选择列表中的头像。')
  return { name: text(value.name, 80), avatar: value.avatar }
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
function applicantOf(input: Applicant): Applicant {
  const account = accountOf(input)
  return input.displayName ? { ...account, displayName: text(input.displayName, 80) } : account
}
export const accountId = (account: Account) => [account.providerId, account.tenantId, account.subjectId].map(encodeURIComponent).join(':')
function expiry(input: unknown): number | null {
  if (input === null) return null
  if (!Number.isSafeInteger(input) || (input as number) <= 0) throw new MemberError('invalid-expiry', '授权到期时间无效。')
  return input as number
}
function readInvite(row: any): WorkspaceInvite {
  if (!row || !['workspace', 'session'].includes(row.kind) || typeof row.revoked !== 'boolean'
    || !Array.isArray(row.applicants) || row.applicants.length > 32 || !Number.isSafeInteger(row.claimUntil)) throw Error('invalid-invitation')
  return { id: text(row.id, 100), kind: row.kind, resource: text(row.resource, 512), title: text(row.title, 200),
    ...(row.singleUse === true ? { singleUse: true as const } : {}), recipient: row.recipient === null ? null : accountOf(row.recipient), applicants: row.applicants.map(applicantOf),
    memberId: row.memberId === null ? null : text(row.memberId, 100), claimUntil: row.claimUntil,
    expiresAt: expiry(row.expiresAt), revoked: row.revoked }
}
const unexpired = (end: number | null) => end === null || end > Date.now()
function effective(state: MemberState, member: Member | undefined): Member | undefined {
  if (!state.enabled || !member) return
  const direct = unexpired(member.expiresAt) && (member.grant.permissions.length || member.grant.memberWorkspaces.length || member.grant.sharedSessions.length)
  const invites = state.invites?.filter(i => i.memberId === member.id && !i.revoked && unexpired(i.expiresAt)) ?? []
  if (!direct && !invites.length) return
  const grant = direct ? structuredClone(member.grant) : emptyGrant()
  for (const invite of invites) {
    const ids = invite.kind === 'workspace' ? grant.memberWorkspaces : grant.sharedSessions
    if (!ids.includes(invite.resource)) ids.push(invite.resource)
  }
  // Re-admit at the first scope expiry so open streams also lose the expired scope.
  const ends = [...(direct ? [member.expiresAt] : []), ...invites.map(i => i.expiresAt)].filter((n): n is number => n !== null)
  return { ...member, grant, expiresAt: ends.length ? Math.min(...ends) : null }
}
function accessFingerprint(member: Member | undefined) {
  return member && JSON.stringify([member.account, member.grant, member.expiresAt])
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
    return { id, account, ...profileOf({ name: row.name, avatar: row.avatar ?? '' }), grant, expiresAt: expiry(row.expiresAt) }
  })
  if (input.invites !== undefined && (!Array.isArray(input.invites) || input.invites.length > 1000)) throw Error('invalid-invitations')
  const invites: WorkspaceInvite[] = (input.invites ?? []).map(readInvite)
  if (new Set(invites.map(i => i.id)).size !== invites.length) throw Error('duplicate-invitation')
  return { version: 2, revision: input.revision, enabled: input.enabled, members, ...(input.ownerProfiles ? { ownerProfiles: input.ownerProfiles.map((item: OwnerProfile) => {
    if (!Number.isSafeInteger(item.since)) throw Error('invalid-profile-time')
    return { ...profileOf(item), since: item.since }
  }) } : {}), ...(invites.length ? { invites } : {}) }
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
        this.state.enabled !== next.enabled || JSON.stringify(this.state.invites?.filter(i => i.memberId === id)) !== JSON.stringify(next.invites?.filter(i => i.memberId === id)) || accessFingerprint(this.state.members.find(m => m.id === id)) !== accessFingerprint(next.members.find(m => m.id === id)))
      const initial = !this.stamp
      this.state = next; this.stamp = stamp; this.fault = undefined
      if (!initial && ids.length) void this.changed(ids).catch(() => {})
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
  effectiveMember(id: string): Member | undefined {
    this.refresh()
    return effective(this.state, this.state.members.find(m => m.id === id))
  }
  /** In-process only. Call exclusively after authenticating this account through a trusted adapter. */
  principalForVerifiedAccount(account: Account): MemberPrincipal {
    this.refresh()
    const key = accountId(accountOf(account)), member = this.state.members.find(row => accountId(row.account) === key)
    if (!member || !effective(this.state, member)) throw new MemberError('not-admitted', '成员授权不存在、已到期或已撤销。')
    return { kind: 'collaboration-member', memberId: member.id, actor: { ...member.account, displayName: member.name } }
  }
  bindings(principal: MemberPrincipal): Binding[] {
    this.refresh()
    const member = this.effectiveMember(principal.memberId)
    if (!member || accountId(member.account) !== accountId(principal.actor)) return []
    return permissionBindings(member.grant, this.resources)
  }
  /** Owner-only mutation facade. The RPC layer separately checks delegate authority. */
  update(input: any, authorize: (current: MemberState) => void = () => {}): Promise<MemberState> {
    return this.mutate(input, authorize)
  }
  claimGuest(id: string, actor: Applicant) {
    return this.mutate({ action: 'guest-claim', id }, () => {}, applicantOf(actor))
  }
  leaveGuest(id: string, actor: Applicant) {
    return this.mutate({ action: 'guest-leave', id }, () => {}, applicantOf(actor))
  }
  saveMyProfile(principal: { kind: 'owner' } | MemberPrincipal, profile: Profile, authorize: () => void) {
    return this.mutate({ action: 'profile', ...profileOf(profile) }, authorize, undefined, principal)
  }
  private mutate(input: any, authorize: (current: MemberState) => void, applicant?: Applicant, self?: { kind: 'owner' } | MemberPrincipal): Promise<MemberState> {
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
        if (!applicant && !self && input?.revision !== current.revision) throw new MemberError('conflict', '授权已更新，请刷新后重试。')
        authorize(structuredClone(current))
        const next = structuredClone(current), changed = new Set<string>()
        if (self) {
          const profile = profileOf(input)
          if (self.kind === 'owner') {
            const profiles = next.ownerProfiles ??= []
            const last = profiles.at(-1)
            if (last?.name === profile.name && last.avatar === profile.avatar) return current
            profiles.push({ ...profile, since: Date.now() })
          } else {
            const m = next.members.find(m => m.id === self.memberId && accountId(m.account) === accountId(self.actor))
            if (!m || !effective(next, m)) throw new MemberError('denied', '此成员身份已失效。')
            Object.assign(m, profile)
          }
        } else if (input.action === 'enable' && typeof input.enabled === 'boolean') {
          next.enabled = input.enabled
          for (const member of next.members) changed.add(member.id)
        } else if (input.action === 'invite') {
          if (input.singleUse !== true || input.recipient != null) throw new MemberError('invalid-invitation', '请生成一次性邀请。')
          if (!next.enabled) throw new MemberError('disabled', '成员接入已关闭。')
          const invites = next.invites ??= []
          if (invites.length >= 1000) {
            const stale = invites.findIndex(i => i.revoked || !unexpired(i.expiresAt) || !i.memberId && i.claimUntil <= Date.now())
            if (stale < 0) throw new MemberError('limit', '邀请数量已达上限。')
            invites.splice(stale, 1)
          }
          const invite = readInvite({ ...input, id: randomUUID(), claimUntil: Date.now() + 7 * 86400_000,
            revoked: false, recipient: null, applicants: [], memberId: null })
          if (!unexpired(invite.expiresAt)) throw new MemberError('invalid-expiry', '请选择未来的到期时间。')
          invites.push(invite)
        } else if (['withdraw', 'guest-claim', 'guest-leave'].includes(input.action)) {
          const invite = next.invites?.find(i => i.id === input.id)
          const guest = input.action === 'guest-claim' || input.action === 'guest-leave'
          if (guest && (!invite?.singleUse || !applicant || invite.recipient)) throw new MemberError('unavailable', '邀请不可用。')
          if (input.action === 'guest-leave') {
            const m = next.members.find(m => m.id === invite?.memberId)
            if (!m || accountId(m.account) !== accountId(applicant!)) throw new MemberError('denied', '无法退出此成员身份。')
            if (invite?.revoked) return this.snapshot()
          }
          if (!invite || invite.revoked) throw new MemberError('unavailable', '邀请已关闭。')
          if (input.action === 'withdraw' || input.action === 'guest-leave') {
            invite.revoked = true
            if (invite.memberId) changed.add(invite.memberId)
          } else {
            if (!next.enabled || !unexpired(invite.expiresAt)) throw new MemberError('unavailable', '邀请已失效。')
            const who = applicant!
            const key = accountId(who)
            if (invite.memberId) {
              if (next.members.some(m => m.id === invite.memberId && accountId(m.account) === key)) return this.snapshot()
              throw new MemberError('unavailable', '此邀请已被使用。')
            }
            if (!unexpired(invite.claimUntil)) throw new MemberError('expired', '邀请链接已到期，请联系分享者。')
            let member = next.members.find(m => accountId(m.account) === key)
            if (!member) {
              if (next.members.length >= 1000) throw new MemberError('limit', '成员数量已达上限。')
              member = { id: randomUUID(), account: accountOf(who), name: (who.displayName ?? who.subjectId).slice(0, 80), grant: emptyGrant(), expiresAt: null }
              next.members.push(member)
            }
            invite.memberId = member.id; changed.add(member.id)
          }
        } else if (input.action === 'unshare') {
          const member = next.members.find(row => row.id === input.id)
          if (!member || !(input.scope === 'memberWorkspaces' || input.scope === 'sharedSessions')) throw new MemberError('invalid-scope', '授权范围无效。')
          const scope: 'memberWorkspaces' | 'sharedSessions' = input.scope
          member.grant[scope] = member.grant[scope].filter(id => id !== input.resource)
          changed.add(member.id)
        } else if (input.action === 'put') {
          const account = accountOf(input.account), key = accountId(account)
          const previous = next.members.find(row => accountId(row.account) === key)
          if (!previous && next.members.length >= 1000) throw new MemberError('limit', '成员数量已达上限。')
          let grant: PermissionGrant
          try { grant = parseGrant(input.grant) } catch { throw new MemberError('invalid-grant', '授权范围无效；不能通过设置或凭据修改协作自身的权限。') }
          const member: Member = { id: previous?.id ?? randomUUID(), account, name: text(input.name, 80), ...(previous?.avatar ? { avatar: previous.avatar } : {}), grant, expiresAt: expiry(input.expiresAt) }
          next.members = [...next.members.filter(row => row.id !== member.id), member]
          changed.add(member.id)
        } else if (input.action === 'revoke') {
          if (!next.members.some(row => row.id === input.id)) throw new MemberError('not-found', '成员已移除。')
          const removed = next.members.find(m => m.id === input.id)!
          for (const i of next.invites ?? []) {
            if (i.memberId === removed.id || i.recipient && accountId(i.recipient) === accountId(removed.account)) i.revoked = true
            i.applicants = i.applicants.filter(a => accountId(a) !== accountId(removed.account))
          }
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
        if (!self) await this.changed([...changed])
        return this.snapshot()
      } finally { await lock.close(); await unlink(lockPath) }
    })
    this.tail = result.catch(() => {})
    return result
  }
}
