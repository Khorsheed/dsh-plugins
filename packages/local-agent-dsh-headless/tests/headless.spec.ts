/** Direct one-shot Agent driving (fresh and resumed), durable aggregation, flushing, and exit mapping. */

import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import type { Agent, AgentHandle, AgentStartRequest, CreateAgentOptions, Inbox, ResumeAgentOptions } from '@deepseek-ai/dsh-agent'
import AgentDefaultModelConfig from '@deepseek-ai/dsh-agent-default-model'
import { createAssistantMessage } from '@deepseek-ai/dsh-llm'

import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import type { Session, UserMessage } from '@deepseek-ai/dsh-session'
import { apply, Config, internals } from '../src/index.ts'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { createLiveSession } from '../../build/session-test.ts'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'


const originalInternals = { ...internals }
afterEach(() => { Object.assign(internals, originalInternals) })

/** A minimal Inbox stub (host 0.1.5 made Inbox an interface, not a class). */
function stubInbox(): Inbox {
  const lists = { 'next-turn': [] as UserMessage[], 'next-step': [] as UserMessage[] }
  return {
    get nextTurn() { return lists['next-turn'] },
    get nextStep() { return lists['next-step'] },
    clear: () => { lists['next-turn'] = []; lists['next-step'] = [] },
    append: (target, message) => { lists[target].push(message) },
    prepend: (target, message) => { lists[target].unshift(message) },
    replace: () => false,
    remove: () => false,
    splice: (target, start, deleteCount, inserted) => lists[target].splice(start, deleteCount, ...inserted),
  }
}

interface Script {
  before?(session: Session): void
  afterPrompt(session: Session, message: UserMessage): Promise<void> | void
}

function appendTurn(
  session: Session,
  turn: number,
  message: UserMessage,
  text: string | undefined,
  completed: boolean,
): void {
  session.append('turn/start', { turn })
  session.append('step/start', { turn, step: 1 })
  session.append('user/message', message, { surfaceOp: 'append' })
  if (text !== undefined) {
    session.append('assistant/message', {
      turn,
      step: 1,
      message: createAssistantMessage({
        content: [{ type: 'text', text }],
        source: { provider: 'test-provider', model: 'test-model' },
      }),
      stream: [],
    }, { surfaceOp: 'append' })
  }
  session.append('step/end', { turn, step: 1 })
  session.append('turn/end', {
    turn,
    reason: completed
      ? { kind: 'completed' }
      : { kind: 'aborted', reason: { kind: 'user' } },
  })
}

/** What the scripted factory observed across one run. */
interface FactoryTrace {
  creates: { sessionId: string; cwd: string | undefined }[]
  resumes: string[]
}

/** Mount the real registries around a small scripted Agent factory. */
async function bench(script: Script): Promise<{
  ctx: Context
  trace: FactoryTrace
  run(config: Config): Promise<{ code: number; out: string; err: string; order: string[] }>
}> {
  const ctx = new Context()
  const trace: FactoryTrace = { creates: [], resumes: [] }
  await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(AgentDefaultModelConfig, { provider: 'test-provider', model: 'test-model' })
  ctx.agents.setFactory({
    async start(_ownerCtx: Context, request: AgentStartRequest): Promise<AgentHandle> {
      if (request.kind === 'create') {
        trace.creates.push({ sessionId: request.sessionId, cwd: request.meta?.cwd })
        return makeHandle(ctx, request.sessionId, request, script)
      }
      if (request.kind === 'resume') {
        trace.resumes.push(request.sessionId)
        return makeHandle(ctx, request.sessionId, { ...request, resumeSessionId: request.sessionId }, script)
      }
      throw new Error('unexpected data start')
    },
  })
  return {
    ctx,
    trace,
    run: async (config) => {
      let out = ''
      let err = ''
      const order: string[] = []
      ctx.on('session/flush', () => { order.push('flush') })
      internals.stdout = { write: (chunk: string) => { out += chunk; return true } }
      internals.stderr = { write: (chunk: string) => { err += chunk; return true } }
      const exited = new Promise<number>((resolve) => {
        ctx.provide('appExit', (code: number) => { order.push('exit'); resolve(code) })
      })
      apply(ctx, config)
      return { code: await exited, out, err, order }
    },
  }
}

