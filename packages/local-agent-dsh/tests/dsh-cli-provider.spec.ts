/**
 * The dsh CLI provider: fresh `--session-id` spawns, credential/DSH_HOME env
 * injection through the explicit env layer, resume `--resume` spawns, silent
 * failure and abort settlement.
 */

import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { Context } from '@deepseek-ai/cordis'
import { createAssistantMessage } from '@deepseek-ai/dsh-llm'
import { Session, SESSION_FORMAT_VERSION, SessionId } from '@deepseek-ai/dsh-session'
import type { SubprocessHandle } from '@deepseek-ai/dsh-subprocess'
import { localAgentEvents, type LocalAgentDelegationIntent } from '@khorsheed/dsh-local-agent'
import { describe, expect, it, vi } from 'vitest'
import { DshCliProvider, dshLaunchArgv, startDshCliRun } from '../src/dsh-cli-provider.ts'
import { DSH_INTERRUPTED_TOOL_RESULT } from '../src/session-mirror.ts'
import { expectValidReleasedLog } from './expect-valid-log.ts'
import { createSession, provideSessionStoreFixture } from '../../../build/session-test.ts'


/** A stub child that prints the final answer, then exits 0. */
function stubChild(): { handle: SubprocessHandle; done: Promise<unknown> } {
  const stdout = new Readable({ read() {} })
  stdout.push('final answer\n')
  stdout.push(null)
  const stderr = new Readable({ read() {} })
  stderr.push(null)
  const done = new Promise<{ exitCode: number; signal: null }>((resolve) => {
    setImmediate(() => { resolve({ exitCode: 0, signal: null }) })
  })
  const handle: SubprocessHandle = {
    pid: 4242,
    stdin: undefined,
    stdout,
    stderr,
    collected: {
      stdout: { readFrom: () => ({ text: '', nextOffset: 0, lossy: false }) },
      stderr: { readFrom: () => ({ text: '', nextOffset: 0, lossy: false }) },
    },
    done,
    terminate: () => undefined,
    waitForExit: async () => true,
  }
  return { handle, done }
}

interface Capture {
  argv?: readonly string[]
  env?: Readonly<Record<string, string>>
  cwd?: string
}

/** Mount a fake ctx carrying the services the provider reads. */
function mount(options: {
  key?: string
  spawn?: (spec: { argv: readonly string[]; env: Readonly<Record<string, string>>; cwd: string }) => SubprocessHandle
  intent?: LocalAgentDelegationIntent
  liveChild?: Session
  lockAcquired?: boolean
}): {
  ctx: Context
  homeDir: string
  capture: Capture
  records: ReturnType<typeof vi.fn>
  locks: { acquired: string[]; released: string[] }
  reports: { id: string; progress: { kind: string; text?: string; mirroredLines?: number } }[]
} {
  const homeDir = mkdtempSync(join(tmpdir(), 'dsh-provider-'))
  const capture: Capture = {}
  const records = vi.fn()
  const locks = { acquired: [] as string[], released: [] as string[] }
  const reports: { id: string; progress: { kind: string; text?: string; mirroredLines?: number } }[] = []
  const ctx = new Context()
  ctx.provide('localAgent', {
    homeDir: () => homeDir,
    takeDelegationIntent: () => options.intent,
    recordDelegation: records,
    getDelegation: () => undefined,
    recordRoundSettled: () => {},
    get: () => undefined,
    acquireResumeLock: (id: string) => {
      locks.acquired.push(id)
      return options.lockAcquired ?? true
    },
    releaseResumeLock: (id: string) => { locks.released.push(id) },
    reportRunProgress: (id: string, progress: { kind: string; text?: string; mirroredLines?: number }) => {
      reports.push({ id, progress })
    },
  })
  ctx.provide('subprocess', {
    spawn: (spec: { argv: readonly string[]; env: Readonly<Record<string, string>>; cwd: string }) => {
      capture.argv = spec.argv
      capture.env = spec.env
      capture.cwd = spec.cwd
      return (options.spawn ?? (() => stubChild().handle))(spec)
    },
  })
  ctx.provide('credentials', {
    resolve: async () => (options.key === undefined ? undefined : { value: options.key, source: 'env' }),
  })
  ctx.provide('sessions', provideSessionStoreFixture(ctx, () => options.liveChild))
  ctx.provide('logger', { warn: () => {}, info: () => {} })
  return { ctx, homeDir, capture, records, locks, reports }
}

