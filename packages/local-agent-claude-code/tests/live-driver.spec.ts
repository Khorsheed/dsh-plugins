/**
 * The claude live driver: resident stream-json lifecycle (spawn, per-turn
 * system/init, idle reclaim, crash re-spawn with --resume), the round
 * settlement contract (result-event mapping, shared ClaudeStreamParser fold
 * with hold-back + usage), graceful control interrupt, turn serialization
 * (the stop-then-rephrase gesture), token-granularity partials, and the
 * provider's exec fallback. Auth discipline: the driver only ever injects the
 * scoped CLAUDE_CONFIG_DIR plus the resolved endpoint credential's
 * `ANTHROPIC_*` variables — never the user's global home.
 */

import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough, Readable } from 'node:stream'
import { Context } from '@deepseek-ai/cordis'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import type { SubprocessHandle, SubprocessSpawnSpec } from '@deepseek-ai/dsh-subprocess'
import { localAgentEvents, LocalAgentStreams, MIRROR_INTERRUPTED_TOOL_RESULT } from '@khorsheed/dsh-local-agent'
import type { LocalAgentSteerHandler } from '@khorsheed/dsh-local-agent/types'
import { describe, expect, it, vi } from 'vitest'
import { ClaudeCliProvider } from '../src/claude-cli-provider.ts'
import { ClaudeLiveDriver } from '../src/live-driver.ts'
import { expectValidReleasedLog } from './expect-valid-log.ts'
import { mirrorSnapshot, snapshotExecution, SNAPSHOT_NOW, until } from './mirror-snapshot.ts'
import { appendTranscript, memberAgentCall, memberAgentResult, subagentSignal, twoCallTranscript, writeMeta } from './subagent-fixtures.ts'
import { cliSubagentSessionId } from '@khorsheed/dsh-local-agent'
import { CLAUDE_CODE_UNRECORDED } from '../src/index.ts'

/** One scripted turn: assistant events, the terminal result, or a hang. */
interface FakeTurn {
  events?: Record<string, unknown>[]
  isError?: boolean
  errorText?: string
  usage?: { input_tokens: number; cache_read_input_tokens: number; output_tokens: number }
  /** Never emit the turn's result (cancel-path tests drive it by hand). */
  hang?: boolean
  /** Partial-message stream_event text deltas (token granularity). */
  deltas?: string[]
  /** Partial-message stream_event thinking deltas (token granularity). */
  thinkingDeltas?: string[]
}

interface FakeClaudeScript {
  nativeModels?: unknown[]
  rejectControl?: string
  turn?: (params: { text: string }) => FakeTurn
  /** Exit immediately on spawn (channel-broken simulation). */
  silentInit?: boolean
  /** Extra fields on the per-turn system/init (the model/build the CLI names). */
  init?: Record<string, unknown>
}

/** A fake resident `claude --input-format stream-json` process. */
class FakeClaude {
  readonly stdin = new PassThrough()
  readonly stdout = new Readable({ read() {} })
  readonly stderr = new Readable({ read() {} })
  readonly handle: SubprocessHandle
  readonly userMessages: string[] = []
  readonly userFrames: Record<string, unknown>[] = []
  readonly controlRequests: Record<string, unknown>[] = []
  /** control_response frames the DRIVER wrote to stdin (its request answers). */
  readonly controlResponses: Record<string, unknown>[] = []
  terminated = false
  stdinEnded = false
  private buffer = ''
  private readonly resolveDone: (outcome: { exitCode: number; signal: null }) => void
  readonly done: Promise<{ exitCode: number; signal: null }>
  readonly sessionId = 'claude-session-1'

  constructor(private readonly script: FakeClaudeScript = {}) {
    let resolveDone!: (outcome: { exitCode: number; signal: null }) => void
    this.done = new Promise((resolve) => { resolveDone = resolve })
    this.resolveDone = resolveDone
    this.stderr.push(null)
    this.stdin.on('data', (chunk: Buffer) => {
      this.buffer += chunk.toString('utf8')
      let index = this.buffer.indexOf('\n')
      while (index >= 0) {
        const line = this.buffer.slice(0, index)
        this.buffer = this.buffer.slice(index + 1)
        index = this.buffer.indexOf('\n')
        if (line.trim() !== '') this.dispatch(JSON.parse(line) as Record<string, unknown>)
      }
    })
    this.stdin.on('end', () => {
      this.stdinEnded = true
      this.resolveDone({ exitCode: 0, signal: null })
    })
    this.handle = {
      pid: 9242,
      stdin: this.stdin,
      stdout: this.stdout,
      stderr: this.stderr,
      collected: {
        stdout: { readFrom: () => ({ text: '', nextOffset: 0, lossy: false }) },
        stderr: { readFrom: () => ({ text: '', nextOffset: 0, lossy: false }) },
      },
      done: this.done,
      terminate: () => {
        this.terminated = true
        this.resolveDone({ exitCode: 0, signal: null })
      },
      waitForExit: async () => true,
    }
  }

  /** Push one stream-json event. */
  emit(event: Record<string, unknown>): void {
    this.stdout.push(JSON.stringify(event) + '\n')
  }

  crash(): void {
    this.resolveDone({ exitCode: 1, signal: null })
  }

  private dispatch(message: Record<string, unknown>): void {
    if (message['type'] === 'control_request') {
      this.controlRequests.push(message)
      const requestId = message['request_id']
      const subtype = (message['request'] as { subtype: string }).subtype
      this.emit({ type: 'control_response', response: subtype === this.script.rejectControl
        ? { subtype: 'error', request_id: requestId, error: 'native control rejected' }
        : { subtype: 'success', request_id: requestId, response: { still_queued: [], ...subtype === 'initialize' ? { models: this.script.nativeModels } : {} } } })
      return
    }
    if (message['type'] === 'control_response') {
      this.controlResponses.push(message)
      return
    }
    if (message['type'] !== 'user') return
    this.userFrames.push(message)
    const content = (message['message'] as { content: { text: string }[] }).content
    const text = content[0]!.text
    this.userMessages.push(text)
    if (this.script.silentInit === true) return
    const turn = this.script.turn?.({ text }) ?? {}
    queueMicrotask(() => {
      this.emit({ type: 'system', subtype: 'init', session_id: this.sessionId, ...this.script.init })
      for (const delta of turn.thinkingDeltas ?? []) {
        this.emit({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: delta } } })
      }
      for (const delta of turn.deltas ?? []) {
        this.emit({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: delta } } })
      }
      for (const event of turn.events ?? []) this.emit(event)
      if (turn.hang === true) return
      this.emit({
        type: 'result',
        is_error: turn.isError ?? false,
        ...(turn.errorText === undefined ? {} : { error: turn.errorText }),
        session_id: this.sessionId,
        ...(turn.usage === undefined ? {} : { usage: turn.usage }),
      })
    })
  }
}

/** The assistant/result events for one answer, as claude stream-json emits them. */
function answerEvents(answer: string): Record<string, unknown>[] {
  return [
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'thinking', thinking: '想一下' }] } },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', name: 'Bash', input: { command: 'ls' } }] } },
    { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: 'a.txt' }] } },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: answer }] } },
  ]
}

interface Mount {
  ctx: Context
  homeDir: string
  spawns: { spec: SubprocessSpawnSpec; fake?: FakeClaude; execHandle?: SubprocessHandle }[]
  reports: { id: string; progress: { kind: string; text?: string; mirroredLines?: number } }[]
  records: ReturnType<typeof vi.fn>
  settles: { id: string; round: Record<string, unknown> }[]
  queueChild(child: FakeClaude): void
  driver: ClaudeLiveDriver
}

function mount(options: {
  config?: ConstructorParameters<typeof ClaudeLiveDriver>[1]
  timeouts?: ConstructorParameters<typeof ClaudeLiveDriver>[2]
  intent?: unknown
} = {}): Mount {
  const homeDir = mkdtempSync(join(tmpdir(), 'claude-live-'))
  const reports: Mount['reports'] = []
  const spawns: Mount['spawns'] = []
  const queue: FakeClaude[] = []
  const records = vi.fn()
  const settles: Mount['settles'] = []
  const ctx = new Context()
  ctx.provide('localAgent', {
    homeDir: () => homeDir,
    takeDelegationIntent: () => options.intent,
    recordDelegation: records,
    get: () => undefined,
    acquireResumeLock: () => true,
    releaseResumeLock: () => {},
    recordRoundSettled: (id: string, round: Record<string, unknown>) => { settles.push({ id, round }) },
    reportRunProgress: (id: string, progress: { kind: string; text?: string; mirroredLines?: number }) => {
      reports.push({ id, progress })
    },
  })
  ctx.provide('subprocess', {
    spawn: (spec: SubprocessSpawnSpec) => {
      const fake = queue.shift()
      if (fake !== undefined) {
        spawns.push({ spec, fake })
        return fake.handle
      }
      // The exec fallback: emit the stream-json output and exit 0.
      const stdout = new Readable({ read() {} })
      const stderr = new Readable({ read() {} })
      stderr.push(null)
      const stream = [
        { type: 'system', subtype: 'init', session_id: 'exec-session' },
        { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'exec 答案' }] } },
        { type: 'result', is_error: false, session_id: 'exec-session', usage: { input_tokens: 2, output_tokens: 1 } },
      ].map(event => JSON.stringify(event)).join('\n')
      setImmediate(() => { stdout.push(stream + '\n'); stdout.push(null) })
      const execHandle: SubprocessHandle = {
        pid: 9251,
        stdin: undefined,
        stdout,
        stderr,
        collected: {
          stdout: { readFrom: () => ({ text: '', nextOffset: 0, lossy: false }) },
          stderr: { readFrom: () => ({ text: '', nextOffset: 0, lossy: false }) },
        },
        done: new Promise<{ exitCode: number; signal: null }>((resolve) => {
          setImmediate(() => { resolve({ exitCode: 0, signal: null }) })
        }),
        terminate: () => undefined,
        waitForExit: async () => true,
      }
      spawns.push({ spec, execHandle })
      return execHandle
    },
  })
  ctx.provide('sessions', {
    create: (id: string) => Session.create(SessionId(id)),
    get: () => undefined,
  })
  ctx.provide('logger', { warn: () => {}, info: () => {} })
  const driver = new ClaudeLiveDriver(ctx, options.config ?? { permissionMode: 'skip' }, options.timeouts)
  return {
    ctx,
    homeDir,
    spawns,
    reports,
    records,
    settles,
    queueChild: child => { queue.push(child) },
    driver,
  }
}

function request(over: { prompt?: string; signal?: AbortSignal } = {}): unknown {
  return {
    prompt: [{ type: 'text', text: over.prompt ?? '建个文件' }],
    parent: { session: { id: 'parent-1', header: { cwd: '/tmp' } } },
    descriptor: { description: '测试委派' },
    signal: over.signal ?? new AbortController().signal,
  }
}

function roundSpec(m: Mount, child: Session, over: { resume?: { cliSessionId: string; turn: number }; onSessionId?: (id: string) => void; executionId?: string } = {}): Parameters<ClaudeLiveDriver['startRound']>[1] {
  return {
    cwd: '/tmp',
    homeDir: m.homeDir,
    childSession: child,
    parentSessionId: 'parent-1',
    ...(over.resume === undefined ? {} : { resume: over.resume }),
    ...(over.onSessionId === undefined ? {} : { onSessionId: over.onSessionId }),
    ...(over.executionId === undefined ? {} : { executionId: over.executionId }),
  }
}

/**
 * Every mirrored content event (assistant/message, tool/call, tool/result)
 * sits inside the step/start–step/end pair of its own (turn, step) — the
 * boundary contract the live conversation assembler needs to materialize the
 * step in real time (a boundary-less message resolves to a turn-level
 * location and renders nothing until a full rebuild).
 */
