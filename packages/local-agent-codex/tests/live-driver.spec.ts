/**
 * The codex live driver: resident app-server lifecycle (spawn, initialize
 * handshake, thread start/resume, idle reclaim, crash re-spawn), the round
 * settlement contract, push-mode item mirroring with the exec fold's line
 * shape, turn-id-tagged round isolation (the stop-then-rephrase gesture),
 * graceful turn/interrupt, unattended approval auto-answers, and the
 * provider's exec fallback.
 */

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough, Readable } from 'node:stream'
import { Context } from '@deepseek-ai/cordis'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import type { SubprocessHandle, SubprocessSpawnSpec } from '@deepseek-ai/dsh-subprocess'
import { describe, expect, it, vi } from 'vitest'
import { localAgentEvents, LocalAgentStreams } from '@khorsheed/dsh-local-agent'
import type { LocalAgentSteerHandler } from '@khorsheed/dsh-local-agent/types'
import { CodexCliProvider } from '../src/codex-cli-provider.ts'
import { CodexLiveDriver, codexAppServerItemToLine } from '../src/live-driver.ts'
import { expectValidReleasedLog } from './expect-valid-log.ts'
import { mirrorSnapshot, snapshotExecution, SNAPSHOT_NOW, until } from './mirror-snapshot.ts'
import { CODEX_UNRECORDED } from '../src/index.ts'
import { createSession, provideSessionStoreFixture } from '../../../build/session-test.ts'


/** One scripted turn: items to complete, optional deltas, terminal status. */
interface FakeTurn {
  items?: Record<string, unknown>[]
  /** [itemId, delta] pairs pushed as item/agentMessage/delta. */
  deltas?: [string, string][]
  /** [itemId, delta] pairs pushed as item/reasoning/textDelta. */
  reasoningDeltas?: [string, string][]
  usage?: { inputTokens: number; cachedInputTokens: number; outputTokens: number }
  /** The tokenUsage notification's modelContextWindow. */
  window?: number
  status?: 'completed' | 'interrupted' | 'failed'
  errorMessage?: string
  /** Never close the turn (cancel-path tests drive it by hand). */
  hang?: boolean
}

interface FakeAppServerScript {
  turn?: (params: Record<string, unknown>) => FakeTurn
  silent?: readonly string[]
  crashAfterTurnStart?: boolean
  /** Send one command-approval server request mid-turn and record the answer. */
  askApproval?: boolean
  /** Emit turn/started BEFORE the turn/start response (accept-window cancel tests). */
  startedBeforeAck?: boolean
}

/** A fake `codex app-server --stdio` process speaking the vendor wire. */
class FakeAppServer {
  readonly stdin = new PassThrough()
  readonly stdout = new Readable({ read() {} })
  readonly stderr = new Readable({ read() {} })
  readonly handle: SubprocessHandle
  readonly requests: { method: string; params: Record<string, unknown> }[] = []
  readonly serverAnswers: Record<string, unknown>[] = []
  terminated = false
  stdinEnded = false
  private buffer = ''
  private readonly resolveDone: (outcome: { exitCode: number; signal: null }) => void
  readonly done: Promise<{ exitCode: number; signal: null }>
  private threadSeq = 0
  private turnSeq = 0

  constructor(private readonly script: FakeAppServerScript = {}) {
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
        if (line.trim() !== '') this.dispatch(JSON.parse(line) as { id?: string; method?: string; params?: Record<string, unknown>; result?: unknown })
      }
    })
    this.stdin.on('end', () => {
      this.stdinEnded = true
      this.resolveDone({ exitCode: 0, signal: null })
    })
    this.handle = {
      pid: 7242,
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

  private send(message: Record<string, unknown>): void {
    this.stdout.push(JSON.stringify(message) + '\n')
  }

  /** Push a server→client request and record what the driver answers. */
  ask(method: string, params: Record<string, unknown>): void {
    const id = `srv_${this.requests.length}`
    this.requests.push({ method, params })
    this.send({ jsonrpc: '2.0', id, method, params })
    // The driver's response is read back through stdin in dispatch().
    void id
  }

  /** Push a notification on the wire. */
  notify(method: string, params: Record<string, unknown>): void {
    this.send({ jsonrpc: '2.0', method, params })
  }

  get threadId(): string {
    return `thread-${this.threadSeq}`
  }

  private dispatch(message: { id?: string; method?: string; params?: Record<string, unknown>; result?: unknown }): void {
    // A driver RESPONSE to one of our server requests.
    if (message.id !== undefined && message.method === undefined) {
      this.serverAnswers.push(message.result as Record<string, unknown>)
      return
    }
    if (message.method === undefined || message.id === undefined) return
    const params = message.params ?? {}
    if (message.method !== 'turn/interrupt') {
      this.requests.push({ method: message.method, params })
    } else {
      this.requests.push({ method: message.method, params })
    }
    if (this.script.silent?.includes(message.method) === true) return
    const respond = (result: unknown) => this.send({ jsonrpc: '2.0', id: message.id, result })
    switch (message.method) {
      case 'initialize':
        respond({ serverInfo: { name: 'codex-app-server', version: '0.144.0' } })
        return
      case 'thread/start':
        this.threadSeq += 1
        respond({ thread: { id: `thread-${this.threadSeq}`, ephemeral: params['ephemeral'] ?? false } })
        return
      case 'thread/resume':
        respond({ thread: { id: params['threadId'] } })
        return
      case 'turn/start': {
        this.turnSeq += 1
        const turnId = `turn-${this.turnSeq}`
        const threadId = String(params['threadId'])
        if (this.script.startedBeforeAck === true) {
          // The notification races the response: the driver's pendingTurnId
          // adoption is what makes the accept window cancellable.
          this.notify('turn/started', { threadId, turn: { id: turnId, status: 'inProgress' } })
        }
        respond({ turn: { id: turnId, status: 'inProgress' } })
        const turn = this.script.turn?.(params) ?? {}
        queueMicrotask(() => {
          if (this.script.crashAfterTurnStart === true) {
            this.crash()
            return
          }
          if (turn.hang === true) return
          this.runTurn(threadId, turnId, turn)
        })
        return
      }
      case 'turn/interrupt':
        respond({})
        return
      default:
        respond({})
    }
  }

  /** Play out one scripted turn's notifications. */
  runTurn(threadId: string, turnId: string, turn: FakeTurn): void {
    this.notify('turn/started', { threadId, turn: { id: turnId, status: 'inProgress' } })
    if (this.script.askApproval === true) {
      this.notify('__never__', {}) // placeholder ordering marker (unused)
    }
    for (const [itemId, delta] of turn.reasoningDeltas ?? []) {
      this.notify('item/reasoning/textDelta', { threadId, turnId, itemId, delta })
    }
    for (const [itemId, delta] of turn.deltas ?? []) {
      this.notify('item/agentMessage/delta', { threadId, turnId, itemId, delta })
    }
    for (const item of turn.items ?? []) {
      this.notify('item/completed', { threadId, turnId, item: { id: `item-${turnId}-${Math.random()}`, ...item } })
    }
    if (turn.usage !== undefined) {
      this.notify('thread/tokenUsage/updated', {
        threadId,
        turnId,
        tokenUsage: { last: { ...turn.usage, reasoningOutputTokens: 0, totalTokens: 0 }, total: {}, ...turn.window === undefined ? {} : { modelContextWindow: turn.window } },
      })
    }
    this.notify('turn/completed', {
      threadId,
      turn: {
        id: turnId,
        status: turn.status ?? 'completed',
        ...(turn.errorMessage === undefined ? {} : { error: { message: turn.errorMessage } }),
      },
    })
  }

  crash(): void {
    this.resolveDone({ exitCode: 1, signal: null })
  }
}

/** The app-server items for one answer, as the vendor emits them. */
function answerItems(answer: string): Record<string, unknown>[] {
  return [
    { type: 'reasoning', summary: ['想一下'], content: [] },
    { type: 'commandExecution', command: 'ls', aggregatedOutput: 'a.txt', status: 'completed' },
    { type: 'agentMessage', text: answer, phase: 'final_answer' },
  ]
}

interface Mount {
  ctx: Context
  homeDir: string
  spawns: { spec: SubprocessSpawnSpec; fake?: FakeAppServer; execHandle?: SubprocessHandle }[]
  reports: { id: string; progress: { kind: string; text?: string; mirroredLines?: number } }[]
  records: ReturnType<typeof vi.fn>
  settles: { id: string; round: Record<string, unknown> }[]
  queueChild(child: FakeAppServer): void
  driver: CodexLiveDriver
}

