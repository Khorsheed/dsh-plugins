/**
 * The canvas space service core against an in-memory filesystem: board
 * creation and listing, the version-guarded whole-board mutation (a stale
 * write re-reads and re-applies once, never overwrites unconditionally), the
 * card CRUD and the proposed/acceptance counters, the question lifecycle's
 * exploring rule, archive-never-deletes at both levels, the v1 pad import
 * (read-only; archived pad items stay behind), the canvas-id traversal guard,
 * and the re-rooted fence every mutation carries.
 *
 * The fence tests pin the state-dir probe's outcome: the caller's session
 * resolves the MODE (read-only still denies) and lends its id, while the
 * writable boundary is the plugin's own state root — never the session's
 * workspace, which can never hold deployment-level state.
 */
import { dirname, join, normalize } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { FsError } from '@deepseek-ai/dsh-fs'
import type { Session } from '@deepseek-ai/dsh-session'
import { describe, expect, it } from 'vitest'
import { CanvasService } from '../src/service.ts'
import { CanvasBoardService } from '../src/store.ts'
import { normalizeBoard, type CanvasBoard } from '../src/types.ts'

type Entry = { kind: 'dir' } | { kind: 'file'; content: string; version: number }

/** The fence one write carried, as the service passed it. */
type SeenPolicy = { mode: string; workspaceRoot: string; sessionId?: string } | undefined

/** The deployment fallback root (a call with no policy lands here). */
const HOST_CWD = '/host-cwd'

const HANDWRITING = {
  version: 1, width: 960, height: 600, background: 'grid', paperColor: '#ffffff', images: [],
  strokes: [{ id: 's1', tool: 'pen', color: '#252a33', size: 10, points: [{ x: 20, y: 30, pressure: 0.7 }, { x: 80, y: 90, pressure: 0.8 }] }],
}

/** The minimal `ctx.fs` the services touch, over a path → entry map. */
class FakeFs {
  private readonly entries = new Map<string, Entry>([['/', { kind: 'dir' }]])
  private seq = 0

  /** Present only when this fake stands in for a confining backend (dsh-fs-sandbox). */
  sandboxMode: 'workspace-write' | 'read-only' | 'danger-full-access' | undefined

  /** The fence each write carried, in call order (the fifth `writeText` argument). */
  readonly policies: SeenPolicy[] = []

  /** Drop a whole subtree (stands in for the store's on-disk `rm -r`). */
  removeTree(path: string): void {
    for (const key of [...this.entries.keys()]) {
      if (key === path || key.startsWith(`${path}/`)) this.entries.delete(key)
    }
  }

  /** Plant a file directly (setup for corruption cases). */
  seed(path: string, content: string): void {
    this.mkdirp(dirname(path))
    this.entries.set(path, { kind: 'file', content, version: ++this.seq })
  }

  async resolve(path: string, opts?: { cwd?: string }): Promise<string> {
    return path.startsWith('/') ? normalize(path) : normalize(join(opts?.cwd ?? '/', path))
  }

  processPath(target: string): string {
    return target
  }

  contains(parent: string, child: string): boolean {
    return child === parent || child.startsWith(`${parent}/`)
  }

  async stat(target: string): Promise<{ version: string; type: 'file'; size: number } | undefined> {
    const entry = this.entries.get(target)
    if (entry === undefined || entry.kind !== 'file') return undefined
    return { version: String(entry.version), type: 'file', size: entry.content.length }
  }

  async readText(target: string): Promise<string> {
    const entry = this.entries.get(target)
    if (entry === undefined || entry.kind !== 'file') {
      throw new FsError(`no file at ${target}`, 'FS_NOT_FOUND')
    }
    return entry.content
  }

  async writeText(
    target: string,
    content: string,
    expected?: { kind: string; version?: string },
    _signal?: unknown,
    policy?: SeenPolicy,
  ): Promise<{ operation: 'create' | 'update'; version: string; before: string | null; after: string }> {
    this.policies.push(policy)
    // Mirrors dsh-fs-sandbox's fence, mode included: read-only denies
    // everything; workspace-write contains under the policy's root (the
    // deployment's own when the call carries none).
    if (this.sandboxMode === 'read-only') {
      throw new FsError(`denied: ${target}`, 'FS_SANDBOX_DENIED')
    }
    if (this.sandboxMode !== undefined) {
      const root = policy?.workspaceRoot
        ?? (this.sandboxMode === 'danger-full-access' ? undefined : HOST_CWD)
      if (root !== undefined && target !== root && !target.startsWith(`${root}/`)) {
        throw new FsError(`denied: ${target}`, 'FS_SANDBOX_DENIED')
      }
    }
    const existing = this.entries.get(target)
    if (expected?.kind === 'createIfAbsent' && existing !== undefined) {
      throw new FsError(`already exists: ${target}`, 'FS_NOT_OBSERVED')
    }
    if (expected?.kind === 'replaceIfVersion') {
      if (existing === undefined || existing.kind !== 'file' || String(existing.version) !== expected.version) {
        throw new FsError(`stale: ${target}`, 'FS_STALE_VERSION')
      }
    }
    this.mkdirp(dirname(target))
    const before = existing !== undefined && existing.kind === 'file' ? existing.content : null
    this.entries.set(target, { kind: 'file', content, version: ++this.seq })
    return {
      operation: existing === undefined ? 'create' : 'update',
      version: String(this.seq),
      before,
      after: content,
    }
  }

