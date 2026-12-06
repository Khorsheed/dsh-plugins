import { afterEach, describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { execFile } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { migratePluginSessionLogs } from './migrate-plugin-session-records.ts'


const require = createRequire(import.meta.url)
const harness = process.env.DSH_HARNESS
const home = harness ?? join(process.env.HOME ?? '', 'code/deepseek-harness')
const { Context: ContextClass } = require(join(home, 'vendor/cordis/lib/index.js')) as { Context: new () => Context }
const { default: SessionStore } = require(join(home, 'packages/core/session-store/lib/index.js')) as typeof import('@deepseek/dsh-session-store')
const { SessionId, buildSessionHeader } = require(join(home, 'packages/core/session/lib/index.js')) as typeof import('@deepseek/dsh-session')
const { default: PersistedSessionDataService } = require(join(home, 'packages/session/session-data-persisted/lib/index.js')) as typeof import('@deepseek/dsh-session-data-persisted')
const JsonlSessionPersistence = require(join(home, 'packages/session/session-persistence-jsonl/lib/index.js')) as typeof import('@deepseek/dsh-session-persistence-jsonl')
const directories: string[] = []
afterEach(async () => {
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true })
})

async function seed(compression: 'none' | 'zstd'): Promise<{ root: string; events: readonly SessionEvent[] }> {
  const root = await mkdtemp(join(tmpdir(), `plugin-record-legacy-${compression}-`))
  directories.push(root)
  const ctx = new ContextClass()
  const persistence = ctx.plugin(JsonlSessionPersistence, { root, compression })
  await persistence.await()
  const sessions = await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionDataService)
  const data = await ctx.sessionData.create(buildSessionHeader(SessionId('legacy-room')), { seed: [] })
  const session = ctx.sessions.prepare(data, { mode: 'create' })
  await data.flush()
  const detach = ctx.sessions.enter(session)
  let events: readonly SessionEvent[] = []
  try {
    ctx.sessions.announce(session)
    session.append('room/created', { version: 1 } as never)
    session.append('room/member-added', { name: 'ada', kind: 'cli', invitedBy: 'human' } as never)
    session.append('room/dispatch', { targets: ['ada'], text: 'hello' } as never)
    session.append('local-agent/context', { provider: 'fake', usedTokens: 7, contextWindow: 100 } as never)
    session.append('turn/start', { turn: 1 })
    const original = session.append('user/message', { id: 'original', content: [], role: 'user', source: { kind: 'user' } } as never, { surfaceOp: 'append' })
    session.append('user/message', { id: 'replacement', content: [], role: 'user', source: { kind: 'user' } } as never, {
      surfaceOp: { op: 'replace', startSeq: original.seq, endSeq: original.seq },
      sourceEventSeqs: [original.seq - 1, original.seq],
    })
    session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    await ctx.sessions.flush(session)
    events = session.snapshotEvents()
  } finally {
    detach()
    await data.close()
    await sessions.dispose()
    await persistence.dispose()
  }
  return { root, events }
}

async function readEvents(root: string, compression: 'none' | 'zstd'): Promise<readonly SessionEvent[]> {
  const ctx = new ContextClass()
  const persistence = ctx.plugin(JsonlSessionPersistence, { root, compression })
  await persistence.await()
  try {
    const handle = await ctx.sessionPersistence.open(SessionId('legacy-room'), 'read')
    try { return (await handle.read(0)).events } finally { await handle.close() }
  } finally { await persistence.dispose() }
}

describe.skipIf(harness === undefined)('migratePluginSessionLogs', () => {
  it.each(['none', 'zstd'] as const)('preserves core events and converts every extension row (%s)', async compression => {
    const { root, events } = await seed(compression)
    await expect(readEvents(root, compression)).rejects.toThrow('not marked ignorable')
    const output = join(root, 'migrated')
    const report = await migratePluginSessionLogs({ source: root, output, harness })
    expect(report).toEqual({ sessions: 1, convertedSessions: 1, convertedRecords: 4 })
    const expected = events.map(event => ['room/created', 'room/member-added', 'room/dispatch', 'local-agent/context'].includes(event.type)
      ? { ...event, type: `plugin:${event.type}`, ignorable: true as const }
      : event)
    expect(await readEvents(output, compression)).toEqual(expected)
    if (compression === 'zstd') {
      const codec = await import(pathToFileURL(join(harness!, 'packages/session/session-persistence-jsonl/lib/types/zstd.js')).href)
      const original = readFileSync(join(root, '_no-cwd', 'legacy-room', 'session.v4.jsonl.zstd'))
      const migrated = readFileSync(join(output, '_no-cwd', 'legacy-room', 'session.v4.jsonl.zstd'))
      const oldHeader = codec.scanZstdFrames(original).frames[0]!
      const newHeader = codec.scanZstdFrames(migrated).frames[0]!
      expect((await codec.decompressZstdFrame(migrated.subarray(newHeader.start, newHeader.end))).toString('utf8'))
        .toBe((await codec.decompressZstdFrame(original.subarray(oldHeader.start, oldHeader.end))).toString('utf8'))
    }
  })

  it('runs through the documented tsx CLI', async () => {
    const { root } = await seed('none')
    const output = join(root, 'cli-output')
    const { stdout } = await promisify(execFile)(process.execPath, [
      require.resolve('tsx/cli'),
      join(import.meta.dirname, 'migrate-plugin-session-records.ts'),
      root,
      output,
    ], { env: { ...process.env, DSH_HARNESS: harness } })
    expect(stdout).toContain('migrated 4 record(s) in 1 session(s); verified 1 log(s)')
  })

  it('refuses to overwrite a source or an existing output', async () => {
    const { root } = await seed('none')
    await expect(migratePluginSessionLogs({ source: root, output: root, harness })).rejects.toThrow('distinct directories')
    const output = join(root, 'existing')
    await mkdir(output)
    await expect(migratePluginSessionLogs({ source: root, output, harness })).rejects.toThrow('output already exists')
  })
})
