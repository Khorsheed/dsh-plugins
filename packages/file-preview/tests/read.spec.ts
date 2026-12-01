import { describe, expect, it, vi } from 'vitest'
import { attach, provideAttachedSessions } from './attached-sessions.ts'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { Context } from '@deepseek-ai/cordis'
import { FsVersion, type FsInfo, type FsTarget, type FileSystem } from '@deepseek-ai/dsh-fs'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import { FilePreviewService } from '@khorsheed/dsh-file-preview'

/** A minimal fs double covering exactly the surface the service reads. */
interface FsDouble {
  resolve: ReturnType<typeof vi.fn>
  stat: ReturnType<typeof vi.fn>
  readByteRange: ReturnType<typeof vi.fn>
}

/** The UTF-8 bytes of `text`, as a backend's raw read primitives return them. */
function bytesOf(text: string): Uint8Array {
  return new TextEncoder().encode(text)
}

/** A readByteRange mock that honors the requested window over `text`. */
function rangeOf(text: string): ReturnType<typeof vi.fn> {
  const bytes = bytesOf(text)
  return vi.fn((_target: unknown, range: { offset: number; length: number }) =>
    Promise.resolve(bytes.subarray(range.offset, range.offset + range.length)))
}

function makeService(fs: Partial<FileSystem>, config = {}): FilePreviewService {
  const ctx = new Context()
  provideAttachedSessions(ctx)
  Object.assign(ctx, { fs })
  return new FilePreviewService(ctx, config)
}

/** A loose session double carrying only the fields the service reads. */
function makeAgent(session: { events: readonly SessionEvent[]; header: { cwd?: string | undefined } }): SessionId {
  const { events, ...rest } = session
  return attach({ ...rest, snapshotEvents: () => events })
}

/** Let cordis apply sub-fibers (the image route's `ctx.inject` loads async). */
function tick(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, 0))
}

const target = { displayPath: 'notes.md' } as unknown as FsTarget
const fileInfo: FsInfo = { version: FsVersion('v1'), type: 'file', size: 5 }