/** The resolved request shape the provider consumes. */
function request(over: Partial<{ prompt: string; cwd: string; signal: AbortSignal }> = {}): unknown {
  return {
    prompt: [{ type: 'text', text: over.prompt ?? '建个文件' }],
    parent: {
      session: {
        id: 'parent-1',
        header: over.cwd === undefined ? { cwd: '/tmp' } : (over.cwd === null ? {} : { cwd: over.cwd }),
      },
    },
    signal: over.signal ?? new AbortController().signal,
  }
}

describe('dsh launch argv', () => {
  it('ignores an empty cliLaunch override (schemastery resolves an absent array to [])', () => {
    // Without the length guard, an absent cliLaunch field would resolve to []
    // and drop the node/tsx/bin prefix, spawning a bare `--profile`.
    expect(dshLaunchArgv({ cliLaunch: [] })).toEqual([
      process.execPath,
      ...process.execArgv,
      process.argv[1] ?? 'dsh',
    ])
    expect(dshLaunchArgv({})).toEqual([
      process.execPath,
      ...process.execArgv,
      process.argv[1] ?? 'dsh',
    ])
    expect(dshLaunchArgv({ cliLaunch: ['dsh'] })).toEqual(['dsh'])
  })

  it('uses the official Desktop CLI instead of the Electron host entry', () => {
    const resources = mkdtempSync(join(tmpdir(), 'dsh-desktop-resources-'))
    mkdirSync(join(resources, 'runtime', 'cli', 'bin'), { recursive: true })
    writeFileSync(join(resources, 'runtime', 'cli', 'bin', 'dsh'), '')
    writeFileSync(join(resources, 'runtime', 'cli', 'bin', 'dsh.cmd'), '')
    expect(dshLaunchArgv({}, resources, 'darwin')).toEqual([join(resources, 'runtime', 'cli', 'bin', 'dsh')])
    expect(dshLaunchArgv({}, resources, 'win32')).toEqual([join(resources, 'runtime', 'cli', 'bin', 'dsh.cmd')])
    expect(dshLaunchArgv({}, resources, 'linux')).toEqual([process.execPath, ...process.execArgv, process.argv[1] ?? 'dsh'])
    expect(dshLaunchArgv({ cliLaunch: ['dsh-from-profile'] }, resources, 'darwin')).toEqual(['dsh-from-profile'])
    expect(dshLaunchArgv({}, join(resources, 'missing'), 'darwin')).toEqual([process.execPath, ...process.execArgv, process.argv[1] ?? 'dsh'])
  })
})

