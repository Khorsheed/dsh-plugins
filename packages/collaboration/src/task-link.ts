import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, realpath, rename, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { taskLinkKey } from './access/guest.ts'
import { TaskMailbox, type Exchange, type MachineTask, type MachineOffer } from './task-mailbox.ts'
import { grantAction, grantWire, outgoingStatus, receiveGrant, validWire, type GrantRecord } from './task-grants.ts'
import type { Machine, MachineRegistry } from './registry.ts'
import type { TargetAccess } from './target-access.ts'

const peerPath = '/collaboration/task-exchange'
const pairPath = '/api/collaboration.task-pair'
const maxBody = 2_000_000
const peerId = (key: string) => createHash('sha256').update(key).digest('hex')
interface Peer extends GrantRecord {
  alias?: string
  hidden?: boolean
  id: string
  name: string
  workspaceId?: string
  nativeMembers?: true
}
interface Presence {
  name: string
  offer: MachineOffer | null
  time: number
}
const isKey = (value: unknown): value is string => typeof value === 'string' && /^[\w-]{43}$/.test(value)
// Catalogs cross the host boundary. Validate the fields rendered as labels or options.
function validDirectory(value: unknown): boolean {
  if (value === undefined) return true
  if (!value || typeof value !== 'object' || !('entries' in value) || !Array.isArray(value.entries)) return false
  return value.entries.every(entry => entry && typeof entry.value === 'string' && typeof entry.label === 'string'
    && (entry.resolvedModel === undefined || typeof entry.resolvedModel === 'string')
    && (entry.reasoning === undefined || (Array.isArray(entry.reasoning?.options)
      && (entry.reasoning.default === undefined || typeof entry.reasoning.default === 'string')
      && entry.reasoning.options.every((option: { value?: unknown; label?: unknown } | null) =>
        typeof option?.value === 'string' && typeof option.label === 'string'))))
}
const validOffer = (offer: MachineOffer | null) =>
  offer === null ||
  (!!offer &&
    typeof offer.workspaceId === 'string' &&
    offer.workspaceId.length <= 256 &&
    (offer.cwd === undefined || (typeof offer.cwd === 'string' && offer.cwd.length <= 4096)) &&
    typeof offer.workspace === 'string' &&
    offer.workspace.length <= 1024 &&
    Array.isArray(offer.providers) &&
    offer.providers.length <= 100 &&
    offer.providers.every((p) => typeof p === 'string' && p.length <= 160) &&
    (offer.catalog === undefined || (
      Array.isArray(offer.catalog?.providers) && offer.catalog.providers.length <= 100 &&
      offer.catalog.providers.every(p => typeof p?.provider === 'string' && typeof p.displayName === 'string' && typeof p.authenticated === 'boolean'
        && (p.harness === undefined || typeof p.harness === 'string') && validDirectory(p.directory)) &&
      (offer.catalog.presets === undefined || (Array.isArray(offer.catalog.presets) && offer.catalog.presets.length <= 1000 &&
        offer.catalog.presets.every(p => typeof p?.id === 'string' && typeof p.isDefault === 'boolean' &&
          [p.name, p.description, p.broken].every(value => value === undefined || typeof value === 'string'))))
    )))

