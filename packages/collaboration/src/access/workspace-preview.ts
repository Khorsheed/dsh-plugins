import { constants } from 'node:fs'
import { open, type FileHandle } from 'node:fs/promises'
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path'

/** Open the canonical registry path without following symlinks during the open itself. */
export async function openWorkspaceFile(root: string, path: string): Promise<FileHandle> {
  const rel = relative(root, path)
  if (!isAbsolute(root) || !rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) throw Error('outside-workspace')
  const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  // Darwin's public O_NOFOLLOW_ANY applies to every path component. Node does not export it.
  if (process.platform === 'darwin') return open(path, constants.O_RDONLY | constants.O_NONBLOCK | 0x20000000)
  if (process.platform !== 'linux') throw Error('unsupported-filesystem')
  // Walk from / with pinned directory handles; only the procfs handle itself is followed.
  let directory = await open('/', flags | constants.O_DIRECTORY)
  try {
    const parts = path.slice(1).split('/')
    for (const part of parts.slice(0, -1)) {
      const next = await open('/proc/self/fd/' + directory.fd + '/' + part, flags | constants.O_DIRECTORY)
      await directory.close()
      directory = next
    }
    return await open('/proc/self/fd/' + directory.fd + '/' + parts.at(-1), flags)
  } finally { await directory.close() }
}

const imageTypes: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif' }
const maxBytes = 32 * 1024 * 1024
const rpcPaths = ['/api/workspaceFiles/stat', '/api/workspaceFiles/read', '/api/workspaceFiles/readBytes']
export const isWorkspacePreview = (path: string) => path === '/api/file' || rpcPaths.includes(path)
interface Root { path: string; sessionIds: readonly string[] }
function integer(input: unknown, fallback: number, min: number, max: number): number {
  if (input === undefined) return fallback
  if (typeof input !== 'number' || !Number.isSafeInteger(input) || input < min || input > max) throw Error('invalid-range')
  return input
}

/** Serve only the verified member transport. A byte response uses Connection's multipart RPC envelope. */
export async function workspacePreview(request: Request, roots: Root[]): Promise<Response> {
  const url = new URL(request.url)
  const media = url.pathname === '/api/file'
  let rpcId: string | undefined
  let handle: FileHandle | undefined
  try {
    request.signal.throwIfAborted()
    if (!roots.length) throw Error('denied')
    let body
    if (!media) {
      if (request.method !== 'POST') throw Error('method')
      const input = await request.text()
      if (input.length > 65536) throw Error('request-too-large')
      body = JSON.parse(input)
      if (body.type !== 'client-request' || '/api/' + body.method !== url.pathname || !rpcPaths.includes(url.pathname) || typeof body.rpcId !== 'string') throw Error('method')
      rpcId = body.rpcId
    } else if (request.method !== 'GET' && request.method !== 'HEAD') throw Error('method')
    const args = body?.payload?.args
    const path = media ? url.searchParams.get('path') : args?.path
    if (typeof path !== 'string' || !path || (media && !isAbsolute(path))) throw Error('bad-path')
    const root = media ? roots.find(w => {
      const rel = relative(w.path, path)
      return rel && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)
    }) : roots.find(w => w.sessionIds.includes(args?.workspaceFileScopeId))
    if (!root) throw Error('denied')
    const base = args?.options?.baseFile
    const target = resolve(base === undefined ? root.path : dirname(resolve(root.path, base)), path)
    const mime = imageTypes[extname(target).toLowerCase()]
    if (media && !mime) throw Error('unsupported-media')
    handle = await openWorkspaceFile(root.path, target)
    const stat = await handle.stat({ bigint: true })
    if (!stat.isFile()) throw Error('not-file')
    const size = Number(stat.size)
    const meta = { absolutePath: target, bytes: size, version: stat.ino + '-' + stat.mtimeNs + '-' + size }
    const envelope = (value: object) => ({ type: 'server-response', rpcId, result: { ok: true, value } })
    if (body?.method === 'workspaceFiles/stat') return Response.json(envelope(meta))
    const bytes = body?.method === 'workspaceFiles/readBytes'
    const window = bytes ? args?.options?.range : undefined
    const offset = integer(window?.offset, 0, 0, Number.MAX_SAFE_INTEGER)
    const length = window ? integer(window.length, 2 * 1024 * 1024, 0, 2 * 1024 * 1024) : size
    if (length > maxBytes) throw Error('too-large')
    const headers = { 'content-type': mime ?? 'application/octet-stream', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" }
    if (media && request.method === 'HEAD') return new Response(null, { headers })
    const data = new Uint8Array(Math.min(length, Math.max(0, size - offset)))
    let count = 0
    while (count < data.length) {
      request.signal.throwIfAborted()
      const { bytesRead } = await handle.read(data, count, data.length - count, offset + count)
      if (!bytesRead) break
      count += bytesRead
    }
    request.signal.throwIfAborted()
    const slice = data.subarray(0, count)
    if (media) return new Response(slice, { headers })
    if (bytes) {
      const result = envelope({ ...meta, offset, eof: offset + count >= size, data: null })
      const parts = new FormData()
      parts.set('bytes-0', new Blob([slice]))
      parts.set('metadata', JSON.stringify({ ...result, attachments: [{ path: ['data'], codec: 'bytes', part: 'bytes-0' }] }))
      return new Response(parts)
    }
    const text = new TextDecoder('utf-8', { fatal: true }).decode(slice)
    if (text.includes('\0')) throw Error('not-text')
    const first = integer(args.range?.offset, 1, 1, Number.MAX_SAFE_INTEGER)
    const limit = integer(args.range?.limit, 5000, 1, 5000)
    let cursor = 0
    const nextLine = () => {
      const end = text.indexOf('\n', cursor)
      cursor = end === -1 ? text.length : end + 1
    }
    for (let line = 1; line < first && cursor < text.length; line++) nextLine()
    const start = cursor
    let lines = 0
    while (cursor < text.length && lines < limit) { nextLine(); lines++ }
    const page = text.slice(start, cursor).replace(/\n$/, '')
    return Response.json(envelope({ ...meta, offset: first, text: page, lines, eof: cursor === text.length }))
  } catch {
    if (rpcId) return Response.json({ type: 'server-response', rpcId, result: { ok: false, error: { code: 'workspace-file/unavailable', message: '当前授权下无法预览此文件。', details: {} } } })
    return new Response(null, { status: 403 })
  } finally { await handle?.close() }
}