function expectStepBoundaries(child: Session): void {
  const events = localAgentEvents(child)
  const boundaries = events.filter(event => event.type === 'step/start' || event.type === 'step/end')
  const content = events.filter(event =>
    event.type === 'assistant/message' || event.type === 'tool/call' || event.type === 'tool/result')
  expect(content.length).toBeGreaterThan(0)
  for (const event of content) {
    const { turn, step } = event.data as { turn: number; step: number }
    const at = boundaries.filter(boundary => {
      const data = boundary.data as { turn: number; step: number }
      return data.turn === turn && data.step === step
    })
    const start = at.find(boundary => boundary.type === 'step/start')
    const end = at.find(boundary => boundary.type === 'step/end')
    expect(start, `step/start for ${event.type} at ${turn}:${step}`).toBeDefined()
    expect(end, `step/end for ${event.type} at ${turn}:${step}`).toBeDefined()
    expect(start!.seq).toBeLessThan(event.seq)
    expect(end!.seq).toBeGreaterThan(event.seq)
  }
}

describe('claude live driver rounds', () => {
  it('sends priority-next steering into the active turn once per key and mirrors the user message', async () => {
    const m = mount()
    const handlers = new Map<string, LocalAgentSteerHandler>()
    Object.assign(m.ctx.localAgent, {
      registerExecutionSteer: (executionId: string, _child: string, handler: LocalAgentSteerHandler) => {
        handlers.set(executionId, handler)
        return () => { handlers.delete(executionId) }
      },
    })
    const child = Session.create(SessionId('child-steer'))
    const fake = new FakeClaude({ turn: () => ({ hang: true }) })
    m.queueChild(fake)
    const run = await m.driver.startRound(request() as never, roundSpec(m, child, { executionId: 'exec-steer' }))
    const handler = handlers.get('exec-steer')!
    const input = [{ type: 'text' as const, text: '先补失败测试' }]
    expect(await handler({ key: 'delivery-1', input })).toBe('accepted')
    expect(await handler({ key: 'delivery-1', input })).toBe('accepted')
    expect(fake.userMessages).toEqual(['建个文件', '先补失败测试'])
    expect(fake.userFrames.at(-1)).toMatchObject({ priority: 'next', origin: { kind: 'human' }, uuid: 'delivery-1' })
    expect(localAgentEvents(child).filter(event => event.type === 'user/message')).toHaveLength(2)

    fake.emit({ type: 'result', session_id: fake.sessionId, is_error: false })
    await run.result
    expect(handlers.has('exec-steer')).toBe(false)
    expect(await handler({ key: 'delivery-2', input })).toBe('not-running')
  })

  it('flushes the final turn boundary before reporting a settled result', async () => {
    const m = mount()
    const child = Session.create(SessionId('child-final-durability'))
    let durable: ReturnType<Session['snapshotEvents']> = []
    Object.assign(m.ctx.sessions, { get: () => child })
    Object.assign(m.ctx.localAgent, {
      syncChildSession: async () => {
        const captured = structuredClone(localAgentEvents(child))
        await new Promise(resolve => setTimeout(resolve, 5))
        durable = captured
      },
    })
    m.queueChild(new FakeClaude({ turn: () => ({ events: answerEvents('durable answer') }) }))
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    expect((await run.result).stopReason).toBe('completed')
    expect(durable.at(-1)?.type).toBe('turn/end')
    expect(durable).toEqual(localAgentEvents(child))
    expectValidReleasedLog(child)
    await m.driver.disposeAll()
  })

  it('keeps multiple text blocks and successive assistant messages at distinct stream coordinates', async () => {
    const m = mount({ config: { permissionMode: 'skip', snapshotMinIntervalMs: 0 } })
    const liveStreams = new LocalAgentStreams()
    Object.assign(m.ctx.localAgent, { liveStreams })
    const published = vi.spyOn(liveStreams, 'publish')
    const child = Session.create(SessionId('child-claude-block-identities'))
    const fake = new FakeClaude({ turn: () => ({ hang: true }) })
    m.queueChild(fake)
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    const partial = (event: Record<string, unknown>) => fake.emit({ type: 'stream_event', event })
    partial({ type: 'message_start', message: { id: 'message-one' } })
    partial({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'first' } })
    partial({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'second' } })
    fake.emit({ type: 'assistant', message: { id: 'message-one', role: 'assistant', content: [{ type: 'text', text: 'first' }, { type: 'text', text: 'second' }] } })
    partial({ type: 'message_start', message: { id: 'message-two' } })
    partial({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'third' } })
    fake.emit({ type: 'assistant', message: { id: 'message-two', role: 'assistant', content: [{ type: 'text', text: 'third' }] } })
    fake.emit({ type: 'result', is_error: false, session_id: 'claude-session-1', usage: { input_tokens: 10, output_tokens: 4 } })
    expect((await run.result).stopReason).toBe('completed')
    // Every block streamed live; a block reaches the log as a checkpoint only
    // once its step may open (one open step at a time, in order).
    const live = published.mock.calls.map(([, item]) => item.text)
    expect(live).toEqual(expect.arrayContaining(['first', 'second', 'third']))
    const checkpoints = localAgentEvents(child).filter(event => event.type === 'local-agent/stream')
    expect(checkpoints.map(event => event.data.text)[0]).toBe('first')
    // One API call is one step: message-one's two blocks share one message.
    const messages = localAgentEvents(child).filter(event => event.type === 'assistant/message')
    expect(messages.map(event => event.data.message.content)).toEqual([
      [{ type: 'text', text: 'first' }, { type: 'text', text: 'second' }], [{ type: 'text', text: 'third' }],
    ])
    expect(new Set(messages.map(event => event.data.step)).size).toBe(2)
    expect(messages.at(-1)!.data).toMatchObject({ usage: { inputTokens: 10, outputTokens: 4 } })
    expectStepBoundaries(child)
    expectValidReleasedLog(child)
    await m.driver.disposeAll()
    liveStreams.dispose()
  })

  it('records the member’s occupancy after a round: the last top-level request’s prompt against the result’s window', async () => {
    const m = mount({ config: { permissionMode: 'skip', snapshotMinIntervalMs: 0 } })
    const child = Session.create(SessionId('child-claude-context'))
    const fake = new FakeClaude({ turn: () => ({ hang: true }) })
    m.queueChild(fake)
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    fake.emit({ type: 'assistant', message: { id: 'm-1', model: 'claude-opus-5-5', role: 'assistant', usage: { input_tokens: 3, cache_read_input_tokens: 1000, cache_creation_input_tokens: 200, output_tokens: 5 }, content: [{ type: 'text', text: 'one' }] } })
    // A subagent's request: its own context, never the member's.
    fake.emit({ type: 'assistant', parent_tool_use_id: 'tu-task', message: { id: 'm-sub', model: 'claude-haiku-5-5', role: 'assistant', usage: { input_tokens: 9_000, output_tokens: 1 }, content: [{ type: 'text', text: 'sub' }] } })
    fake.emit({ type: 'assistant', message: { id: 'm-2', model: 'claude-opus-5-5', role: 'assistant', usage: { input_tokens: 4, cache_read_input_tokens: 1200, cache_creation_input_tokens: 30, output_tokens: 6 }, content: [{ type: 'text', text: 'two' }] } })
    fake.emit({ type: 'result', is_error: false, session_id: 'claude-session-1', usage: { input_tokens: 7, output_tokens: 11 },
      modelUsage: { 'claude-opus-5-5': { contextWindow: 1_000_000 }, 'claude-haiku-5-5': { contextWindow: 200_000 } } })
    expect((await run.result).stopReason).toBe('completed')
    const contexts = localAgentEvents(child).filter(event => event.type === 'local-agent/context')
    expect(contexts.map(event => event.data)).toEqual([{ provider: 'claude-local', usedTokens: 1234, contextWindow: 1_000_000 }])
    expectValidReleasedLog(child)
    await m.driver.disposeAll()
  })

  it('a subagent\'s events (parent_tool_use_id) never enter the member\'s steps, streams, or final answer', async () => {
    const m = mount({ config: { permissionMode: 'skip', snapshotMinIntervalMs: 0 } })
    const liveStreams = new LocalAgentStreams()
    const published = vi.spyOn(liveStreams, 'publish')
    Object.assign(m.ctx.localAgent, { liveStreams })
    const child = Session.create(SessionId('child-claude-subagent'))
    const fake = new FakeClaude({ turn: () => ({ hang: true }) })
    m.queueChild(fake)
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    const sub = { parent_tool_use_id: 'tu-agent' }
    fake.emit({ type: 'assistant', message: { id: 'm-1', role: 'assistant', usage: { input_tokens: 3, output_tokens: 9 }, content: [{ type: 'tool_use', id: 'tu-agent', name: 'Agent', input: { prompt: 'list files' } }] } })
    fake.emit({ type: 'stream_event', ...sub, event: { type: 'message_start', message: { id: 'sub-1', usage: { input_tokens: 9_000 } } } })
    fake.emit({ type: 'stream_event', ...sub, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '子智能体在说' } } })
    fake.emit({ type: 'stream_event', ...sub, event: { type: 'message_stop' } })
    fake.emit({ type: 'assistant', ...sub, message: { id: 'sub-1', role: 'assistant', usage: { input_tokens: 9_000, output_tokens: 2 }, content: [{ type: 'tool_use', id: 'sub-tu', name: 'Bash', input: { command: 'ls' } }] } })
    fake.emit({ type: 'user', ...sub, message: { content: [{ type: 'tool_result', tool_use_id: 'sub-tu', content: 'a.txt' }] } })
    fake.emit({ type: 'assistant', ...sub, message: { id: 'sub-2', role: 'assistant', content: [{ type: 'text', text: '子智能体的结论' }] } })
    fake.emit({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu-agent', content: 'a.txt' }] } })
    fake.emit({ type: 'assistant', message: { id: 'm-2', role: 'assistant', usage: { input_tokens: 4, output_tokens: 5 }, content: [{ type: 'text', text: '成员的回答' }] } })
    // A late subagent message after the member's own answer cannot displace it.
    fake.emit({ type: 'assistant', ...sub, message: { id: 'sub-3', role: 'assistant', content: [{ type: 'text', text: '迟到的子智能体文字' }] } })
    fake.emit({ type: 'result', is_error: false, session_id: 'claude-session-1', usage: { input_tokens: 7, output_tokens: 14 } })
    const result = await run.result
    expect(result.stopReason).toBe('completed')
    expect(result.output).toEqual([{ type: 'text', text: '成员的回答' }])
    const events = localAgentEvents(child)
    expect(JSON.stringify(events)).not.toContain('子智能体')
    expect(published.mock.calls.map(([, item]) => item.text).join('')).not.toContain('子智能体')
    expect(events.filter(event => event.type === 'tool/call').map(event => event.data.name)).toEqual(['Agent'])
    expect(events.filter(event => event.type === 'assistant/message').map(event => event.data.message.content))
      .toEqual([expect.arrayContaining([expect.objectContaining({ type: 'tool-call', name: 'Agent' })]), [{ type: 'text', text: '成员的回答' }]])
    expectStepBoundaries(child)
    expectValidReleasedLog(child)
    await m.driver.disposeAll()
    liveStreams.dispose()
  })

  it('publishes transient output while keeping only authoritative assistant messages in history', async () => {
    const m = mount({ config: { permissionMode: 'skip', snapshotMinIntervalMs: 0 } })
    const liveStreams = new LocalAgentStreams()
    Object.assign(m.ctx.localAgent, { liveStreams })
    const child = Session.create(SessionId('child-transient-claude-code'))
    m.queueChild(new FakeClaude({ turn: () => ({ deltas: ['hello'], events: answerEvents('hello'), usage: { input_tokens: 10, cache_read_input_tokens: 0, output_tokens: 4 } }) }))
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    expect((await run.result).stopReason).toBe('completed')
    const events = localAgentEvents(child)
    expect(events.filter(event => event.type === 'local-agent/stream')).toHaveLength(1)
    const answers = events.filter(event => event.type === 'assistant/message' && JSON.stringify(event.data.message.content).includes('hello'))
    expect(answers).toHaveLength(1)
    expect(answers[0]!.data).toMatchObject({ usage: { inputTokens: 10, outputTokens: 4 } })
    expectStepBoundaries(child)
    await m.driver.disposeAll()
    liveStreams.dispose()
  })

  it('spawns the resident stream-json process, drives a turn, and folds the shared stream live', async () => {
    const m = mount()
    const child = Session.create(SessionId('child-claude-1'))
    const sessionIds: string[] = []
    m.queueChild(new FakeClaude({
      turn: () => ({ events: answerEvents('第一条回复'), usage: { input_tokens: 10, cache_read_input_tokens: 6, output_tokens: 4 } }),
    }))
    const run = await m.driver.startRound(request() as never, roundSpec(m, child, { onSessionId: id => { sessionIds.push(id) } }))
    const result = await run.result
    expect(result.stopReason).toBe('completed')
    expect(result.output).toEqual([{ type: 'text', text: '第一条回复' }])
    expect(sessionIds).toEqual(['claude-session-1'])
    const spawn = m.spawns[0]!
    expect(spawn.spec.argv).toEqual([
      'claude', '-p', '--verbose',
      '--input-format', 'stream-json',
      '--output-format', 'stream-json',
      '--include-partial-messages',
      '--dangerously-skip-permissions',
    ])
    // The auth discipline: exactly the scoped config dir, nothing else.
    expect(spawn.spec.env).toEqual({ CLAUDE_CONFIG_DIR: m.homeDir })
    // Mirroring: prompt + folded lines, usage on the final line; the
    // tool_use folds as the native lifecycle (the advertising
    // assistant/message, then the tool/call + tool/result pair).
    expect(localAgentEvents(child).filter(e => e.type === 'user/message')).toHaveLength(1)
    const assistant = localAgentEvents(child).filter(e => e.type === 'assistant/message')
    expect(assistant).toHaveLength(3)
    expect(assistant[0]?.data).toMatchObject({ message: { content: [{ type: 'reasoning' }] } })
    expect(assistant[1]?.data).toMatchObject({ message: { content: [{ type: 'tool-call', name: 'Bash', arguments: 'ls' }] } })
    expect(assistant[2]?.data).toMatchObject({ message: { content: [{ type: 'text', text: '第一条回复' }] } })
    expect(localAgentEvents(child).filter(e => e.type === 'tool/call')).toHaveLength(1)
    expect(localAgentEvents(child).filter(e => e.type === 'tool/result')).toHaveLength(1)
    expect(localAgentEvents(child).find(e => e.type === 'turn/end')?.data).toMatchObject({ turn: 1, reason: { kind: 'completed' } })
    expect(m.reports.some(r => r.progress.kind === 'delta' && r.progress.text === '第一条回复')).toBe(true)
    await vi.waitFor(() => { expect(m.reports.some(r => r.progress.kind === 'mirror')).toBe(true) })
    // Event granularity: every folded step is wrapped in its boundary pair,
    // and the whole log passes the released-log reader's cold-read validation.
    expectStepBoundaries(child)
    expectValidReleasedLog(child)
    await m.driver.disposeAll()
    expect(m.driver.liveCount).toBe(0)
  })

  it('reports the settled round’s observation from the turn’s init and result (the registry’s channel)', async () => {
    // The live drive's half of the exec path's onRoundSettled: the init
    // event's model and build, the result's usage, and the round's tool-call
    // accounting ride the observation channel — the gap that left prod's
    // live-driven delegations without observedModel.
    const m = mount()
    const child = Session.create(SessionId('child-claude-obs'))
    m.queueChild(new FakeClaude({
      init: { model: 'claude-opus-4-6[1m]', claude_code_version: '2.1.236' },
      turn: () => ({ events: answerEvents('第一条回复'), usage: { input_tokens: 10, cache_read_input_tokens: 6, output_tokens: 4 } }),
    }))
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    expect((await run.result).stopReason).toBe('completed')
    await vi.waitFor(() => { expect(m.settles).toHaveLength(1) })
    expect(m.settles[0]?.id).toBe('child-claude-obs')
    expect(m.settles[0]?.round).toMatchObject({
      observedModel: 'claude-opus-4-6[1m]',
      cliVersion: '2.1.236',
      usage: { inputTokens: 10, outputTokens: 4, cacheReadTokens: 6 },
      toolCalls: { count: 1, byName: { Bash: 1 } },
    })
    await m.driver.disposeAll()
  })

  it('a settled round whose init named no model still reports, with the observation absent', async () => {
    const m = mount()
    const child = Session.create(SessionId('child-claude-no-obs'))
    m.queueChild(new FakeClaude({ turn: () => ({ events: answerEvents('第一条回复') }) }))
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    expect((await run.result).stopReason).toBe('completed')
    await vi.waitFor(() => { expect(m.settles).toHaveLength(1) })
    expect(m.settles[0]?.id).toBe('child-claude-no-obs')
    expect(m.settles[0]?.round['observedModel']).toBeUndefined()
    await m.driver.disposeAll()
  })

  it('reuses the resident runtime and session for the resume round (no --resume respawn)', async () => {
    const m = mount()
    const child = Session.create(SessionId('child-claude-2'))
    child.append('turn/start', { turn: 1 })
    m.queueChild(new FakeClaude({ turn: ({ text }) => ({ events: answerEvents(`${text}的答案`) }) }))
    const first = await m.driver.startRound(request() as never, roundSpec(m, child))
    expect((await first.result).stopReason).toBe('completed')
    const second = await m.driver.startRound(request({ prompt: '继续' }) as never, roundSpec(m, child, { resume: { cliSessionId: 'claude-session-1', turn: 2 } }))
    expect((await second.result).stopReason).toBe('completed')
    expect(m.spawns).toHaveLength(1)
    expect(m.spawns[0]!.fake!.userMessages).toEqual(['建个文件', '继续'])
    expect(localAgentEvents(child).filter(e => e.type === 'turn/end').at(-1)?.data).toMatchObject({ turn: 2, reason: { kind: 'completed' } })
    await m.driver.disposeAll()
  })

  it('re-spawns with --resume after a crash (the session id survives on disk)', async () => {
    const m = mount()
    const child = Session.create(SessionId('child-claude-3'))
    child.append('turn/start', { turn: 1 })
    const first = new FakeClaude({ turn: () => ({ events: answerEvents('第一条') }) })
    m.queueChild(first)
    const firstRun = await m.driver.startRound(request() as never, roundSpec(m, child, { onSessionId: () => {} }))
    await firstRun.result
    first.crash()
    await vi.waitFor(() => { expect(m.driver.liveCount).toBe(0) })
    const second = new FakeClaude({ turn: () => ({ events: answerEvents('第二条') }) })
    m.queueChild(second)
    const secondRun = await m.driver.startRound(request({ prompt: '继续' }) as never, roundSpec(m, child, { resume: { cliSessionId: 'claude-session-1', turn: 2 } }))
    expect((await secondRun.result).stopReason).toBe('completed')
    expect(m.spawns).toHaveLength(2)
    expect(m.spawns[1]!.spec.argv).toContain('--resume')
    expect(m.spawns[1]!.spec.argv).toContain('claude-session-1')
    await m.driver.disposeAll()
  })

  it('respawns a member process whose mode tools went missing before its next round (resuming the session)', async () => {
    const m = mount()
    const stale = vi.fn(async (_token: string): Promise<string | undefined> => undefined)
    Object.assign(m.ctx.localAgent, {
      registerMemberRun: () => 'token-1',
      unregisterMemberRun: () => {},
      memberBridgeSocketPath: () => '/home/user/member.sock',
      memberBridgeCommand: () => ({ command: 'node', args: ['member-bridge.js'] }),
      memberToolsStale: stale,
    })
    const child = Session.create(SessionId('child-claude-tools'))
    child.append('turn/start', { turn: 1 })
    const first = new FakeClaude({ turn: () => ({ events: answerEvents('第一条') }) })
    m.queueChild(first)
    await (await m.driver.startRound(request() as never, roundSpec(m, child, { onSessionId: () => {} }))).result
    await (await m.driver.startRound(request({ prompt: '继续' }) as never, roundSpec(m, child, { resume: { cliSessionId: 'claude-session-1', turn: 2 } }))).result
    expect(stale).toHaveBeenCalledWith('token-1')
    expect(m.spawns).toHaveLength(1)
    stale.mockResolvedValue('it was served the mode-tools placeholder (socket refused)')
    const second = new FakeClaude({ turn: () => ({ events: answerEvents('第三条') }) })
    m.queueChild(second)
    const run = await m.driver.startRound(request({ prompt: '发布' }) as never, roundSpec(m, child, { resume: { cliSessionId: 'claude-session-1', turn: 3 } }))
    expect((await run.result).stopReason).toBe('completed')
    expect(m.spawns).toHaveLength(2)
    expect(m.spawns[1]!.spec.argv).toContain('claude-session-1')
    await m.driver.disposeAll()
  })

  it('reloads an idle member on request: a fresh process resumes the same session, no prompt', async () => {
    const m = mount()
    const child = Session.create(SessionId('child-claude-reload'))
    child.append('turn/start', { turn: 1 })
    m.queueChild(new FakeClaude({ turn: () => ({ events: answerEvents('第一条') }) }))
    await (await m.driver.startRound(request() as never, roundSpec(m, child, { onSessionId: () => {} }))).result
    // The round's queue entry settles right after its result.
    await new Promise(resolve => setTimeout(resolve, 0))
    const second = new FakeClaude({ turn: () => ({ events: answerEvents('第二条') }) })
    m.queueChild(second)
    const reload = m.driver.reloadMember('child-claude-reload', { onStart: () => {} })
    expect(reload?.when).toBe('now')
    await expect(reload!.done).resolves.toBe('respawned')
    expect(m.spawns).toHaveLength(2)
    expect(m.spawns[1]!.spec.argv).toContain('--resume')
    expect(m.spawns[1]!.spec.argv).toContain('claude-session-1')
    // No prompt went to the fresh process.
    expect(second.userMessages).toHaveLength(0)
    expect(m.driver.reloadMember('child-none', { onStart: () => {} })).toBeUndefined()
    await m.driver.disposeAll()
  })

  it('立即载入: a member with no process gets one that resumes its recorded session, no prompt', async () => {
    const m = mount()
    const child = Session.create(SessionId('child-claude-start'))
    expect(m.driver.canStartMember('child-claude-start')).toBe(true)
    const server = new FakeClaude({ turn: () => ({ events: answerEvents('第二条') }) })
    m.queueChild(server)
    await expect(m.driver.startMember(roundSpec(m, child, { resume: { cliSessionId: 'claude-session-9', turn: 3 } }))).resolves.toBe('respawned')
    expect(m.spawns).toHaveLength(1)
    expect(m.spawns[0]!.spec.argv).toContain('--resume')
    expect(m.spawns[0]!.spec.argv).toContain('claude-session-9')
    expect(server.userMessages).toHaveLength(0)
    expect(m.driver.canStartMember('child-claude-start')).toBe(false)
    await expect(m.driver.startMember(roundSpec(m, child, { resume: { cliSessionId: 'claude-session-9', turn: 3 } }))).resolves.toBe('no-process')
    expect(m.spawns).toHaveLength(1)
    await m.driver.disposeAll()
  })

  it('cancels via the interrupt control request — the process survives', async () => {
    const m = mount()
    const child = Session.create(SessionId('child-claude-4'))
    const fake = new FakeClaude({ turn: () => ({ hang: true }) })
    m.queueChild(fake)
    const controller = new AbortController()
    const run = await m.driver.startRound(request({ signal: controller.signal }) as never, roundSpec(m, child))
    controller.abort()
    expect((await run.result).stopReason).toBe('aborted')
    const interrupt = fake.controlRequests.find(r => (r['request'] as { subtype?: string }).subtype === 'interrupt')
    expect(interrupt).toBeDefined()
    expect(fake.terminated).toBe(false)
    expect(localAgentEvents(child).find(e => e.type === 'turn/end')?.data).toMatchObject({
      turn: 1,
      reason: { kind: 'aborted', reason: { kind: 'parent' } },
    })
    expectValidReleasedLog(child)
    await m.driver.disposeAll()
  })

  it('holds an unresulted tool line until its result merges — no bare tool/call reaches the log', async () => {
    // Regression for the in-the-wild corruption: a tool line that stops being
    // the volatile last line BEFORE its tool_result arrives must not fold a
    // bare tool/call (the released-log reader pairs every call against an
    // advertised, resolved lifecycle). The fold holds at the line; the result
    // merges into it in place, and the next pass folds the whole lifecycle.
    const m = mount()
    const child = Session.create(SessionId('child-claude-live-hold'))
    const fake = new FakeClaude({ turn: () => ({ hang: true }) })
    m.queueChild(fake)
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    // The tool call arrives, then a text line BEFORE its result: the tool
    // line stops being the volatile last line, yet nothing of it may fold.
    fake.emit({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'tu-hold', name: 'Bash', input: { command: 'ls' } }] } })
    fake.emit({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: '看一下输出' }] } })
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(localAgentEvents(child).filter(e => e.type === 'tool/call')).toHaveLength(0)
    expect(localAgentEvents(child).filter(e => e.type === 'assistant/message')).toHaveLength(0)
    // The result merges into the held line in place; the next pass folds the
    // whole lifecycle in one step.
    fake.emit({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu-hold', content: 'a.txt' }] } })
    await vi.waitFor(() => { expect(localAgentEvents(child).filter(e => e.type === 'tool/result')).toHaveLength(1) })
    fake.emit({ type: 'result', is_error: false, session_id: 'claude-session-1', usage: { input_tokens: 5, cache_read_input_tokens: 0, output_tokens: 2 } })
    expect((await run.result).stopReason).toBe('completed')
    const calls = localAgentEvents(child).filter(e => e.type === 'tool/call')
    expect(calls).toHaveLength(1)
    expect(calls[0]!.data).toMatchObject({ callId: 'tu-hold', name: 'Bash', arguments: 'ls' })
    const advertised = localAgentEvents(child).filter(e => e.type === 'assistant/message')
      .map(e => (e.data as { message: { content: { type: string }[] } }).message.content[0])
    expect(advertised).toContainEqual({ type: 'tool-call', id: 'tu-hold', name: 'Bash', arguments: 'ls' })
    expectStepBoundaries(child)
    expectValidReleasedLog(child)
    await m.driver.disposeAll()
  })

  it('accounts one API call once, with its final usage, and never mirrors CLI-injected user text as an answer', async () => {
    // The in-the-wild shape (a Skill round): call A emits Skill, Claude Code
    // runs it early (its result and the skill body arrive mid-message), then
    // A's ToolSearch block; every block repeats A's message_start usage
    // (output 6), and only A's message_delta carries the final count (242).
    const m = mount()
    const child = Session.create(SessionId('child-claude-call-usage'))
    const fake = new FakeClaude({ turn: () => ({ hang: true }) })
    m.queueChild(fake)
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    const partial = (event: Record<string, unknown>) => fake.emit({ type: 'stream_event', event })
    const startUsage = { input_tokens: 2, output_tokens: 6, cache_read_input_tokens: 0, cache_creation_input_tokens: 22711 }
    partial({ type: 'message_start', message: { id: 'msg-a', usage: startUsage } })
    fake.emit({ type: 'assistant', message: { id: 'msg-a', role: 'assistant', usage: startUsage, content: [{ type: 'tool_use', id: 'tu-skill', name: 'Skill', input: { skill: 'game-design' } }] } })
    fake.emit({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu-skill', content: 'Launching skill' }] } })
    fake.emit({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'Base directory for this skill: …' }] } })
    fake.emit({ type: 'assistant', message: { id: 'msg-a', role: 'assistant', usage: startUsage, content: [{ type: 'tool_use', id: 'tu-search', name: 'ToolSearch', input: { query: 'select:x' } }] } })
    fake.emit({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu-search', content: 'x' }] } })
    // Nothing of A reaches the log while A is still generating.
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(localAgentEvents(child).filter(e => e.type === 'assistant/message')).toHaveLength(0)
    partial({ type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 242 } })
    partial({ type: 'message_stop' })
    const bUsage = { input_tokens: 4, output_tokens: 1, cache_read_input_tokens: 22711, cache_creation_input_tokens: 2013 }
    partial({ type: 'message_start', message: { id: 'msg-b', usage: bUsage } })
    fake.emit({ type: 'assistant', message: { id: 'msg-b', role: 'assistant', usage: bUsage, content: [{ type: 'text', text: '看完了' }] } })
    partial({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 109 } })
    partial({ type: 'message_stop' })
    fake.emit({ type: 'result', is_error: false, session_id: 'claude-session-1', usage: { input_tokens: 6, output_tokens: 351 } })
    expect((await run.result).stopReason).toBe('completed')
    const messages = localAgentEvents(child).filter(e => e.type === 'assistant/message')
      .map(e => e.data as { message: { content: { type: string; name?: string; text?: string }[] }; usage?: Record<string, number> })
    // One step per API call: A's two tool blocks share one message, carrying A's final usage once.
    expect(messages.map(m => m.message.content.map(block => block.name ?? block.text))).toEqual([['Skill', 'ToolSearch'], ['看完了']])
    expect(messages.map(m => m.usage)).toEqual([
      { inputTokens: 2, outputTokens: 242, cacheReadTokens: 0, cacheWriteTokens: 22711 },
      { inputTokens: 4, outputTokens: 109, cacheReadTokens: 22711, cacheWriteTokens: 2013 },
    ])
    expectStepBoundaries(child)
    expectValidReleasedLog(child)
    await m.driver.disposeAll()
  })

  it('a cancelled round folds an unresulted tool call with the interrupted placeholder', async () => {
    const m = mount()
    const child = Session.create(SessionId('child-claude-tool-abort'))
    const fake = new FakeClaude({
      turn: () => ({
        hang: true,
        events: [
          { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'tu-stuck', name: 'Bash', input: { command: 'sleep 99' } }] } },
        ],
      }),
    })
    m.queueChild(fake)
    const controller = new AbortController()
    const run = await m.driver.startRound(request({ signal: controller.signal }) as never, roundSpec(m, child))
    // The call is in flight, its result never recorded: the fold holds, so
    // nothing of the tool lifecycle is durable mid-round.
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(localAgentEvents(child).filter(e => e.type === 'tool/call')).toHaveLength(0)
    controller.abort()
    expect((await run.result).stopReason).toBe('aborted')
    // Settle folds the interrupted lifecycle in one step: the advertising
    // message, the call, and the synthesized interrupted result.
    const calls = localAgentEvents(child).filter(e => e.type === 'tool/call')
    expect(calls).toHaveLength(1)
    expect(calls[0]!.data).toMatchObject({ callId: 'tu-stuck', name: 'Bash', arguments: 'sleep 99' })
    const results = localAgentEvents(child).filter(e => e.type === 'tool/result')
    expect(results).toHaveLength(1)
    expect(results[0]!.data.message).toMatchObject({
      toolCallId: 'tu-stuck',
      content: [{ type: 'text', text: MIRROR_INTERRUPTED_TOOL_RESULT }],
      isError: true,
    })
    expect(localAgentEvents(child).find(e => e.type === 'turn/end')?.data).toMatchObject({ turn: 1, reason: { kind: 'aborted' } })
    expectStepBoundaries(child)
    expectValidReleasedLog(child)
    // The interrupt unwinds the hung turn; its result lands so the chain converges.
    fake.emit({ type: 'result', is_error: false, session_id: 'claude-session-1' })
    await m.driver.disposeAll()
  })

  it('writes nothing after a cancelled turn closed — late CLI events only converge the chain', async () => {
    // In the wild: the parent cancelled, turn/end landed, then the CLI's
    // interrupt notice and a late assistant line arrived and were mirrored
    // after the turn's end — the stored log became unreadable.
    const m = mount()
    const child = Session.create(SessionId('child-claude-late-after-cancel'))
    const fake = new FakeClaude({ turn: () => ({ hang: true }) })
    m.queueChild(fake)
    const controller = new AbortController()
    const run = await m.driver.startRound(request({ signal: controller.signal }) as never, roundSpec(m, child))
    controller.abort()
    expect((await run.result).stopReason).toBe('aborted')
    const closed = localAgentEvents(child).length
    fake.emit({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] } })
    fake.emit({ type: 'assistant', message: { id: 'late', role: 'assistant', content: [{ type: 'text', text: 'late words' }] } })
    fake.emit({ type: 'result', is_error: false, session_id: 'claude-session-1' })
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(localAgentEvents(child)).toHaveLength(closed)
    expect(localAgentEvents(child).at(-1)?.type).toBe('turn/end')
    expectValidReleasedLog(child)
    await m.driver.disposeAll()
  })

  it('stop-then-rephrase: the next message goes out only after the cancelled turn’s result lands', async () => {
    const m = mount()
    const child = Session.create(SessionId('child-claude-5'))
    child.append('turn/start', { turn: 1 })
    const fake = new FakeClaude({
      turn: ({ text }) => text === '换个说法' ? { events: answerEvents('第二条') } : { hang: true },
    })
    m.queueChild(fake)
    const controller = new AbortController()
    const first = await m.driver.startRound(request({ signal: controller.signal }) as never, roundSpec(m, child))
    controller.abort()
    expect((await first.result).stopReason).toBe('aborted')
    const secondPending = m.driver.startRound(request({ prompt: '换个说法' }) as never, roundSpec(m, child, { resume: { cliSessionId: 'claude-session-1', turn: 2 } }))
    await new Promise(resolve => setTimeout(resolve, 30))
    // The cancelled turn's result has not landed: no second message yet.
    expect(fake.userMessages).toEqual(['建个文件'])
    // The interrupt unwinds turn 1; its result lands, releasing turn 2.
    fake.emit({ type: 'result', is_error: false, session_id: 'claude-session-1' })
    const second = await secondPending
    expect((await second.result).stopReason).toBe('completed')
    expect((await second.result).output).toEqual([{ type: 'text', text: '第二条' }])
    expect(fake.userMessages).toEqual(['建个文件', '换个说法'])
    await m.driver.disposeAll()
  })

  it('settles an is_error result with its diagnostic and scoped auth mark', async () => {
    const m = mount()
    const child = Session.create(SessionId('child-claude-6'))
    const authMarks: string[][] = []
    const registry = m.ctx.localAgent as unknown as { reportAuthFailure?: (h: string, d: string, scope?: string) => void }
    registry.reportAuthFailure = (h, d, scope) => { authMarks.push([h, d, scope ?? '']) }
    m.queueChild(new FakeClaude({
      turn: () => ({ events: answerEvents('半截'), isError: true, errorText: 'API error: 401 Unauthorized: token_expired' }),
    }))
    const run = await m.driver.startRound(request() as never, { ...roundSpec(m, child), scope: 'eval-a' })
    const settled = await run.result
    expect(settled.stopReason).toBe('error')
    expect(settled.diagnostic).toContain('401 Unauthorized')
    expect(localAgentEvents(child).find(e => e.type === 'turn/end')?.data).toMatchObject({
      reason: { kind: 'error', error: { message: expect.stringContaining('401 Unauthorized') } },
    })
    expect(authMarks).toEqual([['claude-code', expect.stringContaining('401 Unauthorized'), 'eval-a']])
    // The folded partial work is still mirrored.
    expect(localAgentEvents(child).filter(e => e.type === 'assistant/message').length).toBeGreaterThan(0)
    expectValidReleasedLog(child)
    await m.driver.disposeAll()
  })

  it('respawns onto a rotated endpoint credential and resumes the same session', async () => {
    let endpoint = { baseUrl: 'https://relay-old.example/anthropic', apiKey: 'sk-old' }
    const m = mount({ config: { permissionMode: 'skip', endpoint: async () => endpoint } })
    const child = Session.create(SessionId('child-claude-credential-rotation'))
    const firstFake = new FakeClaude({ turn: () => ({ events: answerEvents('第一条') }) })
    m.queueChild(firstFake)
    const first = await m.driver.startRound(request() as never, roundSpec(m, child))
    expect((await first.result).stopReason).toBe('completed')

    endpoint = { baseUrl: 'https://relay-new.example/anthropic', apiKey: 'sk-new' }
    m.queueChild(new FakeClaude({ turn: () => ({ events: answerEvents('第二条') }) }))
    const second = await m.driver.startRound(
      request({ prompt: '继续' }) as never,
      roundSpec(m, child, { resume: { cliSessionId: 'claude-session-1', turn: 2 } }),
    )
    expect((await second.result).stopReason).toBe('completed')
    expect(m.spawns).toHaveLength(2)
    expect(m.spawns[0]!.spec.env).toMatchObject({ ANTHROPIC_API_KEY: 'sk-old', ANTHROPIC_BASE_URL: 'https://relay-old.example/anthropic' })
    expect(m.spawns[1]!.spec.env).toMatchObject({ ANTHROPIC_API_KEY: 'sk-new', ANTHROPIC_BASE_URL: 'https://relay-new.example/anthropic' })
    expect(m.spawns[1]!.spec.argv).toEqual(expect.arrayContaining(['--resume', 'claude-session-1']))
    expect(firstFake.stdinEnded).toBe(true)
    await m.driver.disposeAll()
  })

  it('keeps partial-message flags before the variadic member tool terminator for legacy profiles', async () => {
    const m = mount({ config: { permissionMode: 'skip' } })
    Object.assign(m.ctx.localAgent, {
      registerMemberRun: () => 'test-member',
      unregisterMemberRun: () => {},
      memberBridgeSocketPath: () => '/home/user/member.sock',
      memberBridgeCommand: () => ({ command: 'node', args: ['member-bridge.js'] }),
    })
    const child = Session.create(SessionId('child-claude-legacy-stream'))
    m.queueChild(new FakeClaude({ turn: () => ({ events: answerEvents('done') }) }))
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    await run.result
    const argv = m.spawns[0]!.spec.argv
    expect(argv).toContain('--')
    expect(argv.indexOf('--include-partial-messages')).toBeGreaterThan(0)
    expect(argv.indexOf('--include-partial-messages')).toBeLessThan(argv.indexOf('--allowedTools'))
    expect(argv.at(-1)).toBe('--')
    await m.driver.disposeAll()
  })

  it('token granularity streams throttled snapshots into the session log at the stream\'s step', async () => {
    const deltas = ['hel', 'lo']
    const off = mount()
    const offChild = Session.create(SessionId('child-claude-7a'))
    off.queueChild(new FakeClaude({ turn: () => ({ deltas, events: answerEvents('hello') }) }))
    const offRun = await off.driver.startRound(request() as never, roundSpec(off, offChild))
    await offRun.result
    expect(off.spawns[0]!.spec.argv).toContain('--include-partial-messages')
    await off.driver.disposeAll()

    // Zero thresholds: every delta lands a snapshot immediately. Token
    // granularity keeps the partial-message spawn flag, reports deltas over
    // the run-progress channel, AND mirrors them into the session log as
    // snapshots at the stream's reserved (turn, step).
    const on = mount({ config: { permissionMode: 'skip', snapshotMinIntervalMs: 0, snapshotMinChars: 0 } })
    const onChild = Session.create(SessionId('child-claude-7b'))
    on.queueChild(new FakeClaude({ turn: () => ({ deltas, events: answerEvents('hello') }) }))
    const onRun = await on.driver.startRound(request() as never, roundSpec(on, onChild))
    await onRun.result
    expect(on.spawns[0]!.spec.argv).toContain('--include-partial-messages')
    // The stream reserved step 1 (deltas arrived before any event): snapshots
    // grew the message live, and the completion fold landed last at the same
    // (turn, step) — the host's repeated-settle merge keeps the newest.
    const atStep = localAgentEvents(onChild).filter(e => (e.data as { turn?: number; step?: number }).turn === 1
      && (e.data as { turn?: number; step?: number }).step === 1)
    expect(atStep.map(e => e.type)).toEqual(['step/start', 'assistant/message', 'assistant/message', 'assistant/message', 'step/end'])
    const texts = atStep.filter(e => e.type === 'assistant/message')
      .map(e => (e.data as { message: { content: { text: string }[] } }).message.content[0]?.text)
    expect(texts).toEqual(['hel', 'hello', 'hello'])
    // The delta still rides the run-progress channel.
    const progress = on.reports.filter(r => r.progress.kind === 'delta').map(r => r.progress.text)
    expect(progress).toContain('hel')
    expect(progress).toContain('lo')
    await on.driver.disposeAll()
  })

  it('token granularity: each streamed kind finalizes at its own reserved step (no duplicate fold)', async () => {
    const m = mount({ config: { permissionMode: 'skip', snapshotMinIntervalMs: 0, snapshotMinChars: 0 } })
    const child = Session.create(SessionId('child-claude-token-final'))
    m.queueChild(new FakeClaude({
      turn: () => ({
        thinkingDeltas: ['想一下'],
        deltas: ['文件', '建好了'],
        events: [
          { type: 'assistant', message: { role: 'assistant', content: [{ type: 'thinking', thinking: '想一下' }] } },
          { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: '文件建好了' }] } },
        ],
        usage: { input_tokens: 10, cache_read_input_tokens: 6, output_tokens: 4 },
      }),
    }))
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    expect((await run.result).stopReason).toBe('completed')
    await vi.waitFor(() => { expect(localAgentEvents(child).filter(e => e.type === 'assistant/message').length).toBeGreaterThanOrEqual(2) }, { timeout: 5_000 })
    const events = localAgentEvents(child)
    const assistant = events.filter(e => e.type === 'assistant/message')
    // The thinking stream finalizes at its reserved step 1 (one snapshot +
    // the completion fold; no duplicated content).
    const atThink = events.filter(e => (e.data as { turn?: number; step?: number }).turn === 1
      && (e.data as { turn?: number; step?: number }).step === 1)
    expect(atThink.map(e => e.type)).toEqual(['step/start', 'assistant/message', 'assistant/message', 'step/end'])
    // The answer stream finalizes at its reserved step 2, the fold carrying
    // the usage and no dangling interrupted badge — inside the turn window.
    const final = assistant.at(-1)!
    expect(final.data).toMatchObject({ turn: 1, step: 2, usage: { inputTokens: 10, outputTokens: 4 } })
    expect((final.data as { interrupted?: boolean }).interrupted).toBeUndefined()
    expect((final.data as { message: { content: unknown[] } }).message.content).toEqual([
      { type: 'text', text: '文件建好了' },
    ])
    const turnEnd = events.find(e => e.type === 'turn/end')!
    expect(final.seq).toBeLessThan(turnEnd.seq)
    const atStep = events.filter(e => (e.data as { turn?: number; step?: number }).turn === 1
      && (e.data as { turn?: number; step?: number }).step === 2)
    // The answer streamed while the thinking step was still open, so its
    // snapshots stayed live-only (one open step at a time); its fold writes it.
    expect(atStep.map(e => e.type)).toEqual(['step/start', 'assistant/message', 'step/end'])
    expectStepBoundaries(child)
    expectValidReleasedLog(child)
    await m.driver.disposeAll()
  })

  it('token granularity: a cancelled round completes the stream as interrupted (legitimate 已停止)', async () => {
    const m = mount({ config: { permissionMode: 'skip' } })
    const child = Session.create(SessionId('child-claude-token-abort'))
    const fake = new FakeClaude({ turn: () => ({ hang: true }) })
    m.queueChild(fake)
    const controller = new AbortController()
    const run = await m.driver.startRound(request({ signal: controller.signal }) as never, roundSpec(m, child))
    // Stream one partial chunk, then cancel.
    fake.emit({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: '写到一半' } } })
    controller.abort()
    expect((await run.result).stopReason).toBe('aborted')
    await vi.waitFor(() => { expect(localAgentEvents(child).filter(e => e.type === 'assistant/message')).toHaveLength(1) }, { timeout: 5_000 })
    const final = localAgentEvents(child).find(e => e.type === 'assistant/message')!
    expect(final.data).toMatchObject({ turn: 1, step: 1, interrupted: true })
    expect((final.data as { message: { content: unknown[] } }).message.content).toEqual([{ type: 'text', text: '写到一半' }])
    expectValidReleasedLog(child)
    // The interrupt unwinds the hung turn; its result lands so the chain converges.
    fake.emit({ type: 'result', is_error: false, session_id: 'claude-session-1' })
    await m.driver.disposeAll()
  })

  it('token granularity: a tool-first round renders the answer after its tool cards (lazy stream step)', async () => {
    const m = mount({ config: { permissionMode: 'skip' } })
    const child = Session.create(SessionId('child-claude-token-toolfirst'))
    const fake = new FakeClaude({ turn: () => ({ hang: true }) })
    m.queueChild(fake)
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    // Two tool uses land before any text streams.
    fake.emit({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', name: 'Bash', input: { command: 'ls' } }] } })
    fake.emit({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', name: 'Bash', input: { command: 'pwd' } }] } })
    // Text streams after the tools, then one more tool use, then the answer.
    fake.emit({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: '结论' } } })
    fake.emit({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', name: 'Bash', input: { command: 'cat a' } }] } })
    fake.emit({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: '结论' }] } })
    fake.emit({ type: 'result', is_error: false, session_id: 'claude-session-1', usage: { input_tokens: 5, cache_read_input_tokens: 0, output_tokens: 2 } })
    expect((await run.result).stopReason).toBe('completed')
    // The tool calls' results never arrived: their lifecycles fold at settle
    // with the interrupted placeholder — one advertising assistant/message
    // each — and the answer is the round's one text message.
    await vi.waitFor(() => { expect(localAgentEvents(child).filter(e => e.type === 'assistant/message')).toHaveLength(4) }, { timeout: 5_000 })

    // Chronological steps: tool=1, tool=2, the stream=3, the late tool shifts to 4.
    const toolSteps = localAgentEvents(child).filter(e => e.type === 'tool/call').map(e => (e.data as { step: number }).step)
    expect(toolSteps).toEqual([1, 2, 4])
    const interrupted = localAgentEvents(child).filter(e => e.type === 'tool/result')
      .map(e => (e.data as { message: { isError?: boolean; content: { text: string }[] } }).message)
    expect(interrupted).toHaveLength(3)
    for (const message of interrupted) {
      expect(message.isError).toBe(true)
      expect(message.content[0]?.text).toBe(MIRROR_INTERRUPTED_TOOL_RESULT)
    }
    const final = localAgentEvents(child).find(e => e.type === 'assistant/message'
      && (e.data as { message: { content: { type: string }[] } }).message.content[0]?.type === 'text')!
    expect(final.data).toMatchObject({ turn: 1, step: 3, usage: { inputTokens: 5, outputTokens: 2 } })
    // The shifted tool steps carry their own boundary pairs too.
    expectStepBoundaries(child)
    expectValidReleasedLog(child)
    await m.driver.disposeAll()
  })

  it('token granularity: a stream-less round folds every line (no reservation, no snapshots)', async () => {
    const m = mount({ config: { permissionMode: 'skip' } })
    const child = Session.create(SessionId('child-claude-token-nostream'))
    // Events only, no deltas: thinking + tool + final answer.
    m.queueChild(new FakeClaude({
      turn: () => ({ events: answerEvents('静默答案'), usage: { input_tokens: 5, cache_read_input_tokens: 0, output_tokens: 2 } }),
    }))
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    expect((await run.result).stopReason).toBe('completed')
    await vi.waitFor(() => { expect(localAgentEvents(child).filter(e => e.type === 'assistant/message')).toHaveLength(3) }, { timeout: 5_000 })

    // Faithful per-line fold: thinking at step 1, the tool card at step 2
    // (its advertising assistant/message, call, and result in one step), the
    // answer at step 3 — nothing withheld for a combined message.
    const toolSteps = localAgentEvents(child).filter(e => e.type === 'tool/call').map(e => (e.data as { step: number }).step)
    expect(toolSteps).toEqual([2])
    const assistant = localAgentEvents(child).filter(e => e.type === 'assistant/message')
    expect(assistant.map(e => (e.data as { step: number }).step)).toEqual([1, 2, 3])
    expect((assistant[2]!.data as { message: { content: unknown[] } }).message.content).toEqual([{ type: 'text', text: '静默答案' }])
    expect(assistant[2]?.data).toMatchObject({ usage: { inputTokens: 5, outputTokens: 2 } })
    expectStepBoundaries(child)
    expectValidReleasedLog(child)
    await m.driver.disposeAll()
  })

  it('respects the resolved endpoint credential and nothing more in env', async () => {
    const m = mount({ config: { permissionMode: 'normal', endpoint: async () => ({ baseUrl: 'https://proxy.example.com/anthropic', apiKey: 'sk-scope' }) } })
    const child = Session.create(SessionId('child-claude-8'))
    m.queueChild(new FakeClaude({ turn: () => ({ events: answerEvents('ok') }) }))
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    await run.result
    expect(m.spawns[0]!.spec.env).toEqual({
      CLAUDE_CONFIG_DIR: m.homeDir,
      ANTHROPIC_BASE_URL: 'https://proxy.example.com/anthropic',
      ANTHROPIC_API_KEY: 'sk-scope',
    })
    expect(m.spawns[0]!.spec.argv).not.toContain('--dangerously-skip-permissions')
    await m.driver.disposeAll()
  })
})

