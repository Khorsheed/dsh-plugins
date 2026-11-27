import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { taskLinkKey } from './access/guest.ts'
import { taskHistory } from './task-history.ts'
import { TaskMailbox, type Exchange, type MachineTask, type MachineOffer } from './task-mailbox.ts'
import type { MachineRegistry } from './registry.ts'
import type { TargetAccess } from './target-access.ts'

const peerPath = '/collaboration/task-exchange'
const pairPath = '/api/collaboration.task-pair'
const maxBody = 2_000_000
const peerId = (key: string) => createHash('sha256').update(key).digest('hex')
interface Peer {
  id: string
  name: string
  workspaceId?: string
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
      return JSON.parse(await readFile(join(peers, id), 'utf8'))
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
  async function workspace(id: string) {
    const reverse = await readPeer(id)
    const wid = reverse
      ? reverse.workspaceId
      : (await registry.read()).machines.find((m) => !m.kind && m.id === id)?.taskWorkspaceId
    return wid ? scope.get('workspaceRegistry')?.get(wid) : undefined
  }
  let cachedCatalog: { until: number; value: Promise<MachineOffer['catalog']> } | undefined
  async function offer(id: string): Promise<MachineOffer | null> {
    const ws = await workspace(id)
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
    return { workspaceId: ws.id, cwd: ws.path, workspace: ws.name ?? ws.title ?? ws.path, providers: [], ...(catalog ? { catalog } : {}) }
  }
  async function accept(id: string, name: string, body: Exchange) {
    if (!validOffer(body?.offer)) throw Error('无效的开发机能力。')
    await recover(id)
    presence.set(id, { name, offer: body.offer, time: Date.now() })
    return mailbox.accept(id, body, async () => {
      throw Error('此开发机尚未接入跨宿主成员执行。')
    })
  }
  const sources = () => [...presence].flatMap(([id, { name, offer, time }]) =>
    offer?.catalog && Date.now() - time < 60_000
      ? [{ id, name, workspaceId: offer.workspaceId, workspace: offer.workspace, cwd: offer.cwd, providers: offer.catalog.providers, presets: offer.catalog.presets, canInvite: false }]
      : [],
  )
  const service = {
    sources,
    async request(id: string, task: MachineTask) {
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
          const response = await mailbox.send(peer.id, await offer(peer.id))
          response.confirmed = confirmed
          res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(response))
        } catch {
          res.writeHead(400).end()
        }
      },
    }),
  )
  const confirmations = new Map<string, string[]>()
  async function sync(machine: { id: string; address: string; name: string }, entryName: string) {
    const id = machine.id,
      origin = new URL(machine.address).origin,
      key = await taskLinkKey(root, id, origin)
    await recover(id)
    const batch = await mailbox.send(id, await offer(id))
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
  }
  let running = false
  async function tick() {
    if (running || controller.signal.aborted) return
    running = true
    try {
      const { entry, machines } = await registry.read()
      await Promise.allSettled(
        machines
          .filter((m) => !m.kind)
          .map(async (machine) => {
            if (!(await access()?.taskOrigin(machine))) {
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
    path: '/api/collaboration.task-history',
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async (req: Request) => {
      try {
        if (req.headers.get('content-type') !== 'application/json') return new Response(null, { status: 415 })
        const { id, method, workspaceId, filter } = await req.json()
        if (method === 'peers') return Response.json({ peers: await reversePeers() })
        const reverse = await readPeer(id)
        if (!reverse && !(await registry.read()).machines.some((m) => !m.kind && m.id === id))
          return new Response(null, { status: 404 })
        if (method === 'set-workspace' && reverse) {
          if (
            workspaceId !== null &&
            (typeof workspaceId !== 'string' || !scope.get('workspaceRegistry')?.get(workspaceId)?.path)
          )
            return new Response(null, { status: 400 })
          await configChange(async () => {
            const peer = await readPeer(id)
            if (!peer) throw Error()
            if (workspaceId === null) delete peer.workspaceId
            else peer.workspaceId = workspaceId
            await savePeer(peer)
          })
          return Response.json({ ok: true })
        }
        if (method !== 'history') return new Response(null, { status: 400 })
        const [incoming, outgoing] = await Promise.all([mailbox.list(id, 'in'), mailbox.list(id, 'out')])
        return Response.json(taskHistory(incoming, outgoing, filter), { headers: { 'cache-control': 'no-store' } })
      } catch {
        return new Response(null, { status: 400 })
      }
    },
  })
}