describe('dsh-cli-provider fresh run', () => {
  it('spawns the sub-dsh with the caller session id, scoped DSH_HOME and injected key, and records the identity mapping', async () => {
    const { ctx, capture, records, homeDir } = mount({ key: 'sk-test' })
    const provider = new DshCliProvider(ctx, {})
    const run = await provider.start(request() as never)
    const result = await run.result
    expect(result.stopReason).toBe('completed')
    expect(result.output).toEqual([{ type: 'text', text: 'final answer' }])
    // The sub-dsh session id IS the child session id, passed as --session-id.
    expect(capture.argv).toBeDefined()
    const argv = capture.argv as readonly string[]
    const sessionIndex = argv.indexOf('--session-id')
    expect(sessionIndex).toBeGreaterThan(-1)
    const sessionId = argv[sessionIndex + 1]!
    expect(sessionId).toMatch(/^[0-9a-f-]{36}$/)
    // Both the credential-shaped key and the DSH_* fact ride the explicit env
    // layer (the scrub would otherwise drop them).
    expect(capture.env).toMatchObject({ DSH_HOME: homeDir, DEEPSEEK_API_KEY: 'sk-test', DSH_LOCAL_AGENT_MODEL_CONFIG: JSON.stringify({ deepseek: { apiKeyEnv: 'DEEPSEEK_API_KEY' } }) })
    expect(capture.cwd).toBe('/tmp')
    expect(argv).toContain('--profile')
    expect(argv).toContain('headless-local-agent-dsh')
    expect(argv[argv.length - 1]).toBe('建个文件')
    // The delegation record maps the child session to the SAME sub-dsh id,
    // anchoring the round's resolved cwd for the resume-consistency check.
    expect(records).toHaveBeenCalledWith({
      childSessionId: sessionId,
      provider: 'dsh-cli',
      parentSessionId: 'parent-1',
      cliSessionId: sessionId,
      cwd: '/tmp',
    })
    await run.dispose()
  })

  it('appends the parent-side subagent/catalog row once, where the child descriptor lands', async () => {
    const { ctx, records } = mount({ key: 'sk-test' })
    const provider = new DshCliProvider(ctx, {})
    // A real parent Session: the provider appends the parent-side
    // subagent/catalog discovery row to it — the 0.2.1 manager writes it only
    // for parent-delivered children, and the family runs caller delivery.
    const parent = createSession(SessionId('parent-1'), [], {
      id: SessionId('parent-1'),
      version: SESSION_FORMAT_VERSION,
      createdAt: 1,
      isSeeded: false,
      cwd: '/tmp',
    })
    const run = await provider.start({
      prompt: [{ type: 'text', text: '建个文件' }],
      parent: { session: parent },
      signal: new AbortController().signal,
    } as never)
    await run.result
    const catalog = parent.snapshotEvents().filter(event => event.type === 'subagent/catalog')
    expect(catalog).toHaveLength(1)
    // The row names the child session the provider just created — the id the
    // delegation record carries (host 0.2.1: the run id is a per-execution
    // identity, never the live child session's) — with the harness label.
    const recorded = records.mock.calls[0]?.[0] as { childSessionId?: string } | undefined
    expect(catalog[0]?.data).toMatchObject({
      version: 0,
      childId: recorded?.childSessionId,
      mode: 'one-shot',
      label: 'dsh',
    })
    await run.dispose()
  })

  it('mirrors the sub-dsh session live during the run and settles without duplicates', async () => {
    const homeDir = mkdtempSync(join(tmpdir(), 'dsh-live-'))
    const child = createSession(SessionId('child-live-dsh'))
    const ctx = new Context()
    const warnings: string[] = []
    ctx.provide('logger', { warn: (message: string) => { warnings.push(message) } })
    ctx.provide('credentials', { resolve: async () => ({ value: 'sk-test', source: 'env' }) })
    const reports: { id: string; progress: { kind: string; text?: string; mirroredLines?: number } }[] = []
    ctx.provide('localAgent', {
      recordRoundSettled: () => {},
      reportRunProgress: (id: string, progress: { kind: string; text?: string; mirroredLines?: number }) => {
        reports.push({ id, progress })
      },
    } as never)

    // A controllable child: stdout stays open, done resolves when the test
    // finishes the process.
    const stdout = new Readable({ read() {} })
    const stderr = new Readable({ read() {} })
    let finish!: (outcome: { exitCode: number; signal: null }) => void
    const done = new Promise<{ exitCode: number; signal: null }>((resolve) => { finish = resolve })
    const handle: SubprocessHandle = {
      pid: 4247,
      stdin: undefined,
      stdout,
      stderr,
      collected: {
        stdout: { readFrom: () => ({ text: '', nextOffset: 0, lossy: false }) },
        stderr: { readFrom: () => ({ text: '', nextOffset: 0, lossy: false }) },
      },
      done,
      terminate: () => undefined,
      waitForExit: async () => true,
    }
    ctx.provide('subprocess', { spawn: () => handle })

    const run = await startDshCliRun(request() as never, {
      cwd: '/tmp',
      homeDir,
      childSession: child,
      sessionId: 'sub-live-1',
      liveMirrorIntervalMs: 20,
      config: {},
      ctx,
    })

    // The sub-dsh flushes its first exchange mid-run.
    const dir = join(homeDir, 'sessions', 'wd_test', 'sub-live-1')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'session.jsonl'), [
      JSON.stringify({ type: 'session', version: 0, id: 'sub-live-1' }),
      JSON.stringify({ type: 'turn/start', seq: 0, time: 1, data: { turn: 1 } }),
      JSON.stringify({ type: 'user/message', seq: 1, time: 2, data: { content: [{ type: 'text', text: '建个文件' }], source: { kind: 'user' }, role: 'user' } }),
      JSON.stringify({ type: 'step/start', seq: 2, time: 3, data: { turn: 1, step: 1 } }),
      JSON.stringify({ type: 'assistant/message', seq: 3, time: 4, data: { turn: 1, step: 1, message: { content: [{ type: 'text', text: '第一条回复' }], source: { kind: 'model', provider: 'deepseek-official', model: 'm' } } } }),
      JSON.stringify({ type: 'step/end', seq: 4, time: 5, data: { turn: 1, step: 1 } }),
    ].join('\n') + '\n')

    // A live poll mirrors it while the process is STILL running.
    await vi.waitFor(() => {
      expect(localAgentEvents(child).filter(event => event.type === 'assistant/message')).toHaveLength(1)
      // Mirroring persists before reporting the progress derived from it.
      expect(reports.some(report => report.progress.kind === 'delta' && report.progress.text === '第一条回复'), warnings.join('\n')).toBe(true)
    })

    // Settle: the already-mirrored prefix skip makes the final pass a no-op.
    stdout.push('final answer\n')
    stdout.push(null)
    finish({ exitCode: 0, signal: null })
    expect((await run.result).stopReason).toBe('completed')
    await vi.waitFor(() => {
      expect(reports.some(report => report.progress.kind === 'mirror')).toBe(true)
    })
    expect(localAgentEvents(child).filter(event => event.type === 'assistant/message')).toHaveLength(1)
    expect(localAgentEvents(child).filter(event => event.type === 'user/message')).toHaveLength(1)
    // The boundary pair crossed exactly once — the prefix skip counted it on
    // both sides, so the settle pass did not re-append it.
    expect(localAgentEvents(child).filter(event => event.type === 'step/start')).toHaveLength(1)
    expect(localAgentEvents(child).filter(event => event.type === 'step/end')).toHaveLength(1)
    // turn/end lands last, after the settle mirror, and the stored log passes
    // the released-log reader's cold read.
    await vi.waitFor(() => {
      expect(localAgentEvents(child).at(-1)?.type).toBe('turn/end')
    })
    expectValidReleasedLog(child)
    await done
  })

  it('closes the copied open tail of an interrupted sub-session before turn/end (the in-the-wild reload failure)', async () => {
    const homeDir = mkdtempSync(join(tmpdir(), 'dsh-interrupted-'))
    const child = createSession(SessionId('child-interrupted-dsh'))
    const ctx = new Context()
    ctx.provide('credentials', { resolve: async () => ({ value: 'sk-test', source: 'env' }) })
    ctx.provide('localAgent', { recordRoundSettled: () => {}, reportRunProgress: () => {} } as never)
    ctx.provide('subprocess', { spawn: () => stubChild().handle })
    // The sub-dsh died mid-step: the step is open, call_1 started and never
    // resolved, call_2 was advertised but never started.
    const dir = join(homeDir, 'sessions', 'wd_test', 'sub-interrupted-1')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'session.jsonl'), [
      JSON.stringify({ type: 'session', version: 0, id: 'sub-interrupted-1' }),
      JSON.stringify({ type: 'turn/start', seq: 0, time: 1, data: { turn: 1 } }),
      JSON.stringify({ type: 'user/message', seq: 1, time: 2, data: { content: [{ type: 'text', text: '干活' }], source: { kind: 'user' }, role: 'user' } }),
      JSON.stringify({ type: 'step/start', seq: 2, time: 3, data: { turn: 1, step: 1 } }),
      JSON.stringify({
        type: 'assistant/message', seq: 3, time: 4,
        data: {
          turn: 1, step: 1,
          message: createAssistantMessage({
            content: [
              { type: 'tool-call', id: 'call_1', name: 'Bash', arguments: '{"command":"ls"}' },
              { type: 'tool-call', id: 'call_2', name: 'Read', arguments: '{"path":"a.ts"}' },
            ],
            source: { provider: 'deepseek-official', model: 'deepseek-v4-flash' },
          }),
        },
      }),
      JSON.stringify({ type: 'tool/call', seq: 4, time: 5, data: { turn: 1, step: 1, callId: 'call_1', name: 'Bash', arguments: '{"command":"ls"}' } }),
    ].join('\n') + '\n')
    const run = await startDshCliRun(request() as never, {
      cwd: '/tmp',
      homeDir,
      childSession: child,
      sessionId: 'sub-interrupted-1',
      config: {},
      ctx,
    })
    expect((await run.result).stopReason).toBe('completed')
    // turn/end lands last: the settle mirror copied the open tail, then the
    // closure resolved every advertised call and ended the step.
    await vi.waitFor(() => {
      expect(localAgentEvents(child).at(-1)?.type).toBe('turn/end')
    })
    const events = localAgentEvents(child)
    const results = events.filter(event => event.type === 'tool/result')
    expect(results).toHaveLength(2)
    expect(JSON.stringify(results[0]?.data)).toContain(DSH_INTERRUPTED_TOOL_RESULT)
    expect(results[1]?.data).toMatchObject({ error: { code: 'TOOL_NOT_STARTED' } })
    expect(events.filter(event => event.type === 'step/end')).toHaveLength(1)
    expect(events.map(event => event.type).at(-1)).toBe('turn/end')
    expect((events.at(-1)?.data as { reason?: { kind?: string } }).reason?.kind).toBe('completed')
    expectValidReleasedLog(child)
  })

  it('rejects a parent session with no working directory', async () => {
    const { ctx } = mount({ key: 'sk-test' })
    const provider = new DshCliProvider(ctx, {})
    await expect(provider.start(request({ cwd: null }) as never)).rejects.toThrow('no working directory')
  })

  it('fails loud before spawning when the credential is unconfigured', async () => {
    const { ctx, capture } = mount({ key: undefined })
    const provider = new DshCliProvider(ctx, {})
    await expect(provider.start(request() as never)).rejects.toThrow('credential DEEPSEEK_API_KEY is unavailable')
    expect(capture.argv).toBeUndefined()
  })

  it('settles error when the sub-dsh exits 0 with no printed answer (silent failure, not success)', async () => {
    const empty = new Readable({ read() {} })
    empty.push(null)
    const done = Promise.resolve({ exitCode: 0, signal: null })
    const handle: SubprocessHandle = {
      pid: 4243,
      stdin: undefined,
      stdout: empty,
      stderr: empty,
      collected: {
        stdout: { readFrom: () => ({ text: '', nextOffset: 0, lossy: false }) },
        stderr: { readFrom: () => ({ text: '', nextOffset: 0, lossy: false }) },
      },
      done,
      terminate: () => undefined,
      waitForExit: async () => true,
    }
    const { ctx } = mount({ key: 'sk-test', spawn: () => handle })
    const provider = new DshCliProvider(ctx, {})
    const run = await provider.start(request() as never)
    const result = await run.result
    expect(result.stopReason).toBe('error')
    await run.dispose()
  })

  it('reads CONTENT_REFUSED from the native turn log and never returns the refused draft', async () => {
    const homeDir = mkdtempSync(join(tmpdir(), 'dsh-refused-'))
    const child = createSession(SessionId('sub-refused-1'))
    const ctx = new Context()
    ctx.provide('credentials', { resolve: async () => ({ value: 'sk-test', source: 'env' }) })
    ctx.provide('localAgent', { recordRoundSettled: () => {}, reportRunProgress: () => {} } as never)
    const stdout = new Readable({ read() {} })
    stdout.push('refused draft\n')
    stdout.push(null)
    const stderr = new Readable({ read() {} })
    stderr.push(null)
    const handle: SubprocessHandle = {
      pid: 4248,
      stdin: undefined,
      stdout,
      stderr,
      collected: {
        stdout: { readFrom: () => ({ text: '', nextOffset: 0, lossy: false }) },
        stderr: { readFrom: () => ({ text: '', nextOffset: 0, lossy: false }) },
      },
      done: Promise.resolve({ exitCode: 1, signal: null }),
      terminate: () => undefined,
      waitForExit: async () => true,
    }
    ctx.provide('subprocess', { spawn: () => handle })
    const dir = join(homeDir, 'sessions', 'wd_test', 'sub-refused-1')
    mkdirSync(dir, { recursive: true })
    const error = { code: 'CONTENT_REFUSED', message: 'DeepSeek refused to answer under its content safety review' }
    writeFileSync(join(dir, 'session.jsonl'), [
      JSON.stringify({ type: 'session', version: 0, id: 'sub-refused-1' }),
      JSON.stringify({ type: 'turn/start', seq: 0, time: 1, data: { turn: 1 } }),
      JSON.stringify({ type: 'step/start', seq: 1, time: 2, data: { turn: 1, step: 1 } }),
      JSON.stringify({ type: 'assistant/message', seq: 2, time: 3, data: { turn: 1, step: 1, message: createAssistantMessage({ content: [{ type: 'text', text: 'refused draft' }], source: { provider: 'deepseek-official', model: 'm' } }) } }),
      JSON.stringify({ type: 'step/end', seq: 3, time: 4, data: { turn: 1, step: 1 } }),
      JSON.stringify({ type: 'turn/end', seq: 4, time: 5, data: { turn: 1, reason: { kind: 'error', error } } }),
    ].join('\n') + '\n')
    const run = await startDshCliRun(request() as never, {
      cwd: '/tmp', homeDir, childSession: child, sessionId: 'sub-refused-1', config: {}, ctx,
    })
    expect(await run.result).toEqual({ output: [], stopReason: 'refusal', diagnostic: error.message })
    await vi.waitFor(() => { expect(localAgentEvents(child).at(-1)?.type).toBe('turn/end') })
    expect(localAgentEvents(child).at(-1)?.data).toMatchObject({ reason: { kind: 'error', error } })
    expect(localAgentEvents(child).some(event => event.type === 'assistant/message')).toBe(true)
    expectValidReleasedLog(child)
  })

  it('settles error when the sub-dsh exits non-zero', async () => {
    const empty = new Readable({ read() {} })
    empty.push(null)
    const done = Promise.resolve({ exitCode: 1, signal: null })
    const handle: SubprocessHandle = {
      pid: 4243,
      stdin: undefined,
      stdout: empty,
      stderr: empty,
      collected: {
        stdout: { readFrom: () => ({ text: '', nextOffset: 0, lossy: false }) },
        stderr: { readFrom: () => ({ text: '', nextOffset: 0, lossy: false }) },
      },
      done,
      terminate: () => undefined,
      waitForExit: async () => true,
    }
    const { ctx } = mount({ key: 'sk-test', spawn: () => handle })
    const provider = new DshCliProvider(ctx, {})
    const run = await provider.start(request() as never)
    const result = await run.result
    expect(result.stopReason).toBe('error')
    await run.dispose()
  })
})