/** A saved owner connection enrolls a scoped peer. Subsequent exchanges use only the pair credential. */
export function installTaskLink(
  scope: any,
  root: string,
  registry: MachineRegistry,
  access: () => TargetAccess | undefined,
) {
  if (!scope.webServer?.register || !scope.connection?.fetch?.register) return
  const mailbox = new TaskMailbox(join(root, 'task-history'))
  const controller = new AbortController()
  const peers = join(root, 'task-peers')
  const startedAt = Date.now()
  const presenceWindow = 60_000
  const presence = new Map<string, Presence>(),
    recovered = new Map<string, Promise<void>>()
  function recover(id: string) {
    const current = recovered.get(id)
    if (current) return current
    const p = mailbox.recover(id).catch((e) => {
      recovered.delete(id)
      throw e
    })
    recovered.set(id, p)
    return p
  }
  async function readPeer(id: string): Promise<Peer | undefined> {
    if (!/^[a-f0-9]{64}$/.test(id)) return
    try {
      const peer: Peer = JSON.parse(await readFile(join(peers, id), 'utf8'))
      if (peer.nativeMembers === true && peer.workspaceId) peer.taskWorkspaceId = peer.workspaceId
      delete peer.workspaceId
      if (peer.nativeMembers !== true) delete peer.taskWorkspaceId
      return peer
    } catch (e: any) {
      if (e.code !== 'ENOENT') throw e
    }
  }
  async function savePeer(peer: Peer) {
    await mkdir(peers, { recursive: true, mode: 0o700 })
    const file = join(peers, peer.id),
      temp = file + '.' + randomUUID()
    await writeFile(temp, JSON.stringify(peer), { mode: 0o600, flag: 'wx', flush: true })
    await rename(temp, file)
  }
  async function reversePeers(): Promise<Peer[]> {
    let files: string[]
    try {
      files = await readdir(peers)
    } catch (e: any) {
      if (e.code === 'ENOENT') return []
      throw e
    }
    return (await Promise.all(files.map(readPeer))).filter((p): p is Peer => !!p)
  }
  const savedMachine = async (id: string) => (await registry.read(true)).machines.find(m => !m.kind && m.id === id)
  const record = async (id: string) => await readPeer(id) ?? await savedMachine(id)
  function workspaceOf(row?: GrantRecord) {
    return row?.taskWorkspaceId ? scope.get('workspaceRegistry')?.get(row.taskWorkspaceId) : undefined
  }
  async function change(id: string, update: (row: Peer | Machine) => boolean) {
    return configChange(async () => {
      const reverse = await readPeer(id)
      if (!reverse) return registry.changePair(id, update)
      if (update(reverse)) await savePeer(reverse)
    })
  }
  async function batchFor(id: string) {
    const row = await record(id)
    const batch = await mailbox.send(id, await offer(id))
    const ws = workspaceOf(row)
    if (row) batch.grants = grantWire(row, ws?.name ?? ws?.title ?? ws?.path)
    return batch
  }
  let cachedCatalog: { until: number; value: Promise<MachineOffer['catalog']> } | undefined
  async function offer(id: string): Promise<MachineOffer | null> {
    const ws = workspaceOf(await record(id))
    const room = scope.get('room')
    if (!ws?.path || !room?.listProviders) return null
    if (!cachedCatalog || cachedCatalog.until <= Date.now()) {
      const load = async () => {
        const { providers, presets }: NonNullable<MachineOffer['catalog']> = await room.listProviders({})
        const gateway = scope.get('localAgentGateway')
        const rows = await Promise.all(providers.map(async row => {
          if (!row.authenticated || !row.harness || !gateway?.inviteDirectory) return row
          try {
            const directory = await gateway.inviteDirectory(row.harness)
            return directory ? { ...row, directory } : row
          } catch {
            return row
          }
        }))
        return { providers: rows, ...(presets ? { presets } : {}) }
      }
      cachedCatalog = { until: Date.now() + 30_000, value: load() }
    }
    const catalog = await cachedCatalog.value
    return { ...(room.receiveMachineHelp && scope.get('sessionController') ? { roomHelp: true as const } : {}), ...(room.receiveMachineMember && scope.get('sessionController') ? { nativeMembers: true as const } : {}), workspaceId: ws.id, cwd: ws.path, workspace: ws.name ?? ws.title ?? ws.path, providers: [], ...(catalog ? { catalog } : {}) }
  }
  async function accept(id: string, name: string, body: Exchange) {
    if (!validOffer(body?.offer)) throw Error('无效的开发机能力。')
    await recover(id)
    let row = await record(id)
    const wire = body.grants
    if (wire !== undefined) {
      if (!validWire(wire)) throw Error('无效的授权状态。')
      if (!row?.grants?.remote || wire.revision > row.grants.remote.revision) {
        await change(id, current => receiveGrant(current, wire))
        row = await record(id)
      }
    }
    const remote = row?.grants?.remote
    const usable = !remote || outgoingStatus(row?.grants) === 'granted' && body.grants?.revision === remote.revision
    presence.set(id, { name: (row as Peer | undefined)?.alias || row?.name || name, offer: usable ? body.offer : null, time: Date.now() })
    const confirmed = await mailbox.accept(id, body, async task => {
      const ws = workspaceOf(await record(id)), room = scope.get('room')
      if (!ws || ws.id !== task.workspaceId || !room?.receiveMachineMember) throw Error('本机未向此开发机开放该工作区。')
      let cwd: string | undefined
      if (task.operation !== 'help') {
        const local = await offer(id)
        if (!local?.catalog?.providers.some(p => p.provider === task.provider && p.authenticated)) throw Error('执行 Provider 不可用。')
        const rootPath = await realpath(ws.path)
        cwd = await realpath(resolve(rootPath, task.cwd || '.'))
        const fromRoot = relative(rootPath, cwd)
        if (fromRoot === '..' || fromRoot.startsWith('..' + sep) || isAbsolute(fromRoot)) throw Error('工作目录应位于所选工作区内。')
      }
      const roomId = createHash('sha256').update(JSON.stringify(['paired-room', id, task.sessionId])).digest('hex')
      const controller = scope.get('sessionController')
      if (!controller) throw Error('会话服务不可用。')
      await configChange(async () => {
        const workspaces = scope.get('workspaceRegistry')
        if (workspaces.archivedSessionIds?.includes(roomId)) throw Error('执行会话已归档。')
        if (ws.sessionIds.includes(roomId)) {
          const resolved = await controller.resolveAgent(roomId)
          if (!resolved.agent) throw Error('本地会话不可用。')
        } else {
          if (workspaces.list().some((item: { sessionIds: string[] }) => item.sessionIds.includes(roomId))) {
            throw Error('此会话已绑定其他工作区。')
          }
          if (task.operation !== 'invite') throw Error('请先邀请执行成员。')
          const created = await controller.create({ sessionId: roomId, workspaceId: ws.id })
          if (created.sessionId !== roomId) throw Error('原会话已迁移。')
        }
      })
      if (task.operation === 'help') return room.receiveMachineHelp(roomId, task)
      return room.receiveMachineMember(roomId, { ...task, cwd })
    })
    // Project a finished help receipt before acknowledging it. A lost exchange replays it.
    for (const key of confirmed) {
      const entry = await mailbox.outgoing(id, key)
      if (entry?.task.operation === 'help' && entry.receipt) {
        await scope.get('room').receiveHelpReceipt(id, entry.task, entry.receipt)
      }
    }
    return confirmed
  }
  const sources = () => [...presence].flatMap(([id, { name, offer, time }]) =>
    offer?.catalog && Date.now() - time < presenceWindow
      ? [{ id, name, workspaceId: offer.workspaceId, workspace: offer.workspace, cwd: offer.cwd, providers: offer.catalog.providers, presets: offer.catalog.presets, canInvite: offer.roomHelp === true }]
      : [],
  )
  const service = {
    sources,
    async sendHelp(id: string, task: Extract<MachineTask, { operation: 'help' }>) {
      if (!sources().some(s => s.id === id && s.workspaceId === task.workspaceId && s.canInvite)) throw Error('开发机当前不可用。')
      await mailbox.enqueue(id, task)
    },
    async request(id: string, task: Exclude<MachineTask, { operation: 'help' }>) {
      const prior = await mailbox.outgoing(id, task.id)
      if (
        !prior &&
        !sources().some((s) => s.id === id && s.workspaceId === task.workspaceId && s.canInvite && s.providers.some(row => row.provider === task.provider && row.authenticated))
      )
        throw Error('开发机离线或已停止接收此类任务。')
      await mailbox.enqueue(id, prior ? { ...task, sentAt: prior.task.sentAt } : task)
      while (!controller.signal.aborted) {
        const receipt = (await mailbox.outgoing(id, task.id))?.receipt
        if (receipt?.finishedAt !== undefined) {
          if (receipt.error) throw Error(receipt.error)
          return { sessionId: receipt.sessionId, reply: receipt.reply ?? '' }
        }
        await new Promise((r) => setTimeout(r, 400))
      }
      throw Error('开发机连接服务已停止。')
    },
  }
  scope.provide('collaborationMachineTasks', service)
  let changes = Promise.resolve()
  function configChange<T>(fn: () => Promise<T>) {
    const result = changes.then(fn)
    changes = result.then(
      () => {},
      () => {},
    )
    return result
  }
  scope.connection.fetch.register({
    path: pairPath,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async (req: Request) => {
      if (req.headers.get('content-type') !== 'application/json' || req.headers.get('origin'))
        return new Response(null, { status: 403 })
      try {
        const { key, name } = await req.json()
        if (!isKey(key) || typeof name !== 'string' || !name.trim() || name.length > 80)
          return new Response(null, { status: 400 })
        const id = peerId(key)
        await configChange(async () => {
          const current = await readPeer(id)
          if (!current || current.name !== name) await savePeer({ ...current, id, name })
        })
        return Response.json({ ok: true })
      } catch {
        return new Response(null, { status: 400 })
      }
    },
  })
  scope.effect(() =>
    scope.webServer.register({
      kind: 'prefix',
      path: peerPath,
      handler: async (req: any, res: any) => {
        res.setHeader('cache-control', 'no-store')
        if (
          req.method !== 'POST' ||
          req.url !== peerPath ||
          req.headers.origin ||
          req.headers['content-type'] !== 'application/json'
        ) {
          res.writeHead(403).end()
          return
        }
        const key = /^DSH-Task ([\w-]{43})$/.exec(req.headers.authorization ?? '')?.[1]
        const peer = key && (await readPeer(peerId(key)))
        if (!peer) {
          res.writeHead(401).end()
          return
        }
        try {
          let size = 0
          const parts: Buffer[] = []
          for await (const part of req) {
            size += part.length
            if (size > maxBody) {
              res.writeHead(413).end()
              return
            }
            parts.push(part)
          }
          const batch = JSON.parse(Buffer.concat(parts).toString('utf8'))
          const confirmed = await accept(peer.id, peer.name, batch)
          const response = await batchFor(peer.id)
          response.confirmed = confirmed
          res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(response))
        } catch {
          res.writeHead(400).end()
        }
      },
    }),
  )
  const confirmations = new Map<string, string[]>()
  async function sync(machine: Machine, entryName: string) {
    const id = machine.id,
      origin = new URL(machine.address).origin,
      key = await taskLinkKey(root, id, origin)
    await recover(id)
    const batch = await batchFor(id)
    batch.confirmed = confirmations.get(id) ?? []
    const post = (path: string, headers: Record<string, string>, body: unknown) =>
      fetch(origin + path, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]),
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    let response = await post(peerPath, { authorization: 'DSH-Task ' + key }, batch)
    if (response.status === 401) {
      await response.body?.cancel()
      if (machine.paired) return
      const carrier = await access()?.carrier(id)
      if (!carrier || carrier.origin !== origin) return
      const enrolled = await post(pairPath, { cookie: carrier.cookie }, { key, name: entryName })
      if (!enrolled.ok) {
        await enrolled.body?.cancel()
        return
      }
      await enrolled.body?.cancel()
      response = await post(peerPath, { authorization: 'DSH-Task ' + key }, batch)
    }
    if (!response.ok) {
      await response.body?.cancel()
      return
    }
    confirmations.set(id, await accept(id, machine.name, await response.json()))
    if (!machine.paired) await registry.changePair(id, row => { row.paired = true; return true })
  }
  let running = false
  async function tick() {
    if (running || controller.signal.aborted) return
    running = true
    try {
      const { entry, machines } = await registry.read(true)
      await Promise.allSettled(
        machines
          .filter((m) => !m.kind)
          .map(async (machine) => {
            if (!machine.paired && !(await access()?.taskOrigin(machine))) {
              presence.delete(machine.id)
              return
            }
            await sync(machine, entry.name)
          }),
      )
    } finally {
      running = false
    }
  }
  scope.effect(() => {
    const timer = setInterval(() => {
      void tick().catch(() => {})
    }, 3500)
    timer.unref()
    return () => {
      controller.abort()
      clearInterval(timer)
    }
  })
  scope.connection.fetch.register({
    path: '/api/collaboration.task-peers',
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async (req: Request) => {
      try {
        if (req.headers.get('content-type') !== 'application/json') return new Response(null, { status: 415 })
        const { id, method, workspaceId, alias, term, remoteTerm } = await req.json()
        if (method === 'peers') {
          const reverse = await reversePeers(), saved = (await registry.read(true)).machines.filter(m => !m.kind && m.paired && !m.hidden)
          return Response.json({ peers: [...reverse, ...saved].map(row => {
            const contact = presence.get(row.id)
            return { id: row.id, name: ('alias' in row && row.alias) || row.name, hidden: row.hidden === true,
              workspaceId: row.taskWorkspaceId, decision: row.grants?.decision, term: row.grants?.term ?? 0,
              outgoing: !row.grants?.remote && contact?.offer ? 'granted' : outgoingStatus(row.grants),
              remoteWorkspace: row.grants?.remote?.workspace ?? contact?.offer?.workspace, remoteTerm: row.grants?.remote?.term,
              supported: !!row.grants?.remote, online: contact ? Date.now() - contact.time < presenceWindow : Date.now() - startedAt < presenceWindow ? null : false }
          }) })
        }
        if (typeof id !== 'string' || !await record(id)) return new Response(null, { status: 404 })
        if (['rename', 'hide', 'restore'].includes(method)) {
          if (!await readPeer(id)) throw Error('请通过开发机入口管理。')
          await change(id, row => {
            if (method === 'rename') {
              if (typeof alias !== 'string' || !alias.trim() || alias.trim().length > 80) throw Error('备注名须为 1 至 80 个字符。')
              const peer = row as Peer
              peer.alias = alias.trim()
              const contact = presence.get(id)
              if (contact) contact.name = alias.trim()
            } else row.hidden = method === 'hide'
            return true
          })
        } else {
          const action = method === 'set-workspace' ? workspaceId === null ? 'revoke' : 'allow' : method
          if (!['request', 'release', 'allow', 'deny', 'revoke'].includes(action)) throw Error('不支持的操作。')
          if (action === 'allow' && (typeof workspaceId !== 'string' || !scope.get('workspaceRegistry')?.get(workspaceId)?.path)) throw Error('请选择有效的本机工作区。')
          await change(id, row => {
            if (action === 'release' && remoteTerm !== undefined && remoteTerm !== row.grants?.remote?.term) throw Error('对端授权已变化，请刷新。')
            if (term !== undefined && term !== (row.grants?.term ?? 0)) throw Error('授权已变化，请刷新。')
            grantAction(row, action, workspaceId)
            if (action === 'release') { const p = presence.get(id); if (p) p.offer = null }
            return true
          })
        }
        return Response.json({ ok: true })
      } catch (error) {
        return Response.json({ error: error instanceof Error ? error.message : '操作失败。' }, { status: 400 })
      }
    },
  })
}
