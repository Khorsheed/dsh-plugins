import { createHash, randomUUID } from 'node:crypto'
import { link, mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

interface TaskAddress {
  id: string
  sessionId: string
  sessionTitle: string
  sender: string
  text: string
  workspaceId: string
  sentAt: number
}
export interface RoomHelpTask extends TaskAddress {
  operation: 'help'
  helpId: string
  op: 'request' | 'message'
  recipient?: string
}
interface MemberTask extends TaskAddress {
  roomOnly: true
  memberId: string
  recipient: string
  provider: string
  cwd?: string
  model?: string
  effort?: string
  role?: string
  preset?: string
  instructions?: string
  operation: 'invite'
}
export type MachineTask = MemberTask | RoomHelpTask
export interface MachineReceipt {
  receivedAt: number
  finishedAt?: number
  sessionId?: string
  recipient?: string
  reply?: string
  error?: string
}
export interface TaskRecord {
  task: MachineTask
  receipt?: MachineReceipt
}
export interface MachineOffer {
  roomHelp?: true
  cwd?: string
  workspaceId: string
  workspace: string
  /** Legacy peers use this list to enable invites. Catalog-only hosts send an empty list. */
  providers: string[]
  catalog?: {
    providers: { provider: string; displayName: string; authenticated: boolean; harness?: string; directory?: unknown }[]
    presets?: { id: string; isDefault: boolean; name?: string; description?: string; broken?: string }[]
  }
}
export interface Exchange {
  grants?: import('./task-grants.ts').GrantWire
  offer: MachineOffer | null
  tasks: MachineTask[]
  receipts: { id: string; receipt: MachineReceipt }[]
  confirmed: string[]
}

function field(value: unknown, max: number, blank = false): value is string {
  return typeof value === 'string' && (blank || !!value.trim()) && value.length <= max
}
export function validTask(t: MachineTask): boolean {
  if (!t || !field(t.id, 200) || !field(t.sessionId, 256) || !field(t.sessionTitle, 400, true) ||
      !field(t.sender, 100) || !field(t.workspaceId, 256) || !Number.isSafeInteger(t.sentAt) ||
      !field(t.text, 64000, t.operation === 'invite')) return false
  if (t.operation === 'help') {
    return field(t.helpId, 200) && ['request', 'message'].includes(t.op) &&
      (t.recipient === undefined || field(t.recipient, 100))
  }
  return (
    t.operation === 'invite' && t.roomOnly === true &&
    field(t.memberId, 180) &&
    field(t.recipient, 100) &&
    field(t.provider, 160) &&
    (t.cwd === undefined || field(t.cwd, 4096)) &&
    (t.model === undefined || field(t.model, 1024)) &&
    (t.effort === undefined || field(t.effort, 256)) &&
    (t.role === undefined || field(t.role, 256)) &&
    (t.preset === undefined || field(t.preset, 256)) &&
    (t.instructions === undefined || field(t.instructions, 16000))
  )
}
function validReceipt(r: MachineReceipt): boolean {
  return (
    !!r &&
    Number.isSafeInteger(r.receivedAt) &&
    (r.finishedAt === undefined
      ? r.reply === undefined && r.error === undefined
      : Number.isSafeInteger(r.finishedAt) &&
        ((r.error === undefined && field(r.reply, 128000, true)) || (r.reply === undefined && field(r.error, 1000)))) &&
    (r.recipient === undefined || field(r.recipient, 100)) &&
    (r.sessionId === undefined || field(r.sessionId, 256))
  )
}
const hash = (s: string) => createHash('sha256').update(s).digest('hex')
async function read<T>(path: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T
  } catch (e: any) {
    if (e.code !== 'ENOENT') throw e
  }
}
async function persist(path: string, obj: unknown, create = false) {
  const temp = path + '.' + randomUUID()
  await writeFile(temp, JSON.stringify(obj), { flag: 'wx', mode: 0o600, flush: true })
  try {
    if (create) await link(temp, path)
    else await rename(temp, path)
  } finally {
    await unlink(temp).catch((e: any) => {
      if (e.code !== 'ENOENT') throw e
    })
  }
}
interface Entry extends TaskRecord {
  confirmed?: true
}