describe('dsh-cli-provider resume run', () => {
  it('spawns --resume with the recorded sub-dsh id, locks the child, and closes the next turn', async () => {
    const liveChild = createSession(SessionId('child-1'))
    // Round 1 as the provider left it: a closed turn (the resume round opens
    // turn 2 over it — an open round-1 tail would fail the cold read first).
    liveChild.append('turn/start', { turn: 1 })
    liveChild.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    const { ctx, capture, locks, homeDir } = mount({
      key: 'sk-test',
      intent: { kind: 'resume', childSessionId: 'child-1', cliSessionId: 'child-1' },
      liveChild,
    })
    const provider = new DshCliProvider(ctx, {})
    const run = await provider.start(request({ prompt: '继续' }) as never)
    const result = await run.result
    expect(result.stopReason).toBe('completed')
    const argv = capture.argv as readonly string[]
    expect(argv).toContain('--resume')
    expect(argv[argv.indexOf('--resume') + 1]).toBe('child-1')
    expect(argv[argv.length - 1]).toBe('继续')
    expect(capture.env).toMatchObject({ DSH_HOME: homeDir, DEEPSEEK_API_KEY: 'sk-test', DSH_LOCAL_AGENT_MODEL_CONFIG: JSON.stringify({ deepseek: { apiKeyEnv: 'DEEPSEEK_API_KEY' } }) })
    expect(locks.acquired).toEqual(['child-1'])
    await run.result
    await vi.waitFor(() => {
      expect(locks.released).toEqual(['child-1'])
    })
    // turn/end lands after the post-exit settle mirror (mirrored content must
    // precede it in the stored log), so wait the mirror queue out.
    await vi.waitFor(() => {
      const turnEnd = liveChild.snapshotEvents().find(event => event.type === 'turn/end' && (event.data as { turn?: number }).turn === 2)
      const endData = turnEnd?.data as { turn?: number; reason?: { kind?: string } } | undefined
      expect(endData?.turn).toBe(2)
      expect(endData?.reason?.kind).toBe('completed')
    })
    // The two-round log (round 1 closed, round 2 settled empty) passes the
    // released-log reader.
    expectValidReleasedLog(liveChild)
    await run.dispose()
  })

  it('rejects a second concurrent resume of the same child', async () => {
    const liveChild = createSession(SessionId('child-2'))
    liveChild.append('turn/start', { turn: 1 })
    const { ctx } = mount({
      key: 'sk-test',
      intent: { kind: 'resume', childSessionId: 'child-2', cliSessionId: 'child-2' },
      liveChild,
      lockAcquired: false,
    })
    const provider = new DshCliProvider(ctx, {})
    await expect(provider.start(request() as never)).rejects.toThrow('有进行中的委派')
  })

  it('rejects a resume whose child session is not live', async () => {
    const { ctx, locks } = mount({
      key: 'sk-test',
      intent: { kind: 'resume', childSessionId: 'child-3', cliSessionId: 'child-3' },
    })
    const provider = new DshCliProvider(ctx, {})
    await expect(provider.start(request() as never)).rejects.toThrow('is not live')
    expect(locks.released).toEqual(['child-3'])
  })
})