describe('FilePreviewService.read', () => {
  it('rejects an empty path', async () => {
    const service = makeService({})
    const result = await service.read(makeAgent({ events: [], header: { cwd: '/tmp' } }), '', new AbortController().signal)
    expect(result).toEqual({ path: '', kind: 'error', message: 'file preview requires a non-empty path' })
  })

  it('reports a resolution failure as error', async () => {
    const fs: FsDouble = {
      resolve: vi.fn().mockRejectedValue(new Error('no such path')),
      stat: vi.fn(),
      readByteRange: vi.fn(),
    }
    const service = makeService(fs as unknown as FileSystem)
    const result = await service.read(makeAgent({ events: [], header: { cwd: '/tmp' } }), 'notes.md', new AbortController().signal)
    expect(result.kind).toBe('error')
    expect(result.message).toBe('no such path')
  })

  it('stringifies non-Error failures for the read message', async () => {
    const fs: FsDouble = {
      resolve: vi.fn().mockRejectedValue('no such path'),
      stat: vi.fn(),
      readByteRange: vi.fn(),
    }
    const service = makeService(fs as unknown as FileSystem)
    const result = await service.read(makeAgent({ events: [], header: { cwd: '/tmp' } }), 'notes.md', new AbortController().signal)
    expect(result).toEqual({ path: 'notes.md', kind: 'error', message: 'no such path' })
  })

  it('reports a missing or non-file target', async () => {
    const fs: FsDouble = {
      resolve: vi.fn().mockResolvedValue(target),
      stat: vi.fn().mockResolvedValue(undefined),
      readByteRange: vi.fn(),
    }
    const service = makeService(fs as unknown as FileSystem)
    const result = await service.read(makeAgent({ events: [], header: { cwd: '/tmp' } }), 'notes.md', new AbortController().signal)
    expect(result).toEqual({ path: 'notes.md', kind: 'missing' })

    fs.stat.mockResolvedValue({ version: 'v1', type: 'directory' })
    const directory = await service.read(makeAgent({ events: [], header: { cwd: '/tmp' } }), 'notes.md', new AbortController().signal)
    expect(directory.kind).toBe('missing')
  })

  it('reports a stat failure as error', async () => {
    const fs: FsDouble = {
      resolve: vi.fn().mockResolvedValue(target),
      stat: vi.fn().mockRejectedValue(new Error('stat denied')),
      readByteRange: vi.fn(),
    }
    const service = makeService(fs as unknown as FileSystem)
    const result = await service.read(makeAgent({ events: [], header: { cwd: '/tmp' } }), 'notes.md', new AbortController().signal)
    expect(result).toEqual({ path: 'notes.md', kind: 'error', message: 'stat denied' })
  })

  it('answers too-large without reading when the backend reports the size', async () => {
    const fs: FsDouble = {
      resolve: vi.fn().mockResolvedValue(target),
      stat: vi.fn().mockResolvedValue({ version: 'v1', type: 'file', size: 1024 * 1024 }),
      readByteRange: vi.fn(),
    }
    const service = makeService(fs as unknown as FileSystem, { maxReadBytes: 1024 })
    const result = await service.read(makeAgent({ events: [], header: { cwd: '/tmp' } }), 'notes.md', new AbortController().signal)
    expect(result).toEqual({ path: 'notes.md', kind: 'too-large', size: 1024 * 1024 })
    expect(fs.readByteRange).not.toHaveBeenCalled()
  })

  it('loads beyond the ordinary cap only through the explicit full-read method', async () => {
    const content = '<html>complete</html>'
    const fs: FsDouble = {
      resolve: vi.fn().mockResolvedValue(target),
      stat: vi.fn().mockResolvedValue({ version: 'v1', type: 'file', size: content.length }),
      readByteRange: rangeOf(content),
    }
    const service = makeService(fs as unknown as FileSystem, { maxReadBytes: 8, htmlMaxReadBytes: 12, fullMaxReadBytes: 64 })
    const agent = makeAgent({ events: [], header: { cwd: '/tmp' } })
    const signal = new AbortController().signal
    expect(await service.read(agent, 'game.html', signal)).toEqual({ path: 'game.html', kind: 'too-large', size: content.length })
    expect(fs.readByteRange).not.toHaveBeenCalled()
    expect(await service.readFull(agent, 'game.html', signal)).toEqual({ path: 'game.html', kind: 'text', content, truncated: false, size: content.length })
    const small = makeService({ ...fs, stat: vi.fn().mockResolvedValue({ version: 'v1', type: 'file', size: 100 }) } as unknown as FileSystem, { fullMaxReadBytes: 64 })
    expect(await small.readFull(agent, 'game.html', signal)).toEqual({ path: 'game.html', kind: 'too-large', size: 100 })
    const writeText = vi.fn(async () => ({}))
    const writer = makeService({ ...fs, readBytes: vi.fn(async () => bytesOf(content)), writeText } as unknown as FileSystem, { htmlMaxReadBytes: 12, fullMaxReadBytes: 64 })
    expect(await writer.write(agent, 'game.html', content, content, signal)).toEqual({ ok: true })
    expect(writeText).toHaveBeenCalledOnce()
  })

  it('classifies binary extensions without reading', async () => {
    const fs: FsDouble = {
      resolve: vi.fn().mockResolvedValue(target),
      stat: vi.fn().mockResolvedValue({ version: 'v1', type: 'file', size: 42 }),
      readByteRange: vi.fn(),
    }
    const service = makeService(fs as unknown as FileSystem)
    const result = await service.read(makeAgent({ events: [], header: { cwd: '/tmp' } }), 'bundle.tar.gz', new AbortController().signal)
    expect(result).toEqual({ path: 'bundle.tar.gz', kind: 'binary', size: 42 })
    expect(fs.readByteRange).not.toHaveBeenCalled()
  })

  it('classifies binary extensions without a backend size report', async () => {
    const fs: FsDouble = {
      resolve: vi.fn().mockResolvedValue(target),
      stat: vi.fn().mockResolvedValue({ version: 'v1', type: 'file' }),
      readByteRange: vi.fn(),
    }
    const service = makeService(fs as unknown as FileSystem)
    const result = await service.read(makeAgent({ events: [], header: { cwd: '/tmp' } }), 'asset.woff2', new AbortController().signal)
    expect(result).toEqual({ path: 'asset.woff2', kind: 'binary' })
  })

  it('answers image reads with a route URL when the web face is present', async () => {
    const fs: FsDouble = {
      resolve: vi.fn().mockResolvedValue(target),
      stat: vi.fn().mockResolvedValue({ version: 'v1', type: 'file', size: 42 }),
      readByteRange: vi.fn(),
    }
    const ctx = new Context()
    provideAttachedSessions(ctx)
    Object.assign(ctx, { fs })
    ctx.provide('agents', { get: (sessionId: string) => (sessionId === 'session-1' ? makeAgent({ events: [], header: { cwd: '/tmp' } }) : undefined) } as never)
    const webServer = { register: vi.fn() }
    ctx.provide('webServer', webServer as never)
    const service = new FilePreviewService(ctx)
    await tick()
    const session = { id: 'session-1', header: { cwd: '/tmp' } } as unknown as Session
    const result = await service.read(attach(session), 'image.PNG', new AbortController().signal)
    expect(result).toEqual({
      path: 'image.PNG',
      kind: 'image',
      url: '/file-preview-image/session-1/image.PNG',
      size: 42,
    })
    expect(fs.readByteRange).not.toHaveBeenCalled()
    expect(webServer.register).toHaveBeenCalledWith(expect.objectContaining({ kind: 'prefix', path: '/file-preview-image' }))
  })

  it('answers image reads without a backend size report', async () => {
    const fs: FsDouble = {
      resolve: vi.fn().mockResolvedValue(target),
      stat: vi.fn().mockResolvedValue({ version: 'v1', type: 'file' }),
      readByteRange: vi.fn(),
    }
    const ctx = new Context()
    provideAttachedSessions(ctx)
    Object.assign(ctx, { fs })
    ctx.provide('agents', { get: () => makeAgent({ events: [], header: { cwd: '/tmp' } }) } as never)
    ctx.provide('webServer', { register: vi.fn() } as never)
    const service = new FilePreviewService(ctx)
    await tick()
    const session = { id: 'session-2', header: { cwd: '/tmp' } } as unknown as Session
    const result = await service.read(attach(session), 'pic.svg', new AbortController().signal)
    expect(result).toEqual({ path: 'pic.svg', kind: 'image', url: '/file-preview-image/session-2/pic.svg' })
  })

  it('registers the image route when webServer and agents arrive after the service applies', async () => {
    const fs: FsDouble = {
      resolve: vi.fn().mockResolvedValue(target),
      stat: vi.fn().mockResolvedValue({ version: 'v1', type: 'file', size: 42 }),
      readByteRange: vi.fn(),
    }
    const ctx = new Context()
    provideAttachedSessions(ctx)
    Object.assign(ctx, { fs })
    const service = new FilePreviewService(ctx)
    await tick()
    const session = { id: 'session-3', header: { cwd: '/tmp' } } as unknown as Session
    const agent = attach(session)
    expect(await service.read(agent, 'late.svg', new AbortController().signal)).toEqual({ path: 'late.svg', kind: 'binary', size: 42 })

    const unregister = vi.fn()
    const webServer = { register: vi.fn(() => unregister) }
    ctx.provide('webServer', webServer as never)
    const withdrawAgents = ctx.provide('agents', { get: () => agent } as never)
    await tick()
    expect(webServer.register).toHaveBeenCalledWith(expect.objectContaining({ kind: 'prefix', path: '/file-preview-image' }))
    expect(await service.read(agent, 'late.svg', new AbortController().signal)).toEqual({
      path: 'late.svg', kind: 'image', url: '/file-preview-image/session-3/late.svg', size: 42,
    })

    // A departing dependency withdraws the route and image reads degrade again.
    withdrawAgents()
    await tick()
    expect(unregister).toHaveBeenCalledTimes(1)
    expect(await service.read(agent, 'late.svg', new AbortController().signal)).toEqual({ path: 'late.svg', kind: 'binary', size: 42 })
  })

  it('treats an image path as binary when no web face is present', async () => {
    const fs: FsDouble = {
      resolve: vi.fn().mockResolvedValue(target),
      stat: vi.fn().mockResolvedValue({ version: 'v1', type: 'file', size: 42 }),
      readByteRange: vi.fn(),
    }
    const service = makeService(fs as unknown as FileSystem)
    const result = await service.read(makeAgent({ events: [], header: { cwd: '/tmp' } }), 'a.png', new AbortController().signal)
    expect(result.kind).toBe('binary')

    fs.stat.mockResolvedValue({ version: 'v1', type: 'file' })
    const noSize = await service.read(makeAgent({ events: [], header: { cwd: '/tmp' } }), 'a.png', new AbortController().signal)
    expect(noSize).toEqual({ path: 'a.png', kind: 'binary' })
  })

  it('classifies compressed session-log extensions as binary', async () => {
    const fs: FsDouble = {
      resolve: vi.fn().mockResolvedValue(target),
      stat: vi.fn().mockResolvedValue({ version: 'v1', type: 'file' }),
      readByteRange: vi.fn(),
    }
    const service = makeService(fs as unknown as FileSystem)
    const result = await service.read(makeAgent({ events: [], header: { cwd: '/tmp' } }), 'session.jsonl.zstd', new AbortController().signal)
    expect(result).toEqual({ path: 'session.jsonl.zstd', kind: 'binary' })
  })

  it('serves text content and flags NUL bytes as binary', async () => {
    const fs: FsDouble = {
      resolve: vi.fn().mockResolvedValue(target),
      stat: vi.fn().mockResolvedValue(fileInfo),
      readByteRange: rangeOf('hello\nworld'),
    }
    const service = makeService(fs as unknown as FileSystem)
    const text = await service.read(makeAgent({ events: [], header: { cwd: '/tmp' } }), 'notes.md', new AbortController().signal)
    expect(text).toEqual({ path: 'notes.md', kind: 'text', content: 'hello\nworld', truncated: false, size: 5 })

    fs.readByteRange.mockResolvedValue(bytesOf('a\u0000b'))
    const binary = await service.read(makeAgent({ events: [], header: { cwd: '/tmp' } }), 'notes.md', new AbortController().signal)
    expect(binary).toEqual({ path: 'notes.md', kind: 'binary', size: 5 })

    fs.stat.mockResolvedValue({ version: 'v1', type: 'file' })
    const noSize = await service.read(makeAgent({ events: [], header: { cwd: '/tmp' } }), 'notes.md', new AbortController().signal)
    expect(noSize).toEqual({ path: 'notes.md', kind: 'binary' })
  })

  it('reads through a bounded byte window of cap + 1, never the whole file', async () => {
    const fs: FsDouble = {
      resolve: vi.fn().mockResolvedValue(target),
      stat: vi.fn().mockResolvedValue({ version: 'v1', type: 'file' }),
      readByteRange: rangeOf('abcdef'),
    }
    const service = makeService(fs as unknown as FileSystem, { maxReadBytes: 3 })
    const signal = new AbortController().signal
    const result = await service.read(makeAgent({ events: [], header: { cwd: '/tmp' } }), 'notes.md', signal)
    expect(result).toEqual({ path: 'notes.md', kind: 'text', content: 'abc', truncated: true })
    // The window, not the file, bounds the read: cap + 1 bytes at offset 0.
    expect(fs.readByteRange).toHaveBeenCalledTimes(1)
    expect(fs.readByteRange).toHaveBeenCalledWith(target, { offset: 0, length: 4 }, signal)
  })

  it('does not truncate a read that ends exactly at the cap', async () => {
    const fs: FsDouble = {
      resolve: vi.fn().mockResolvedValue(target),
      stat: vi.fn().mockResolvedValue({ version: 'v1', type: 'file' }),
      readByteRange: rangeOf('abc'),
    }
    const service = makeService(fs as unknown as FileSystem, { maxReadBytes: 3 })
    const result = await service.read(makeAgent({ events: [], header: { cwd: '/tmp' } }), 'notes.md', new AbortController().signal)
    expect(result).toEqual({ path: 'notes.md', kind: 'text', content: 'abc', truncated: false })
  })

  it('decodes invalid UTF-8 non-fatally instead of failing the read', async () => {
    const fs: FsDouble = {
      resolve: vi.fn().mockResolvedValue(target),
      stat: vi.fn().mockResolvedValue(fileInfo),
      readByteRange: vi.fn().mockResolvedValue(Uint8Array.from([0xff, 0xfe, 0x61])),
    }
    const service = makeService(fs as unknown as FileSystem)
    const result = await service.read(makeAgent({ events: [], header: { cwd: '/tmp' } }), 'notes.md', new AbortController().signal)
    expect(result).toEqual({ path: 'notes.md', kind: 'text', content: '\ufffd\ufffda', truncated: false, size: 5 })
  })

  it('truncates oversized text reads without a backend size report', async () => {
    const fs: FsDouble = {
      resolve: vi.fn().mockResolvedValue(target),
      stat: vi.fn().mockResolvedValue({ version: 'v1', type: 'file' }),
      readByteRange: rangeOf('abcdef'),
    }
    const service = makeService(fs as unknown as FileSystem, { maxReadBytes: 3 })
    const result = await service.read(makeAgent({ events: [], header: { cwd: '/tmp' } }), 'notes.md', new AbortController().signal)
    expect(result).toEqual({ path: 'notes.md', kind: 'text', content: 'abc', truncated: true })
  })

  it('reports a read failure as error', async () => {
    const fs: FsDouble = {
      resolve: vi.fn().mockResolvedValue(target),
      stat: vi.fn().mockResolvedValue(fileInfo),
      readByteRange: vi.fn().mockRejectedValue(new Error('read denied')),
    }
    const service = makeService(fs as unknown as FileSystem)
    const result = await service.read(makeAgent({ events: [], header: { cwd: '/tmp' } }), 'notes.md', new AbortController().signal)
    expect(result).toEqual({ path: 'notes.md', kind: 'error', message: 'read denied' })
  })

  it('resolves relative paths against the session cwd', async () => {
    const resolve = vi.fn<(path: string, opts: { cwd?: string; signal?: AbortSignal }) => Promise<FsTarget>>()
    resolve.mockResolvedValue(target)
    const fs: FsDouble = {
      resolve: resolve as never,
      stat: vi.fn().mockResolvedValue(fileInfo),
      readByteRange: vi.fn().mockResolvedValue(bytesOf('x')),
    }
    const service = makeService(fs as unknown as FileSystem)
    await service.read(makeAgent({ events: [], header: { cwd: '/work' } }), 'notes.md', new AbortController().signal)
    const [, opts] = resolve.mock.calls[0] ?? []
    expect(opts).toMatchObject({ cwd: '/work' })
    expect(opts?.signal).toBeInstanceOf(AbortSignal)
  })

  it('resolves without a cwd when the session header lacks one', async () => {
    const resolve = vi.fn<(path: string, opts: { cwd?: string; signal?: AbortSignal }) => Promise<FsTarget>>()
    resolve.mockResolvedValue(target)
    const fs: FsDouble = {
      resolve: resolve as never,
      stat: vi.fn().mockResolvedValue(fileInfo),
      readByteRange: vi.fn().mockResolvedValue(bytesOf('x')),
    }
    const service = makeService(fs as unknown as FileSystem)
    await service.read(makeAgent({ events: [], header: { cwd: undefined } }), 'notes.md', new AbortController().signal)
    const [, opts] = resolve.mock.calls[0] ?? []
    expect(opts?.signal).toBeInstanceOf(AbortSignal)
    expect(opts?.cwd).toBeUndefined()
  })
})