describe('claude live driver lifecycle', () => {
  it('reclaims the idle runtime (stdin EOF, no SIGTERM when it cooperates)', async () => {
    const m = mount({ config: { permissionMode: 'skip', liveIdleMs: 30 } })
    const child = Session.create(SessionId('child-claude-9'))
    const fake = new FakeClaude({ turn: () => ({ events: answerEvents('done') }) })
    m.queueChild(fake)
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    await run.result
    await vi.waitFor(() => { expect(m.driver.liveCount).toBe(0) })
    expect(fake.stdinEnded).toBe(true)
    expect(fake.terminated).toBe(false)
  })

  it('cancel during the init wait settles aborted and reclaims without tripping the breaker', async () => {
    const m = mount()
    const child = Session.create(SessionId('child-claude-10'))
    m.queueChild(new FakeClaude({ silentInit: true }))
    const controller = new AbortController()
    const start = Date.now()
    const pending = m.driver.startRound(request({ signal: controller.signal }) as never, roundSpec(m, child))
    setTimeout(() => { controller.abort() }, 20)
    const run = await pending
    expect(Date.now() - start).toBeLessThan(5_000)
    expect((await run.result).stopReason).toBe('aborted')
    await vi.waitFor(() => { expect(m.driver.liveCount).toBe(0) })
    expect(m.driver.disabled).toBe(false)
  })

  it('disposeAll reclaims every runtime (no zombies on profile restart)', async () => {
    const m = mount()
    const first = Session.create(SessionId('child-claude-11a'))
    const second = Session.create(SessionId('child-claude-11b'))
    m.queueChild(new FakeClaude({ turn: () => ({ events: answerEvents('a') }) }))
    m.queueChild(new FakeClaude({ turn: () => ({ events: answerEvents('b') }) }))
    const runA = await m.driver.startRound(request() as never, roundSpec(m, first))
    const runB = await m.driver.startRound(request() as never, roundSpec(m, second))
    await Promise.all([runA.result, runB.result])
    expect(m.driver.liveCount).toBe(2)
    await m.driver.disposeAll()
    expect(m.driver.liveCount).toBe(0)
    for (const spawn of m.spawns) {
      expect(spawn.fake!.stdinEnded).toBe(true)
    }
  })
})