/** The scripted handle both factory branches share: a fresh store session over the script. */
async function makeHandle(
  ctx: Context,
  sessionId: string,
  options: CreateAgentOptions | ResumeAgentOptions,
  script: Script,
): Promise<AgentHandle> {
  const session = (await createLiveSession(ctx, sessionId, {
    ...(options.meta === undefined || options.meta === null ? {} : { meta: options.meta }),
  }))
  let idle = Promise.resolve()
  const agent = {} as Agent
  const agentCtx = (options.setup === undefined ? ctx : ctx.extend({ agent }))
  Object.assign(agent, {
    id: session.id,
    options: options.agentOptions ?? {},
    session,
    inbox: stubInbox(),
    model: { current: () => undefined, select: () => {} },
    status: 'idle',
    ctx: agentCtx,
    cancel: () => {},
    runMaintenance: () => Promise.reject(new Error('not used')),
    send: () => {},
    followup: (message: UserMessage) => {
      agent.inbox.append('next-turn', message)
      idle = Promise.resolve().then(() => script.afterPrompt(session, message))
    },
    steer: () => {},
    inject: () => {},
    whenIdle: () => idle,
  } satisfies Partial<Agent>)
  await options.setup?.(agentCtx, agent)
  script.before?.(session)
  ctx.agents.enter(agent)
  await ctx.agents.announce(agent, 'startup')
  return { agent, dispose: () => Promise.resolve() }
}