describe('FilePreviewService.list', () => {
  it('folds the agent session log (empty log → no entries)', async () => {
    const session = { events: [] } as unknown as Session
    const service = makeService({})
    await expect(service.list(makeAgent(session))).resolves.toEqual({ entries: [], asOfSeq: -1, truncated: false })
  })
})

describe('FilePreviewService.read — HTML render-channel cap and scripted hint', () => {
  const htmlInfo = (size: number): FsInfo => ({ version: FsVersion('v1'), type: 'file', size })
  const htmlTarget = { displayPath: 'page.html' } as unknown as FsTarget
  const agent = makeAgent({ events: [], header: { cwd: '/work' } })

  it('reads HTML up to htmlMaxReadBytes (default 4 MiB) — wider than the base cap', async () => {
    const fs: FsDouble = {
      resolve: vi.fn().mockResolvedValue(htmlTarget),
      stat: vi.fn().mockResolvedValue(htmlInfo(2 * 1024 * 1024)),
      readByteRange: rangeOf('<h1>big page</h1>'),
    }
    const service = makeService(fs as unknown as FileSystem, { maxReadBytes: 512 * 1024 })
    const result = await service.read(agent, 'page.html', new AbortController().signal)
    expect(result.kind).toBe('text')
    expect(result.content).toBe('<h1>big page</h1>')
    expect(result.truncated).toBe(false)
    // 2 MiB > base cap, but the html cap allowed the read — the base cap must
    // not have been applied; the window is the html cap + 1.
    expect(fs.readByteRange).toHaveBeenCalledWith(htmlTarget, { offset: 0, length: 4 * 1024 * 1024 + 1 }, expect.any(AbortSignal))
  })

  it('answers too-large for HTML beyond htmlMaxReadBytes without reading', async () => {
    const fs: FsDouble = {
      resolve: vi.fn().mockResolvedValue(htmlTarget),
      stat: vi.fn().mockResolvedValue(htmlInfo(5 * 1024 * 1024)),
      readByteRange: vi.fn(),
    }
    const service = makeService(fs as unknown as FileSystem)
    const result = await service.read(agent, 'page.html', new AbortController().signal)
    expect(result).toEqual({ path: 'page.html', kind: 'too-large', size: 5 * 1024 * 1024 })
    expect(fs.readByteRange).not.toHaveBeenCalled()
  })

  it('answers too-large for HTML beyond a custom htmlMaxReadBytes', async () => {
    const fs: FsDouble = {
      resolve: vi.fn().mockResolvedValue(htmlTarget),
      stat: vi.fn().mockResolvedValue(htmlInfo(64 * 1024)),
      readByteRange: vi.fn(),
    }
    const service = makeService(fs as unknown as FileSystem, { htmlMaxReadBytes: 32 * 1024 })
    const result = await service.read(agent, 'page.html', new AbortController().signal)
    expect(result).toEqual({ path: 'page.html', kind: 'too-large', size: 64 * 1024 })
    expect(fs.readByteRange).not.toHaveBeenCalled()
  })

  it('truncates at the custom htmlMaxReadBytes when the backend reports no size', async () => {
    const fs: FsDouble = {
      resolve: vi.fn().mockResolvedValue(htmlTarget),
      // No size: the read proceeds and the byte cap applies.
      stat: vi.fn().mockResolvedValue({ version: FsVersion('v1'), type: 'file' } as FsInfo),
      readByteRange: rangeOf('x'.repeat(64 * 1024 + 10)),
    }
    const service = makeService(fs as unknown as FileSystem, { htmlMaxReadBytes: 32 * 1024 })
    const result = await service.read(agent, 'page.html', new AbortController().signal)
    expect(result.kind).toBe('text')
    expect(result.truncated).toBe(true)
    expect(result.content?.length).toBe(32 * 1024)
  })

  it('marks HTML with a <script> tag as scripted', async () => {
    const fs: FsDouble = {
      resolve: vi.fn().mockResolvedValue(htmlTarget),
      stat: vi.fn().mockResolvedValue(htmlInfo(50)),
      readByteRange: rangeOf('<script>alert(1)</script><p>hi</p>'),
    }
    const service = makeService(fs as unknown as FileSystem)
    const result = await service.read(agent, 'page.html', new AbortController().signal)
    expect(result.htmlScripted).toBe(true)
  })

  it('marks HTML with an inline event handler as scripted', async () => {
    const fs: FsDouble = {
      resolve: vi.fn().mockResolvedValue(htmlTarget),
      stat: vi.fn().mockResolvedValue(htmlInfo(50)),
      readByteRange: rangeOf('<button onclick="go()">x</button>'),
    }
    const service = makeService(fs as unknown as FileSystem)
    const result = await service.read(agent, 'page.html', new AbortController().signal)
    expect(result.htmlScripted).toBe(true)
  })

  it('leaves htmlScripted absent for plain HTML and for non-HTML text', async () => {
    const fs: FsDouble = {
      resolve: vi.fn().mockResolvedValue(htmlTarget),
      stat: vi.fn().mockResolvedValue(htmlInfo(50)),
      readByteRange: rangeOf('<p>static only</p>'),
    }
    const service = makeService(fs as unknown as FileSystem)
    const html = await service.read(agent, 'page.html', new AbortController().signal)
    expect(html.htmlScripted).toBeUndefined()
    const md = await service.read(makeAgent({ events: [], header: { cwd: '/work' } }), 'notes.md', new AbortController().signal)
    expect(md.htmlScripted).toBeUndefined()
  })
})