describe('claude provider live dispatch', () => {
  it('routes rounds to the live driver and records the delegation with the stream session id', async () => {
    const m = mount()
    m.queueChild(new FakeClaude({ turn: () => ({ events: answerEvents('完成') }) }))
    const provider = new ClaudeCliProvider(m.ctx, 'skip', undefined, m.driver)
    const run = await provider.start(request() as never)
    expect((await run.result).stopReason).toBe('completed')
    expect(m.spawns[0]!.spec.argv).toContain('stream-json')
    expect(m.records).toHaveBeenCalledTimes(1)
    const record = m.records.mock.calls[0]![0] as { childSessionId: string; cliSessionId: string; provider: string }
    expect(record.provider).toBe('claude-local')
    expect(record.cliSessionId).toBe('claude-session-1')
    await m.driver.disposeAll()
  })

  it('falls back to the exec one-shot when the stream-json init never arrives', async () => {
    const m = mount()
    m.queueChild(new FakeClaude({ silentInit: true }))
    const driver = new ClaudeLiveDriver(m.ctx, { permissionMode: 'skip' }, { initMs: 50, convergeMs: 50, channelRetryMs: 60_000 })
    const provider = new ClaudeCliProvider(m.ctx, 'skip', undefined, driver)
    const run = await provider.start(request() as never)
    const result = await run.result
    expect(result.stopReason).toBe('completed')
    expect(result.output).toEqual([{ type: 'text', text: 'exec 答案' }])
    expect(m.spawns).toHaveLength(2)
    expect(m.spawns[1]!.spec.argv).toContain('-p')
    expect(driver.disabled).toBe(true)
    await run.dispose()
  })
})