function mount(options: {
  config?: ConstructorParameters<typeof CodexLiveDriver>[1]
  timeouts?: ConstructorParameters<typeof CodexLiveDriver>[2]
  intent?: unknown
} = {}): Mount {
  const homeDir = mkdtempSync(join(tmpdir(), 'codex-live-'))
  const reports: Mount['reports'] = []
  const spawns: Mount['spawns'] = []
  const queue: FakeAppServer[] = []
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
      // The exec fallback: emit the NDJSON stream and exit 0.
      const stdout = new Readable({ read() {} })
      const stderr = new Readable({ read() {} })
      stderr.push(null)
      const stream = [
        { type: 'thread.started', thread_id: 'exec-thread' },
        { type: 'item.completed', item: { id: 'item_0', type: 'agent_message', text: 'exec 答案' } },
        { type: 'turn.completed', usage: { input_tokens: 3, cached_input_tokens: 1, output_tokens: 2 } },
      ].map(event => JSON.stringify(event)).join('\n')
      setImmediate(() => { stdout.push(stream + '\n'); stdout.push(null) })
      const execHandle: SubprocessHandle = {
        pid: 7251,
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
  ctx.provide('sessions', provideSessionStoreFixture(ctx))
  ctx.provide('logger', { warn: () => {}, info: () => {} })
  const driver = new CodexLiveDriver(ctx, options.config ?? { sandbox: 'workspace-write' }, options.timeouts)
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

function roundSpec(m: Mount, child: Session, over: { resume?: { cliSessionId: string; turn: number }; onThreadId?: (id: string) => void; executionId?: string } = {}): Parameters<CodexLiveDriver['startRound']>[1] {
  return {
    cwd: '/tmp',
    homeDir: m.homeDir,
    childSession: child,
    parentSessionId: 'parent-1',
    ...(over.resume === undefined ? {} : { resume: over.resume }),
    ...(over.onThreadId === undefined ? {} : { onThreadId: over.onThreadId }),
    ...(over.executionId === undefined ? {} : { executionId: over.executionId }),
  }
}

describe('codex app-server item fold (transport → shared line shape)', () => {
  it('maps the app-server item vocabulary onto CodexTranscriptLine', () => {
    expect(codexAppServerItemToLine({ type: 'reasoning', summary: ['想了', '想'], content: ['内容'] }))
      .toEqual({ kind: 'think', text: '想了\n想\n内容' })
    expect(codexAppServerItemToLine({ type: 'agentMessage', text: '答案', phase: 'final_answer' }))
      .toEqual({ kind: 'text', text: '答案' })
    expect(codexAppServerItemToLine({ type: 'commandExecution', command: 'ls', aggregatedOutput: 'a.txt' }))
      .toMatchObject({ kind: 'tool', name: 'Bash', args: 'ls', result: 'a.txt' })
    const action = { type: 'search', query: 'site:example.com release', queries: ['site:example.com release', 'example documentation'] }
    expect(codexAppServerItemToLine({ type: 'webSearch', id: 'ws-1', query: action.query, action }))
      .toEqual({ kind: 'tool', id: 'ws-1', name: 'WebSearch', args: action.query, result: JSON.stringify(action) })
    expect(codexAppServerItemToLine({ type: 'webSearch' })).toMatchObject({ kind: 'tool', name: 'WebSearch' })
    expect(codexAppServerItemToLine({ type: 'imageView', id: 'image-1' })).toEqual({ kind: 'tool', id: 'image-1', name: 'view_image', args: '{"id":"image-1"}', result: 'completed' })
    expect(codexAppServerItemToLine({ type: 'mcpToolCall', server: 'dsh-member', tool: 'member_message' }))
      .toMatchObject({ kind: 'tool', name: 'dsh-member/member_message' })
    // A member-bridge call keeps its arguments and its outcome (ask_user_question's questions and answers).
    const asked = { questions: [{ id: 'god', question: '先深化哪一组？', options: [{ label: '阿努比斯' }] }] }
    expect(codexAppServerItemToLine({ type: 'mcpToolCall', id: 'm1', server: 'dsh-member', tool: 'ask_user_question', arguments: asked, status: 'completed', result: { content: [{ type: 'text', text: '{"answers":[{"id":"god","selected":["阿努比斯"]}]}' }] } }))
      .toEqual({ kind: 'tool', id: 'm1', name: 'dsh-member/ask_user_question', args: JSON.stringify(asked), result: '{"answers":[{"id":"god","selected":["阿努比斯"]}]}' })
    expect(codexAppServerItemToLine({ type: 'mcpToolCall', id: 'm2', server: 'dsh-member', tool: 'ask_user_question', arguments: asked, status: 'failed', error: { message: 'The human did not answer' } }))
      .toMatchObject({ result: 'The human did not answer', failed: true })
    // File edits and non-shell calls are mirrored, not dropped.
    expect(codexAppServerItemToLine({ type: 'fileChange', id: 'fc1', changes: [{ path: '/work/a.ts', kind: 'update', diff: '@@ -1 +1 @@' }], status: 'completed' }))
      .toEqual({ kind: 'tool', id: 'fc1', name: 'ApplyPatch', args: 'update: /work/a.ts', result: '@@ -1 +1 @@' })
    expect(codexAppServerItemToLine({ type: 'fileChange', id: 'fc2', changes: [{ path: '/work/b.ts', kind: 'add' }, { path: '/work/c.ts', kind: 'delete' }], status: 'completed' }))
      .toEqual({ kind: 'tool', id: 'fc2', name: 'ApplyPatch', args: 'add: /work/b.ts\ndelete: /work/c.ts' })
    expect(codexAppServerItemToLine({ type: 'dynamicToolCall', id: 'w1', tool: 'wait', arguments: { cell_id: '5' }, status: 'completed' }))
      .toEqual({ kind: 'tool', id: 'w1', name: 'wait', args: '{"cell_id":"5"}' })
    // The app-server carries the custom tool's result inline as contentItems.
    expect(codexAppServerItemToLine({ type: 'dynamicToolCall', id: 'e1', tool: 'exec', arguments: 'text(ALL_TOOLS)', status: 'completed', success: true, contentItems: [{ type: 'inputText', text: 'Script completed' }, { type: 'inputImage', imageUrl: 'data:…' }] }))
      .toEqual({ kind: 'tool', id: 'e1', name: 'exec', args: 'text(ALL_TOOLS)', result: 'Script completed' })
    expect(codexAppServerItemToLine({ type: 'collabAgentToolCall', id: 'c1', tool: 'spawn', status: 'completed' }))
      .toEqual({ kind: 'tool', id: 'c1', name: 'collab/spawn', result: 'completed' })
    // A spawn keeps the prompt and model it sent and the states it reported (the member session's 「暂不支持查看过程」 card names it).
    expect(codexAppServerItemToLine({
      type: 'collabAgentToolCall', id: 'c2', tool: 'spawnAgent', status: 'completed', senderThreadId: 't0', receiverThreadIds: ['t1'],
      prompt: '试 0.9 倍语速', model: 'gpt-5.5', reasoningEffort: null, agentsStates: { t1: { status: 'running', message: null } },
    })).toEqual({ kind: 'tool', id: 'c2', name: 'collab/spawnAgent', args: '{"prompt":"试 0.9 倍语速","model":"gpt-5.5"}', result: 'completed' })
    expect(codexAppServerItemToLine({
      type: 'collabAgentToolCall', id: 'c3', tool: 'wait', status: 'failed', prompt: null, model: null, agentsStates: { t1: { status: 'errored', message: '超时' } },
    })).toEqual({ kind: 'tool', id: 'c3', name: 'collab/wait', result: '超时', failed: true })
    expect(codexAppServerItemToLine({ type: 'plan', text: '计划' })).toEqual({ kind: 'think', text: '计划' })
    expect(codexAppServerItemToLine({ type: 'userMessage' })).toBeUndefined()
    expect(codexAppServerItemToLine({ type: 'reasoning', summary: [], content: [] })).toBeUndefined()
  })
})

describe('codex live driver rounds', () => {
  it('steers the active turn once per key and mirrors the user message before unregistering', async () => {
    const m = mount()
    const handlers = new Map<string, LocalAgentSteerHandler>()
    Object.assign(m.ctx.localAgent, {
      registerExecutionSteer: (executionId: string, _child: string, handler: LocalAgentSteerHandler) => {
        handlers.set(executionId, handler)
        return () => { handlers.delete(executionId) }
      },
    })
    const child = createSession(SessionId('child-steer'))
    const fake = new FakeAppServer({ turn: () => ({ hang: true }) })
    m.queueChild(fake)
    const run = await m.driver.startRound(request() as never, roundSpec(m, child, { executionId: 'exec-steer' }))
    const handler = handlers.get('exec-steer')!
    const input = [{ type: 'text' as const, text: '先补失败测试' }]
    expect(await handler({ key: 'delivery-1', input })).toBe('accepted')
    expect(await handler({ key: 'delivery-1', input })).toBe('accepted')
    const steers = fake.requests.filter(row => row.method === 'turn/steer')
    expect(steers).toHaveLength(1)
    expect(steers[0]!.params).toMatchObject({ threadId: 'thread-1', expectedTurnId: 'turn-1' })
    expect(localAgentEvents(child).filter(event => event.type === 'user/message')).toHaveLength(2)

    fake.runTurn('thread-1', 'turn-1', { items: answerItems('完成') })
    await run.result
    expect(handlers.has('exec-steer')).toBe(false)
    expect(await handler({ key: 'delivery-2', input })).toBe('not-running')
  })

  it('flushes the final turn boundary before reporting a settled result', async () => {
    const m = mount()
    const child = createSession(SessionId('child-final-durability'))
    let durable: ReturnType<Session['snapshotEvents']> = []
    Object.assign(m.ctx.sessions, { get: () => child })
    Object.assign(m.ctx.localAgent, {
      syncChildSession: async () => {
        const captured = structuredClone(localAgentEvents(child))
        await new Promise(resolve => setTimeout(resolve, 5))
        durable = captured
      },
    })
    m.queueChild(new FakeAppServer({ turn: () => ({ items: answerItems('durable answer') }) }))
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    expect((await run.result).stopReason).toBe('completed')
    expect(durable.at(-1)?.type).toBe('turn/end')
    expect(durable).toEqual(localAgentEvents(child))
    // …and the whole log passes the released-log read path.
    expectValidReleasedLog(child)
    await m.driver.disposeAll()
  })

  it('spawns the resident app-server, creates a persisted thread, drives a turn, and mirrors items live', async () => {
    const m = mount()
    const child = createSession(SessionId('child-codex-1'))
    const threadIds: string[] = []
    m.queueChild(new FakeAppServer({
      turn: () => ({ items: answerItems('第一条回复'), usage: { inputTokens: 10, cachedInputTokens: 6, outputTokens: 4 } }),
    }))
    const run = await m.driver.startRound(request() as never, roundSpec(m, child, { onThreadId: id => { threadIds.push(id) } }))
    const result = await run.result
    expect(result.stopReason).toBe('completed')
    expect(result.output).toEqual([{ type: 'text', text: '第一条回复' }])
    expect(threadIds).toEqual(['thread-1'])
    const spawn = m.spawns[0]!
    expect(spawn.spec.argv).toEqual(['codex', 'app-server', '--stdio'])
    expect(spawn.spec.env).toEqual({ CODEX_HOME: m.homeDir })
    expect(spawn.spec.stdio).toEqual({ stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' })
    const methods = spawn.fake!.requests.map(r => r.method)
    expect(methods).toEqual(['initialize', 'thread/start', 'turn/start'])
    expect(spawn.fake!.requests[1]?.params).toMatchObject({
      cwd: '/tmp', ephemeral: false, approvalPolicy: 'never', sandbox: 'workspace-write',
    })
    // Mirroring: the prompt plus the items. The turn's three items precede
    // one usage boundary — one model call — so they land as ONE step: one
    // assistant/message advertising every block with the call's usage once,
    // then the commandExecution item's tool/call + tool/result pair.
    expect(localAgentEvents(child).filter(e => e.type === 'user/message')).toHaveLength(1)
    const assistant = localAgentEvents(child).filter(e => e.type === 'assistant/message')
    expect(assistant).toHaveLength(1)
    expect(assistant[0]?.data).toMatchObject({
      message: { content: [{ type: 'reasoning' }, { type: 'tool-call', name: 'Bash', arguments: 'ls' }, { type: 'text', text: '第一条回复' }] },
      usage: { inputTokens: 4, outputTokens: 4, cacheReadTokens: 6 },
    })
    const calls = localAgentEvents(child).filter(e => e.type === 'tool/call')
    expect(calls).toHaveLength(1)
    expect(calls[0]?.data).toMatchObject({ name: 'Bash', arguments: 'ls' })
    const toolResults = localAgentEvents(child).filter(e => e.type === 'tool/result')
    expect(toolResults).toHaveLength(1)
    // rc.1's tool-result message is the native tool role: the content holds
    // the raw result blocks at the top level (the pre-V4 shape wrapped them
    // in one tool-result content block).
    expect(toolResults[0]?.data.message).toMatchObject({ role: 'tool', content: [{ type: 'text', text: 'a.txt' }] })
    expect(localAgentEvents(child).find(e => e.type === 'turn/end')?.data).toMatchObject({ turn: 1, reason: { kind: 'completed' } })
    expect(m.reports.some(r => r.progress.kind === 'delta' && r.progress.text === '第一条回复')).toBe(true)
    await vi.waitFor(() => { expect(m.reports.some(r => r.progress.kind === 'mirror')).toBe(true) })
    // The whole round's log passes the released-log read path.
    expectValidReleasedLog(child)
    await m.driver.disposeAll()
    expect(m.driver.liveCount).toBe(0)
  })

  it('records app-server tool execution times from started and completed notifications', async () => {
    const m = mount()
    const child = createSession(SessionId('child-codex-tool-timing'))
    const fake = new FakeAppServer({ turn: () => ({ hang: true }) })
    m.queueChild(fake)
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    const startedAt = Date.now()
    const endedAt = startedAt + 450
    vi.useFakeTimers()
    try {
      vi.setSystemTime(startedAt)
      fake.notify('item/started', { threadId: 'thread-1', turnId: 'turn-1', item: { id: 't1', type: 'commandExecution', command: 'ls', status: 'in_progress' } })
      vi.setSystemTime(endedAt)
      fake.notify('item/completed', { threadId: 'thread-1', turnId: 'turn-1', item: { id: 't1', type: 'commandExecution', command: 'ls', aggregatedOutput: 'a', status: 'completed' } })
    } finally {
      vi.useRealTimers()
    }
    fake.notify('item/completed', { threadId: 'thread-1', turnId: 'turn-1', item: { id: 'm1', type: 'agentMessage', text: 'done', phase: 'final_answer' } })
    fake.notify('turn/completed', { threadId: 'thread-1', turn: { id: 'turn-1', status: 'completed' } })
    expect((await run.result).stopReason).toBe('completed')
    await vi.waitFor(() => { expect(localAgentEvents(child).filter(e => e.type === 'tool/result')).toHaveLength(1) })
    const result = localAgentEvents(child).find(e => e.type === 'tool/result')
    expect(result?.data.meta).toEqual({
      localAgentTiming: { version: 1, provider: 'codex-local', startedAt, endedAt, source: 'observed' },
    })
    expect(localAgentEvents(child).find(e => e.type === 'assistant/message')?.data.stream).toEqual([
      { type: 'chunk', time: startedAt, chunk: { type: 'block-start', index: 0, blockType: 'tool-call' } },
      { type: 'chunk', time: startedAt, chunk: { type: 'block-end', index: 0, block: { type: 'tool-call', id: 't1', name: 'Bash', arguments: 'ls' } } },
    ])
    expectValidReleasedLog(child)
    await m.driver.disposeAll()
  })

  it('writes each API call as one step carrying its own usage once, and the cumulative total on the settled report', async () => {
    const m = mount()
    const child = createSession(SessionId('child-codex-percall'))
    const fake = new FakeAppServer({ turn: () => ({ hang: true }) })
    m.queueChild(fake)
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    // Call 1: an intermediate message plus a tool call, closed by its usage.
    fake.notify('item/completed', { threadId: 'thread-1', turnId: 'turn-1', item: { id: 'm1', type: 'agentMessage', text: '先看工具' } })
    fake.notify('item/completed', { threadId: 'thread-1', turnId: 'turn-1', item: { id: 't1', type: 'commandExecution', command: 'ls', aggregatedOutput: 'a', status: 'completed' } })
    fake.notify('thread/tokenUsage/updated', {
      threadId: 'thread-1', turnId: 'turn-1',
      tokenUsage: {
        last: { inputTokens: 10, cachedInputTokens: 6, outputTokens: 3, reasoningOutputTokens: 0, totalTokens: 19 },
        total: { inputTokens: 10, cachedInputTokens: 6, outputTokens: 3, reasoningOutputTokens: 0, totalTokens: 19 },
      },
    })
    // Call 2: the final answer and its own usage; the cumulative total grows.
    fake.notify('item/completed', { threadId: 'thread-1', turnId: 'turn-1', item: { id: 'm2', type: 'agentMessage', text: '结论', phase: 'final_answer' } })
    fake.notify('thread/tokenUsage/updated', {
      threadId: 'thread-1', turnId: 'turn-1',
      tokenUsage: {
        last: { inputTokens: 20, cachedInputTokens: 10, outputTokens: 4, reasoningOutputTokens: 0, totalTokens: 34 },
        total: { inputTokens: 30, cachedInputTokens: 16, outputTokens: 7, reasoningOutputTokens: 0, totalTokens: 53 },
      },
    })
    fake.notify('turn/completed', { threadId: 'thread-1', turn: { id: 'turn-1', status: 'completed' } })
    expect((await run.result).stopReason).toBe('completed')
    await vi.waitFor(() => { expect(localAgentEvents(child).filter(e => e.type === 'assistant/message')).toHaveLength(2) }, { timeout: 5_000 })
    const assistant = localAgentEvents(child).filter(e => e.type === 'assistant/message')
    // Call 1 is one step: the intermediate text and the tool call in one
    // message with the call's usage once (no double counting); call 2 is the
    // next step with its own.
    expect(assistant[0]!.data).toMatchObject({
      step: 1,
      message: { content: [{ type: 'text', text: '先看工具' }, { type: 'tool-call', name: 'Bash' }] },
      usage: { inputTokens: 4, outputTokens: 3, cacheReadTokens: 6 },
    })
    expect(assistant[1]!.data).toMatchObject({ step: 2, usage: { inputTokens: 10, outputTokens: 4, cacheReadTokens: 10 } })
    expect(localAgentEvents(child).find(e => e.type === 'tool/call')?.data).toMatchObject({ step: 1 })
    await vi.waitFor(() => { expect(m.settles).toHaveLength(1) })
    // The settled report carries the round total (30 - 16 uncached input).
    expect(m.settles[0]?.round).toMatchObject({ usage: { inputTokens: 14, outputTokens: 7, cacheReadTokens: 16 } })
    expectValidReleasedLog(child)
    await m.driver.disposeAll()
  })

  it('a repeated usage reading (same thread total) is no call boundary — mid-call or carried over from the previous round', async () => {
    const m = mount()
    const child = createSession(SessionId('child-codex-repeat-reading'))
    const fake = new FakeAppServer({ turn: () => ({ hang: true }) })
    m.queueChild(fake)
    const breakdown = (input: number, output: number) => ({ inputTokens: input, cachedInputTokens: 0, outputTokens: output, reasoningOutputTokens: 0, totalTokens: input + output })
    const reading = (turnId: string, last: ReturnType<typeof breakdown>, total: ReturnType<typeof breakdown>) =>
      fake.notify('thread/tokenUsage/updated', { threadId: 'thread-1', turnId, tokenUsage: { last, total } })
    const first = await m.driver.startRound(request() as never, roundSpec(m, child))
    fake.notify('item/completed', { threadId: 'thread-1', turnId: 'turn-1', item: { id: 'a1', type: 'agentMessage', text: '第一轮', phase: 'final_answer' } })
    reading('turn-1', breakdown(10, 2), breakdown(10, 2))
    fake.notify('turn/completed', { threadId: 'thread-1', turn: { id: 'turn-1', status: 'completed' } })
    expect((await first.result).stopReason).toBe('completed')
    await vi.waitFor(() => { expect(m.settles).toHaveLength(1) })
    const second = await m.driver.startRound(request({ prompt: '继续' }) as never, roundSpec(m, child, { resume: { cliSessionId: 'thread-1', turn: 2 } }))
    // Round 2's one call: a reasoning item, the previous round's reading
    // re-emitted (codex's rate-limit refresh carries the last token info
    // again), then a tool — closed by the call's own fresh reading.
    fake.notify('item/completed', { threadId: 'thread-1', turnId: 'turn-2', item: { id: 'r2', type: 'reasoning', summary: ['再看看'] } })
    reading('turn-2', breakdown(10, 2), breakdown(10, 2))
    fake.notify('item/completed', { threadId: 'thread-1', turnId: 'turn-2', item: { id: 't2', type: 'commandExecution', command: 'ls', aggregatedOutput: 'a', status: 'completed' } })
    reading('turn-2', breakdown(20, 3), breakdown(30, 5))
    fake.notify('item/completed', { threadId: 'thread-1', turnId: 'turn-2', item: { id: 'a2', type: 'agentMessage', text: '好了', phase: 'final_answer' } })
    reading('turn-2', breakdown(10, 1), breakdown(40, 6))
    fake.notify('turn/completed', { threadId: 'thread-1', turn: { id: 'turn-2', status: 'completed' } })
    expect((await second.result).stopReason).toBe('completed')
    const round2 = localAgentEvents(child).filter(e => e.type === 'assistant/message' && (e.data as { turn: number }).turn === 2)
    expect(round2).toHaveLength(2)
    expect(round2[1]?.data).toMatchObject({ step: 2, usage: { inputTokens: 10, outputTokens: 1 } })
    expect(round2[0]?.data).toMatchObject({
      step: 1,
      message: { content: [{ type: 'reasoning', text: '再看看' }, { type: 'tool-call', id: 't2' }] },
      usage: { inputTokens: 20, outputTokens: 3 },
    })
    // The round's own total ignores the carried-over reading.
    await vi.waitFor(() => { expect(m.settles).toHaveLength(2) })
    expect(m.settles[1]?.round).toMatchObject({ providerReportedUsage: { inputTokens: 30, outputTokens: 4 } })
    expectValidReleasedLog(child)
    await m.driver.disposeAll()
  })

  it('settles a resumed thread\'s round with its own spend, not the thread\'s running total', async () => {
    const m = mount()
    const child = createSession(SessionId('child-codex-resumed'))
    const fake = new FakeAppServer({ turn: () => ({ hang: true }) })
    m.queueChild(fake)
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    // The thread already spent 1000 input / 100 output in earlier rounds:
    // the wire's total carries it, the round's two calls add 30 / 7.
    fake.notify('item/completed', { threadId: 'thread-1', turnId: 'turn-1', item: { id: 't1', type: 'commandExecution', command: 'ls', aggregatedOutput: 'a', status: 'completed' } })
    fake.notify('thread/tokenUsage/updated', {
      threadId: 'thread-1', turnId: 'turn-1',
      tokenUsage: {
        last: { inputTokens: 10, cachedInputTokens: 6, outputTokens: 3, reasoningOutputTokens: 0, totalTokens: 13 },
        total: { inputTokens: 1010, cachedInputTokens: 806, outputTokens: 103, reasoningOutputTokens: 0, totalTokens: 1113 },
      },
    })
    fake.notify('item/completed', { threadId: 'thread-1', turnId: 'turn-1', item: { id: 'm2', type: 'agentMessage', text: '结论', phase: 'final_answer' } })
    fake.notify('thread/tokenUsage/updated', {
      threadId: 'thread-1', turnId: 'turn-1',
      tokenUsage: {
        last: { inputTokens: 20, cachedInputTokens: 10, outputTokens: 4, reasoningOutputTokens: 0, totalTokens: 24 },
        total: { inputTokens: 1030, cachedInputTokens: 816, outputTokens: 107, reasoningOutputTokens: 0, totalTokens: 1137 },
      },
    })
    fake.notify('turn/completed', { threadId: 'thread-1', turn: { id: 'turn-1', status: 'completed' } })
    expect((await run.result).stopReason).toBe('completed')
    await vi.waitFor(() => { expect(m.settles).toHaveLength(1) })
    expect(m.settles[0]?.round).toMatchObject({ usage: { inputTokens: 14, outputTokens: 7, cacheReadTokens: 16 } })
    await m.driver.disposeAll()
  })

  it('a compaction round compacts the thread, holds the member until its turn completes, and records one event', async () => {
    const m = mount()
    const child = createSession(SessionId('child-codex-compact'))
    const fake = new FakeAppServer({ turn: () => ({}) })
    m.queueChild(fake)
    const run = await m.driver.startRound(request({ prompt: '/compact' }) as never, { ...roundSpec(m, child, { resume: { cliSessionId: 'thread-9', turn: 2 } }), operation: 'compact' })
    await vi.waitFor(() => { expect(fake.requests.some(entry => entry.method === 'thread/compact/start')).toBe(true) })
    expect(fake.requests.some(entry => entry.method === 'turn/start')).toBe(false)
    // Codex runs the compaction as a turn of its own.
    fake.notify('turn/started', { threadId: 'thread-9', turn: { id: 'turn-c', status: 'inProgress' } })
    fake.notify('item/started', { threadId: 'thread-9', turnId: 'turn-c', item: { id: 'cc-1', type: 'contextCompaction' } })
    fake.notify('thread/tokenUsage/updated', {
      threadId: 'thread-9', turnId: 'turn-c',
      tokenUsage: { last: { inputTokens: 6000, cachedInputTokens: 4000, outputTokens: 60, reasoningOutputTokens: 0, totalTokens: 6060 }, total: {}, modelContextWindow: 400000 },
    })
    let settled = false
    void run.result.then(() => { settled = true })
    await new Promise(resolve => setTimeout(resolve, 30))
    // Still compacting: the member's queue stays held (codex refuses a turn meanwhile).
    expect(settled).toBe(false)
    fake.notify('item/completed', { threadId: 'thread-9', turnId: 'turn-c', item: { id: 'cc-1', type: 'contextCompaction' } })
    fake.notify('turn/completed', { threadId: 'thread-9', turn: { id: 'turn-c', status: 'completed', items: [] } })
    expect((await run.result).stopReason).toBe('completed')
    const events = localAgentEvents(child)
    expect(child.snapshotEvents().some(event => event.type === 'plugin:local-agent/compaction' && event.ignorable === true)).toBe(true)
    expect(child.snapshotEvents().some(event => event.type === 'local-agent/compaction')).toBe(false)
    expect(events.filter(event => event.type === 'turn/start')).toHaveLength(0)
    expect(events.filter(event => event.type === 'local-agent/compaction').map(event => event.data)).toEqual([expect.objectContaining({
      source: 'manual', outcome: 'completed', provider: 'codex-local', contextWindow: 400000,
      usage: { inputTokens: 2000, outputTokens: 60, cacheReadTokens: 4000 },
    })])
    await m.driver.disposeAll()
  })

  it('records an automatic compaction with its usage-host step, timing, summary, and context sizes', async () => {
    const m = mount()
    const child = createSession(SessionId('child-codex-context'))
    const fake = new FakeAppServer({ turn: () => ({ hang: true }) })
    m.queueChild(fake)
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    fake.notify('thread/tokenUsage/updated', {
      threadId: 'thread-1', turnId: 'turn-1',
      tokenUsage: { last: { inputTokens: 184540, cachedInputTokens: 183680, outputTokens: 268, reasoningOutputTokens: 28, totalTokens: 184808 }, total: {}, modelContextWindow: 258400 },
    })
    fake.notify('item/started', { threadId: 'thread-1', turnId: 'turn-1', item: { id: 'compact-1', type: 'contextCompaction' }, started_at_ms: 1000 })
    fake.notify('thread/tokenUsage/updated', {
      threadId: 'thread-1', turnId: 'turn-1',
      tokenUsage: { last: { inputTokens: 176218, cachedInputTokens: 0, outputTokens: 2951, reasoningOutputTokens: 7, totalTokens: 179169 }, total: {}, modelContextWindow: 258400 },
    })
    fake.notify('thread/tokenUsage/updated', {
      threadId: 'thread-1', turnId: 'turn-1',
      tokenUsage: { last: { inputTokens: 0, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0, totalTokens: 16179 }, total: {}, modelContextWindow: 258400 },
    })
    fake.notify('item/completed', { threadId: 'thread-1', turnId: 'turn-1', item: { id: 'compact-1', type: 'contextCompaction' }, started_at_ms: 1000, completed_at_ms: 80983 })
    fake.notify('item/completed', { threadId: 'thread-1', turnId: 'turn-1', item: { id: 'answer-1', type: 'agentMessage', text: '好的', phase: 'final_answer' } })
    fake.notify('thread/tokenUsage/updated', {
      threadId: 'thread-1', turnId: 'turn-1',
      tokenUsage: { last: { inputTokens: 42000, cachedInputTokens: 30000, outputTokens: 20, reasoningOutputTokens: 0, totalTokens: 42020 }, total: {}, modelContextWindow: 400000 },
    })
    const now = new Date()
    const dir = join(m.homeDir, 'sessions', String(now.getFullYear()), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0'))
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, `rollout-${now.toISOString().replace(/[:.]/g, '-')}-thread-1.jsonl`), [
      JSON.stringify({ type: 'session_meta', payload: { id: 'thread-1', timestamp: now.toISOString(), cwd: '/tmp', cli_version: '0.172.0' } }),
      JSON.stringify({ type: 'token_usage_record', payload: { turn_id: 'turn-1', usage: { input_tokens: 184540, cached_input_tokens: 183680, output_tokens: 268 } } }),
      JSON.stringify({ type: 'event_msg', payload: { type: 'item/started', turn_id: 'turn-1', item: { type: 'ContextCompaction', id: 'compact-1' }, started_at_ms: 1000 } }),
      JSON.stringify({ type: 'token_usage_record', payload: { turn_id: 'turn-1', response_id: 'summary-call', usage: { input_tokens: 176218, cached_input_tokens: 0, output_tokens: 2951 } } }),
      JSON.stringify({ type: 'compacted', payload: { message: '摘要正文' } }),
      JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 0, cached_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: 0, total_tokens: 16179 }, model_context_window: 258400 } } }),
      JSON.stringify({ type: 'event_msg', payload: { type: 'item/completed', turn_id: 'turn-1', item: { type: 'ContextCompaction', id: 'compact-1' }, started_at_ms: 1000, completed_at_ms: 80983 } }),
      '',
    ].join('\n'))
    fake.notify('turn/completed', { threadId: 'thread-1', turn: { id: 'turn-1', status: 'completed' } })
    expect((await run.result).stopReason).toBe('completed')
    await vi.waitFor(() => { expect(m.settles).toHaveLength(1) })
    const events = localAgentEvents(child)
    const compaction = events.find(event => event.type === 'local-agent/compaction')?.data
    expect(compaction).toMatchObject({
      source: 'auto', outcome: 'completed', provider: 'codex-local',
      startedAt: 1000, endedAt: 80983,
      beforeTokens: 184540, afterTokens: 16179, contextWindow: 258400,
      usage: { inputTokens: 176218, outputTokens: 2951, cacheReadTokens: 0 },
      summary: '摘要正文', mirror: { turn: 1, step: 1 },
    })
    expect(compaction).not.toHaveProperty('unrecorded')
    expect(events.filter(event => event.type === 'assistant/message').some(event => {
      const data = event.data as { message: { content: unknown[] }; usage?: unknown }
      return data.message.content.length === 0 && JSON.stringify(data.usage) === JSON.stringify({ inputTokens: 176218, outputTokens: 2951, cacheReadTokens: 0 })
    })).toBe(true)
    expect(events.filter(event => event.type === 'local-agent/context').map(event => event.data)).toEqual([
      { provider: 'codex-local', usedTokens: 42000, contextWindow: 400000 },
    ])
    expectValidReleasedLog(child)
    await m.driver.disposeAll()
  })

  it('writes usage for a model call whose items have no transcript mapping', async () => {
    const m = mount()
    const child = createSession(SessionId('child-codex-usage-only'))
    const fake = new FakeAppServer({ turn: () => ({ hang: true }) })
    m.queueChild(fake)
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    fake.notify('item/completed', { threadId: 'thread-1', turnId: 'turn-1', item: { id: 'future-1', type: 'futureUnmappedItem' } })
    fake.notify('thread/tokenUsage/updated', {
      threadId: 'thread-1', turnId: 'turn-1',
      tokenUsage: { last: { inputTokens: 10, cachedInputTokens: 4, outputTokens: 2, reasoningOutputTokens: 0, totalTokens: 12 }, total: {}, modelContextWindow: 258400 },
    })
    fake.notify('item/completed', { threadId: 'thread-1', turnId: 'turn-1', item: { id: 'answer-1', type: 'agentMessage', text: '好了', phase: 'final_answer' } })
    fake.notify('thread/tokenUsage/updated', {
      threadId: 'thread-1', turnId: 'turn-1',
      tokenUsage: { last: { inputTokens: 5, cachedInputTokens: 0, outputTokens: 1, reasoningOutputTokens: 0, totalTokens: 6 }, total: {}, modelContextWindow: 258400 },
    })
    fake.notify('turn/completed', { threadId: 'thread-1', turn: { id: 'turn-1', status: 'completed' } })
    expect((await run.result).stopReason).toBe('completed')
    const messages = localAgentEvents(child).filter(event => event.type === 'assistant/message')
    expect(messages).toHaveLength(2)
    expect(messages[0]?.data).toMatchObject({ message: { content: [] }, usage: { inputTokens: 6, outputTokens: 2, cacheReadTokens: 4 } })
    expect(messages[1]?.data).toMatchObject({ message: { content: [{ type: 'text', text: '好了' }] }, usage: { inputTokens: 5, outputTokens: 1, cacheReadTokens: 0 } })
    expectValidReleasedLog(child)
    await m.driver.disposeAll()
  })

  it('reports the settled round’s observation read back from its rollout file', async () => {
    // The live drive's half of the exec path's onRoundSettled: the app-server
    // wire names no model, so the settle reads the round's own rollout file —
    // the same read-back the exec settle mirror does. The gap left prod's
    // live-driven delegations without observedModel.
    const m = mount()
    const child = createSession(SessionId('child-codex-obs'))
    m.queueChild(new FakeAppServer({
      turn: () => {
        // The resident runtime wrote its rollout by turn end (codex writes
        // session_meta at thread start and turn_context when the turn starts).
        const now = new Date()
        const dir = join(
          m.homeDir, 'sessions',
          String(now.getFullYear()),
          String(now.getMonth() + 1).padStart(2, '0'),
          String(now.getDate()).padStart(2, '0'),
        )
        mkdirSync(dir, { recursive: true })
        writeFileSync(join(dir, `rollout-${now.toISOString().replace(/[:.]/g, '-')}-thread-1.jsonl`), [
          JSON.stringify({
            type: 'session_meta',
            payload: { id: 'thread-1', timestamp: now.toISOString(), cwd: '/tmp', cli_version: '0.144.0' },
          }),
          JSON.stringify({ type: 'turn_context', timestamp: now.toISOString(), payload: { turn_id: 'turn-1', cwd: '/tmp', model: 'gpt-5.6-sol' } }),
          '',
        ].join('\n'))
        return { items: answerItems('第一条回复'), usage: { inputTokens: 10, cachedInputTokens: 6, outputTokens: 4 } }
      },
    }))
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    expect((await run.result).stopReason).toBe('completed')
    await vi.waitFor(() => { expect(m.settles).toHaveLength(1) })
    expect(m.settles[0]?.id).toBe('child-codex-obs')
    expect(m.settles[0]?.round).toMatchObject({
      observedModel: 'gpt-5.6-sol',
      cliVersion: '0.144.0',
      usage: { inputTokens: 4, outputTokens: 4, cacheReadTokens: 6 },
    })
    expectValidReleasedLog(child)
    await m.driver.disposeAll()
  })

  it('a settled round whose rollout named no model still reports, with the observation absent', async () => {
    const m = mount()
    const child = createSession(SessionId('child-codex-no-obs'))
    m.queueChild(new FakeAppServer({ turn: () => ({ items: answerItems('第一条回复') }) }))
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    expect((await run.result).stopReason).toBe('completed')
    await vi.waitFor(() => { expect(m.settles).toHaveLength(1) })
    expect(m.settles[0]?.id).toBe('child-codex-no-obs')
    expect(m.settles[0]?.round['observedModel']).toBeUndefined()
    await m.driver.disposeAll()
  })

  it('reuses the resident runtime and thread for the resume round', async () => {
    const m = mount()
    const child = createSession(SessionId('child-codex-2'))
    m.queueChild(new FakeAppServer({
      turn: params => ({
        items: [{ type: 'agentMessage', text: `第${String((params['input'] as unknown[]).length)}条`, phase: 'final_answer' }],
      }),
    }))
    const first = await m.driver.startRound(request() as never, roundSpec(m, child))
    expect((await first.result).stopReason).toBe('completed')
    const second = await m.driver.startRound(request({ prompt: '继续' }) as never, roundSpec(m, child, { resume: { cliSessionId: 'thread-1', turn: 2 } }))
    expect((await second.result).stopReason).toBe('completed')
    expect(m.spawns).toHaveLength(1)
    const methods = m.spawns[0]!.fake!.requests.map(r => r.method)
    // thread is already loaded: no second thread/start, no thread/resume.
    expect(methods).toEqual(['initialize', 'thread/start', 'turn/start', 'turn/start'])
    expect(localAgentEvents(child).filter(e => e.type === 'assistant/message')).toHaveLength(2)
    expect(localAgentEvents(child).filter(e => e.type === 'turn/end').at(-1)?.data).toMatchObject({ turn: 2, reason: { kind: 'completed' } })
    // Both turns' logs pass the released-log read path.
    expectValidReleasedLog(child)
    await m.driver.disposeAll()
  })

  it('an aborted resume round still lands its partial reply as an interrupted message', async () => {
    const m = mount()
    const liveStreams = new LocalAgentStreams()
    Object.assign(m.ctx.localAgent, { liveStreams })
    const child = createSession(SessionId('child-codex-abort-resume'))
    m.queueChild(new FakeAppServer({
      turn: params => ((params['input'] as { text?: string }[])[0]?.text?.includes('继续') === true
        ? { hang: true }
        : { items: answerItems('第一条') }),
    }))
    const first = await m.driver.startRound(request() as never, roundSpec(m, child))
    expect((await first.result).stopReason).toBe('completed')
    const controller = new AbortController()
    const second = await m.driver.startRound(
      request({ prompt: '继续', signal: controller.signal }) as never,
      roundSpec(m, child, { resume: { cliSessionId: 'thread-1', turn: 2 } }),
    )
    // The partial answer streams in, then the abort lands mid-stream.
    const fake = m.spawns[0]!.fake!
    await vi.waitFor(() => {
      expect(fake.requests.filter(r => r.method === 'turn/start')).toHaveLength(2)
    }, { timeout: 5_000 })
    fake.notify('item/agentMessage/delta', { threadId: 'thread-1', turnId: 'turn-2', itemId: 'item-x', delta: '半截答案' })
    await vi.waitFor(() => {
      expect(localAgentEvents(child).some(e => e.type === 'local-agent/stream' && (e.data as { turn?: number }).turn === 2)).toBe(true)
    }, { timeout: 5_000 })
    controller.abort()
    expect((await second.result).stopReason).toBe('aborted')
    const round2 = localAgentEvents(child).filter(e => e.type === 'assistant/message' && (e.data as { turn?: number }).turn === 2)
    expect(round2.some(e => (e.data as { interrupted?: boolean }).interrupted === true
      && JSON.stringify((e.data as { message: { content: unknown } }).message.content).includes('半截答案'))).toBe(true)
    expectValidReleasedLog(child)
    await m.driver.disposeAll()
    liveStreams.dispose()
  })

  it('re-spawns and thread/resumes the recorded thread after a crash', async () => {
    const m = mount()
    const child = createSession(SessionId('child-codex-3'))
    const first = new FakeAppServer({ turn: () => ({ items: answerItems('第一条') }) })
    m.queueChild(first)
    const firstRun = await m.driver.startRound(request() as never, roundSpec(m, child, { onThreadId: () => {} }))
    await firstRun.result
    first.crash()
    await vi.waitFor(() => { expect(m.driver.liveCount).toBe(0) })
    const second = new FakeAppServer({ turn: () => ({ items: answerItems('第二条') }) })
    m.queueChild(second)
    const secondRun = await m.driver.startRound(request({ prompt: '继续' }) as never, roundSpec(m, child, { resume: { cliSessionId: 'thread-1', turn: 2 } }))
    expect((await secondRun.result).stopReason).toBe('completed')
    expect(m.spawns).toHaveLength(2)
    expect(second.requests.map(r => r.method)).toEqual(['initialize', 'thread/resume', 'turn/start'])
    expect(second.requests[1]?.params).toMatchObject({ threadId: 'thread-1' })
    expectValidReleasedLog(child)
    await m.driver.disposeAll()
  })

  it('cancels via turn/interrupt with the thread/turn id — the process survives', async () => {
    const m = mount()
    const child = createSession(SessionId('child-codex-4'))
    const fake = new FakeAppServer({ turn: () => ({ hang: true }) })
    m.queueChild(fake)
    const controller = new AbortController()
    const run = await m.driver.startRound(request({ signal: controller.signal }) as never, roundSpec(m, child))
    controller.abort()
    expect((await run.result).stopReason).toBe('aborted')
    const interrupt = fake.requests.find(r => r.method === 'turn/interrupt')
    expect(interrupt?.params).toEqual({ threadId: 'thread-1', turnId: 'turn-1' })
    expect(fake.terminated).toBe(false)
    expect(localAgentEvents(child).find(e => e.type === 'turn/end')?.data).toMatchObject({
      turn: 1,
      reason: { kind: 'aborted', reason: { kind: 'parent' } },
    })
    // The aborted round's bracket is a valid log (turn/start, prompt, turn/end).
    expectValidReleasedLog(child)
    await m.driver.disposeAll()
  })

  it('settles error on a failed turn and aborted on an interrupted turn', async () => {
    const m = mount()
    const failed = createSession(SessionId('child-codex-5a'))
    m.queueChild(new FakeAppServer({ turn: () => ({ status: 'failed', errorMessage: 'model exploded', items: [] }) }))
    const failedRun = await m.driver.startRound(request() as never, roundSpec(m, failed))
    expect((await failedRun.result).stopReason).toBe('error')

    const m2 = mount()
    const interrupted = createSession(SessionId('child-codex-5b'))
    m2.queueChild(new FakeAppServer({ turn: () => ({ status: 'interrupted', items: [] }) }))
    const interruptedRun = await m2.driver.startRound(request() as never, roundSpec(m2, interrupted))
    expect((await interruptedRun.result).stopReason).toBe('aborted')
    await m.driver.disposeAll()
    await m2.driver.disposeAll()
  })

  it('stop-then-rephrase: the cancelled turn’s late completion never settles the resumed round', async () => {
    const m = mount()
    const child = createSession(SessionId('child-codex-6'))
    const fake = new FakeAppServer({ turn: () => ({ hang: true }) })
    m.queueChild(fake)
    const controller = new AbortController()
    const first = await m.driver.startRound(request({ signal: controller.signal }) as never, roundSpec(m, child))
    controller.abort()
    expect((await first.result).stopReason).toBe('aborted')
    // Round 2 starts on the same runtime immediately (the rephrase gesture).
    const second = await m.driver.startRound(request({ prompt: '换个说法' }) as never, roundSpec(m, child, { resume: { cliSessionId: 'thread-1', turn: 2 } }))
    // Turn 1's unwind lands late — tagged with its own turn id, it is ignored.
    fake.notify('turn/completed', { threadId: 'thread-1', turn: { id: 'turn-1', status: 'interrupted' } })
    fake.notify('item/completed', { threadId: 'thread-1', turnId: 'turn-1', item: { id: 'late', type: 'agentMessage', text: '残尾' } })
    await new Promise(resolve => setTimeout(resolve, 20))
    // Round 2's own close.
    fake.notify('item/completed', { threadId: 'thread-1', turnId: 'turn-2', item: { id: 'r2', type: 'agentMessage', text: '第二条', phase: 'final_answer' } })
    fake.notify('turn/completed', { threadId: 'thread-1', turn: { id: 'turn-2', status: 'completed' } })
    expect((await second.result).stopReason).toBe('completed')
    expect((await second.result).output).toEqual([{ type: 'text', text: '第二条' }])
    expect(localAgentEvents(child).filter(e => e.type === 'assistant/message')).toHaveLength(1)
    // The aborted first turn plus the rephrased second turn read as a valid log.
    expectValidReleasedLog(child)
    await m.driver.disposeAll()
  })

  it('auto-answers approval requests unattended (decline/cancel), never granting', async () => {
    const m = mount()
    const child = createSession(SessionId('child-codex-7'))
    const fake = new FakeAppServer({
      turn: () => ({ items: answerItems('完成') }),
    })
    m.queueChild(fake)
    const pending = m.driver.startRound(request() as never, roundSpec(m, child))
    await vi.waitFor(() => { expect(fake.requests.map(r => r.method)).toContain('turn/start') })
    fake.ask('item/commandExecution/requestApproval', { threadId: 'thread-1', turnId: 'turn-1', availableDecisions: ['cancel', 'decline'] })
    fake.ask('item/permissions/requestApproval', { threadId: 'thread-1', turnId: 'turn-1' })
    const run = await pending
    expect((await run.result).stopReason).toBe('completed')
    expect(fake.serverAnswers).toContainEqual({ decision: 'cancel' })
    expect(fake.serverAnswers).toContainEqual({ permissions: {}, scope: 'turn' })
    await m.driver.disposeAll()
  })

  it('flushes a sparse delta before completion and never overwrites the final with a late timer', async () => {
    const m = mount({ config: { sandbox: 'workspace-write' } })
    const liveStreams = new LocalAgentStreams()
    Object.assign(m.ctx.localAgent, { liveStreams })
    const child = createSession(SessionId('child-sparse-live'))
    const fake = new FakeAppServer({ turn: () => ({ hang: true }) })
    m.queueChild(fake)
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    await vi.waitFor(() => { expect(fake.requests.some(r => r.method === 'turn/start')).toBe(true) })
    fake.notify('item/agentMessage/delta', { threadId: 'thread-1', turnId: 'turn-1', itemId: 'sparse', delta: 'hi' })
    await vi.waitFor(() => {
      expect(localAgentEvents(child).filter(e => e.type === 'local-agent/stream')).toHaveLength(1)
      expect(localAgentEvents(child).filter(e => e.type === 'assistant/message')).toHaveLength(0)
    }, { timeout: 1_000, interval: 10 })
    expect(localAgentEvents(child).some(e => e.type === 'turn/end')).toBe(false)
    fake.notify('item/agentMessage/delta', { threadId: 'thread-1', turnId: 'turn-1', itemId: 'sparse', delta: '!' })
    fake.notify('item/completed', { threadId: 'thread-1', turnId: 'turn-1', item: { type: 'agentMessage', id: 'sparse', text: 'hi!', phase: 'final_answer' } })
    fake.notify('turn/completed', { threadId: 'thread-1', turn: { id: 'turn-1', status: 'completed' } })
    expect((await run.result).stopReason).toBe('completed')
    expect(localAgentEvents(child).filter(e => e.type === 'assistant/message')).toHaveLength(1)
    const count = localAgentEvents(child).length
    await new Promise(resolve => setTimeout(resolve, 80))
    expect(localAgentEvents(child)).toHaveLength(count)
    // The durable log (snapshots ride the constraint-free local-agent/stream
    // channel; the final fold closes the step) passes the released-log reader.
    expectValidReleasedLog(child)
    await m.driver.disposeAll()
    liveStreams.dispose()
  })

  it('token granularity streams throttled snapshots into the session log at the stream\'s step', async () => {
    const deltas: [string, string][] = [['item-x', 'hel'], ['item-x', 'lo']]
    // Zero thresholds: every delta lands a snapshot immediately.
    const on = mount({ config: { sandbox: 'workspace-write', snapshotMinIntervalMs: 0, snapshotMinChars: 0 } })
    const onChild = createSession(SessionId('child-codex-8b'))
    on.queueChild(new FakeAppServer({
      turn: () => ({
        deltas,
        items: [
          { type: 'reasoning', summary: ['想一下'], content: [] },
          { type: 'commandExecution', command: 'ls', aggregatedOutput: 'a.txt', status: 'completed' },
          { type: 'agentMessage', id: 'item-x', text: 'hello', phase: 'final_answer' },
        ],
      }),
    }))
    const onRun = await on.driver.startRound(request() as never, roundSpec(on, onChild))
    await onRun.result
    // The stream opened its call's step 1 (deltas arrived before any item):
    // snapshots grew the message live, and the call's fold landed last at
    // the same (turn, step) with every block of the call — the host's
    // repeated-settle merge keeps the newest.
    const atStep = localAgentEvents(onChild).filter(e => (e.data as { turn?: number; step?: number }).turn === 1
      && (e.data as { turn?: number; step?: number }).step === 1)
    expect(atStep.map(e => e.type)).toEqual(['step/start', 'assistant/message', 'assistant/message', 'assistant/message', 'tool/call', 'tool/result', 'step/end'])
    const texts = atStep.filter(e => e.type === 'assistant/message')
      .map(e => (e.data as { message: { content: { text: string }[] } }).message.content[0]?.text)
    expect(texts).toEqual(['hel', 'hello', 'hello'])
    expect(localAgentEvents(onChild).filter(e => e.type === 'step/start')).toHaveLength(1)
    // The delta still rides the run-progress channel.
    const progress = on.reports.filter(r => r.progress.kind === 'delta').map(r => r.progress.text)
    expect(progress).toContain('hel')
    expect(progress).toContain('lo')
    expectValidReleasedLog(onChild)
    await on.driver.disposeAll()
  })

  it('token granularity: a call\'s streamed items share its step and finalize once (no duplicate fold)', async () => {
    const m = mount({ config: { sandbox: 'workspace-write', snapshotMinIntervalMs: 0, snapshotMinChars: 0 } })
    const child = createSession(SessionId('child-codex-token-final'))
    m.queueChild(new FakeAppServer({
      turn: () => ({
        reasoningDeltas: [['item-r', '想一下']],
        deltas: [['item-m', '文件'], ['item-m', '建好了']],
        items: [
          { type: 'reasoning', id: 'item-r', summary: ['想一下'], content: [] },
          { type: 'agentMessage', id: 'item-m', text: '文件建好了', phase: 'final_answer' },
        ],
        usage: { inputTokens: 10, cachedInputTokens: 0, outputTokens: 4 },
      }),
    }))
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    expect((await run.result).stopReason).toBe('completed')
    await vi.waitFor(() => { expect(localAgentEvents(child).filter(e => e.type === 'assistant/message').length).toBeGreaterThanOrEqual(2) }, { timeout: 5_000 })
    const events = localAgentEvents(child)
    const assistant = events.filter(e => e.type === 'assistant/message')
    // One call, one step: the reasoning stream opened step 1, the answer
    // stream joined it, and each durable snapshot carried every opened block
    // of the call so far; the call's fold lands last with both blocks.
    expect(events.filter(e => e.type === 'step/start')).toHaveLength(1)
    const final = assistant.at(-1)!
    expect(final.data).toMatchObject({ turn: 1, step: 1, usage: { inputTokens: 10, outputTokens: 4 } })
    expect((final.data as { interrupted?: boolean }).interrupted).toBeUndefined()
    expect((final.data as { message: { content: unknown[] } }).message.content).toEqual([
      { type: 'reasoning', text: '想一下' },
      { type: 'text', text: '文件建好了' },
    ])
    // The call's usage rides its final message only.
    expect(assistant.filter(e => (e.data as { usage?: unknown }).usage !== undefined)).toEqual([final])
    const turnEnd = events.find(e => e.type === 'turn/end')!
    expect(final.seq).toBeLessThan(turnEnd.seq)
    // The fold's stream records span the whole call: the reasoning's first
    // delta to the answer's completion.
    const stream = (final.data as { stream: { time: number; chunk: { type: string; index: number } }[] }).stream
    expect(stream.map(record => [record.chunk.type, record.chunk.index])).toEqual([
      ['block-start', 0], ['block-end', 0], ['block-start', 1], ['block-end', 1],
    ])
    expectValidReleasedLog(child)
    await m.driver.disposeAll()
  })

  it('token granularity: a cancelled round completes the stream as interrupted (legitimate 已停止)', async () => {
    const m = mount({ config: { sandbox: 'workspace-write' } })
    const child = createSession(SessionId('child-codex-token-abort'))
    const fake = new FakeAppServer({ turn: () => ({ hang: true }) })
    m.queueChild(fake)
    const controller = new AbortController()
    const run = await m.driver.startRound(request({ signal: controller.signal }) as never, roundSpec(m, child))
    // Stream one partial chunk, then cancel.
    fake.notify('item/agentMessage/delta', { threadId: 'thread-1', turnId: 'turn-1', itemId: 'item-m', delta: '写到一半' })
    controller.abort()
    expect((await run.result).stopReason).toBe('aborted')
    await vi.waitFor(() => { expect(localAgentEvents(child).filter(e => e.type === 'assistant/message')).toHaveLength(1) }, { timeout: 5_000 })
    const final = localAgentEvents(child).find(e => e.type === 'assistant/message')!
    expect(final.data).toMatchObject({ turn: 1, step: 1, interrupted: true })
    expect((final.data as { message: { content: unknown[] } }).message.content).toEqual([{ type: 'text', text: '写到一半' }])
    // The interrupted stream's step still opened and closed exactly once,
    // inside the turn window.
    expectValidReleasedLog(child)
    await m.driver.disposeAll()
  })

  it('token granularity: a tool-first call writes its tool cards and answer in one step, in arrival order', async () => {
    const m = mount({ config: { sandbox: 'workspace-write' } })
    const child = createSession(SessionId('child-codex-token-toolfirst'))
    const fake = new FakeAppServer({ turn: () => ({ hang: true }) })
    m.queueChild(fake)
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    // Two tool items complete before any text streams.
    fake.notify('item/completed', { threadId: 'thread-1', turnId: 'turn-1', item: { id: 't1', type: 'commandExecution', command: 'ls', aggregatedOutput: 'a', status: 'completed' } })
    fake.notify('item/completed', { threadId: 'thread-1', turnId: 'turn-1', item: { id: 't2', type: 'commandExecution', command: 'pwd', aggregatedOutput: '/x', status: 'completed' } })
    // Text streams after the tools, then one more tool completes, then the
    // answer's completion item lands (the run's output source).
    fake.notify('item/agentMessage/delta', { threadId: 'thread-1', turnId: 'turn-1', itemId: 'm1', delta: '结论' })
    fake.notify('item/completed', { threadId: 'thread-1', turnId: 'turn-1', item: { id: 't3', type: 'commandExecution', command: 'cat a', aggregatedOutput: 'x', status: 'completed' } })
    fake.notify('item/completed', { threadId: 'thread-1', turnId: 'turn-1', item: { id: 'm1', type: 'agentMessage', text: '结论', phase: 'final_answer' } })
    fake.notify('thread/tokenUsage/updated', {
      threadId: 'thread-1', turnId: 'turn-1',
      tokenUsage: { last: { inputTokens: 5, cachedInputTokens: 0, outputTokens: 2, reasoningOutputTokens: 0, totalTokens: 0 }, total: {} },
    })
    fake.notify('turn/completed', { threadId: 'thread-1', turn: { id: 'turn-1', status: 'completed' } })
    expect((await run.result).stopReason).toBe('completed')
    // Everything before the one usage boundary is one call: one step whose
    // message lists the blocks in arrival order (t1, t2, the answer that
    // began streaming before t3 completed, t3) with the call's usage.
    const toolSteps = localAgentEvents(child).filter(e => e.type === 'tool/call').map(e => (e.data as { step: number }).step)
    expect(toolSteps).toEqual([1, 1, 1])
    expect(localAgentEvents(child).filter(e => e.type === 'step/start')).toHaveLength(1)
    expectValidReleasedLog(child)
    const final = localAgentEvents(child).findLast(e => e.type === 'assistant/message')!
    expect(final.data).toMatchObject({ turn: 1, step: 1, usage: { inputTokens: 5, outputTokens: 2 } })
    expect((final.data as { message: { content: { type: string; id?: string; text?: string }[] } }).message.content
      .map(block => block.type === 'tool-call' ? block.id : block.text)).toEqual(['t1', 't2', '结论', 't3'])
    await m.driver.disposeAll()
  })

  it('a later call streaming before the earlier call is written waits its turn in the log (text → tool | text)', async () => {
    const m = mount({ config: { sandbox: 'workspace-write', snapshotMinIntervalMs: 0, snapshotMinChars: 0 } })
    const liveStreams = new LocalAgentStreams()
    const published = vi.spyOn(liveStreams, 'publish')
    Object.assign(m.ctx.localAgent, { liveStreams })
    const child = createSession(SessionId('child-codex-interleave'))
    const fake = new FakeAppServer({ turn: () => ({ hang: true }) })
    m.queueChild(fake)
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    await vi.waitFor(() => { expect(fake.requests.some(r => r.method === 'turn/start')).toBe(true) })
    const usage = (input: number, output: number) => ({ inputTokens: input, cachedInputTokens: 0, outputTokens: output, reasoningOutputTokens: 0, totalTokens: input + output })
    // Call 1: the commentary streams and completes, a tool starts…
    fake.notify('item/agentMessage/delta', { threadId: 'thread-1', turnId: 'turn-1', itemId: 'm1', delta: '我会查看工具列表' })
    fake.notify('item/completed', { threadId: 'thread-1', turnId: 'turn-1', item: { id: 'm1', type: 'agentMessage', text: '我会查看工具列表', phase: 'commentary' } })
    fake.notify('item/started', { threadId: 'thread-1', turnId: 'turn-1', item: { id: 't1', type: 'commandExecution', command: 'ls', status: 'inProgress' } })
    // …and its boundary arrives while the tool still runs (the call is not
    // written until it completes); call 2's answer starts streaming meanwhile.
    fake.notify('thread/tokenUsage/updated', { threadId: 'thread-1', turnId: 'turn-1', tokenUsage: { last: usage(10, 2), total: usage(10, 2) } })
    fake.notify('item/agentMessage/delta', { threadId: 'thread-1', turnId: 'turn-1', itemId: 'm2', delta: '当前可调用的工具' })
    await vi.waitFor(() => {
      expect(published.mock.calls.some(([, item]) => item.text.includes('当前可调用的工具'))).toBe(true)
    }, { timeout: 1_000, interval: 10 })
    // Shown live, but no step of it in the log while call 1's step is open.
    expect(localAgentEvents(child).some(e => e.type === 'step/start' && (e.data as { step: number }).step === 2)).toBe(false)
    fake.notify('item/completed', { threadId: 'thread-1', turnId: 'turn-1', item: { id: 't1', type: 'commandExecution', command: 'ls', aggregatedOutput: 'a', status: 'completed' } })
    fake.notify('item/completed', { threadId: 'thread-1', turnId: 'turn-1', item: { id: 'm2', type: 'agentMessage', text: '当前可调用的工具：video_read', phase: 'final_answer' } })
    fake.notify('thread/tokenUsage/updated', { threadId: 'thread-1', turnId: 'turn-1', tokenUsage: { last: usage(20, 3), total: usage(30, 5) } })
    fake.notify('turn/completed', { threadId: 'thread-1', turn: { id: 'turn-1', status: 'completed' } })
    expect((await run.result).stopReason).toBe('completed')
    expectValidReleasedLog(child)
    const steps = localAgentEvents(child).filter(e => e.type === 'step/start').map(e => (e.data as { step: number }).step)
    expect(steps).toEqual([1, 2])
    const assistant = localAgentEvents(child).filter(e => e.type === 'assistant/message')
    expect(assistant.map(e => (e.data as { message: { content: { type: string }[] } }).message.content.map(block => block.type)))
      .toEqual([['text', 'tool-call'], ['text']])
    expect(localAgentEvents(child).find(e => e.type === 'tool/call')?.data).toMatchObject({ step: 1 })
    await m.driver.disposeAll()
    liveStreams.dispose()
  })

  it('token granularity: a stream-less round folds every item (no reservation, no snapshots)', async () => {
    const m = mount({ config: { sandbox: 'workspace-write' } })
    const child = createSession(SessionId('child-codex-token-nostream'))
    // Items only, no deltas: reasoning + tool + final answer.
    m.queueChild(new FakeAppServer({ turn: () => ({ items: answerItems('静默答案') }) }))
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    expect((await run.result).stopReason).toBe('completed')
    // No usage boundary ever arrived: the turn's items are one call, written
    // at turn/completed as one step (reasoning, tool card, answer).
    await vi.waitFor(() => { expect(localAgentEvents(child).filter(e => e.type === 'assistant/message')).toHaveLength(1) }, { timeout: 5_000 })
    const toolSteps = localAgentEvents(child).filter(e => e.type === 'tool/call').map(e => (e.data as { step: number }).step)
    expect(toolSteps).toEqual([1])
    const assistant = localAgentEvents(child).filter(e => e.type === 'assistant/message')
    expect((assistant[0]!.data as { message: { content: { type: string }[] } }).message.content.map(block => block.type))
      .toEqual(['reasoning', 'tool-call', 'text'])
    expectValidReleasedLog(child)
    await m.driver.disposeAll()
  })
})