  async listDir(target: string): Promise<Array<{ name: string; type: 'file' | 'directory'; target: string }>> {
    if (this.entries.get(target) === undefined) {
      throw new FsError(`no directory at ${target}`, 'FS_NOT_FOUND')
    }
    const prefix = target === '/' ? '/' : `${target}/`
    const out = new Map<string, { name: string; type: 'file' | 'directory'; target: string }>()
    for (const [path, entry] of this.entries) {
      if (!path.startsWith(prefix) || path === target) continue
      const rest = path.slice(prefix.length)
      const name = rest.includes('/') ? rest.slice(0, rest.indexOf('/')) : rest
      if (out.has(name)) continue
      const childPath = `${prefix}${name}`
      const isDirectory = rest.includes('/') || entry.kind === 'dir'
      out.set(name, { name, type: isDirectory ? 'directory' : 'file', target: childPath })
    }
    return [...out.values()]
  }

  private mkdirp(dir: string): void {
    if (dir === '/' || dir === '.') return
    if (this.entries.get(dir)?.kind === 'dir') return
    this.mkdirp(dirname(dir))
    this.entries.set(dir, { kind: 'dir' })
  }
}

const WS = '/ws'
const STATE = '/state'
const SESSION = { id: 's1', header: { cwd: WS } } as unknown as Session

interface Bench {
  fs: FakeFs
  pad: CanvasService
  board: CanvasBoardService
}

/** One board service over a fresh fake filesystem — a backend that does not confine. */
function harness(removeTree?: (fs: FakeFs, path: string) => Promise<void>): Bench {
  const fs = new FakeFs()
  const ctx = { fs, emit() {} } as unknown as Context
  const pad = new CanvasService(ctx)
  ;(ctx as { canvasStore?: CanvasService }).canvasStore = pad
  const remove = removeTree ?? (async (target: FakeFs, path: string) => { target.removeTree(path) })
  return { fs, pad, board: new CanvasBoardService(ctx, { stateRoot: STATE }, path => remove(fs, path)) }
}

/**
 * One service pair over a confining fake plus the policy home: the caller's
 * session resolves the mode and id; the deployment default is workspace-write.
 */
function confiningHarness(mode: 'workspace-write' | 'read-only' = 'workspace-write'): Bench {
  const fs = new FakeFs()
  fs.sandboxMode = mode
  const sandboxPolicy = {
    resolve: (request?: { session?: { id: string; header: { cwd: string } } }) => ({
      mode,
      workspaceRoot: request?.session?.header.cwd ?? HOST_CWD,
      ...(request?.session === undefined ? {} : { sessionId: request.session.id }),
    }),
  }
  const ctx = { fs, get: (key: string) => key === 'sandboxPolicy' ? sandboxPolicy : undefined } as unknown as Context
  const pad = new CanvasService(ctx)
  ;(ctx as { canvasStore?: CanvasService }).canvasStore = pad
  return { fs, pad, board: new CanvasBoardService(ctx, { stateRoot: STATE }) }
}

/** Create one board and unwrap the success half (tests fail loud otherwise). */
async function createBoard(board: CanvasBoardService, title = '为什么人们不愿表达异议'): Promise<CanvasBoard> {
  const created = await board.createCanvas({ title, attachedWorkspaces: [WS] }, SESSION)
  if (!created.ok) throw new Error(`expected a created canvas, got ${created.error}`)
  return created.board
}

/** Read one board back and unwrap it. */
async function readBoard(board: CanvasBoardService, canvasId: string): Promise<CanvasBoard> {
  const read = await board.readBoard({ canvasId })
  if (!read.ok) throw new Error(`expected a readable board, got ${read.error}`)
  return read.board
}