describe('dsh-cli-provider abort path', () => {
  /** A fake CLI that never exits on its own; terminate releases its `done`. */
  function hangingChild(): {
    handle: SubprocessHandle
    terminated: () => boolean
    done: Promise<{ exitCode: number; signal: null }>
  } {
    const stdout = new Readable({ read() {} })
    stdout.push('partial answer\n')
    stdout.push(null)
    const stderr = new Readable({ read() {} })
    stderr.push(null)
    let resolveDone: (outcome: { exitCode: number; signal: null }) => void = () => {}
    let terminated = false
    const done = new Promise<{ exitCode: number; signal: null }>((resolve) => {
      resolveDone = resolve
    })
    const handle: SubprocessHandle = {
      pid: 4242,
      stdin: undefined,
      stdout,
      stderr,
      collected: {
        stdout: { readFrom: () => ({ text: '', nextOffset: 0, lossy: false }) },
        stderr: { readFrom: () => ({ text: '', nextOffset: 0, lossy: false }) },
      },
      done,
      terminate: () => {
        terminated = true
        resolveDone({ exitCode: 0, signal: null })
      },
      waitForExit: async () => true,
    }
    return { handle, terminated: () => terminated, done }
  }

  it('settles the result immediately on abort; dispose owns the kill', async () => {
    const hanging = hangingChild()
    const controller = new AbortController()
    const { ctx } = mount({
      key: 'sk-test',
      spawn: () => hanging.handle,
    })
    const provider = new DshCliProvider(ctx, {})
    const run = await provider.start(request({ signal: controller.signal }) as never)
    const settledAt = Date.now()
    controller.abort()
    const result = await run.result
    const settleMs = Date.now() - settledAt
    expect(result.stopReason).toBe('aborted')
    expect(settleMs).toBeLessThan(1_000)
    // The abort must not have killed the child yet — dispose owns the kill.
    expect(hanging.terminated()).toBe(false)
    await run.dispose()
    expect(hanging.terminated()).toBe(true)
    await hanging.done
  })
})