describe('codex live driver lifecycle', () => {
  it('reclaims the idle runtime (stdin EOF, no SIGTERM when it cooperates)', async () => {
    const m = mount({ config: { sandbox: 'workspace-write', liveIdleMs: 30 } })
    const child = createSession(SessionId('child-codex-9'))
    const fake = new FakeAppServer({ turn: () => ({ items: answerItems('done') }) })
    m.queueChild(fake)
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    await run.result
    await vi.waitFor(() => { expect(m.driver.liveCount).toBe(0) })
    expect(fake.stdinEnded).toBe(true)
    expect(fake.terminated).toBe(false)
  })

  it('cancel during the handshake window settles aborted and reclaims without tripping the breaker', async () => {
    const m = mount()
    const child = createSession(SessionId('child-codex-10'))
    const fake = new FakeAppServer({ silent: ['initialize'] })
    m.queueChild(fake)
    const controller = new AbortController()
    const start = Date.now()
    const pending = m.driver.startRound(request({ signal: controller.signal }) as never, roundSpec(m, child))
    setTimeout(() => { controller.abort() }, 20)
    const run = await pending
    expect(Date.now() - start).toBeLessThan(5_000)
    expect((await run.result).stopReason).toBe('aborted')
    expect(localAgentEvents(child)).toHaveLength(0)
    await vi.waitFor(() => { expect(m.driver.liveCount).toBe(0) })
    expect(m.driver.disabled).toBe(false)
  })

  it('disposeAll reclaims every runtime (no zombies on profile restart)', async () => {
    const m = mount()
    const first = createSession(SessionId('child-codex-11a'))
    const second = createSession(SessionId('child-codex-11b'))
    m.queueChild(new FakeAppServer({ turn: () => ({ items: answerItems('a') }) }))
    m.queueChild(new FakeAppServer({ turn: () => ({ items: answerItems('b') }) }))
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

describe('codex provider live dispatch', () => {
  it('routes rounds to the live driver and records the delegation with the wire thread id', async () => {
    const m = mount()
    m.queueChild(new FakeAppServer({ turn: () => ({ items: answerItems('完成') }) }))
    const provider = new CodexCliProvider(m.ctx, 'workspace-write', m.driver)
    const run = await provider.start(request() as never)
    expect((await run.result).stopReason).toBe('completed')
    expect(m.spawns[0]!.spec.argv).toEqual(['codex', 'app-server', '--stdio'])
    expect(m.records).toHaveBeenCalledTimes(1)
    const record = m.records.mock.calls[0]![0] as { childSessionId: string; cliSessionId: string; provider: string }
    expect(record.provider).toBe('codex-local')
    expect(record.cliSessionId).toBe('thread-1')
    await m.driver.disposeAll()
  })

  it('falls back to the exec one-shot when the app-server handshake fails', async () => {
    const m = mount()
    m.queueChild(new FakeAppServer({ silent: ['initialize'] }))
    const driver = new CodexLiveDriver(m.ctx, { sandbox: 'workspace-write' }, { initializeMs: 50, requestMs: 50, convergeMs: 50, channelRetryMs: 60_000 })
    const provider = new CodexCliProvider(m.ctx, 'workspace-write', driver)
    const run = await provider.start(request() as never)
    const result = await run.result
    expect(result.stopReason).toBe('completed')
    expect(result.output).toEqual([{ type: 'text', text: 'exec 答案' }])
    expect(m.spawns).toHaveLength(2)
    expect(m.spawns[1]!.spec.argv).toContain('exec')
    expect(driver.disabled).toBe(true)
    await run.dispose()
  })
})

describe('codex live driver review fixes', () => {
  it('cancel inside the accept window still interrupts — the turn id came from the early turn/started', async () => {
    const m = mount()
    const child = createSession(SessionId('child-codex-fix1'))
    // turn/started lands BEFORE the turn/start response; turn never closes.
    const fake = new FakeAppServer({ startedBeforeAck: true, turn: () => ({ hang: true }) })
    m.queueChild(fake)
    const controller = new AbortController()
    const run = await m.driver.startRound(request({ signal: controller.signal }) as never, roundSpec(m, child))
    controller.abort()
    expect((await run.result).stopReason).toBe('aborted')
    const interrupt = fake.requests.find(r => r.method === 'turn/interrupt')
    expect(interrupt?.params).toMatchObject({ threadId: 'thread-1', turnId: 'turn-1' })
    await m.driver.disposeAll()
  })

  it('an aborted round still mirrors its unwritten call and the observed usage (partial-work contract)', async () => {
    const m = mount()
    const child = createSession(SessionId('child-codex-fix2'))
    // Items stream, usage lands, but turn/completed never comes (cancelled).
    const fake = new FakeAppServer({ turn: () => ({ hang: true }) })
    m.queueChild(fake)
    const controller = new AbortController()
    const run = await m.driver.startRound(request({ signal: controller.signal }) as never, roundSpec(m, child))
    await vi.waitFor(() => { expect(fake.requests.map(r => r.method)).toContain('turn/start') })
    fake.notify('item/completed', { threadId: 'thread-1', turnId: 'turn-1', item: { id: 'i1', type: 'reasoning', summary: ['在想了'], content: [] } })
    fake.notify('item/completed', { threadId: 'thread-1', turnId: 'turn-1', item: { id: 'i2', type: 'agentMessage', text: '半截回复', phase: 'final_answer' } })
    fake.notify('thread/tokenUsage/updated', {
      threadId: 'thread-1', turnId: 'turn-1',
      tokenUsage: { last: { inputTokens: 8, cachedInputTokens: 2, outputTokens: 3, reasoningOutputTokens: 0, totalTokens: 0 }, total: {} },
    })
    // The next call's tool completes, but its boundary never comes.
    fake.notify('item/completed', { threadId: 'thread-1', turnId: 'turn-1', item: { id: 't3', type: 'commandExecution', command: 'ls', aggregatedOutput: 'a', status: 'completed' } })
    await new Promise(resolve => setTimeout(resolve, 20))
    controller.abort()
    expect((await run.result).stopReason).toBe('aborted')
    // The ended call landed with its observed usage; the unwritten call
    // survived settlement as its own step (no usage was ever named for it).
    const assistant = localAgentEvents(child).filter(e => e.type === 'assistant/message')
    expect(assistant).toHaveLength(2)
    expect(assistant[0]?.data).toMatchObject({
      step: 1,
      message: { content: [{ type: 'reasoning', text: '在想了' }, { type: 'text', text: '半截回复' }] },
      usage: { inputTokens: 6, outputTokens: 3, cacheReadTokens: 2 },
    })
    expect(assistant[1]?.data).toMatchObject({ step: 2, message: { content: [{ type: 'tool-call', id: 't3' }] } })
    expect((assistant[1]?.data as { usage?: unknown }).usage).toBeUndefined()
    // The partial work sits inside the closed turn — a valid log on cold read.
    expectValidReleasedLog(child)
    await m.driver.disposeAll()
  })

  it('respawns onto a rotated endpoint credential and resumes the same thread', async () => {
    let endpoint = { baseUrl: 'https://relay-old.example/v1', apiKey: 'sk-old' }
    const m = mount({ config: { sandbox: 'workspace-write', endpoint: async () => endpoint } })
    const child = createSession(SessionId('child-codex-credential-rotation'))
    const firstFake = new FakeAppServer({ turn: () => ({ items: answerItems('第一条') }) })
    m.queueChild(firstFake)
    const first = await m.driver.startRound(request() as never, roundSpec(m, child))
    expect((await first.result).stopReason).toBe('completed')

    endpoint = { baseUrl: 'https://relay-new.example/v1', apiKey: 'sk-new' }
    m.queueChild(new FakeAppServer({ turn: () => ({ items: answerItems('第二条') }) }))
    const second = await m.driver.startRound(
      request({ prompt: '继续' }) as never,
      roundSpec(m, child, { resume: { cliSessionId: 'thread-1', turn: 2 } }),
    )
    expect((await second.result).stopReason).toBe('completed')
    expect(m.spawns).toHaveLength(2)
    expect(m.spawns[0]!.spec.env).toMatchObject({ OPENAI_API_KEY: 'sk-old' })
    expect(m.spawns[1]!.spec.env).toMatchObject({ OPENAI_API_KEY: 'sk-new' })
    expect(m.spawns[1]!.spec.argv).toContain('model_providers.dsh-endpoint={name="dsh-endpoint",base_url="https://relay-new.example/v1",env_key="OPENAI_API_KEY",wire_api="responses"}')
    expect(m.spawns[1]!.fake!.requests.map(r => r.method)).toEqual(['initialize', 'thread/resume', 'turn/start'])
    expect(firstFake.stdinEnded).toBe(true)
    await m.driver.disposeAll()
  })

  it('reports auth-shaped turn failures to the registry mark with their scope and diagnostic', async () => {
    const m = mount()
    const child = createSession(SessionId('child-codex-fix3'))
    const authMarks: string[][] = []
    const registry = m.ctx.localAgent as unknown as { reportAuthFailure?: (h: string, d: string, scope?: string) => void }
    registry.reportAuthFailure = (h, d, scope) => { authMarks.push([h, d, scope ?? '']) }
    m.queueChild(new FakeAppServer({
      turn: () => ({ status: 'failed', errorMessage: '401 Unauthorized: invalid access token', items: [] }),
    }))
    const run = await m.driver.startRound(request() as never, { ...roundSpec(m, child), scope: 'eval-a' })
    const settled = await run.result
    expect(settled.stopReason).toBe('error')
    expect(settled.diagnostic).toContain('401 Unauthorized')
    expect(localAgentEvents(child).find(e => e.type === 'turn/end')?.data).toMatchObject({
      reason: { kind: 'error', error: { message: expect.stringContaining('401 Unauthorized') } },
    })
    expect(authMarks).toHaveLength(1)
    expect(authMarks[0]).toEqual(['codex', expect.stringContaining('401 Unauthorized'), 'eval-a'])
    await m.driver.disposeAll()
  })

  it('serializes a resume round behind the in-flight fresh round (single spawn)', async () => {
    const m = mount()
    const child = createSession(SessionId('child-codex-fix4'))
    const fake = new FakeAppServer({ turn: () => ({ hang: true }) })
    m.queueChild(fake)
    const first = await m.driver.startRound(request() as never, roundSpec(m, child))
    const secondPending = m.driver.startRound(request({ prompt: '换个说法' }) as never, roundSpec(m, child, { resume: { cliSessionId: 'thread-1', turn: 2 } }))
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(m.spawns).toHaveLength(1)
    expect(fake.requests.filter(r => r.method === 'turn/start')).toHaveLength(1)
    // Round 1 closes (error — no output); round 2 then proceeds.
    fake.runTurn('thread-1', 'turn-1', { items: [], status: 'failed', errorMessage: 'boom' })
    await first.result
    const second = await secondPending
    expect(fake.requests.filter(r => r.method === 'turn/start')).toHaveLength(2)
    await m.driver.disposeAll()
    void second
  })
})

describe('codex live driver drain (settings handoff)', () => {
  it('refuses new rounds immediately once draining (no queueing behind in-flight work)', async () => {
    const m = mount()
    const child = createSession(SessionId('child-codex-drain1'))
    m.queueChild(new FakeAppServer({ turn: () => ({ items: answerItems('done') }) }))
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    await run.result
    expect(m.driver.hasRuntime('child-codex-drain1')).toBe(true)
    const drained = m.driver.drain()
    await expect(m.driver.startRound(request() as never, roundSpec(m, child))).rejects.toThrow('draining')
    await drained
    expect(m.driver.liveCount).toBe(0)
    expect(m.driver.hasRuntime('child-codex-drain1')).toBe(false)
  })

  it('lets the in-flight round finish undisturbed, then reclaims the runtime', async () => {
    const m = mount()
    const child = createSession(SessionId('child-codex-drain2'))
    const fake = new FakeAppServer({ turn: () => ({ hang: true }) })
    m.queueChild(fake)
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    let drainedFlag = false
    const drained = m.driver.drain().then(() => { drainedFlag = true })
    // The hung round is still in flight: drain waits, the process lives.
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(drainedFlag).toBe(false)
    expect(fake.stdinEnded).toBe(false)
    fake.runTurn('thread-1', 'turn-1', { items: answerItems('done') })
    // The in-flight turn settles normally.
    expect((await run.result).stopReason).toBe('completed')
    await drained
    expect(m.driver.liveCount).toBe(0)
    expect(fake.stdinEnded).toBe(true)
  })

  it('a round queued before the drain dequeues into the refusal (provider falls back to exec)', async () => {
    const m = mount()
    const child = createSession(SessionId('child-codex-drain3'))
    const fake = new FakeAppServer({ turn: () => ({ hang: true }) })
    m.queueChild(fake)
    const first = await m.driver.startRound(request() as never, roundSpec(m, child))
    // Chain round 2 BEFORE draining, then drain while round 1 hangs.
    const second = m.driver.startRound(request({ prompt: '第二轮' }) as never, roundSpec(m, child, { resume: { cliSessionId: 'thread-1', turn: 2 } }))
    const drained = m.driver.drain()
    fake.runTurn('thread-1', 'turn-1', { items: answerItems('done') })
    await first.result.catch(() => {})
    await expect(second).rejects.toThrow('draining')
    await drained
    // Round 2 never reached the wire.
    expect(fake.requests.filter(r => r.method === 'turn/start')).toHaveLength(1)
    expect(m.driver.liveCount).toBe(0)
  })

  it('a resume round rides the same generation and folds incrementally', async () => {
    const m = mount()
    const child = createSession(SessionId('child-codex-drain4'))
    child.append('turn/start', { turn: 1 })
    const deltas: [string, string][] = [['item-x', 'hel'], ['item-x', 'lo']]
    m.queueChild(new FakeAppServer({ turn: () => ({ deltas, items: answerItems('hello') }) }))
    const first = await m.driver.startRound(request() as never, roundSpec(m, child))
    await first.result
    // Event granularity folds the completed items into messages.
    expect(localAgentEvents(child).filter(e => e.type === 'assistant/message').length).toBeGreaterThan(0)
    const second = await m.driver.startRound(request({ prompt: '继续' }) as never, roundSpec(m, child, { resume: { cliSessionId: 'thread-1', turn: 2 } }))
    await second.result
    // The resumed round streams the in-flight item too and writes its call —
    // every completed item plus the stream — inside turn 2.
    await vi.waitFor(() => {
      expect(localAgentEvents(child).filter(e => e.type === 'assistant/message' && (e.data as { turn?: number }).turn === 2).length).toBeGreaterThanOrEqual(1)
    }, { timeout: 5_000 })
    const round2 = localAgentEvents(child).filter(e => e.type === 'assistant/message' && (e.data as { turn?: number }).turn === 2)
    expect(round2.some(e => JSON.stringify((e.data as { message: { content: unknown } }).message.content).includes('想一下'))).toBe(true)
    expect(round2.some(e => JSON.stringify((e.data as { message: { content: unknown } }).message.content).includes('hello'))).toBe(true)
    // Same runtime, same process: granularity rides the existing generation.
    expect(m.spawns).toHaveLength(1)
    await m.driver.disposeAll()
  })
})

describe('codex provider live resolver', () => {
  it('a resolver returning undefined routes the round to exec (retiring-generation gate)', async () => {
    const m = mount()
    // No app-server child queued: the exec fallback spawn answers.
    const provider = new CodexCliProvider(m.ctx, 'workspace-write', () => undefined)
    const run = await provider.start(request() as never)
    const result = await run.result
    expect(result.stopReason).toBe('completed')
    expect(result.output).toEqual([{ type: 'text', text: 'exec 答案' }])
    expect(m.spawns[0]!.spec.argv).toContain('exec')
    await run.dispose()
  })

  it('a resolver returning the driver per member routes to live (backward compatible)', async () => {
    const m = mount()
    m.queueChild(new FakeAppServer({ turn: () => ({ items: answerItems('完成') }) }))
    const provider = new CodexCliProvider(m.ctx, 'workspace-write', () => m.driver)
    const run = await provider.start(request() as never)
    expect((await run.result).stopReason).toBe('completed')
    expect(m.spawns[0]!.spec.argv).toEqual(['codex', 'app-server', '--stdio'])
    await m.driver.disposeAll()
  })
})

describe('codex live driver model key', () => {
  it('retires a process when effort defaults change or an explicit selection is cleared', async () => {
    const m = mount()
    const child = createSession(SessionId('changed-effort-default'))
    for (let i = 0; i < 3; i++) m.queueChild(new FakeAppServer({ turn: () => ({ items: answerItems('ok') }) }))
    for (const configuration of [{ model: 'same', effort: 'high' }, { model: 'same', effort: 'low' }, {}]) {
      const run = await m.driver.startRound(request() as never, { ...roundSpec(m, child), configuration })
      await run.result
    }
    expect(m.spawns).toHaveLength(3)
    expect(m.spawns[2]!.spec.argv).toEqual(['codex', 'app-server', '--stdio'])
    await m.driver.disposeAll()
  })

  it('sends the admitted model and effort to native turn/start even when resuming a thread', async () => {
    const m = mount({ config: { sandbox: 'workspace-write', model: () => 'different-setting' } })
    const child = createSession(SessionId('child-admitted-config'))
    m.queueChild(new FakeAppServer({ turn: () => ({ items: [{ type: 'agentMessage', text: 'ok', phase: 'final_answer' }] }) }))
    const run = await m.driver.startRound(request() as never, {
      ...roundSpec(m, child, { resume: { cliSessionId: 'persisted-thread', turn: 2 } }),
      configuration: { model: 'admitted-model', effort: 'high' },
    })
    await run.result
    expect(m.spawns[0]!.spec.argv).toEqual(['codex', 'app-server', '-c', 'model="admitted-model"', '-c', 'model_reasoning_effort="high"', '--stdio'])
    expect(m.spawns[0]!.fake!.requests.find(r => r.method === 'turn/start')?.params).toMatchObject({ model: 'admitted-model', effort: 'high' })
    expect(m.spawns[0]!.fake!.requests.find(r => r.method === 'thread/resume')?.params).toMatchObject({ threadId: 'persisted-thread' })
    await m.driver.disposeAll()
  })

  it('unset: the app-server argv is exactly the pre-key shape', async () => {
    const m = mount()
    const child = createSession(SessionId('child-model-off'))
    m.queueChild(new FakeAppServer({ turn: () => ({ items: [{ type: 'agentMessage', text: '好', phase: 'final_answer' }] }) }))
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    await run.result
    expect(m.spawns[0]!.spec.argv).toEqual(['codex', 'app-server', '--stdio'])
    await run.dispose()
  })

  it('set: the resident app-server starts with -c model=… (it has no -m)', async () => {
    const m = mount({ config: { sandbox: 'workspace-write', model: () => 'gpt-5.2' } })
    const child = createSession(SessionId('child-model-on'))
    m.queueChild(new FakeAppServer({ turn: () => ({ items: [{ type: 'agentMessage', text: '好', phase: 'final_answer' }] }) }))
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    await run.result
    expect(m.spawns[0]!.spec.argv).toEqual(['codex', 'app-server', '-c', 'model="gpt-5.2"', '--stdio'])
    await run.dispose()
  })
})

describe('codex live driver member-aware model', () => {
  it('a round start model binds the spawn argv, outranking the spawn resolver', async () => {
    const m = mount({ config: { sandbox: 'workspace-write', model: () => 'gpt-5.2' } })
    const child = createSession(SessionId('child-start-model'))
    m.queueChild(new FakeAppServer({ turn: () => ({ items: [{ type: 'agentMessage', text: '好', phase: 'final_answer' }] }) }))
    const run = await m.driver.startRound(request() as never, {
      ...roundSpec(m, child),
      startModel: 'delegation-model',
    })
    await run.result
    expect(m.spawns[0]!.spec.argv).toEqual(['codex', 'app-server', '-c', 'model="delegation-model"', '--stdio'])
    expect(m.driver.boundModelOf(String(child.id))).toBe('delegation-model')
    await run.dispose()
  })

  it('a round naming the bound model keeps the resident runtime (no respawn)', async () => {
    const m = mount()
    const child = createSession(SessionId('child-same-model'))
    for (const answer of ['一', '二']) {
      m.queueChild(new FakeAppServer({ turn: () => ({ items: [{ type: 'agentMessage', text: answer, phase: 'final_answer' }] }) }))
    }
    const first = await m.driver.startRound(request() as never, { ...roundSpec(m, child), startModel: 'model-a' })
    await first.result
    await first.dispose()
    const second = await m.driver.startRound(request() as never, { ...roundSpec(m, child), startModel: 'model-a' })
    await second.result
    await second.dispose()
    // One spawn served both rounds.
    expect(m.spawns).toHaveLength(1)
  })

  it('a round naming a DIFFERENT model retires the resident runtime and respawns onto it', async () => {
    const m = mount()
    const child = createSession(SessionId('child-switch-model'))
    for (const answer of ['一', '二']) {
      m.queueChild(new FakeAppServer({ turn: () => ({ items: [{ type: 'agentMessage', text: answer, phase: 'final_answer' }] }) }))
    }
    const first = await m.driver.startRound(request() as never, { ...roundSpec(m, child), startModel: 'model-a' })
    await first.result
    await first.dispose()
    const oldRuntime = m.spawns[0]!.fake!
    const second = await m.driver.startRound(request() as never, { ...roundSpec(m, child), startModel: 'model-b' })
    await second.result
    await second.dispose()
    // The old process is gone (EOF or terminate) and the respawn bound model-b.
    expect(oldRuntime.stdinEnded || oldRuntime.terminated).toBe(true)
    expect(m.spawns).toHaveLength(2)
    expect(m.spawns[1]!.spec.argv).toEqual(['codex', 'app-server', '-c', 'model="model-b"', '--stdio'])
    expect(m.driver.boundModelOf(String(child.id))).toBe('model-b')
  })

  it('retireRuntime reclaims the member runtime so the next round respawns', async () => {
    const m = mount()
    const child = createSession(SessionId('child-retire'))
    for (const answer of ['一', '二']) {
      m.queueChild(new FakeAppServer({ turn: () => ({ items: [{ type: 'agentMessage', text: answer, phase: 'final_answer' }] }) }))
    }
    const first = await m.driver.startRound(request() as never, { ...roundSpec(m, child), startModel: 'model-a' })
    await first.result
    await first.dispose()
    expect(m.driver.boundModelOf(String(child.id))).toBe('model-a')
    await m.driver.retireRuntime(String(child.id))
    expect(m.driver.boundModelOf(String(child.id))).toBeNull()
    const second = await m.driver.startRound(request() as never, { ...roundSpec(m, child), startModel: 'model-b' })
    await second.result
    await second.dispose()
    expect(m.spawns).toHaveLength(2)
    expect(m.spawns[1]!.spec.argv).toEqual(['codex', 'app-server', '-c', 'model="model-b"', '--stdio'])
  })

  it('respawns a member process whose mode tools went missing before its next round', async () => {
    const m = mount()
    const stale = vi.fn(async (_token: string): Promise<string | undefined> => undefined)
    Object.assign(m.ctx.localAgent, {
      registerMemberRun: () => 'token-1',
      unregisterMemberRun: () => {},
      memberBridgeSocketPath: () => '/home/user/member.sock',
      memberBridgeCommand: () => ({ command: 'node', args: ['member-bridge.js'] }),
      memberToolsStale: stale,
    })
    const child = createSession(SessionId('child-tools'))
    for (const answer of ['一', '二', '三']) {
      m.queueChild(new FakeAppServer({ turn: () => ({ items: [{ type: 'agentMessage', text: answer, phase: 'final_answer' }] }) }))
    }
    for (const round of [1, 2]) {
      const run = await m.driver.startRound(request() as never, roundSpec(m, child))
      await run.result
      await run.dispose()
      if (round === 2) expect(m.spawns).toHaveLength(1)
    }
    expect(stale).toHaveBeenCalledWith('token-1')
    stale.mockResolvedValue('it listed no mode tools, but mode dsh-gamedev has 4 now')
    const third = await m.driver.startRound(request() as never, roundSpec(m, child))
    expect((await third.result).stopReason).toBe('completed')
    await third.dispose()
    expect(m.spawns).toHaveLength(2)
  })

  it('reloads an idle member on request: a fresh app-server resumes the thread, no turn', async () => {
    const m = mount()
    const child = createSession(SessionId('child-reload'))
    const first = new FakeAppServer({ turn: () => ({ items: [{ type: 'agentMessage', text: '一', phase: 'final_answer' }] }) })
    m.queueChild(first)
    const run = await m.driver.startRound(request() as never, roundSpec(m, child))
    await run.result
    await run.dispose()
    expect(m.driver.hasRuntime(String(child.id))).toBe(true)
    // The round's queue entry settles right after its result.
    await new Promise(resolve => setTimeout(resolve, 0))
    const second = new FakeAppServer()
    m.queueChild(second)
    const onStart = vi.fn()
    const reload = m.driver.reloadMember(String(child.id), { onStart })
    expect(reload?.when).toBe('now')
    await expect(reload!.done).resolves.toBe('respawned')
    expect(onStart).toHaveBeenCalledOnce()
    expect(m.spawns).toHaveLength(2)
    expect(second.requests.map(r => r.method)).toContain('thread/resume')
    expect(second.requests.some(r => r.method === 'turn/start')).toBe(false)
    expect(m.driver.reloadMember('child-none', { onStart: () => {} })).toBeUndefined()
    await m.driver.disposeAll()
  })
  it('立即载入: a member with no process gets an app-server that resumes its recorded thread, no turn', async () => {
    const m = mount()
    const child = createSession(SessionId('child-start'))
    expect(m.driver.canStartMember('child-start')).toBe(true)
    const server = new FakeAppServer()
    m.queueChild(server)
    await expect(m.driver.startMember(roundSpec(m, child, { resume: { cliSessionId: 'thread-9', turn: 3 } }))).resolves.toBe('respawned')
    expect(m.spawns).toHaveLength(1)
    const resume = server.requests.find(r => r.method === 'thread/resume')
    expect(resume?.params).toMatchObject({ threadId: 'thread-9' })
    expect(server.requests.some(r => r.method === 'turn/start')).toBe(false)
    expect(m.driver.canStartMember('child-start')).toBe(false)
    await expect(m.driver.startMember(roundSpec(m, child, { resume: { cliSessionId: 'thread-9', turn: 3 } }))).resolves.toBe('no-process')
    expect(m.spawns).toHaveLength(1)
    await m.driver.disposeAll()
  })
})


it('prepares native protocol without a prompt, then reuses it for the first real turn', async () => {
  const m = mount()
  const child = createSession(SessionId('prepared-member'))
  const fake = new FakeAppServer()
  m.queueChild(fake)
  const spec = roundSpec(m, child)
  await m.driver.prepare(spec, new AbortController().signal)
  expect(fake.requests.some(request => request.method === 'turn/start')).toBe(false)
  expect(localAgentEvents(child).some(event => event.type === 'turn/start' || event.type === 'user/message')).toBe(false)
  const run = await m.driver.startRound(request() as never, spec)
  await run.result
  expect(fake.requests.filter(request => request.method === 'turn/start')).toHaveLength(1)
  expect(m.spawns).toHaveLength(1)
  await m.driver.disposeAll()
})

describe('codex mirror snapshot (live)', () => {
  const usage = (input: number, cached: number, output: number) => ({ inputTokens: input, cachedInputTokens: cached, outputTokens: output, reasoningOutputTokens: 0, totalTokens: input + output })

  it('a completed round with streamed items, tools and per-call usage → the exact child-session event sequence', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: SNAPSHOT_NOW })
    const liveStreams = new LocalAgentStreams()
    const m = mount({ config: { sandbox: 'workspace-write', snapshotMinIntervalMs: 0 } })
    try {
      Object.assign(m.ctx.localAgent, { liveStreams })
      const child = createSession(SessionId('child-codex-live-snapshot'))
      const execution = snapshotExecution(child, CODEX_UNRECORDED)
      const fake = new FakeAppServer({ turn: () => ({ hang: true }) })
      m.queueChild(fake)
      const run = await m.driver.startRound(request() as never, { ...roundSpec(m, child), configuration: { model: 'gpt-5.4', effort: 'high' } })
      const turn = { threadId: 'thread-1', turnId: 'turn-1' }
      // Each tick lands after the driver drained the notifications before it.
      const tick = async (ms: number): Promise<void> => {
        await new Promise(resolve => setImmediate(resolve))
        vi.setSystemTime(SNAPSHOT_NOW + ms)
      }
      await tick(10)
      fake.notify('item/reasoning/textDelta', { ...turn, itemId: 'r1', delta: '先列' })
      fake.notify('item/reasoning/textDelta', { ...turn, itemId: 'r1', delta: '目录' })
      await tick(100)
      fake.notify('item/completed', { ...turn, item: { id: 'r1', type: 'reasoning', summary: ['先列目录'] } })
      await tick(150)
      fake.notify('item/started', { ...turn, item: { id: 'c1', type: 'commandExecution', command: 'ls', status: 'inProgress' } })
      await tick(400)
      fake.notify('item/completed', { ...turn, item: { id: 'c1', type: 'commandExecution', command: 'ls', aggregatedOutput: 'a.txt', exitCode: 0, status: 'completed' } })
      fake.notify('item/completed', { ...turn, item: { id: 'c2', type: 'commandExecution', command: 'false', aggregatedOutput: 'boom', exitCode: 1, status: 'failed' } })
      fake.notify('thread/tokenUsage/updated', { ...turn, tokenUsage: { last: usage(10, 6, 3), total: usage(10, 6, 3) } })
      await tick(500)
      fake.notify('item/agentMessage/delta', { ...turn, itemId: 'a1', delta: '完成' })
      fake.notify('item/agentMessage/delta', { ...turn, itemId: 'a1', delta: '了。' })
      await tick(600)
      fake.notify('item/completed', { ...turn, item: { id: 'a1', type: 'agentMessage', text: '完成了。', phase: 'final_answer' } })
      fake.notify('thread/tokenUsage/updated', { ...turn, tokenUsage: { last: usage(20, 10, 4), total: usage(30, 16, 7), modelContextWindow: 258_000 } })
      await tick(700)
      fake.notify('turn/completed', { threadId: 'thread-1', turn: { id: 'turn-1', status: 'completed' } })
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
    const m = mount({ config: { sandbox: 'workspace-write', snapshotMinIntervalMs: 0 } })
    try {
      const child = createSession(SessionId('child-codex-live-abort-snapshot'))
      const execution = snapshotExecution(child, CODEX_UNRECORDED)
      const fake = new FakeAppServer({ turn: () => ({ hang: true }) })
      m.queueChild(fake)
      const controller = new AbortController()
      const run = await m.driver.startRound(request({ signal: controller.signal }) as never, roundSpec(m, child))
      const turn = { threadId: 'thread-1', turnId: 'turn-1' }
      fake.notify('item/completed', { ...turn, item: { id: 'c1', type: 'commandExecution', command: 'ls', aggregatedOutput: 'a.txt', exitCode: 0, status: 'completed' } })
      fake.notify('item/agentMessage/delta', { ...turn, itemId: 'a1', delta: '写到一半' })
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
