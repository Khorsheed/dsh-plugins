import { applicationPath, bookmarkLink, memberLink, oncePath, guestLink, membershipPath } from '../member-link.ts'
export interface Destination { id: string; name: string; address: string; taskWorkspaceId?: string; kind?: 'share' | 'member' | 'bookmark' }
export type ConnectionState = 'saved' | 'pending' | 'checking' | 'ready' | 'authenticated' | 'sign-in-required' | 'unavailable' | 'unsupported'
export interface ConnectionStatus { state: ConnectionState; detail?: string }
/** Adapters own authentication. Credentials never belong to a saved Destination. */
export interface ConnectionAdapter {
  id: string
  description?: string
  destinations?: readonly Destination[]
  accepts(destination: Destination): boolean
  check(destination: Destination, signal: AbortSignal): Promise<ConnectionStatus>
  open(destination: Destination): void
  /** Optional entry-owned name storage; never changes the target's identity. */
  rename?(destination: Destination, name: string): Promise<void>
}
export interface ConnectionSnapshot {
  destinations: readonly Destination[]
  statuses: Readonly<Record<string, ConnectionStatus>>
  descriptions: readonly string[]
  currentId?: string
  entryId?: string
}
export interface ManagedConnections {
  entryId: string
  currentId?: string
  open?(id: string, settings?: boolean): void
  taskWorkspaces?: readonly { id: string; name: string }[]
  setTaskWorkspace?(id: string, workspaceId: string | null): Promise<void>
  admission?(id: string, signal: AbortSignal): Promise<boolean | null>
  destinations: readonly Destination[]
  add(name: string, address: string): Promise<void>
  join?(name: string, invitation: string): Promise<void>
  rename(id: string, name: string): Promise<void>
  remove(id: string): Promise<void>
  access?(id: string, method: 'check' | 'authorize' | 'disconnect', loginUrl?: string, signal?: AbortSignal): Promise<ConnectionStatus>
}
export const MACHINE_SETTINGS_HASH = '#collaboration-machine-settings'
export const STORAGE_KEY = 'dsh.collaboration.connections.v1'

/** Save only credential-free browser destinations, never owner-token links. */
export function destinationAddress(value: string): string {
  const url = new URL(value.trim())
  const loopback = url.hostname === 'localhost' || url.hostname.endsWith('.localhost') || url.hostname === '127.0.0.1' || url.hostname === '[::1]'
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) throw Error('请使用 HTTPS 地址；本机测试可使用 HTTP。')
  if (url.username || url.password || url.search) throw Error('请先在目标页面登录，再保存不含令牌或查询参数的地址。')
  if (url.hash && !/^#session=[a-zA-Z0-9_-]+$/.test(url.hash)) throw Error('此地址含有不支持的片段，请使用开发机入口或会话地址。')
  return url.href
}

/** Invitation metadata is not an owner login or an account credential. */
export function invitationAddress(value: string): string {
  const url = new URL(value.trim())
  if (oncePath.test(url.pathname)) return guestLink(value).href
  if (membershipPath.test(url.pathname)) throw Error('请使用管理员生成的一次性邀请。')
  if (applicationPath.test(url.pathname)) return bookmarkLink(value).address
  if (url.searchParams.has('collaborationHost')) return memberLink(value).href
  destinationAddress(url.origin + '/')
  if (url.username || url.password || url.pathname !== '/' || url.hash || [...url.searchParams].length !== 1
    || !/^[a-zA-Z0-9_-]{1,256}$/.test(url.searchParams.get('shareId') ?? '')) throw Error('请使用原生会话邀请链接，不能使用宿主管理员登录链接。')
  return url.href
}