it('shares only kept text from the durable binding and rejects stale edits and previous bindings', async () => {
  const { board } = harness()
  const shared = await createBoard(board)
  const personal = await createBoard(board, 'Private')
  await board.putCard({ canvasId: shared.id, kind: 'fragment', content: { kind: 'text', text: 'First'  } }, SESSION)
  await board.putCard({ canvasId: shared.id, kind: 'fragment', content: { kind: 'text', text: 'Archived'  } }, SESSION)
  const [first, archived] = (await readBoard(board, shared.id)).cards
  await board.patchCard({ canvasId: shared.id, cardId: archived!.id, status: 'archived' }, SESSION)
  expect(await board.sharedBoard(SESSION.id)).toBeNull()
  await board.bindSession({ canvasId: shared.id }, SESSION)
  expect(await board.projectBindings(['other'])).toEqual([])
  expect(await board.projectBindings([String(SESSION.id), String(SESSION.id)])).toEqual([
    { sessionId: String(SESSION.id), canvasId: shared.id },
  ])
  expect(await board.sharedBoard(SESSION.id)).toEqual({ id: shared.id, title: shared.title,
    cards: [{ id: first!.id, text: 'First', kind: 'fragment', category: '' }] })
  const edit = { canvasId: shared.id, cardId: first!.id, expectedText: 'First', text: 'Second' }
  expect(await board.editSharedCard(edit, SESSION)).toBe(true)
  expect(await board.editSharedCard({ ...edit, text: 'Late' }, SESSION)).toBe(false)
  await board.bindSession({ canvasId: personal.id }, SESSION)
  expect(await board.editSharedCard({ ...edit, expectedText: 'Second' }, SESSION)).toBe(false)
  expect((await readBoard(board, shared.id)).cards[0]!.text).toBe('Second')
})

it('follows the bound board and its versions without sending card payloads', async () => {
  const { board } = harness()
  const shared = await createBoard(board)
  const personal = await createBoard(board, 'Private')
  await board.putCard({ canvasId: shared.id, kind: 'fragment', content: { kind: 'text', text: 'First' } }, SESSION)
  const first = (await readBoard(board, shared.id)).cards[0]!
  const controller = new AbortController()
  const stream = board.followSharedBoard(SESSION.id, controller.signal)[Symbol.asyncIterator]()
  expect((await stream.next()).value).toEqual({ baseline: true, canvasId: null, version: null })

  const boundPending = stream.next()
  await board.bindSession({ canvasId: shared.id }, SESSION)
  const bound = await boundPending
  expect(bound.value).toMatchObject({ baseline: false, canvasId: shared.id })
  expect(bound.value?.version).toEqual(expect.any(String))

  const editPending = stream.next()
  expect(await board.editSharedCard({ canvasId: shared.id, cardId: first.id, expectedText: 'First', text: 'Second' }, SESSION)).toBe(true)
  const edited = await editPending
  expect(edited.value?.canvasId).toBe(shared.id)
  expect(edited.value?.version).not.toBe(bound.value?.version)

  const movedPending = stream.next()
  await board.bindSession({ canvasId: personal.id }, SESSION)
  expect((await movedPending).value?.canvasId).toBe(personal.id)
  controller.abort()
  expect((await stream.next()).done).toBe(true)
})

describe('CanvasBoardService.createCanvas + readBoard', () => {
  it('round-trips a new board with a state-dir-shaped id', async () => {
    const { board } = harness()
    const created = await createBoard(board)
    expect(created.id).toMatch(/^canvas_[a-z0-9]+$/)
    expect(created).toMatchObject({
      title: '为什么人们不愿表达异议',
      attachedWorkspaces: [WS],
      chat: { sessionId: null },
      cards: [],
      archivedAt: null,
      stats: { proposed: { accepted: 0, rejected: 0 }, kindCounts: {} },
    })
    expect(await readBoard(board, created.id)).toEqual(created)
  })

  it('refuses an empty title', async () => {
    const { board } = harness()
    expect(await board.createCanvas({ title: '   ' }, SESSION)).toEqual({ ok: false, error: 'invalid-name' })
  })

  it('reports a missing board and refuses an id that would escape the state root', async () => {
    const { board } = harness()
    expect(await board.readBoard({ canvasId: 'canvas_01234567abcdefgh' })).toEqual({ ok: false, error: 'missing' })
    expect(await board.readBoard({ canvasId: '../etc' })).toEqual({ ok: false, error: 'invalid-name' })
    expect(await board.putCard({ canvasId: '../etc', kind: 'fragment', content: { kind: 'text', text: 'x'  } }, SESSION))
      .toEqual({ ok: false, error: 'invalid-name' })
  })

  it('reports a corrupt canvas.json instead of rewriting it', async () => {
    const { fs, board } = harness()
    const created = await createBoard(board)
    fs.seed(`${STATE}/${created.id}/canvas.json`, '{ not json')
    const writesBefore = fs.policies.length
    expect(await board.readBoard({ canvasId: created.id })).toEqual({ ok: false, error: 'io' })
    expect(await board.putCard({ canvasId: created.id, kind: 'fragment', content: { kind: 'text', text: 'x'  } }, SESSION))
      .toEqual({ ok: false, error: 'io' })
    // The corrupt file survived — the mutation refused to clobber it.
    expect(fs.policies).toHaveLength(writesBefore)
  })
})