describe('dsh-cli-provider observed model and cwd', () => {
  /** A stub sub-dsh child that prints an answer and exits 0. */
  function exitChild(): SubprocessHandle {
    const stdout = new Readable({ read() {} })
    stdout.push('final answer\n')
    stdout.push(null)
    const stderr = new Readable({ read() {} })
    stderr.push('')
    stderr.push(null)
    return {
      pid: 4251,
      stdin: undefined,
      stdout,
      stderr,
      collected: {
        stdout: { readFrom: () => ({ text: '', nextOffset: 0, lossy: false }) },
        stderr: { readFrom: () => ({ text: '', nextOffset: 0, lossy: false }) },
      },
      done: new Promise((resolve) => { setImmediate(() => { resolve({ exitCode: 0, signal: null }) }) }),
      terminate: () => undefined,
      waitForExit: async () => true,
    }
  }

  /** Write a one-round sub-dsh session; `withModel` toggles the source attribution. */
  function writeSubSession(homeDir: string, id: string, withModel: boolean): void {
    const dir = join(homeDir, 'sessions', 'wd_test', id)
    mkdirSync(dir, { recursive: true })
    const source = withModel ? { kind: 'model', provider: 'deepseek-official', model: 'deepseek-v4-flash' } : undefined
    writeFileSync(join(dir, 'session.jsonl'), [
      JSON.stringify({ type: 'session', version: 0, id }),
      JSON.stringify({ type: 'request/context', seq: 0, time: 1, data: { provider: 'deepseek-official', model: 'deepseek-v4-flash', contextWindow: 1000 } }),
      JSON.stringify({ type: 'turn/start', seq: 0, time: 1, data: { turn: 1 } }),
      JSON.stringify({ type: 'user/message', seq: 1, time: 2, data: { content: [{ type: 'text', text: '建个文件' }], source: { kind: 'user' }, role: 'user' } }),
      JSON.stringify({
        type: 'assistant/message', seq: 2, time: 3,
        data: {
          turn: 1, step: 1,
          message: { content: [{ type: 'text', text: '第一条回复' }], ...(source === undefined ? {} : { source }) },
          usage: { inputTokens: 100, outputTokens: 10 },
        },
      }),
    ].join('\n') + '\n')
  }

  /** Mount a minimal exec run: real session log on disk, spy on the observation channel. */
  async function mountObservation(withModel: boolean) {
    const homeDir = mkdtempSync(join(tmpdir(), 'dsh-obs-'))
    const child = createSession(SessionId('child-obs-dsh'))
    const ctx = new Context()
    ctx.provide('credentials', { resolve: async () => ({ value: 'sk-test', source: 'env' }) })
    const settled = vi.fn()
    ctx.provide('localAgent', { recordRoundSettled: settled, reportRunProgress: () => {} } as never)
    ctx.provide('subprocess', { spawn: () => exitChild() })
    writeSubSession(homeDir, 'sub-obs-1', withModel)
    const run = await startDshCliRun(request() as never, {
      cwd: '/tmp',
      homeDir,
      childSession: child,
      sessionId: 'sub-obs-1',
      config: {},
      ctx,
    })
    return { run, child, settled }
  }

  it('reports the settled observation: provider/model plus the round usage', async () => {
    const { run, child, settled } = await mountObservation(true)
    await run.result
    await vi.waitFor(() => { expect(settled).toHaveBeenCalledTimes(1) })
    expect(settled).toHaveBeenCalledWith(child.id, {
      observedModel: 'deepseek-official/deepseek-v4-flash',
      usage: { inputTokens: 100, outputTokens: 10 },
    })
    expect(localAgentEvents(child).find(event => event.type === 'local-agent/context')?.data).toMatchObject({
      provider: 'dsh-cli', usedTokens: 100, contextWindow: 1000,
    })
  })

  it('leaves the observation absent when the sub-dsh session names no model', async () => {
    const { run, child, settled } = await mountObservation(false)
    await run.result
    await vi.waitFor(() => { expect(settled).toHaveBeenCalledTimes(1) })
    expect(settled).toHaveBeenCalledWith(child.id, { usage: { inputTokens: 100, outputTokens: 10 } })
  })

  it('spawns the fresh round in the staged cwd override and records it', async () => {
    const { ctx, capture, records } = mount({ key: 'sk-test', intent: { kind: 'fresh', cwd: '/cell-a' } })
    const provider = new DshCliProvider(ctx, {})
    const run = await provider.start(request() as never)
    await run.result
    await run.dispose()
    expect(capture.cwd).toBe('/cell-a')
    expect(records).toHaveBeenCalledWith(expect.objectContaining({ cwd: '/cell-a' }))
  })

  it('rejects a resume whose cwd differs from the recorded first-round cwd', async () => {
    const ctx = new Context()
    const liveChild = createSession(SessionId('child-1'))
    liveChild.append('turn/start', { turn: 1 })
    ctx.provide('sessions', { get: (id: SessionId) => (id === SessionId('child-1') ? liveChild : undefined) } as never)
    ctx.provide('credentials', { resolve: async () => ({ value: 'sk-test', source: 'env' }) })
    ctx.provide('localAgent', {
      homeDir: () => mkdtempSync(join(tmpdir(), 'dsh-cwd-')),
      takeDelegationIntent: () => ({ kind: 'resume', childSessionId: 'child-1', cliSessionId: 'child-1', cwd: '/elsewhere' }),
      recordDelegation: () => {},
      getDelegation: () => ({ childSessionId: 'child-1', provider: 'dsh-cli', parentSessionId: 'parent-1', cliSessionId: 'child-1', cwd: '/tmp' }),
      recordRoundSettled: () => {},
      get: () => undefined,
      acquireResumeLock: () => true,
      releaseResumeLock: () => {},
      reportRunProgress: () => {},
    } as never)
    ctx.provide('logger', { warn: () => {}, info: () => {} } as never)
    const provider = new DshCliProvider(ctx, {})
    await expect(provider.start(request() as never)).rejects.toThrow(/differs from the first round's/)
  })
})