describe('claude live driver drain (settings handoff)', () => {
  it('refuses new rounds immediately once draining (no queueing behind in-flight work)', async () => {
    const m = mount()
    const child = Session.create(SessionId('child-claude-drain1'))
    m.queueChild(new FakeClaude({ turn: () => ({ events: answerEvents('done') }) }))
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    await run.result
    expect(m.driver.hasRuntime('child-claude-drain1')).toBe(true)
    const drained = m.driver.drain()
    await expect(m.driver.startRound(request() as never, roundSpec(m, child))).rejects.toThrow('draining')
    await drained
    expect(m.driver.liveCount).toBe(0)
    expect(m.driver.hasRuntime('child-claude-drain1')).toBe(false)
  })

  it('lets the in-flight round finish undisturbed, then reclaims the runtime', async () => {
    const m = mount()
    const child = Session.create(SessionId('child-claude-drain2'))
    const fake = new FakeClaude({ turn: () => ({ events: answerEvents('done'), hang: true }) })
    m.queueChild(fake)
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    let drainedFlag = false
    const drained = m.driver.drain().then(() => { drainedFlag = true })
    // The hung round is still in flight: drain waits, the process lives.
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(drainedFlag).toBe(false)
    expect(fake.stdinEnded).toBe(false)
    // The turn's result lands; the in-flight round settles normally.
    fake.emit({ type: 'result', is_error: false, session_id: 'claude-session-1', usage: { input_tokens: 1, cache_read_input_tokens: 0, output_tokens: 1 } })
    expect((await run.result).stopReason).toBe('completed')
    await drained
    expect(m.driver.liveCount).toBe(0)
    expect(fake.stdinEnded).toBe(true)
  })

  it('a round queued before the drain dequeues into the refusal (provider falls back to exec)', async () => {
    const m = mount()
    const child = Session.create(SessionId('child-claude-drain3'))
    const fake = new FakeClaude({
      turn: ({ text }) => text === '第二轮' ? { events: answerEvents('不该发生') } : { events: answerEvents('done'), hang: true },
    })
    m.queueChild(fake)
    const first = await m.driver.startRound(request() as never, roundSpec(m, child))
    // Chain round 2 BEFORE draining, then drain while round 1 hangs.
    const second = m.driver.startRound(request({ prompt: '第二轮' }) as never, roundSpec(m, child, { resume: { cliSessionId: 'claude-session-1', turn: 2 } }))
    const drained = m.driver.drain()
    fake.emit({ type: 'result', is_error: false, session_id: 'claude-session-1', usage: { input_tokens: 1, cache_read_input_tokens: 0, output_tokens: 1 } })
    await first.result.catch(() => {})
    await expect(second).rejects.toThrow('draining')
    await drained
    // Round 2 never reached the wire.
    expect(fake.userMessages).toEqual(['建个文件'])
    expect(m.driver.liveCount).toBe(0)
  })

  it('a resume round rides the same generation and folds incrementally', async () => {
    const m = mount()
    const child = Session.create(SessionId('child-claude-drain4'))
    child.append('turn/start', { turn: 1 })
    m.queueChild(new FakeClaude({ turn: () => ({ deltas: ['do', 'ne'], events: answerEvents('done') }) }))
    const first = await m.driver.startRound(request() as never, roundSpec(m, child))
    await first.result
    // Event granularity folds the stream lines into per-line messages.
    const eventModeMessages = localAgentEvents(child).filter(e => e.type === 'assistant/message').length
    expect(eventModeMessages).toBeGreaterThan(0)
    const second = await m.driver.startRound(request({ prompt: '继续' }) as never, roundSpec(m, child, { resume: { cliSessionId: 'claude-session-1', turn: 2 } }))
    await second.result
    // Token granularity folds every line too; the streamed answer finalizes
    // at its stream's reserved step 1 (its deltas arrived before any line).
    // The tool step adds its advertising assistant/message: the think, the
    // advertisement, and the answer — three messages in turn 2.
    await vi.waitFor(() => {
      expect(localAgentEvents(child).filter(e => e.type === 'assistant/message' && (e.data as { turn?: number }).turn === 2)).toHaveLength(3)
    }, { timeout: 5_000 })
    const final = localAgentEvents(child).filter(e => e.type === 'assistant/message' && (e.data as { turn?: number }).turn === 2)
      .find(e => (e.data as { step?: number }).step === 1)!
    expect((final.data as { message: { content: unknown[] } }).message.content).toEqual([{ type: 'text', text: 'done' }])
    // Same runtime, same process: granularity rides the existing generation.
    expect(m.spawns).toHaveLength(1)
    await m.driver.disposeAll()
  })
})