describe('CanvasBoardService.listCanvases', () => {
  it('reports an empty state root rather than failing', async () => {
    const { board } = harness()
    expect(await board.listCanvases()).toEqual({ items: [] })
  })

  it('lists newest-active first and skips foreign directories and corrupt files', async () => {
    const { fs, board } = harness()
    const first = await createBoard(board, 'first')
    const second = await createBoard(board, 'second')
    // first is older: a mutation on it makes it the most recently active.
    await board.putCard({ canvasId: first.id, kind: 'fragment', content: { kind: 'text', text: 'revived'  } }, SESSION)
    fs.seed(`${STATE}/not-a-canvas/canvas.json`, '{}')
    fs.seed(`${STATE}/canvas_broken01abcd/canvas.json`, '{ nope')
    const listed = await board.listCanvases()
    expect(listed.items.map(item => item.title)).toEqual(['first', 'second'])
    expect(listed.items[0]).toMatchObject({ id: first.id, cardCount: 1, openQuestions: 0, archivedAt: null })
  })
})

describe('CanvasBoardService.putCard', () => {
  it('adds a kept user card and feeds the kind counts', async () => {
    const { board } = harness()
    const created = await createBoard(board)
    const put = await board.putCard({ canvasId: created.id, kind: 'fragment', content: { kind: 'text', text: '  沉默并不总是因为恐惧  '  } }, SESSION)
    if (!put.ok) throw new Error('expected the card to land')
    expect(put.board.cards).toHaveLength(1)
    expect(put.board.cards[0]).toMatchObject({
      kind: 'fragment', text: '沉默并不总是因为恐惧', status: 'kept', createdBy: 'user', comments: [],
    })
    expect(put.board.cards[0]?.question).toBeUndefined()
    expect(put.board.stats.kindCounts).toEqual({ fragment: 1 })
  })

  it('starts a question card open', async () => {
    const { board } = harness()
    const created = await createBoard(board)
    const put = await board.putCard({ canvasId: created.id, kind: 'question', content: { kind: 'text', text: '不表达是因为害怕吗？'  } }, SESSION)
    if (!put.ok) throw new Error('expected the card to land')
    expect(put.board.cards[0]?.question).toEqual({ state: 'open' })
  })

  it('refuses an empty text and a foreign kind', async () => {
    const { board } = harness()
    const created = await createBoard(board)
    expect(await board.putCard({ canvasId: created.id, kind: 'fragment', content: { kind: 'text', text: '   '  } }, SESSION))
      .toEqual({ ok: false, error: 'invalid-name' })
    expect(await board.putCard({ canvasId: created.id, kind: 'misc' as never, content: { kind: 'text', text: 'x'  } }, SESSION))
      .toEqual({ ok: false, error: 'invalid-name' })
  })

  it('takes a handwriting-only card and roundtrips the shared document', async () => {
    const { board } = harness()
    const created = await createBoard(board)
    const put = await board.putCard({ canvasId: created.id, kind: 'fragment', content: { kind: 'handwriting', document: HANDWRITING } }, SESSION)
    if (!put.ok) throw new Error('expected the handwriting to land')
    expect(put.board.cards[0]?.text).toBe('')
    expect(put.board.cards[0]?.handwriting).toEqual(HANDWRITING)
    const reread = await readBoard(board, created.id)
    expect(reread.cards[0]?.handwriting).toEqual(HANDWRITING)
  })

  it('refuses empty or malformed handwriting', async () => {
    const { board } = harness()
    const created = await createBoard(board)
    expect(await board.putCard({ canvasId: created.id, kind: 'fragment', content: { kind: 'handwriting', document: { ...HANDWRITING, strokes: [] } } }, SESSION))
      .toEqual({ ok: false, error: 'invalid-name' })
    expect(await board.putCard({ canvasId: created.id, kind: 'fragment', content: { kind: 'handwriting', document: { ...HANDWRITING, width: 100 } } }, SESSION))
      .toEqual({ ok: false, error: 'invalid-name' })
  })
})

