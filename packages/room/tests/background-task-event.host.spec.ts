import { appendRoomEvent } from '../src/append.ts'
import { roomEventOf, roomEvents } from '../src/records.ts'
import { readdirSync, readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { SESSION_FORMAT_VERSION, SessionId, type SessionEvent } from '@deepseek-ai/dsh-session'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import type { RoomBackgroundTaskEvent } from '../src/index.ts'
import { ROOM_EVENT_TYPES } from '../src/index.ts'
import { replay } from '../src/journal.ts'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { createSession } from '../../../build/session-test.ts'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'


const TYPE = 'room/background-task'

const lost: RoomBackgroundTaskEvent = {
  member: 'kimi-canvas', memberId: 'm-kimi', taskId: 'bash-icfn1mfm', label: '部署 canvas-novel 到 3080',
  state: 'lost', because: 'host-restart', startedByRunId: 'run-a',
}

function roomLog(withFact = true): SessionEvent[] {
  const session = createSession(SessionId('room-log'))
  appendRoomEvent(session, 'room/created', { version: 1 })
  appendRoomEvent(session, 'room/member-added', { name: 'kimi-canvas', id: 'm-kimi', kind: 'cli', provider: 'kimi', invitedBy: 'human' })
  appendRoomEvent(session, 'room/run-state', { member: 'kimi-canvas', runId: 'run-a', state: 'done', startedAt: 1, elapsedMs: 2 })
  if (withFact) {
    appendRoomEvent(session, TYPE, lost)
    const { startedByRunId: _omitted, ...unchained } = lost
    appendRoomEvent(session, TYPE, { ...unchained, taskId: 'agent-2', because: 'process-reclaimed' })
  }
  return [...session.snapshotEvents()]
}

async function readBack(rows: SessionEvent[]): Promise<readonly SessionEvent[]> {
  const dir = await mkdtemp(join(tmpdir(), 'room-background-task-'))
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionDataService)
  const fiber = await ctx.plugin(JsonlSessionPersistence, { root: dir, compression: 'none' })
  try {
    const id = SessionId('room-stored')
    const handle = await ctx.sessionPersistence.create({ version: SESSION_FORMAT_VERSION, id, createdAt: 1, isSeeded: false })
    await handle.append(rows)
    await handle.flush()
    const reader = await ctx.sessionPersistence.open(id, 'read')
    try {
      return (await reader.read(0)).events.map(roomEventOf)
    } finally {
      await reader.close()
    }
  } finally {
    await fiber.dispose()
    await rm(dir, { recursive: true, force: true })
  }
}

describe('room/background-task plugin records', () => {
  it('writes an ignorable official record and presents the established event in memory', () => {
    expect(ROOM_EVENT_TYPES).toContain(TYPE)
    const session = createSession(SessionId('room-log'))
    appendRoomEvent(session, TYPE, lost)
    expect(session.snapshotEvents()[0]).toMatchObject({ type: `plugin:${TYPE}`, ignorable: true, data: lost })
    expect(roomEvents(session)[0]).toMatchObject({ type: TYPE, data: lost })
  })

  it('a stored room log carrying the fact loads through the host reader and replays', async () => {
    const events = await readBack(roomLog())
    expect(events.filter(event => event.type === TYPE).map(event => event.data)).toEqual([
      lost,
      { member: 'kimi-canvas', memberId: 'm-kimi', taskId: 'agent-2', label: '部署 canvas-novel 到 3080', state: 'lost', because: 'process-reclaimed' },
    ])
    const state = replay(events)
    expect(state.members.map(member => member.name)).toContain('kimi-canvas')
    expect(state).toEqual(replay(await readBack(roomLog(false))))
  })

  it('retains an unknown ignorable record without making it a room fact', async () => {
    const rows = roomLog(false)
    const unknown = { type: 'plugin:room/unknown-future', seq: rows.length, time: 10, data: { future: true }, ignorable: true } as unknown as SessionEvent
    const events = await readBack([...rows, unknown])
    expect(events.at(-1)).toMatchObject({ type: 'plugin:room/unknown-future', ignorable: true, data: { future: true } })
    expect(replay(events).members.map(member => member.name)).toContain('kimi-canvas')
  })

  it('one writer (M6, background-lost.ts) and one reader (the timeline line); nothing else names it', () => {
    const root = join(import.meta.dirname, '../src')
    const sources = readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter(path => /\.tsx?$/.test(path))
      .filter(path => readFileSync(join(root, path), 'utf8').includes(`'${TYPE}'`))
      .sort()
    expect(sources).toEqual(['background-lost.ts', 'client/nodes.ts', 'records.ts', 'types.ts'])
  })
})