describe('claude provider live resolver', () => {
  it('a resolver returning undefined routes the round to exec (retiring-generation gate)', async () => {
    const m = mount()
    // No live child queued: the exec fallback spawn answers.
    const provider = new ClaudeCliProvider(m.ctx, 'skip', undefined, () => undefined)
    const run = await provider.start(request() as never)
    const result = await run.result
    expect(result.stopReason).toBe('completed')
    expect(result.output).toEqual([{ type: 'text', text: 'exec 答案' }])
    expect(m.spawns[0]!.spec.argv).not.toContain('--input-format')
    await run.dispose()
  })

  it('a resolver returning the driver per member routes to live (backward compatible)', async () => {
    const m = mount()
    m.queueChild(new FakeClaude({ turn: () => ({ events: answerEvents('完成') }) }))
    const provider = new ClaudeCliProvider(m.ctx, 'skip', undefined, () => m.driver)
    const run = await provider.start(request() as never)
    expect((await run.result).stopReason).toBe('completed')
    expect(m.spawns[0]!.spec.argv).toContain('--input-format')
    await m.driver.disposeAll()
  })
})

describe('claude live driver model key', () => {
  it('binds native controls before a resumed prompt, without a shared model scratch write', async () => {
    const provisionModel = vi.fn(async () => {})
    const m = mount({ config: { permissionMode: 'skip', model: () => 'legacy-model', provisionModel } })
    const child = Session.create(SessionId('native-config'))
    const fake = new FakeClaude({ nativeModels: [{ value: 'sonnet', displayName: 'Sonnet', supportedEffortLevels: ['low', 'high'] }] })
    m.queueChild(fake)
    const run = await m.driver.startRound(request() as never, {
      ...roundSpec(m, child, { resume: { cliSessionId: 'prior-session', turn: 2 } }),
      configuration: { model: 'sonnet', effort: 'low' },
    })
    await run.result
    expect(fake.controlRequests.map(request => request['request'])).toEqual([{ subtype: 'initialize', hooks: {} }, { subtype: 'set_model', model: 'sonnet' }])
    expect(m.spawns[0]!.spec.argv).toContain('prior-session')
    expect(m.spawns[0]!.spec.env).toMatchObject({ CLAUDE_CODE_EFFORT_LEVEL: 'low' })
    expect(provisionModel).not.toHaveBeenCalled()
    expect(fake.userMessages).toHaveLength(1)
    await m.driver.disposeAll()
  })

  it('does not send a user prompt after native model control rejection', async () => {
    const m = mount()
    const fake = new FakeClaude({ rejectControl: 'set_model', nativeModels: [] })
    m.queueChild(fake)
    await expect(m.driver.startRound(request() as never, {
      ...roundSpec(m, Session.create(SessionId('native-reject'))), configuration: { model: 'custom-model' },
    })).rejects.toThrow('native control rejected')
    expect(fake.userMessages).toEqual([])
    expect(m.spawns).toHaveLength(1)
    await m.driver.disposeAll()
  })

  it('set: the resident process starts with --model, before the stream-format flags', async () => {
    const m = mount({ config: { model: () => 'claude-opus-5' } })
    const child = Session.create(SessionId('child-claude-model'))
    m.queueChild(new FakeClaude({ turn: () => ({ events: answerEvents('好') }) }))
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    await run.result
    expect(m.spawns[0]!.spec.argv).toEqual([
      'claude', '-p', '--verbose',
      '--model', 'claude-opus-5',
      '--input-format', 'stream-json',
      '--output-format', 'stream-json',
      '--include-partial-messages',
      '--dangerously-skip-permissions',
    ])
  })

  it('a blank resolver leaves the argv exactly as it was', async () => {
    const m = mount({ config: { model: () => '  ' } })
    const child = Session.create(SessionId('child-claude-model-blank'))
    m.queueChild(new FakeClaude({ turn: () => ({ events: answerEvents('好') }) }))
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    await run.result
    expect(m.spawns[0]!.spec.argv).not.toContain('--model')
  })
})