describe('CanvasBoardService.patchCard', () => {
  it('keeps content through metadata edits and replaces handwriting wholesale', async () => {
    const { board } = harness()
    const created = await createBoard(board)
    const put = await board.putCard({ canvasId: created.id, kind: 'fragment', content: { kind: 'handwriting', document: HANDWRITING } }, SESSION)
    if (!put.ok) throw new Error('expected the card to land')
    const cardId = put.board.cards[0]!.id

    const archived = await board.patchCard({ canvasId: created.id, cardId, status: 'archived' }, SESSION)
    if (!archived.ok) throw new Error('expected the metadata patch to land')
    expect(archived.board.cards[0]?.handwriting).toEqual(HANDWRITING)

    const document = { ...HANDWRITING, strokes: [...HANDWRITING.strokes, { ...HANDWRITING.strokes[0]!, id: 's2' }] }
    const redrawn = await board.patchCard({ canvasId: created.id, cardId, content: { kind: 'handwriting', document } }, SESSION)
    if (!redrawn.ok) throw new Error('expected the handwriting patch to land')
    expect(redrawn.board.cards[0]?.handwriting).toEqual(document)
    expect(redrawn.board.cards[0]?.text).toBe('')
  })

  it('refuses to erase a handwriting-only card into an empty card', async () => {
    const { board } = harness()
    const created = await createBoard(board)
    const put = await board.putCard({ canvasId: created.id, kind: 'fragment', content: { kind: 'handwriting', document: HANDWRITING } }, SESSION)
    if (!put.ok) throw new Error('expected the card to land')
    const cardId = put.board.cards[0]!.id
    const cleared = await board.patchCard({ canvasId: created.id, cardId, content: { kind: 'handwriting', document: { ...HANDWRITING, strokes: [] } } }, SESSION)
    expect(cleared).toEqual({ ok: false, error: 'invalid-name' })
    expect((await readBoard(board, created.id)).cards[0]?.handwriting).toEqual(HANDWRITING)
  })


  it('edits text and refuses an empty replacement', async () => {
    const { board } = harness()
    const created = await createBoard(board)
    const put = await board.putCard({ canvasId: created.id, kind: 'fragment', content: { kind: 'text', text: '初稿'  } }, SESSION)
    if (!put.ok) throw new Error('expected the card to land')
    const cardId = put.board.cards[0]!.id
    const patched = await board.patchCard({ canvasId: created.id, cardId, content: { kind: 'text', text: '改过的'  } }, SESSION)
    if (!patched.ok) throw new Error('expected the patch to land')
    expect(patched.board.cards[0]?.text).toBe('改过的')
    expect(await board.patchCard({ canvasId: created.id, cardId, content: { kind: 'text', text: '  '  } }, SESSION))
      .toEqual({ ok: false, error: 'invalid-name' })
    expect(await board.patchCard({ canvasId: created.id, cardId: 'c_nope', content: { kind: 'text', text: 'x'  } }, SESSION))
      .toEqual({ ok: false, error: 'missing' })
  })

  it('counts the ghost verdicts: proposed → kept is accepted, → archived is rejected', async () => {
    const { fs, board } = harness()
    const created = await createBoard(board)
    // Two proposed cards land the way M3's agent path will: planted directly.
    const current = await readBoard(board, created.id)
    const now = new Date().toISOString()
    const withProposed: CanvasBoard = {
      ...current,
      cards: [
        { id: 'c_a', kind: 'reference', text: '效能假说综述', status: 'proposed', comments: [], createdBy: 'agent', createdAt: now, updatedAt: now },
        { id: 'c_b', kind: 'fragment', text: '反例笔记', status: 'proposed', comments: [], createdBy: 'agent', createdAt: now, updatedAt: now },
      ],
    }
    const read = await board.readBoard({ canvasId: created.id })
    if (!read.ok) throw new Error('expected a readable board')
    await fs.writeText(`${STATE}/${created.id}/canvas.json`, `${JSON.stringify(withProposed)}\n`, { kind: 'replaceIfVersion', version: read.version })

    const accepted = await board.patchCard({ canvasId: created.id, cardId: 'c_a', status: 'kept' }, SESSION)
    if (!accepted.ok) throw new Error('expected accept to land')
    expect(accepted.board.stats.proposed).toEqual({ accepted: 1, rejected: 0 })
    expect(accepted.board.stats.kindCounts).toEqual({ reference: 1, fragment: 1 })

    const rejected = await board.patchCard({ canvasId: created.id, cardId: 'c_b', status: 'archived' }, SESSION)
    if (!rejected.ok) throw new Error('expected reject to land')
    expect(rejected.board.stats.proposed).toEqual({ accepted: 1, rejected: 1 })
    // Rejection archives, never deletes — the card is still on the board.
    expect(rejected.board.cards).toHaveLength(2)
    expect(rejected.board.stats.kindCounts).toEqual({ reference: 1 })
  })

  it('does not count a kept → archived transition as a ghost verdict', async () => {
    const { board } = harness()
    const created = await createBoard(board)
    const put = await board.putCard({ canvasId: created.id, kind: 'fragment', content: { kind: 'text', text: '自己的卡'  } }, SESSION)
    if (!put.ok) throw new Error('expected the card to land')
    const archived = await board.patchCard({ canvasId: created.id, cardId: put.board.cards[0]!.id, status: 'archived' }, SESSION)
    if (!archived.ok) throw new Error('expected archive to land')
    expect(archived.board.stats.proposed).toEqual({ accepted: 0, rejected: 0 })
    expect(archived.board.stats.kindCounts).toEqual({})
  })

  it('settles a question answered; refuses a foreign status', async () => {
    const { board } = harness()
    const created = await createBoard(board)
    const put = await board.putCard({ canvasId: created.id, kind: 'question', content: { kind: 'text', text: '为什么？'  } }, SESSION)
    if (!put.ok) throw new Error('expected the card to land')
    const cardId = put.board.cards[0]!.id
    const settled = await board.patchCard({ canvasId: created.id, cardId, question: { state: 'answered' } }, SESSION)
    if (!settled.ok) throw new Error('expected settle to land')
    expect(settled.board.cards[0]?.question).toEqual({ state: 'answered' })
    expect(await board.patchCard({ canvasId: created.id, cardId, status: 'deleted' as never }, SESSION))
      .toEqual({ ok: false, error: 'invalid-name' })
  })
})