export class Connections {
  private saved: Destination[] = []
  private managed: ManagedConnections | undefined
  private adapters = new Map<string, ConnectionAdapter>()
  private statuses: Record<string, ConnectionStatus> = {}
  private checks = new Map<string, AbortController>()
  private listeners = new Set<() => void>()
  private snapshot: ConnectionSnapshot = { destinations: [], statuses: {}, descriptions: [] }
  constructor(private storage: Pick<Storage, 'getItem' | 'setItem'>) {
    try {
      const data: unknown = JSON.parse(storage.getItem(STORAGE_KEY) ?? '[]')
      if (Array.isArray(data)) this.saved = data.slice(0, 100).flatMap((entry: any) => {
        try {
          if (typeof entry.name !== 'string' || !entry.name.trim()) return []
          const address = destinationAddress(entry.address)
          return [{ id: address, name: entry.name.trim().slice(0, 80), address }]
        } catch { return [] }
      }).filter((entry, index, all) => all.findIndex(other => other.id === entry.id) === index)
    } catch { /* Broken storage does not break the native sidebar. */ }
    this.publish()
  }
  readonly getSnapshot = (): ConnectionSnapshot => this.snapshot
  currentName(): string {
    const { currentId, destinations } = this.snapshot
    const current = destinations.find(d => d.id === currentId)
    return current?.name && current.name !== '此宿主' ? current.name : new URL(current?.address ?? location.href).host
  }
  readonly subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  private publish(): void {
    const all = this.managed?.destinations ?? [...this.saved, ...[...this.adapters.values()].flatMap(adapter => adapter.destinations ?? [])]
    this.snapshot = { destinations: all.filter((d, i) => all.findIndex(other => other.id === d.id) === i), statuses: { ...this.statuses }, ...(this.managed ? { entryId: this.managed.entryId } : {}), descriptions: [...this.adapters.values()].flatMap(a => a.description ? [a.description] : []), ...(this.managed?.currentId ? { currentId: this.managed.currentId } : {}) }
    for (const listener of this.listeners) listener()
  }
  setManaged(value: ManagedConnections): void {
    this.managed = value
    for (const id of Object.keys(this.statuses)) if (!value.destinations.some(d => d.id === id)) {
      this.checks.get(id)?.abort(); this.checks.delete(id); delete this.statuses[id]
    }
    this.publish()
  }
  canAuthorize(id: string): boolean { return !!this.managed?.access && id !== this.managed.entryId && !this.destination(id).kind }
  async authorize(id: string, loginUrl: string): Promise<void> { await this.changeAccess(id, 'authorize', loginUrl) }
  async disconnect(id: string): Promise<void> { await this.changeAccess(id, 'disconnect') }
  private async changeAccess(id: string, method: 'authorize' | 'disconnect', loginUrl?: string): Promise<void> {
    if (!this.canAuthorize(id)) throw Error('此入口暂不支持授权连接。')
    this.checks.get(id)?.abort(); this.checks.delete(id)
    const managed = this.managed!
    const status = await managed.access!(id, method, loginUrl)
    if (!this.snapshot.destinations.some(d => d.id === id)) return
    this.statuses[id] = status; this.publish()
    if (method === 'authorize' && status.state !== 'authenticated') throw Error(status.detail ?? '目标尚未授权。')
  }
  canRemove(id: string): boolean { return this.managed ? id !== this.managed.entryId : this.isSaved(id) }
  private save(next: Destination[]): void {
    // Commit storage first: a quota/permission error must not pretend to save.
    this.storage.setItem(STORAGE_KEY, JSON.stringify(next))
    this.saved = next
    this.publish()
  }
  add(name: string, value: string): void | Promise<void> {
    if (!name.trim()) throw Error('请填写开发机名称。')
    const address = destinationAddress(value)
    if (this.snapshot.destinations.some(d => !d.kind && new URL(d.address).origin === new URL(address).origin)) throw Error('此站点已有开发机入口，请在目标开发机里切换工作区。')
    if (this.managed) return this.managed.add(name, address)
    if (this.saved.length >= 100) throw Error('连接数量已达上限，请先移除不再使用的连接。')
    this.save([...this.saved, { id: address, name: name.trim().slice(0, 80), address }])
  }
  get taskWorkspaces() { return this.managed?.taskWorkspaces }
  async setTaskWorkspace(id: string, workspaceId: string | null) {
    if (!this.managed?.setTaskWorkspace || this.destination(id).kind || id === this.managed.entryId) throw Error('此开发机不支持任务接入设置。')
    await this.managed.setTaskWorkspace(id, workspaceId)
  }
  canJoin(): boolean { return !!this.managed?.join }
  async join(name: string, invitation: string): Promise<void> {
    if (!this.managed?.join) throw Error('请返回自己的实例接受邀请。')
    const address = invitationAddress(invitation)
    const url = new URL(address)
    if (oncePath.test(url.pathname) && !name.trim()) throw Error('请填写你在会话中显示的名字。')
    if (applicationPath.test(url.pathname)) throw Error('请联系分享方生成一次性邀请链接。')
    await this.managed.join(name.trim() || url.host, address)
  }
  async rename(id: string, name: string): Promise<void> {
    if (this.managed) return this.managed.rename(id, name)
    if (!name.trim()) throw Error('请填写开发机名称。')
    const label = name.trim().slice(0, 80)
    if (this.isSaved(id)) { this.save(this.saved.map(d => d.id === id ? { ...d, name: label } : d)); return }
    const destination = this.destination(id)
    const adapter = [...this.adapters.values()].find(a => a.accepts(destination) && a.rename)
    if (!adapter?.rename) throw Error('此连接暂不支持重命名。')
    await adapter.rename(destination, label)
    if (this.adapters.get(adapter.id) !== adapter) return
    if (adapter.destinations) adapter.destinations = adapter.destinations.map(d => d.id === id ? { ...d, name: label } : d)
    this.publish()
  }
  isSaved(id: string): boolean { return this.saved.some(d => d.id === id) }
  canRename(id: string): boolean { return !!this.managed || this.isSaved(id) || [...this.adapters.values()].some(a => !!a.rename && a.accepts(this.destination(id))) }
  remove(id: string): void | Promise<void> {
    if (this.managed) return this.managed.remove(id)
    this.save(this.saved.filter(d => d.id !== id))
    this.checks.get(id)?.abort(); this.checks.delete(id); delete this.statuses[id]; this.publish()
  }
  registerAdapter(adapter: ConnectionAdapter): () => void {
    if (this.adapters.has(adapter.id)) throw Error('Connection adapter already registered')
    for (const d of adapter.destinations ?? []) destinationAddress(d.address)
    this.adapters.set(adapter.id, { ...adapter }); this.publish()
    return () => {
      this.adapters.delete(adapter.id)
      for (const [id, controller] of this.checks) { controller.abort(); this.checks.delete(id) }
      this.statuses = {}; this.publish()
    }
  }
  private destination(id: string): Destination {
    const destination = this.snapshot.destinations.find(d => d.id === id)
    if (!destination) throw Error('连接已移除。')
    return destination
  }
  async check(id: string): Promise<void> {
    const destination = this.destination(id), adapter = [...this.adapters.values()].find(a => a.accepts(destination))
    this.checks.get(id)?.abort()
    const controller = new AbortController(); this.checks.set(id, controller)
    this.statuses[id] = { state: 'checking' }; this.publish()
    let status: ConnectionStatus
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)])
      status = this.managed?.access ? (id === this.managed.entryId ? { state: 'ready', detail: '当前入口已通过原生登录认证。' } : await this.managed.access(id, 'check', undefined, signal))
        : adapter ? await adapter.check(destination, signal) : { state: 'unsupported', detail: '此入口暂不支持连接检测，请打开开发机，在目标页面完成登录。' }
    } catch { status = { state: 'unavailable', detail: '暂时无法连接，请检查网络后重试。' } }
    if (controller.signal.aborted || this.checks.get(id) !== controller) return
    this.checks.delete(id); this.statuses[id] = status; this.publish()
  }
  readAdmission(id: string, signal: AbortSignal): Promise<boolean | null> {
    return this.managed?.admission?.(id, signal) ?? Promise.resolve(null)
  }
  open(id: string, navigate: (address: string) => void, settings = false): void {
    const destination = this.destination(id)
    if (this.managed?.open) {
      if (settings) this.managed.open(id, true)
      else this.managed.open(id)
      return
    }
    const adapter = [...this.adapters.values()].find(a => a.accepts(destination))
    if (adapter) adapter.open(destination)
    else if (settings) { const url = new URL(destination.address); url.hash = MACHINE_SETTINGS_HASH; navigate(url.href) }
    else navigate(destination.address)
  }
  dispose(): void { for (const c of this.checks.values()) c.abort(); this.checks.clear(); this.adapters.clear(); this.listeners.clear() }
}