describe('claude live driver member-aware model', () => {
  it('the round spec model (the delegation layer) binds at spawn through the resolver', async () => {
    const m = mount({ config: { permissionMode: 'skip', model: (_child, delegation) => delegation ?? 'settings-model' } })
    const child = Session.create(SessionId('child-claude-delegation-model'))
    m.queueChild(new FakeClaude({ turn: () => ({ events: answerEvents('好') }) }))
    const run = await m.driver.startRound(request() as never, { ...roundSpec(m, child), model: 'delegation-model' })
    await run.result
    expect(m.spawns[0]!.spec.argv).toContain('--model')
    expect(m.spawns[0]!.spec.argv[m.spawns[0]!.spec.argv.indexOf('--model') + 1]).toBe('delegation-model')
    await m.driver.disposeAll()
  })

  it('the member-aware resolver receives the member (the override layer keys on it)', async () => {
    const seen: string[] = []
    const m = mount({
      config: {
        permissionMode: 'skip',
        model: (child: string) => {
          seen.push(child)
          return child === 'child-claude-member-key' ? 'override-model' : undefined
        },
      },
    })
    const child = Session.create(SessionId('child-claude-member-key'))
    m.queueChild(new FakeClaude({ turn: () => ({ events: answerEvents('好') }) }))
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    await run.result
    expect(seen).toEqual(['child-claude-member-key'])
    expect(m.spawns[0]!.spec.argv).toContain('override-model')
    await m.driver.disposeAll()
  })

  it('scratches the effective model into the scoped settings.json before spawn', async () => {
    const provisionModel = vi.fn(async () => {})
    const m = mount({ config: { permissionMode: 'skip', model: () => 'claude-opus-5', provisionModel } })
    const child = Session.create(SessionId('child-claude-provision'))
    m.queueChild(new FakeClaude({ turn: () => ({ events: answerEvents('好') }) }))
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    await run.result
    expect(provisionModel).toHaveBeenCalledWith(m.homeDir, 'claude-opus-5')
    await m.driver.disposeAll()
  })

  it('retireRuntime reclaims the member runtime so the next round respawns', async () => {
    const m = mount()
    const child = Session.create(SessionId('child-claude-retire'))
    const first = new FakeClaude({ turn: () => ({ events: answerEvents('第一条') }) })
    m.queueChild(first)
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    await run.result
    expect(m.driver.runtimeModel('child-claude-retire')).toBeUndefined()
    expect(m.driver.liveCount).toBe(1)
    await m.driver.retireRuntime('child-claude-retire')
    expect(m.driver.liveCount).toBe(0)
    expect(first.stdinEnded).toBe(true)
    const second = new FakeClaude({ turn: () => ({ events: answerEvents('第二条') }) })
    m.queueChild(second)
    const resumed = await m.driver.startRound(request({ prompt: '继续' }) as never, roundSpec(m, child, { resume: { cliSessionId: 'claude-session-1', turn: 2 } }))
    expect((await resumed.result).stopReason).toBe('completed')
    expect(m.spawns).toHaveLength(2)
    expect(m.spawns[1]!.spec.argv).toContain('--resume')
    await m.driver.disposeAll()
  })

  it('a round retires a runtime whose bound model no longer matches, then respawns', async () => {
    const config: { permissionMode: 'skip'; model: () => string } = { permissionMode: 'skip', model: () => 'model-a' }
    const m = mount({ config })
    const child = Session.create(SessionId('child-claude-stale-model'))
    m.queueChild(new FakeClaude({ turn: () => ({ events: answerEvents('第一条') }) }))
    const first = await m.driver.startRound(request() as never, roundSpec(m, child))
    await first.result
    expect(m.driver.runtimeModel('child-claude-stale-model')).toBe('model-a')
    expect(m.spawns[0]!.spec.argv).toContain('model-a')
    // The effective model changes underneath the resident runtime: the NEXT
    // round retires it (the broker's eager retire is the primary path; this
    // is the driver's own safety net) and respawns onto the new model.
    config.model = () => 'model-b'
    const second = new FakeClaude({ turn: () => ({ events: answerEvents('第二条') }) })
    m.queueChild(second)
    const resumed = await m.driver.startRound(request({ prompt: '继续' }) as never, roundSpec(m, child, { resume: { cliSessionId: 'claude-session-1', turn: 2 } }))
    expect((await resumed.result).stopReason).toBe('completed')
    expect(m.spawns).toHaveLength(2)
    expect(m.spawns[1]!.spec.argv).toContain('model-b')
    expect(m.spawns[1]!.spec.argv).toContain('--resume')
    expect(m.driver.runtimeModel('child-claude-stale-model')).toBe('model-b')
    await m.driver.disposeAll()
  })
})

describe('claude live driver control requests', () => {
  it('auto-allows can_use_tool — a permissionMode:normal spawn never hangs on its approval surface', async () => {
    const m = mount({ config: { permissionMode: 'normal' } })
    const child = Session.create(SessionId('child-claude-control'))
    const fake = new FakeClaude({ turn: () => ({ events: answerEvents('好') }) })
    m.queueChild(fake)
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    // The server asks before its first tool call; the driver must answer.
    fake.emit({
      type: 'control_request',
      request_id: 'cr-1',
      request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'ls' } },
    })
    await vi.waitFor(() => { expect(fake.controlResponses).toHaveLength(1) })
    expect(fake.controlResponses[0]).toEqual({
      type: 'control_response',
      response: {
        subtype: 'success',
        request_id: 'cr-1',
        response: { behavior: 'allow', updatedInput: { command: 'ls' } },
      },
    })
    expect((await run.result).stopReason).toBe('completed')
    await m.driver.disposeAll()
  })

  it('answers an unknown control request subtype with an error instead of silence', async () => {
    const m = mount()
    const child = Session.create(SessionId('child-claude-control-unknown'))
    const fake = new FakeClaude({ turn: () => ({ events: answerEvents('好') }) })
    m.queueChild(fake)
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    fake.emit({ type: 'control_request', request_id: 'cr-9', request: { subtype: 'mcp_message' } })
    await vi.waitFor(() => { expect(fake.controlResponses).toHaveLength(1) })
    expect(fake.controlResponses[0]).toMatchObject({
      type: 'control_response',
      response: { subtype: 'error', request_id: 'cr-9' },
    })
    expect((await run.result).stopReason).toBe('completed')
    await m.driver.disposeAll()
  })
})


it('prepares native controls without a user prompt and reuses that process for real input', async () => {
  const m = mount()
  const child = Session.create(SessionId('prepared-member'))
  const fake = new FakeClaude({ nativeModels: [{ value: 'sonnet', displayName: 'Sonnet', supportedEffortLevels: ['low'] }] })
  m.queueChild(fake)
  const spec = { ...roundSpec(m, child), configuration: { model: 'sonnet', effort: 'low' } }
  await m.driver.prepare(spec, new AbortController().signal)
  expect(fake.controlRequests.map(request => request['request'])).toEqual([{ subtype: 'initialize', hooks: {} }, { subtype: 'set_model', model: 'sonnet' }])
  expect(fake.userMessages).toHaveLength(0)
  expect(localAgentEvents(child).some(event => event.type === 'turn/start')).toBe(false)
  const run = await m.driver.startRound(request() as never, spec)
  await run.result
  expect(fake.userMessages).toHaveLength(1)
  expect(m.spawns).toHaveLength(1)
  await m.driver.disposeAll()
})