describe('CanvasBoardService.proposeCard live + markSeen', () => {
  it('lands a live agent card kept and 新; opening one, archiving one and 全部标为已看 each clear the mark', async () => {
    const { board } = harness()
    const created = await createBoard(board)
    const ids: string[] = []
    for (const text of ['一', '二', '三', '四']) {
      const live = await board.proposeCard({ canvasId: created.id, kind: 'fragment', text, live: true }, SESSION)
      if (!live.ok) throw new Error('expected the card to land')
      ids.push(live.board.cards[live.board.cards.length - 1]!.id)
    }
    const ghost = await board.proposeCard({ canvasId: created.id, kind: 'fragment', text: '幽灵' }, SESSION)
    if (!ghost.ok) throw new Error('expected the ghost to land')
    const byId = (b: CanvasBoard, id: string) => b.cards.find(card => card.id === id)!
    expect(byId(ghost.board, ids[0]!)).toMatchObject({ status: 'kept', createdBy: 'agent', unseen: true })
    expect(ghost.board.cards[ghost.board.cards.length - 1]!.unseen).toBeUndefined()

    const one = await board.markSeen({ canvasId: created.id, cardIds: [ids[0]!] }, SESSION)
    if (!one.ok) throw new Error('expected markSeen to land')
    expect(byId(one.board, ids[0]!).unseen).toBeUndefined()
    expect(byId(one.board, ids[1]!).unseen).toBe(true)

    const archived = await board.patchCard({ canvasId: created.id, cardId: ids[1]!, status: 'archived' }, SESSION)
    if (!archived.ok) throw new Error('expected archive to land')
    expect(byId(archived.board, ids[1]!).unseen).toBeUndefined()

    const all = await board.markSeen({ canvasId: created.id }, SESSION)
    if (!all.ok) throw new Error('expected markSeen to land')
    expect(all.board.cards.filter(card => card.unseen === true)).toEqual([])
    // Nothing left to clear: a no-op answers missing rather than rewriting the file.
    expect(await board.markSeen({ canvasId: created.id }, SESSION)).toEqual({ ok: false, error: 'missing' })
  })

  it('reads the mark tolerantly: kept on a live card, dropped on an archived one or a non-true value', () => {
    const card = (id: string, status: string, unseen: unknown) => ({ id, kind: 'fragment', text: id, status, createdBy: 'agent', unseen })
    const read = normalizeBoard({
      id: 'b', title: 't',
      cards: [card('a', 'kept', true), card('b', 'archived', true), card('c', 'kept', 'yes')],
    }, 'b', '2026-10-05T00:00:00.000Z')
    expect(read?.cards.map(c => c.unseen)).toEqual([true, undefined, undefined])
  })
})

describe('CanvasBoardService.addComment', () => {
  it('appends a user comment without touching the question state', async () => {
    const { board } = harness()
    const created = await createBoard(board)
    const put = await board.putCard({ canvasId: created.id, kind: 'question', content: { kind: 'text', text: '为什么？'  } }, SESSION)
    if (!put.ok) throw new Error('expected the card to land')
    const commented = await board.addComment({ canvasId: created.id, cardId: put.board.cards[0]!.id, text: '我自己先记一笔' }, SESSION)
    if (!commented.ok) throw new Error('expected the comment to land')
    expect(commented.board.cards[0]?.comments).toHaveLength(1)
    expect(commented.board.cards[0]?.comments[0]).toMatchObject({ author: 'user', text: '我自己先记一笔' })
    expect(commented.board.cards[0]?.question).toEqual({ state: 'open' })
  })

  it('moves an open question to exploring on an AGENT comment (the §4 rule), never to answered', async () => {
    const { board } = harness()
    const created = await createBoard(board)
    const put = await board.putCard({ canvasId: created.id, kind: 'question', content: { kind: 'text', text: '为什么？'  } }, SESSION)
    if (!put.ok) throw new Error('expected the card to land')
    const commented = await board.addComment({ canvasId: created.id, cardId: put.board.cards[0]!.id, text: '这里隐含一个假设', author: 'agent' }, SESSION)
    if (!commented.ok) throw new Error('expected the comment to land')
    expect(commented.board.cards[0]?.question).toEqual({ state: 'exploring' })
    // A second agent comment does not push it further — answered is the user's.
    const again = await board.addComment({ canvasId: created.id, cardId: put.board.cards[0]!.id, text: '再追问一层', author: 'agent' }, SESSION)
    if (!again.ok) throw new Error('expected the comment to land')
    expect(again.board.cards[0]?.question).toEqual({ state: 'exploring' })
  })

  it('refuses an empty comment and a missing card', async () => {
    const { board } = harness()
    const created = await createBoard(board)
    const put = await board.putCard({ canvasId: created.id, kind: 'fragment', content: { kind: 'text', text: 'x'  } }, SESSION)
    if (!put.ok) throw new Error('expected the card to land')
    expect(await board.addComment({ canvasId: created.id, cardId: put.board.cards[0]!.id, text: ' ' }, SESSION))
      .toEqual({ ok: false, error: 'invalid-name' })
    expect(await board.addComment({ canvasId: created.id, cardId: 'c_nope', text: 'x' }, SESSION))
      .toEqual({ ok: false, error: 'missing' })
  })
})