/** Each host owns an outbox and inbox per authenticated peer. Retries reuse the immutable request. */
export class TaskMailbox {
  private workers = new Map<string, Promise<void>>()
  // Only unacknowledged entries stay resident. Completed task history lives on disk.
  private pending = new Map<string, Map<string, Entry>>()
  private track(peer: string, dir: 'in' | 'out', entry: Entry) {
    const index = this.pending.get(this.dir(peer, dir))
    if (!index) return
    if (dir === 'in' ? !entry.confirmed : entry.receipt?.finishedAt === undefined) index.set(entry.task.id, entry)
    else index.delete(entry.task.id)
  }
  private async pendingEntries(peer: string, dir: 'in' | 'out') {
    const key = this.dir(peer, dir)
    let index = this.pending.get(key)
    if (!index) {
      const entries = await this.list(peer, dir)
      index = new Map()
      this.pending.set(key, index)
      for (const entry of entries.reverse()) this.track(peer, dir, entry)
    }
    return index.values()
  }
  private async save(peer: string, dir: 'in' | 'out', entry: Entry) {
    await persist(this.path(peer, dir, entry.task.id), entry)
    this.track(peer, dir, entry)
  }
  private tail: Promise<unknown> = Promise.resolve()
  constructor(private root: string) {}
  private change<T>(fn: () => Promise<T>): Promise<T> {
    const write = this.tail.then(fn)
    this.tail = write.catch(() => {})
    return write
  }
  private dir(peer: string, dir: 'in' | 'out') {
    return join(this.root, hash(peer), dir)
  }
  private path(peer: string, dir: 'in' | 'out', id: string) {
    return join(this.dir(peer, dir), hash(id) + '.json')
  }
  private async insert(peer: string, dir: 'in' | 'out', entry: Entry): Promise<boolean> {
    await mkdir(this.dir(peer, dir), { recursive: true, mode: 0o700 })
    const path = this.path(peer, dir, entry.task.id)
    try {
      await persist(path, entry, true)
      this.track(peer, dir, entry)
      return true
    } catch (e: any) {
      if (e.code !== 'EEXIST') throw e
      const prior = await read<Entry>(path)
      if (
        !prior ||
        Object.keys(prior.task).length !== Object.keys(entry.task).length ||
        !Object.keys(prior.task).every((k) => prior.task[k as keyof MachineTask] === entry.task[k as keyof MachineTask])
      )
        throw Error('请求 ID 已用于其他内容。')
      return false
    }
  }
  async enqueue(peer: string, task: MachineTask) {
    if (!validTask(task)) throw Error('无效的跨宿主请求。')
    return this.change(() => this.insert(peer, 'out', { task }))
  }
  async list(peer: string, dir: 'in' | 'out'): Promise<Entry[]> {
    const folder = this.dir(peer, dir)
    let files: string[]
    try {
      files = await readdir(folder)
    } catch (e: any) {
      if (e.code === 'ENOENT') return []
      throw e
    }
    const entries: Entry[] = []
    for (const file of files.filter((f) => f.endsWith('.json'))) {
      const entry = await read<Entry>(join(folder, file))
      if (entry) entries.push(entry)
    }
    return entries.sort((a, b) => b.task.sentAt - a.task.sentAt || a.task.id.localeCompare(b.task.id))
  }
  outgoing(peer: string, id: string) {
    return read<Entry>(this.path(peer, 'out', id))
  }
  async hasPending(peer: string): Promise<boolean> {
    return this.change(async () => !(await this.pendingEntries(peer, 'out')).next().done ||
      !(await this.pendingEntries(peer, 'in')).next().done)
  }
  async send(peer: string, offer: MachineOffer | null): Promise<Exchange> {
    return this.change(async () => {
      const batch: Exchange = { offer, tasks: [], receipts: [], confirmed: [] }
      // Leave room for envelope metadata. Bound bytes as well as row counts for multi-byte text.
      for (const dir of ['in', 'out'] as const) {
        let bytes = 0,
          count = 0
        for (const entry of await this.pendingEntries(peer, dir)) {
          // An admitted task still needs a final receipt, but must not be sent again.
          if (dir === 'out' && entry.receipt) continue
          const size = Buffer.byteLength(JSON.stringify(dir === 'in' ? entry.receipt : entry.task))
          if (count === 8 || bytes + size > 950000) break
          if (dir === 'in') batch.receipts.push({ id: entry.task.id, receipt: entry.receipt! })
          else batch.tasks.push(entry.task)
          bytes += size
          count++
        }
      }
      return batch
    })
  }
  async accept(
    peer: string,
    batch: Exchange,
    execute: (task: MachineTask) => Promise<{ sessionId: string; reply: string; recipient?: string }>,
  ): Promise<string[]> {
    if (
      !batch ||
      !Array.isArray(batch.tasks) ||
      batch.tasks.length > 8 ||
      !batch.tasks.every(validTask) ||
      !Array.isArray(batch.receipts) ||
      batch.receipts.length > 8 ||
      !batch.receipts.every((r) => r && field(r.id, 200) && validReceipt(r.receipt)) ||
      !Array.isArray(batch.confirmed) ||
      batch.confirmed.length > 8 ||
      !batch.confirmed.every((id) => field(id, 200))
    )
      throw Error('无效的任务交换。')
    return this.change(async () => {
      const confirmed: string[] = []
      for (const { id, receipt } of batch.receipts) {
        const path = this.path(peer, 'out', id),
          old = await read<Entry>(path)
        if (!old) continue
        if (old.receipt?.finishedAt === undefined && (!old.receipt || receipt.finishedAt !== undefined))
          await this.save(peer, 'out', { ...old, receipt })
        if (receipt.finishedAt !== undefined) confirmed.push(id)
      }
      for (const id of batch.confirmed) {
        const path = this.path(peer, 'in', id),
          old = await read<Entry>(path)
        if (old?.receipt?.finishedAt !== undefined && !old.confirmed)
          await this.save(peer, 'in', { ...old, confirmed: true })
      }
      for (const task of batch.tasks) {
        const receivedAt = Date.now(),
          entry = { task, receipt: { receivedAt } }
        if (!(await this.insert(peer, 'in', entry))) continue
        const run = (this.workers.get(peer)?.catch(() => {}) ?? Promise.resolve()).then(async () => {
          let receipt: MachineReceipt
          try {
            const result = await execute(task)
            receipt = { receivedAt, ...result, finishedAt: Date.now() }
            if (!field(result.sessionId, 256) || !validReceipt(receipt)) throw Error('回复超出传输范围。')
          } catch (e) {
            receipt = {
              receivedAt,
              finishedAt: Date.now(),
              error: (e instanceof Error ? e.message : '执行失败').slice(0, 1000) || '执行失败',
            }
          }
          await this.change(() => this.save(peer, 'in', { task, receipt }))
        })
        // The Room schedules its own help turns. A paused Room must not block
        // invitations or help for another Room on the same peer.
        if (task.operation !== 'help') this.workers.set(peer, run)
        // Keep later tasks moving after an I/O failure. The durable admission remains for recovery.
        void run.then(
          () => this.release(peer, run),
          () => this.release(peer, run),
        )
      }
      return confirmed
    })
  }
  private release(peer: string, run: Promise<void>) {
    if (this.workers.get(peer) === run) this.workers.delete(peer)
  }
  /** A process died after admission. Preserve the evidence without repeating the action. */
  async recover(peer: string) {
    return this.change(async () => {
      for (const entry of await this.list(peer, 'in')) {
        if (entry.receipt && entry.receipt.finishedAt === undefined)
          await this.save(peer, 'in', {
            ...entry,
            receipt: { ...entry.receipt, finishedAt: Date.now(), error: '宿主在执行期间重启，请核对执行会话。' },
          })
      }
    })
  }
}