describe('local-agent-dsh headless runner', () => {
  it('creates a fresh session on the caller-supplied id, aggregates the final text, and flushes before exit', async () => {
    const test = await bench({
      afterPrompt: async (session, message) => {
        await Promise.resolve()
        appendTurn(session, 1, message, 'final answer', true)
      },
    })
    const result = await test.run({ task: 'do the thing', sessionId: '6ba7b810-9dad-11d1-80b4-00c04fd430c8' })
    expect(test.trace.creates).toEqual([{ sessionId: '6ba7b810-9dad-11d1-80b4-00c04fd430c8', cwd: process.cwd() }])
    expect(test.trace.resumes).toEqual([])
    expect(result).toEqual({ code: 0, out: 'final answer\n', err: '', order: ['flush', 'exit'] })
    await test.ctx.fiber.dispose()
  })

  it('resumes the existing session on the caller-supplied id', async () => {
    const test = await bench({
      afterPrompt(session, message) { appendTurn(session, 1, message, 'continued answer', true) },
    })
    const result = await test.run({ task: 'continue the work', resumeSessionId: '6ba7b810-9dad-11d1-80b4-00c04fd430c8' })
    expect(test.trace.resumes).toEqual(['6ba7b810-9dad-11d1-80b4-00c04fd430c8'])
    expect(test.trace.creates).toEqual([])
    expect(result).toEqual({ code: 0, out: 'continued answer\n', err: '', order: ['flush', 'exit'] })
    await test.ctx.fiber.dispose()
  })

  it('falls back to a generated session id when the caller supplies none', async () => {
    const test = await bench({
      afterPrompt(session, message) { appendTurn(session, 1, message, 'generated answer', true) },
    })
    const result = await test.run({ task: 't' })
    expect(test.trace.creates).toHaveLength(1)
    expect(test.trace.creates[0]?.sessionId).toMatch(/^session-[0-9a-f-]{36}$/)
    expect(result).toMatchObject({ code: 0, out: 'generated answer\n' })
    await test.ctx.fiber.dispose()
  })

  it('waits for asynchronously appended events instead of racing Agent idleness', async () => {
    const test = await bench({
      afterPrompt: async (session, message) => {
        await new Promise(resolve => setTimeout(resolve, 5))
        appendTurn(session, 1, message, 'race-free answer', true)
      },
    })
    expect(await test.run({ task: 't' })).toMatchObject({ code: 0, out: 'race-free answer\n', err: '' })
    await test.ctx.fiber.dispose()
  })

  it('exits 1 when the final turn does not complete', async () => {
    const test = await bench({
      afterPrompt(session, message) { appendTurn(session, 1, message, undefined, false) },
    })
    expect(await test.run({ task: 't' })).toMatchObject({ code: 1, out: '\n', err: '' })
    await test.ctx.fiber.dispose()
  })

  it('prints the durable model failure when the final turn ends in error', async () => {
    const test = await bench({
      afterPrompt(session, message) {
        session.append('turn/start', { turn: 1 })
        session.append('step/start', { turn: 1, step: 1 })
        session.append('user/message', message, { surfaceOp: 'append' })
        session.append('step/end', { turn: 1, step: 1 })
        session.append('turn/end', {
          turn: 1,
          reason: { kind: 'error', error: { code: 'SERVER', message: 'provider unavailable' } },
        })
      },
    })
    expect(await test.run({ task: 't' })).toMatchObject({
      code: 1,
      out: '\n',
      err: 'dsh: SERVER: provider unavailable\n',
    })
    await test.ctx.fiber.dispose()
  })

  it('exits 1 when the owned interval contains no turn', async () => {
    const test = await bench({ afterPrompt: () => {} })
    expect(await test.run({ task: 't' })).toMatchObject({ code: 1, out: '\n', err: '' })
    await test.ctx.fiber.dispose()
  })

  it('reports a direct Agent creation failure', async () => {
    const ctx = new Context()
    let err = ''
    internals.stdout = { write: () => true }
    internals.stderr = { write: (chunk: string) => { err += chunk; return true } }
    const exited = new Promise<number>((resolve) => {
      ctx.provide('appExit', resolve)
    })
    ctx.provide('agentDefaultModel', { currentSelection: () => ({ provider: 'p', model: 'm' }) } as never)
    ctx.provide('sessions', { flush: () => Promise.resolve(true) } as never)
    ctx.provide('agents', { create: () => Promise.reject(new Error('factory exploded')) } as never)
    apply(ctx, { task: 't' })
    expect(await exited).toBe(1)
    expect(err).toBe('dsh: factory exploded\n')
    await ctx.fiber.dispose()
  })

  it('reports a direct Agent resume failure', async () => {
    const ctx = new Context()
    let err = ''
    internals.stdout = { write: () => true }
    internals.stderr = { write: (chunk: string) => { err += chunk; return true } }
    const exited = new Promise<number>((resolve) => {
      ctx.provide('appExit', resolve)
    })
    ctx.provide('agentDefaultModel', { currentSelection: () => ({ provider: 'p', model: 'm' }) } as never)
    ctx.provide('sessions', { flush: () => Promise.resolve(true) } as never)
    ctx.provide('agents', {
      create: () => Promise.reject(new Error('not used')),
      resume: () => Promise.reject(new Error('no such session')),
    } as never)
    apply(ctx, { task: 't', resumeSessionId: 'missing' })
    expect(await exited).toBe(1)
    expect(err).toBe('dsh: no such session\n')
    await ctx.fiber.dispose()
  })

  it('stringifies a non-Error Agent creation failure', async () => {
    const ctx = new Context()
    let err = ''
    internals.stdout = { write: () => true }
    internals.stderr = { write: (chunk: string) => { err += chunk; return true } }
    const exited = new Promise<number>((resolve) => {
      ctx.provide('appExit', resolve)
    })
    ctx.provide('agentDefaultModel', { currentSelection: () => ({ provider: 'p', model: 'm' }) } as never)
    ctx.provide('sessions', { flush: () => Promise.resolve(true) } as never)
    const rejected = {
      then(_resolve: (value: never) => void, reject: (reason: unknown) => void): void {
        reject('factory exploded')
      },
    }
    ctx.provide('agents', { create: () => rejected } as never)
    apply(ctx, { task: 't' })
    expect(await exited).toBe(1)
    expect(err).toBe('dsh: factory exploded\n')
    await ctx.fiber.dispose()
  })

  it('abandons a run when the tree is disposed during Loader settlement', async () => {
    const ctx = new Context()
    let exited = false
    internals.stdout = { write: () => true }
    internals.stderr = { write: () => true }
    ctx.provide('appExit', () => { exited = true })
    const services = ctx.plugin((child: Context) => {
      child.provide('agentDefaultModel', { currentSelection: () => ({ provider: 'p', model: 'm' }) } as never)
      child.provide('sessions', {} as never)
      child.provide('agents', {} as never)
    })
    await services
    let release: () => void
    const settlement = new Promise<void>((resolve) => { release = resolve })
    ctx.provide('loader', { await: () => settlement } as never)
    apply(ctx, { task: 't' })
    await services.dispose()
    release!()
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(exited).toBe(false)
    await ctx.fiber.dispose()
  })

  it('fails loud without the launcher-provided exit request', () => {
    const ctx = new Context()
    expect(() => { apply(ctx, { task: 't' }) }).toThrow('must provide ctx.appExit')
    void ctx.fiber.dispose()
  })

  it('validates config: the task is optional in the schema but required for one-shot apply', () => {
    // Serve mode takes no task, so the schema cannot require it; the one-shot
    // branch of apply enforces it instead.
    expect(new Config({} as never)).toEqual({ serve: false })
    expect(new Config({ task: 'x' })).toEqual({ task: 'x', serve: false })
    const ctx = new Context()
    ctx.provide('appExit', () => {})
    expect(() => { apply(ctx, new Config({} as never)) }).toThrow('a task is required unless serve mode is on')
    void ctx.fiber.dispose()
  })
})