describe('CanvasBoardService.archiveCanvas', () => {
  it('hides a canvas and restores it; archiving keeps the file', async () => {
    const { board } = harness()
    const created = await createBoard(board)
    const archived = await board.archiveCanvas({ canvasId: created.id, archived: true }, SESSION)
    if (!archived.ok) throw new Error('expected archive to land')
    expect(archived.board.archivedAt).not.toBeNull()
    expect((await board.listCanvases()).items[0]?.archivedAt).not.toBeNull()
    const restored = await board.archiveCanvas({ canvasId: created.id, archived: false }, SESSION)
    if (!restored.ok) throw new Error('expected restore to land')
    expect(restored.board.archivedAt).toBeNull()
    // And the board content rode through both transitions untouched.
    expect(await readBoard(board, created.id)).toMatchObject({ title: '为什么人们不愿表达异议' })
  })
})

describe('CanvasBoardService.deleteCanvas', () => {
  it('removes the canvas directory and clears every session focus on it', async () => {
    const { fs, board } = harness()
    const kept = await createBoard(board, '留着')
    const gone = await createBoard(board, '删掉')
    await board.focusCanvas({ canvasId: gone.id }, SESSION)
    expect(await board.deleteCanvas({ canvasId: gone.id }, SESSION)).toEqual({ ok: true })
    expect(await board.readBoard({ canvasId: gone.id })).toEqual({ ok: false, error: 'missing' })
    expect(await fs.stat(`${STATE}/${gone.id}`).catch(() => undefined)).toBeUndefined()
    expect(board.focusedCanvasId(SESSION)).toBeUndefined()
    expect((await board.listCanvases()).items.map(item => item.id)).toEqual([kept.id])
  })

  it('refuses a missing canvas and an unusable id', async () => {
    const { board } = harness()
    expect(await board.deleteCanvas({ canvasId: 'canvas_01234567abcdefgh' }, SESSION))
      .toEqual({ ok: false, error: 'missing' })
    expect(await board.deleteCanvas({ canvasId: '../etc' }, SESSION))
      .toEqual({ ok: false, error: 'invalid-name' })
  })

  it('reports io when the removal throws or leaves the file behind', async () => {
    const throwing = harness(async () => { throw new Error('EACCES') })
    const first = await createBoard(throwing.board)
    expect(await throwing.board.deleteCanvas({ canvasId: first.id }, SESSION))
      .toEqual({ ok: false, error: 'io' })
    // A mount node cannot reach: rm "succeeds" on a path that is not there.
    const unreachable = harness(async () => {})
    const second = await createBoard(unreachable.board)
    expect(await unreachable.board.deleteCanvas({ canvasId: second.id }, SESSION))
      .toEqual({ ok: false, error: 'io' })
    expect(await readBoard(unreachable.board, second.id)).toMatchObject({ id: second.id })
  })

  it('stays fail-closed under read-only', async () => {
    const { board } = confiningHarness('read-only')
    expect(await board.deleteCanvas({ canvasId: 'canvas_01234567abcdefgh' }, SESSION))
      .toEqual({ ok: false, error: 'denied' })
  })
})

describe('CanvasBoardService.deleteCard', () => {
  it('removes the card and every link touching it', async () => {
    const { board } = harness()
    const created = await createBoard(board)
    const ids: string[] = []
    for (const text of ['一', '二', '三']) {
      const put = await board.putCard({ canvasId: created.id, kind: 'fragment', content: { kind: 'text', text } }, SESSION)
      if (!put.ok) throw new Error('expected a card')
      ids.push(put.board.cards.at(-1)!.id)
    }
    const [a, b, c] = ids as [string, string, string]
    await board.setLayout({ canvasId: created.id, links: [{ from: a, to: b }, { from: b, to: c }, { from: a, to: c }] }, SESSION)
    const deleted = await board.deleteCard({ canvasId: created.id, cardId: b }, SESSION)
    if (!deleted.ok) throw new Error('expected the delete to land')
    expect(deleted.board.cards.map(card => card.text)).toEqual(['一', '三'])
    expect(deleted.board.links).toEqual([{ from: a, to: c }])
  })

  it('reports a card that is not there', async () => {
    const { board } = harness()
    const created = await createBoard(board)
    expect(await board.deleteCard({ canvasId: created.id, cardId: 'c_nope' }, SESSION))
      .toEqual({ ok: false, error: 'missing' })
  })
})

