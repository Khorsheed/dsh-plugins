import { mkdir, open, readFile, rename, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { grantAction, type GrantRecord } from './task-grants.ts'
import { randomUUID } from 'node:crypto'
import { applicationPath, bookmarkLink, membershipPath, guestLink } from './member-link.ts'
import { destinationAddress, invitationAddress } from './client/connections.ts'

function memberAddress(address: string): boolean {
  const url = new URL(address)
  return url.searchParams.has('collaborationHost') || applicationPath.test(url.pathname) || membershipPath.test(url.pathname)
}

export interface Machine extends GrantRecord { id: string; name: string; address: string; paired?: true; hidden?: true; kind?: 'share' | 'member' | 'bookmark' }
export interface RegistryState { version: 1; revision: number; entry: { id: string; name: string }; machines: Machine[] }
export class RegistryError extends Error {
  constructor(readonly code: string, message: string) { super(message) }
}
function savedInvitation(value: string) {
  return membershipPath.test(new URL(value).pathname) ? guestLink(value, true).href : invitationAddress(value)
}
function label(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 80) throw new RegistryError('invalid-name', '名称须为 1 至 80 个字符。')
  return value.trim()
}
function address(value: unknown): string {
  try { if (typeof value === 'string') return destinationAddress(value) } catch { /* Never echo a supplied secret. */ }
  throw new RegistryError('invalid-address', '请使用不含凭据和查询参数的 HTTPS 地址；本机可使用 HTTP。')
}
function parse(text: string): RegistryState {
  const s = JSON.parse(text)
  if (s?.version !== 1 || !Number.isSafeInteger(s.revision) || s.revision < 0 || typeof s.entry?.id !== 'string' || !s.entry.id || !Array.isArray(s.machines) || s.machines.length > 100) throw Error('Invalid registry')
  label(s.entry.name)
  const ids = new Set([s.entry.id]), origins = new Set<string>()
  for (const m of s.machines) {
    if (typeof m?.id !== 'string' || !m.id || ids.has(m.id)) throw Error('Invalid machine identity')
    ids.add(m.id); label(m.name)
    if (m.kind !== undefined && m.kind !== 'share' && m.kind !== 'member' && m.kind !== 'bookmark') throw Error('Invalid destination kind')
    if (m.taskWorkspaceId !== undefined && (m.kind || typeof m.taskWorkspaceId !== 'string' || !m.taskWorkspaceId.trim())) throw Error('Invalid task workspace')
    if (m.nativeMembers !== true) delete m.taskWorkspaceId
    const origin = m.kind === 'bookmark' ? bookmarkLink(m.address).address : m.kind ? savedInvitation(m.address) : new URL(address(m.address)).origin
    if (m.kind && m.kind !== 'bookmark' && memberAddress(origin) !== (m.kind === 'member')) throw Error('Invalid invitation kind')
    const key = m.kind === 'bookmark' ? 'bookmark:' + origin : origin
    if (origins.has(key)) throw Error('Duplicate origin')
    origins.add(key)
  }
  return s
}

