import { expect, it, vi } from 'vitest'
import { ProjectCatalog } from '../src/catalog.ts'
import { history, visible, type HistoryHost } from '../src/history.ts'
import { ownerRequest } from '../src/tool.ts'

const signal = new AbortController().signal
const sessions = [{ id: 'a', title: '学习记录', updatedAt: 5 }]
const book = { mode: 'learning', id: 'math/book' }

it('lists without reading outlines, then resolves a chapter outside the quote and after the first twenty headings', async () => {
  const catalog = new ProjectCatalog()
  const outline = vi.fn(async () => Array.from({ length: 32 }, (_, i) => ({ n: i + 1, title: 'Chapter ' + (i + 1) })))
  const entry = { ...book, title: '线性代数', detail: 'Introduction to Linear Algebra', sessionIds: ['hidden', 'a'], outline }
  catalog.register({ mode: 'writing', async list() { return [{ id: 'book', title: 'AI 心理学' }] } })
  const unregister = catalog.register({ mode: 'learning', async list() { return [entry] } })
  catalog.register({ mode: 'learning', async list() { return [] } })()
  expect(await catalog.find({ query: 'LinearAlgebra' }, sessions, signal)).toMatchObject({
    total: 1, items: [{ ...book, title: '线性代数', sessionIds: ['a'] }],
  })
  expect(outline).not.toHaveBeenCalled()
  expect(await catalog.find({ ...book, chapter: 28 }, sessions, signal)).toMatchObject({
    items: [{ outline: { total: 1, items: [{ n: 28, title: 'Chapter 28' }] } }],
  })
  unregister()
  expect(await catalog.find(book, sessions, signal)).toHaveProperty('error')
  expect(outline).toHaveBeenCalledOnce()
})

it('isolates unavailable providers, drops detached results and limits pages', async () => {
  const catalog = new ProjectCatalog()
  const dispose = catalog.register({ mode: 'broken', async list() { dispose(); return [{ id: 'old', title: 'old' }] } })
  catalog.register({ mode: 'offline', async list() { throw Error('private error') } })
  catalog.register({ mode: 'custom', async list() { return Array.from({ length: 11 }, (_, i) => ({ id: String(i), title: 'demo' })) } })
  expect(await catalog.find({}, sessions, signal)).toMatchObject({ unavailable: ['broken', 'offline'], nextOffset: 10, total: 11 })
  expect(await catalog.find({ offset: 10 }, sessions, signal)).toMatchObject({ items: [{ id: '10' }] })
  await expect(catalog.find({}, sessions, AbortSignal.abort())).rejects.toThrow()
})

it('accepts a direct owner turn only, never a viewer, Room wakeup, assignment or stale request', () => {
  const start = { type: 'turn/start', data: {} }
  const source = { kind: 'user', rpcId: 'ordinary' }
  const request = { type: 'user/message', data: { source } }
  expect(ownerRequest([start, request])).toBe(true)
  for (const change of [{ principal: {} }, { kind: 'room-help' }, { rpcId: 'workbench-assign/a/n' }, { rpcId: '' }]) {
    expect(ownerRequest([start, { ...request, data: { source: { ...source, ...change } } }])).toBe(false)
  }
  expect(ownerRequest([start, request, request])).toBe(false)
  expect(ownerRequest([start, request, { type: 'turn/end', data: {} }])).toBe(false)
  expect(ownerRequest([start, request, start])).toBe(false)
})

it('limits discovery to other visible conversations, even if hidden IDs are guessed', async () => {
  const rows = [
    { sessionId: 'a', projections: { values: { title: '学习记录' } } }, { sessionId: 'personal' },
    { sessionId: 'other', projections: { values: { agentPreset: 'dsh-personal' } } },
    { sessionId: 'side', origin: 'side' }, { sessionId: 'sub', origin: 'subagent' }, { sessionId: 'archive' },
  ]
  const host: HistoryHost = {
    controller: { list: async () => ({ items: rows.map(row => ({ ...row, updatedAt: 5, blank: false })) }) },
    registry: { archivedSessionIds: ['archive'] },
  }
  expect(await visible(host, 'personal', signal)).toEqual(sessions)
  expect(await visible({ controller: host.controller }, 'personal', signal)).toBeUndefined()
  expect(await history(host, sessions, { query: '学习' }, signal)).toMatchObject({ searchUnavailable: true, titles: { total: 1 } })
})