describe('claude mirror snapshot (live)', () => {
  const partial = (fake: FakeClaude, event: Record<string, unknown>): void => { fake.emit({ type: 'stream_event', event }) }
  const usage1 = { input_tokens: 3, output_tokens: 1, cache_read_input_tokens: 100, cache_creation_input_tokens: 0 }
  const usage2 = { input_tokens: 4, output_tokens: 1, cache_read_input_tokens: 140, cache_creation_input_tokens: 0 }

  it('a completed round with streamed blocks, a mixed call and a tool → the exact child-session event sequence', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: SNAPSHOT_NOW })
    const liveStreams = new LocalAgentStreams()
    const m = mount({ config: { permissionMode: 'skip', snapshotMinIntervalMs: 0 } })
    try {
      Object.assign(m.ctx.localAgent, { liveStreams })
      const child = Session.create(SessionId('child-claude-live-snapshot'))
      const execution = snapshotExecution(child, CLAUDE_CODE_UNRECORDED)
      const fake = new FakeClaude({ init: { model: 'claude-opus-5-5' }, nativeModels: [{ value: 'opus', displayName: 'Opus', supportedEffortLevels: ['high'] }], turn: () => ({ hang: true }) })
      m.queueChild(fake)
      const run = await m.driver.startRound(request() as never, { ...roundSpec(m, child), configuration: { model: 'opus', effort: 'high' } })
      partial(fake, { type: 'message_start', message: { id: 'm1', usage: usage1 } })
      partial(fake, { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '先列' } })
      partial(fake, { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '目录' } })
      fake.emit({ type: 'assistant', message: { id: 'm1', role: 'assistant', usage: usage1, content: [{ type: 'thinking', thinking: '先列目录' }] } })
      partial(fake, { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: '我看看。' } })
      fake.emit({ type: 'assistant', message: { id: 'm1', role: 'assistant', usage: usage1, content: [{ type: 'text', text: '我看看。' }] } })
      fake.emit({ type: 'assistant', message: { id: 'm1', role: 'assistant', usage: usage1, content: [{ type: 'tool_use', id: 'tu1', name: 'Agent', input: { description: '列目录', prompt: 'ls' } }] } })
      partial(fake, { type: 'message_delta', usage: { output_tokens: 40 } })
      partial(fake, { type: 'message_stop' })
      // The member's Agent call runs a subagent: its partials, messages, and
      // tool results carry parent_tool_use_id and must leave no trace.
      const sub = { parent_tool_use_id: 'tu1' }
      fake.emit({ type: 'stream_event', ...sub, event: { type: 'message_start', message: { id: 'sub1', usage: usage2 } } })
      fake.emit({ type: 'stream_event', ...sub, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '子智能体在说' } } })
      fake.emit({ type: 'assistant', ...sub, message: { id: 'sub1', role: 'assistant', usage: usage2, content: [{ type: 'tool_use', id: 'sub-tu', name: 'Bash', input: { command: 'ls' } }] } })
      fake.emit({ type: 'stream_event', ...sub, event: { type: 'message_stop' } })
      fake.emit({ type: 'user', ...sub, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'sub-tu', content: 'a.txt' }] } })
      fake.emit({ type: 'assistant', ...sub, message: { id: 'sub2', role: 'assistant', content: [{ type: 'text', text: '子智能体的结论' }] } })
      fake.emit({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'a.txt' }] } })
      partial(fake, { type: 'message_start', message: { id: 'm2', usage: usage2 } })
      partial(fake, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '完成' } })
      partial(fake, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '了。' } })
      fake.emit({ type: 'assistant', message: { id: 'm2', role: 'assistant', usage: usage2, content: [{ type: 'text', text: '完成了。' }] } })
      fake.emit({ type: 'assistant', ...sub, message: { id: 'sub3', role: 'assistant', content: [{ type: 'text', text: '迟到的子智能体文字' }] } })
      partial(fake, { type: 'message_delta', usage: { output_tokens: 8 } })
      partial(fake, { type: 'message_stop' })
      fake.emit({ type: 'result', is_error: false, session_id: 'claude-session-1', usage: { input_tokens: 7, output_tokens: 48 },
        modelUsage: { 'claude-opus-5-5': { contextWindow: 1_000_000 } } })
      const result = await run.result
      expect(result.stopReason).toBe('completed')
      execution.settle(result)
      expectValidReleasedLog(child)
      expect(mirrorSnapshot(child)).toMatchSnapshot()
    } finally {
      await m.driver.disposeAll()
      liveStreams.dispose()
      vi.useRealTimers()
    }
  })

  it('a round cancelled mid-stream → the exact child-session event sequence (durable snapshots, no live streams)', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: SNAPSHOT_NOW })
    const m = mount({ config: { permissionMode: 'skip', snapshotMinIntervalMs: 0 } })
    try {
      const child = Session.create(SessionId('child-claude-live-abort-snapshot'))
      const execution = snapshotExecution(child, CLAUDE_CODE_UNRECORDED)
      const fake = new FakeClaude({ turn: () => ({ hang: true }) })
      m.queueChild(fake)
      const controller = new AbortController()
      const run = await m.driver.startRound(request({ signal: controller.signal }) as never, roundSpec(m, child))
      partial(fake, { type: 'message_start', message: { id: 'm1', usage: usage1 } })
      partial(fake, { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '想一下' } })
      fake.emit({ type: 'assistant', message: { id: 'm1', role: 'assistant', usage: usage1, content: [{ type: 'thinking', thinking: '想一下' }] } })
      partial(fake, { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: '写到一半' } })
      await until(() => m.reports.some(report => report.progress.text === '写到一半'))
      controller.abort()
      const result = await run.result
      expect(result.stopReason).toBe('aborted')
      execution.settle(result)
      expectValidReleasedLog(child)
      expect(mirrorSnapshot(child)).toMatchSnapshot()
    } finally {
      await m.driver.disposeAll()
      vi.useRealTimers()
    }
  })
})

describe('claude live driver mirrors the member\'s own subagents', () => {
  /** A mount whose sessions service keeps what it creates and whose registry accepts grandchild writes. */
  function subagentMount(): Mount & { sessions: Map<string, Session> } {
    const m = mount({ config: { permissionMode: 'skip' }, timeouts: { initMs: 5_000, convergeMs: 50, channelRetryMs: 60_000, subagentTailMs: 0, subagentPollMs: 10 } })
    const sessions = new Map<string, Session>()
    Object.assign(m.ctx.sessions, {
      create: (id: string, options?: { meta?: Record<string, unknown> }) => {
        const session = headed(id, options?.meta ?? {})
        sessions.set(id, session)
        return session
      },
      get: (id: string) => sessions.get(String(id)),
    })
    Object.assign(m.ctx.localAgent, {
      guardChildSession: () => {},
      syncChildSession: async () => {},
      harnessForProvider: () => ({ unrecorded: CLAUDE_CODE_UNRECORDED }),
    })
    return { ...m, sessions }
  }
  const events = (session: Session, type: string) => localAgentEvents(session).filter(event => event.type === type)
  const phases = (session: Session) => events(session, 'local-agent/execution').map(event => (event.data as { phase: string; outcome?: string }).outcome ?? 'start')
  /** A session with a real header (the host's sessions.create does the same from `meta`). */
  const headed = (id: string, meta: Record<string, unknown>): Session =>
    Session.create(SessionId(id), [], { version: 4, id: SessionId(id), createdAt: Date.now(), isSeeded: false, ...meta } as never)
  const memberSession = (m: Mount & { sessions: Map<string, Session> }, id: string): Session => {
    const child = headed(id, { cwd: '/tmp', parentSession: SessionId('parent-1'), origin: 'subagent', delegationDepth: 1 })
    m.sessions.set(id, child)
    return child
  }

  it('a foreground subagent mirrors while the round runs and ends done when the member\'s result arrives', async () => {
    const m = subagentMount()
    const child = memberSession(m, 'member-live-sub')
    const transcript = twoCallTranscript('alive', '看看', '结论')
    writeMeta(m.homeDir, 'alive', { toolUseId: 'tu-live', agentType: 'Explore', description: '看看' })
    appendTranscript(m.homeDir, 'alive', transcript.first)
    const fake = new FakeClaude({ turn: () => ({ hang: true }) })
    m.queueChild(fake)
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    await until(() => fake.userMessages.length === 1)
    fake.emit(memberAgentCall([{ id: 'tu-live', description: '看看', type: 'Explore' }]))
    fake.emit(subagentSignal('tu-live'))
    const grandchildId = cliSubagentSessionId(String(child.id), 'alive')
    await until(() => m.sessions.get(grandchildId)?.snapshotEvents().some(event => event.type === 'assistant/message') === true)
    const grandchild = m.sessions.get(grandchildId)!
    expect(phases(grandchild)).toEqual(['start'])

    appendTranscript(m.homeDir, 'alive', transcript.second)
    fake.emit(memberAgentResult('tu-live', 'alive', '结论'))
    await until(() => phases(grandchild).length === 2)
    expect(phases(grandchild)).toEqual(['start', 'done'])
    expect(events(grandchild, 'assistant/message')).toHaveLength(2)
    expect(events(grandchild, 'local-agent/execution').at(-1)?.data).toMatchObject({ unrecorded: ['internal-calls'] })

    fake.emit({ type: 'assistant', message: { id: 'm-final', role: 'assistant', content: [{ type: 'text', text: '好了' }] } })
    fake.emit({ type: 'result', is_error: false, session_id: fake.sessionId })
    expect((await run.result).stopReason).toBe('completed')
    // The member keeps only its own steps: the Agent call and its answer.
    expect(events(child, 'assistant/message')).toHaveLength(2)
    expect(events(child, 'subagent/catalog')).toHaveLength(1)
    expectValidReleasedLog(grandchild)
    expectValidReleasedLog(child)
    await m.driver.disposeAll()
  })

  it('a background subagent outlives the round, closes when the meta reports finished, and a reclaim ends the next one uncertain', async () => {
    const m = subagentMount()
    const child = memberSession(m, 'member-live-bg')
    for (const [agentId, callId] of [['abga', 'tu-bga'], ['abgb', 'tu-bgb']] as const) {
      writeMeta(m.homeDir, agentId, { toolUseId: callId })
      appendTranscript(m.homeDir, agentId, twoCallTranscript(agentId, '后台', '答').first)
    }
    const fake = new FakeClaude({ turn: () => ({ hang: true }) })
    m.queueChild(fake)
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    await until(() => fake.userMessages.length === 1)
    fake.emit(memberAgentCall([{ id: 'tu-bga', description: '后台 a', background: true }, { id: 'tu-bgb', description: '后台 b', background: true }]))
    fake.emit(memberAgentResult('tu-bga', 'abga', 'Async agent launched successfully.', true))
    fake.emit(memberAgentResult('tu-bgb', 'abgb', 'Async agent launched successfully.', true))
    fake.emit({ type: 'assistant', message: { id: 'm-final', role: 'assistant', content: [{ type: 'text', text: '已在后台' }] } })
    fake.emit({ type: 'result', is_error: false, session_id: fake.sessionId })
    expect((await run.result).stopReason).toBe('completed')
    const a = m.sessions.get(cliSubagentSessionId(String(child.id), 'abga'))!
    const b = m.sessions.get(cliSubagentSessionId(String(child.id), 'abgb'))!
    expect(phases(a)).toEqual(['start'])
    expect(phases(b)).toEqual(['start'])

    // Between rounds, the poll sees the meta report finished.
    appendTranscript(m.homeDir, 'abga', twoCallTranscript('abga', '后台', '答').second)
    writeMeta(m.homeDir, 'abga', { toolUseId: 'tu-bga', finished: true })
    await until(() => phases(a).length === 2)
    expect(phases(a)).toEqual(['start', 'done'])
    expect(phases(b)).toEqual(['start'])

    // The member's process goes away: the other one can no longer finish.
    await m.driver.disposeAll()
    await until(() => phases(b).length === 2)
    expect(phases(b)).toEqual(['start', 'uncertain'])
    expectValidReleasedLog(a)
    expectValidReleasedLog(b)
  })
})