/** One entry's metadata. No tokens, model keys or verified-access claims. */
export class MachineRegistry {
  private tail: Promise<unknown> = Promise.resolve()
  constructor(readonly directory: string, private onRemove?: (id: string) => Promise<void>) {}
  private get file(): string { return join(this.directory, 'registry.json') }
  async read(includeHidden = false): Promise<RegistryState> {
    await mkdir(this.directory, { recursive: true, mode: 0o700 })
    try { return this.visible(parse(await readFile(this.file, 'utf8')), includeHidden) }
    catch (e: any) {
      if (e.code !== 'ENOENT') throw new RegistryError('storage-unavailable', '入口配置无法读取，请检查存储；现有文件不会被覆盖。')
    }
    const initial: RegistryState = { version: 1, revision: 0, entry: { id: randomUUID(), name: '此宿主' }, machines: [] }
    // Publish a complete initial file atomically, using the same writer lock.
    await this.exclusive(async () => {
      try { await readFile(this.file); return } catch (e: any) { if (e.code !== 'ENOENT') throw e }
      await this.persist(initial)
    })
    return this.visible(parse(await readFile(this.file, 'utf8')), includeHidden)
  }
  private visible(state: RegistryState, includeHidden = false): RegistryState {
    return includeHidden ? state : { ...state, machines: state.machines.filter(m => !m.hidden) }
  }
  async changePair(id: string, change: (row: Machine) => boolean): Promise<void> {
    const operation = this.tail.then(() => this.exclusive(async () => {
      const state = parse(await readFile(this.file, 'utf8')), machine = state.machines.find(m => m.id === id && !m.kind)
      if (!machine) throw new RegistryError('not-found', '开发机不存在。')
      if (change(machine)) await this.persist(state)
    }))
    this.tail = operation.catch(() => {})
    await operation
  }
  private async exclusive<T>(task: () => Promise<T>): Promise<T> {
    const lockPath = join(this.directory, 'registry.lock')
    let lock
    try { lock = await open(lockPath, 'wx', 0o600) }
    catch { throw new RegistryError('storage-busy', '入口配置正在被另一个进程使用，请稍后重试。') }
    try { return await task() } finally { await lock.close(); await unlink(lockPath) }
  }
  private async persist(state: RegistryState): Promise<void> {
    const temp = this.file + '.' + randomUUID() + '.next'
    try {
      const file = await open(temp, 'wx', 0o600)
      try { await file.writeFile(JSON.stringify(state)); await file.sync() } finally { await file.close() }
      await rename(temp, this.file)
    } finally { await unlink(temp).catch(() => {}) }
  }
  update(input: unknown): Promise<RegistryState> {
    const operation = this.tail.then(async () => {
      await this.read()
      return this.exclusive(async () => {
        const state = parse(await readFile(this.file, 'utf8')), patch = input as any
        if (!patch || patch.revision !== state.revision) throw new RegistryError('conflict', '入口配置已更新，请刷新后重试。')
        if (patch.action === 'rename') {
          const target = patch.id === state.entry.id ? state.entry : state.machines.find(m => m.id === patch.id)
          if (!target) throw new RegistryError('not-found', '开发机已移除。')
          target.name = label(patch.name)
        } else if (patch.action === 'add' || patch.action === 'join') {
          const shared = patch.action === 'join'
          const url = shared ? savedInvitation(patch.address) : address(patch.address)
          const previous = !shared && state.machines.find(m => m.hidden && !m.kind && new URL(m.address).origin === new URL(url).origin)
          if (previous) {
            previous.name = label(patch.name)
            delete previous.hidden
          } else {
            if (state.machines.length >= 100) throw new RegistryError('limit', '开发机数量已达上限。')
            if (state.machines.some(m => shared ? !!m.kind && m.kind !== 'bookmark' && m.address === url : !m.kind && new URL(m.address).origin === new URL(url).origin)) throw new RegistryError('duplicate', '此站点已有开发机入口。')
            state.machines.push({ id: randomUUID(), name: label(patch.name), address: url, ...(shared ? { kind: memberAddress(url) ? 'member' as const : 'share' as const } : {}) })
          }
        } else if (patch.action === 'task-workspace') {
          const machine = state.machines.find(m => m.id === patch.id && !m.kind)
          if (!machine) throw new RegistryError('not-found', '只能为已保存的自有开发机设置任务目录。')
          if (patch.workspaceId === null) grantAction(machine, 'revoke')
          else if (typeof patch.workspaceId === 'string' && patch.workspaceId.trim()) grantAction(machine, 'allow', patch.workspaceId)
          else throw new RegistryError('invalid-workspace', '请选择本机的工作区。')
        } else if (patch.action === 'remove') {
          if (!state.machines.some(m => m.id === patch.id)) throw new RegistryError('not-found', '开发机不存在，且不能移除入口自身。')
          if (state.machines.find(m => m.id === patch.id)?.kind !== 'bookmark') await this.onRemove?.(patch.id)
          const paired = state.machines.find(m => m.id === patch.id && m.paired)
          if (paired) paired.hidden = true
          else state.machines = state.machines.filter(m => m.id !== patch.id)
        } else throw new RegistryError('invalid-action', '不支持的配置操作。')
        state.revision++
        await this.persist(state)
        return this.visible(state)
      })
    })
    this.tail = operation.catch(() => {})
    return operation
  }
}
