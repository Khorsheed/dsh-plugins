import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises'
import { openWorkspaceFile } from './access/workspace-preview.ts'
import { join, resolve, isAbsolute } from 'node:path'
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
export interface TaskSource extends MachineOffer {
  id: string
  name: string
}
const isKey = (value: unknown): value is string => typeof value === 'string' && /^[\w-]{43}$/.test(value)
const validOffer = (offer: MachineOffer | null) =>
  offer === null ||
  (!!offer &&
    typeof offer.workspaceId === 'string' &&
    offer.workspaceId.length <= 256 &&
    typeof offer.workspace === 'string' &&
    offer.workspace.length <= 1024 &&
    Array.isArray(offer.providers) &&
    offer.providers.length <= 100 &&
    offer.providers.every((p) => typeof p === 'string' && p.length <= 160))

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
  async function offer(id: string): Promise<MachineOffer | null> {
    const ws = await workspace(id),
      room = scope.get('roomMachineExecutor')
    if (!ws?.path || !room?.execute) return null
    return { workspaceId: ws.id, workspace: ws.name ?? ws.title ?? ws.path, providers: ['dsh-workspace-reader'] }
  }
  async function accept(id: string, name: string, body: Exchange) {
    if (!validOffer(body?.offer)) throw Error('无效的开发机能力。')
    await recover(id)
    presence.set(id, { name, offer: body.offer, time: Date.now() })
    return mailbox.accept(id, body, async (task) => {
      const ws = await workspace(id)
      if (!ws?.path || ws.id !== task.workspaceId) throw Error('此开发机未获准在该工作区执行任务。')
      const room = scope.get('roomMachineExecutor')
      if (!room?.execute) throw Error('执行宿主未提供 Room 成员。')
      return room.execute(id, ws, task, async (relativePath: string) => {
        const current = await workspace(id)
        if (current?.id !== ws.id || current.path !== ws.path || !relativePath || isAbsolute(relativePath))
          throw Error('文件不在授权工作区内。')
        const handle = await openWorkspaceFile(ws.path, resolve(ws.path, relativePath))
        try {
          const stat = await handle.stat()
          if (!stat.isFile() || stat.size > 256 * 1024) throw Error('仅支持 256 KiB 以内的文本文件。')
          const buffer = Buffer.alloc(stat.size)
          let offset = 0
          while (offset < buffer.length) {
            const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset)
            if (!bytesRead) break
            offset += bytesRead
          }
          const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, offset))
          if (text.includes('\0')) throw Error('仅支持 UTF-8 文本文件。')
          return text
        } finally {
          await handle.close()
        }
      })
    })
  }
  const sources = (): TaskSource[] =>
    [...presence].flatMap(([id, p]) =>
      p.offer && Date.now() - p.time < 60_000 ? [{ ...p.offer, id, name: p.name }] : [],
    )
  const service = {
    sources,
    async request(id: string, task: MachineTask) {
      const prior = await mailbox.outgoing(id, task.id)
      if (
        !prior &&
        !sources().some((s) => s.id === id && s.workspaceId === task.workspaceId && s.providers.includes(task.provider))
      )
        throw Error('开发机离线或已停止接收此类任务。')
      await mailbox.enqueue(id, prior ? { ...task, sentAt: prior.task.sentAt } : task)
      const deadline = Date.now() + 120_000
      while (!controller.signal.aborted && Date.now() < deadline) {
        const receipt = (await mailbox.outgoing(id, task.id))?.receipt
        if (receipt?.finishedAt !== undefined) {
          if (receipt.error) throw Error(receipt.error)
          return { sessionId: receipt.sessionId, reply: receipt.reply ?? '' }
        }
        await new Promise((r) => setTimeout(r, 400))
      }
      throw Error('等待开发机回执超时，可在任务历史中核对。')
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