describe('the whole-board version guard', () => {
  it('re-reads and re-applies once on a stale write — never an unconditional overwrite', async () => {
    const { fs, board } = harness()
    const created = await createBoard(board)
    // An external writer moves the file between our read and our write.
    const read = await board.readBoard({ canvasId: created.id })
    if (!read.ok) throw new Error('expected a readable board')
    const external: CanvasBoard = {
      ...read.board,
      cards: [{ id: 'c_ext', kind: 'fragment', text: '另一个窗口加的', status: 'kept', comments: [], createdBy: 'user', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }],
    }
    await fs.writeText(`${STATE}/${created.id}/canvas.json`, `${JSON.stringify(external)}\n`, { kind: 'replaceIfVersion', version: read.version })
    const put = await board.putCard({ canvasId: created.id, kind: 'question', content: { kind: 'text', text: '这边的问题'  } }, SESSION)
    if (!put.ok) throw new Error('expected the retry to land')
    // Both cards survive: the mutation re-applied onto the fresh board.
    expect(put.board.cards.map(card => card.text)).toEqual(['另一个窗口加的', '这边的问题'])
    expect(put.board.stats.kindCounts).toEqual({ fragment: 1, question: 1 })
  })
})


describe('CanvasBoardService fencing', () => {
  it('re-roots the fence at the state dir: the session resolves mode and id, never the boundary', async () => {
    const { fs, board } = confiningHarness()
    expect(await board.createCanvas({ title: '主题' }, SESSION)).toMatchObject({ ok: true })
    expect(fs.policies).toEqual([
      { mode: 'workspace-write', workspaceRoot: STATE, sessionId: 's1' },
    ])
  })

  it('stays fail-closed under read-only: the mode the session resolves still denies', async () => {
    const { board } = confiningHarness('read-only')
    expect(await board.createCanvas({ title: '主题' }, SESSION))
      .toEqual({ ok: false, error: 'denied' })
  })

  it('writes inside the state root for a session whose own workspace is elsewhere', async () => {
    const { fs, board } = confiningHarness()
    const foreign = { id: 's2', header: { cwd: '/other-ws' } } as unknown as Session
    // Deployment-level state is every session's to reach; the boundary is the
    // state dir itself, so a foreign workspace is not a denial here (it is
    // the pad service that denies this same session).
    expect(await board.createCanvas({ title: '主题' }, foreign)).toMatchObject({ ok: true })
    expect(fs.policies[0]).toMatchObject({ workspaceRoot: STATE, sessionId: 's2' })
  })

  it('carries no policy at all when the mounted filesystem does not confine', async () => {
    const { fs, board } = harness()
    await board.createCanvas({ title: '主题' }, SESSION)
    expect(fs.policies).toEqual([undefined])
  })
})

describe('CanvasBoardService.focusCanvas', () => {
  it('records the open canvas per session and answers it back', async () => {
    const { board } = harness()
    const created = await createBoard(board)
    expect(board.focusedCanvasId(SESSION)).toBeUndefined()
    expect(await board.focusCanvas({ canvasId: created.id }, SESSION)).toEqual({ ok: true })
    expect(board.focusedCanvasId(SESSION)).toBe(created.id)
    // Another session has its own focus, or none.
    const other = { id: 's2', header: { cwd: WS } } as unknown as Session
    expect(board.focusedCanvasId(other)).toBeUndefined()
  })

  it('refuses a missing canvas and an unusable id', async () => {
    const { board } = harness()
    expect(await board.focusCanvas({ canvasId: 'canvas_01234567abcdefgh' }, SESSION))
      .toEqual({ ok: false, error: 'missing' })
    expect(await board.focusCanvas({ canvasId: '../etc' }, SESSION))
      .toEqual({ ok: false, error: 'invalid-name' })
  })
})

describe('the raised card cap (0.4.3)', () => {
  it('a pasted 256KB document lands whole, and the next char truncates', async () => {
    const { board } = harness()
    const created = await createBoard(board)
    const exact = '长'.repeat(256_000)
    const put = await board.putCard({ canvasId: created.id, kind: 'document', content: { kind: 'text', text: exact  } }, SESSION)
    if (!put.ok) throw new Error('expected the card to land')
    expect(put.board.cards[0]?.text).toBe(exact)
    const over = '长'.repeat(256_001)
    const putOver = await board.putCard({ canvasId: created.id, kind: 'document', content: { kind: 'text', text: over  } }, SESSION)
    if (!putOver.ok) throw new Error('expected the card to land')
    expect(putOver.board.cards[1]?.text).toHaveLength(256_000)
  })
})