function fixture() {
  const text = (value: string) => ({ type: 'text', text: value })
  const events = [
    { seq: 0, type: 'user/message', data: { source: { kind: 'user' }, content: [text('消元法练习')] } },
    { seq: 1, type: 'user/message', data: { source: { kind: 'plugin' }, content: [text('hidden')] } },
    { seq: 2, type: 'tool/result', data: { message: { content: [text('hidden')] } } },
    { seq: 3, type: 'assistant/message', data: { message: { content: [
      { type: 'reasoning', text: 'hidden' }, { type: 'tool-call', text: 'hidden' }, text('先消元'),
    ] } } },
  ].map(row => ({ time: 1, ...row }))
  const readSurface = vi.fn(async (id: string) => ({ session: { id }, events }))
  const searchSessions = vi.fn(async () => ({
    items: ['hidden', 'a'].map(id => ({ header: { id }, bestMatch: { seq: 0, snippet: 'hidden' } })),
  }))
  const host = { registry: { archivedSessionIds: [] as string[] }, query: { searchSessions, readSurface } }
  return { host, readSurface, searchSessions }
}

it('filters before and after full text search and only returns current, plain message blocks', async () => {
  const { host, readSurface, searchSessions } = fixture()
  const hits = await history(host, sessions, { query: '消元法' }, signal)
  expect(hits).toMatchObject({ messages: [{ seq: 0, text: '消元法练习' }] })
  expect(searchSessions).toHaveBeenCalledWith(expect.objectContaining({
    sessionFilters: [{ kind: 'id', values: ['a'] }],
  }), { signal })
  expect(readSurface).toHaveBeenCalledExactlyOnceWith('a')
  expect(JSON.stringify(hits)).not.toContain('hidden')
  const recent = await history(host, sessions, { sessionId: 'a' }, signal)
  expect(recent).toMatchObject({ total: 2, items: [{ seq: 3, text: '先消元' }, { seq: 0 }] })
  expect(JSON.stringify(recent)).not.toContain('hidden')
  expect(await history(host, sessions, { sessionId: 'a', seq: 2 }, signal)).toHaveProperty('error')
  expect(await history(host, sessions, { sessionId: 'a', seq: 0 }, signal)).toMatchObject({ text: '消元法练习' })
})

it('denies unknown or newly archived targets before reading any message', async () => {
  const { host, readSurface } = fixture()
  host.registry.archivedSessionIds.push('a')
  for (const sessionId of ['a', 'guess']) {
    expect(await history(host, sessions, { sessionId }, signal)).toHaveProperty('error')
  }
  expect(readSurface).not.toHaveBeenCalled()
})

it('finds Chinese substrings missed by unicode61 in bounded pages, including older conversations', async () => {
  const { host, readSurface, searchSessions } = fixture()
  searchSessions.mockResolvedValue({ items: [] })
  const older = Array.from({ length: 11 }, (_, i) => ({ ...sessions[0]!, id: String(i) }))
  const first = await history(host, older, { query: '消元法' }, signal)
  expect(first).toMatchObject({ nextOffset: 10 })
  expect(readSurface).toHaveBeenCalledTimes(10)
  const next = await history(host, older, { query: '消元法', offset: 10 }, signal)
  expect(next).toMatchObject({ messages: [{ session: { id: '10' }, text: '消元法练习' }] })
})

it('keeps the current station lookup separate from on-demand chapter listings', async () => {
  const outline = vi.fn(async () => [{ n: 1, title: 'Vectors' }])
  const inspect = vi.fn(async () => ({ station: { id: 'bridge' } }))
  const catalog = new ProjectCatalog()
  catalog.register({ mode: 'learning', async list() { return [{ ...book, title: 'Math', inspect, outline }] } })
  expect(await catalog.find(book, sessions, signal)).toMatchObject({ items: [{ context: { station: { id: 'bridge' } } }] })
  expect(outline).not.toHaveBeenCalled()
  expect(await catalog.find({ ...book, outline: true }, sessions, signal)).toMatchObject({ items: [{ outline: { total: 1 } }] })
  expect(inspect).toHaveBeenCalledOnce()
})
