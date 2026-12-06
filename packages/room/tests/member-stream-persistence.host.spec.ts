/** Integration with the real host backend: the fake writer cannot detect unknown vocabulary. */
import { appendRoomEvent } from '../src/append.ts'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import { SessionId } from '@deepseek-ai/dsh-session'
// Host 0.2.1: the package dropped its default export; the namespace object
// (name + Config + apply) is the plugin shape cordis mounts.
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import * as localAgent from '@khorsheed/dsh-local-agent'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { createLiveSession } from '../../build/session-test.ts'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'


describe('member stream durability through the host backend', () => {
  it.each(['none', 'zstd'] as const)('reads a checkpoint then stores and cold-replays the whole turn (%s)', async compression => {
    const root = await mkdtemp(join(tmpdir(), 'member-stream-durable-'))
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    await ctx.plugin(PersistedSessionDataService)
    await ctx.plugin(CommandRuntime)
    const persistence = await ctx.plugin(JsonlSessionPersistence, { root, compression })
    const core = await ctx.plugin(localAgent, { homesRoot: join(root, 'members') })
    try {
      const session = (await createLiveSession(ctx, SessionId('member-stream-durable')))
      appendRoomEvent(session, 'turn/start', { turn: 1 })
      appendRoomEvent(session, 'step/start', { turn: 1, step: 1 })
      localAgent.appendLocalAgentEvent(session, 'local-agent/stream', { id: '1:1', sessionId: session.id, turn: 1, step: 1, kind: 'text', text: 'partial', receivedAt: 1, opening: true, append: false })
      await ctx.localAgent.syncChildSession(session, true)
      localAgent.appendLocalAgentEvent(session, 'local-agent/stream', { id: '1:1', sessionId: session.id, turn: 1, step: 1, kind: 'text', text: ' answer', receivedAt: 2, append: true })
      appendRoomEvent(session, 'step/end', { turn: 1, step: 1 })
      appendRoomEvent(session, 'turn/end', { turn: 1, reason: { kind: 'completed' } })
      await ctx.localAgent.syncChildSession(session, true)
      // The host's routed write-behind drains on its own timer, and a mode
      // tool's execution checkpoint flushes the session: neither may find
      // the routed copies of events the sync already wrote.
      await new Promise(resolve => setTimeout(resolve, 260))
      appendRoomEvent(session, 'agent-preset/selected', { agentPreset: 'dsh-gamedev' })
      await expect(ctx.sessions.flush(session)).resolves.toBeDefined()
      await ctx.localAgent.syncChildSession(session, true)
      const reader = await ctx.sessionPersistence.open(session.id, 'read')
      try { expect((await reader.read()).events).toEqual(session.snapshotEvents()) }
      finally { await reader.close() }
    } finally {
      await core.dispose()
      await persistence.dispose()
      await rm(root, { recursive: true, force: true })
    }
  })
})
