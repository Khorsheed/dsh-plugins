import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import { describe, expect, it, vi } from 'vitest'
import { localAgentEvents } from '@khorsheed/dsh-local-agent'
import { mirrorKimiSessionDelta } from '../src/session-mirror.ts'

/** The mirror's new transcript offset (the delta fold, for specs that only need the count). */
async function mirrorKimiSession(...args: Parameters<typeof mirrorKimiSessionDelta>): Promise<number> {
  return (await mirrorKimiSessionDelta(...args)).total
}
import { expectValidReleasedLog } from './expect-valid-log.ts'
import { fakeSessionPersistence } from './fake-persistence.ts'
import { createSession } from '../../../build/session-test.ts'


function tempHome(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix))
}

/**
 * Every mirrored content event sits inside a step/start–step/end pair at its
 * own (turn, step) — the boundary the live conversation assembler needs to
 * materialize the step (without it the real-time view renders nothing), and
 * the atomic-triple shape the released-log reader requires (dense, strictly
 * sequential steps, one open at a time).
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
    expect(
      at.some(boundary => boundary.type === 'step/start' && boundary.seq < event.seq),
      `step/start for ${event.type} at ${turn}:${step}`,
    ).toBe(true)
    expect(
      at.some(boundary => boundary.type === 'step/end' && boundary.seq > event.seq),
      `step/end for ${event.type} at ${turn}:${step}`,
    ).toBe(true)
  }
}

/** A kimi scoped home with one session directory carrying a wire log. */
function wireHome(sessionId: string, wireLines: unknown[]): { home: string; dir: string } {
  const home = tempHome('kimi-mirror-')
  const dir = join(home, 'sessions', 'wd_tmp_abc', `session_${sessionId}`)
  mkdirSync(join(dir, 'agents', 'main'), { recursive: true })
  writeFileSync(join(dir, 'agents', 'main', 'wire.jsonl'), wireLines.map(line => JSON.stringify(line)).join('\n'))
  return { home, dir }
}

const fullWire = [
  { type: 'context.append_message', message: { role: 'user', content: [{ type: 'text', text: '建个文件' }] } },
  { type: 'context.append_loop_event', event: { type: 'content.part', part: { type: 'think', think: 'Simple task.' } } },
  { type: 'context.append_loop_event', event: { type: 'content.part', part: { type: 'text', text: '我开始了。' } } },
  { type: 'context.append_loop_event', event: { type: 'tool.call', toolCall: { name: 'Write' } } },
  { type: 'context.append_loop_event', event: { type: 'tool.result', result: { output: 'Wrote 10 bytes' } } },
  { type: 'context.append_loop_event', event: { type: 'content.part', part: { type: 'text', text: '任务完成。' } } },
]

describe('session-mirror', () => {
  it('attributes each replayed answer to its own native model and never carries a previous turn into unknown output', async () => {
    const wire = ['kimi-code/k3', 'kimi-code/kimi-for-coding', undefined].flatMap((model, index) => [
      { type: 'turn.prompt', input: [{ type: 'text', text: `prompt ${index}` }] },
      ...model === undefined ? [] : [{ type: 'usage.record', model }],
      { type: 'context.append_loop_event', event: { type: 'content.part', part: { type: 'text', text: `answer ${index}` } } },
    ])
    const { home } = wireHome('model-switch', wire)
    const child = createSession(SessionId('model-switch'))
    const ctx = new Context()
    ctx.provide('sessionPersistence', fakeSessionPersistence())
    await mirrorKimiSession(ctx, child, home)
    expect(localAgentEvents(child).filter(event => event.type === 'assistant/message').map(event => event.data.message.source)).toEqual([
      { kind: 'model', provider: 'kimi-cli', model: 'kimi-code/k3' },
      { kind: 'model', provider: 'kimi-cli', model: 'kimi-code/kimi-for-coding' },
      { kind: 'model', provider: 'kimi-cli', model: 'unobserved' },
    ])
    const latest = await mirrorKimiSessionDelta(ctx, child, home, 'model-switch', 6, { turn: 3 })
    expect(latest.model).toBeUndefined()
  })

  it('never writes into a turn the log already closed — a backlog of earlier rounds is skipped', async () => {
    // In the wild (2e9c1ffb): the fold had failed for rounds, and after a
    // restart the offset restarted at 0; turn 1's never-folded steps landed as
    // "turn 1, step 32" inside turn 11 and the stored log became unreadable.
    const wire = [
      { type: 'turn.prompt', input: [{ type: 'text', text: '第一轮' }] },
      { type: 'context.append_loop_event', event: { type: 'tool.call', turnId: 0, step: 1, toolCallId: 'old-tool', toolCall: { name: 'Read', args: { path: 'a' } } } },
      { type: 'context.append_loop_event', event: { type: 'tool.result', turnId: 0, step: 1, toolCallId: 'old-tool', result: { output: 'a' } } },
      { type: 'context.append_loop_event', event: { type: 'step.end', turnId: 0, step: 1 } },
      { type: 'context.append_loop_event', event: { type: 'content.part', turnId: 0, step: 2, part: { type: 'text', text: '旧回复' } } },
      { type: 'context.append_loop_event', event: { type: 'step.end', turnId: 0, step: 2 } },
      { type: 'turn.prompt', input: [{ type: 'text', text: '继续' }] },
      { type: 'context.append_loop_event', event: { type: 'tool.call', turnId: 1, step: 1, toolCallId: 'new-tool', toolCall: { name: 'Read', args: { path: 'b' } } } },
      { type: 'context.append_loop_event', event: { type: 'tool.result', turnId: 1, step: 1, toolCallId: 'new-tool', result: { output: 'b' } } },
      { type: 'context.append_loop_event', event: { type: 'step.end', turnId: 1, step: 1 } },
      { type: 'context.append_loop_event', event: { type: 'content.part', turnId: 1, step: 2, part: { type: 'text', text: '新回复' } } },
      { type: 'context.append_loop_event', event: { type: 'step.end', turnId: 1, step: 2 } },
    ]
    const { home } = wireHome('closed-turn-backlog', wire)
    const child = createSession(SessionId('closed-turn-backlog'))
    const ctx = new Context()
    ctx.provide('sessionPersistence', fakeSessionPersistence())
    // Turn 1 was shown live but never folded, and is closed; turn 2 is open.
    child.append('turn/start', { turn: 1 })
    child.append('user/message', createUserMessage({ content: [{ type: 'text', text: '第一轮' }], source: { kind: 'user' } }), { surfaceOp: 'append' })
    child.append('turn/end', { turn: 1, reason: { kind: 'interrupted' } })
    child.append('turn/start', { turn: 2 })
    child.append('user/message', createUserMessage({ content: [{ type: 'text', text: '继续' }], source: { kind: 'user' } }), { surfaceOp: 'append' })
    await mirrorKimiSessionDelta(ctx, child, home, 'closed-turn-backlog', 0, { turn: 2, settle: true })
    const written = localAgentEvents(child).filter(event => event.type === 'tool/call' || event.type === 'assistant/message')
    expect(written.every(event => (event.data as { turn: number }).turn === 2)).toBe(true)
    expect(localAgentEvents(child).filter(event => event.type === 'tool/call').map(event => event.data.callId)).toEqual(['new-tool'])
    expect(JSON.stringify(written.at(-1)!.data)).toContain('新回复')
    child.append('turn/end', { turn: 2, reason: { kind: 'completed' } })
    expectValidReleasedLog(child)
  })

  it('a round kimi opened on its own folds into the next dsh round without a user message, and that round\'s lines keep its turn (f8 / 6a56 turn 35+)', async () => {
    const notice = '<notification id="task:a:completed">done</notification>'
    const wire = [
      { type: 'turn.prompt', input: [{ type: 'text', text: '做模型' }], origin: { kind: 'user' } },
      { type: 'context.append_loop_event', event: { type: 'step.begin', turnId: '0', step: 1 } },
      { type: 'context.append_loop_event', event: { type: 'content.part', turnId: '0', step: 1, part: { type: 'text', text: '已派后台任务' } } },
      { type: 'context.append_loop_event', event: { type: 'step.end', turnId: '0', step: 1 } },
      { type: 'turn.prompt', input: [{ type: 'text', text: notice }], origin: { kind: 'task' } },
      { type: 'context.append_loop_event', event: { type: 'step.begin', turnId: '1', step: 1 } },
      { type: 'context.append_loop_event', event: { type: 'content.part', turnId: '1', step: 1, part: { type: 'text', text: '后台任务完成了' } } },
      { type: 'context.append_loop_event', event: { type: 'step.end', turnId: '1', step: 1 } },
      { type: 'turn.prompt', input: [{ type: 'text', text: '继续' }], origin: { kind: 'user' } },
      { type: 'context.append_loop_event', event: { type: 'step.begin', turnId: '2', step: 1 } },
      { type: 'context.append_loop_event', event: { type: 'content.part', turnId: '2', step: 1, part: { type: 'text', text: '好的' } } },
      { type: 'context.append_loop_event', event: { type: 'step.end', turnId: '2', step: 1 } },
    ]
    // Round 1 settles before the background task finishes: only its lines exist then.
    const { home, dir } = wireHome('injected-round', wire.slice(0, 4))
    const child = createSession(SessionId('injected-round'))
    const ctx = new Context()
    ctx.provide('sessionPersistence', fakeSessionPersistence())
    child.append('turn/start', { turn: 1 })
    child.append('user/message', createUserMessage({ content: [{ type: 'text', text: '做模型' }], source: { kind: 'user' } }), { surfaceOp: 'append' })
    const first = await mirrorKimiSessionDelta(ctx, child, home, 'injected-round', 0, { turn: 1, settle: true })
    child.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    appendFileSync(join(dir, 'agents', 'main', 'wire.jsonl'), '\n' + wire.slice(4).map(line => JSON.stringify(line)).join('\n'))
    // The live driver opens round 2 with the human's message.
    child.append('turn/start', { turn: 2 })
    child.append('user/message', createUserMessage({ content: [{ type: 'text', text: '继续' }], source: { kind: 'user' } }), { surfaceOp: 'append' })
    const pairedTurns: number[] = []
    await mirrorKimiSessionDelta(ctx, child, home, 'injected-round', first.total, {
      turn: 2, settle: true,
      streams: { completeStreams: (turn) => { pairedTurns.push(turn) } },
    })
    child.append('turn/end', { turn: 2, reason: { kind: 'completed' } })
    const round2 = localAgentEvents(child).filter(event => (event.data as { turn?: number }).turn === 2 || event.type === 'user/message')
    // One user message per round — the notification is not the human's.
    expect(localAgentEvents(child).filter(event => event.type === 'user/message').map(event => JSON.stringify(event.data))).toHaveLength(2)
    expect(round2.filter(event => event.type === 'assistant/message').map(event => JSON.stringify(event.data))).toEqual([
      expect.stringContaining('后台任务完成了'), expect.stringContaining('好的'),
    ])
    // The fold asks the live round's own turn for its streams.
    expect(pairedTurns).toEqual([2, 2])
    expectValidReleasedLog(child)
  })

  it('a self-opened round with its own execution is a turn of its own: its step carries its usage, no user message is written, and the next prompt opens the next turn (A③)', async () => {
    const notice = '<notification id="task:bash-1:completed" type="task.completed" source_id="bash-1">done</notification>'
    const wire = [
      { type: 'turn.prompt', input: [{ type: 'text', text: '部署' }], origin: { kind: 'user' } },
      { type: 'context.append_loop_event', event: { type: 'step.begin', turnId: '0', step: 1 } },
      { type: 'context.append_loop_event', event: { type: 'content.part', turnId: '0', step: 1, part: { type: 'text', text: '完成后我会继续汇报' } } },
      { type: 'context.append_loop_event', event: { type: 'step.end', turnId: '0', step: 1 } },
      { type: 'turn.ended', turnId: 0, reason: 'completed' },
      { type: 'turn.prompt', input: [{ type: 'text', text: notice }], origin: { kind: 'task', taskId: 'bash-1', status: 'completed', notificationId: 'task:bash-1:completed' } },
      { type: 'context.append_message', message: { role: 'user', content: [{ type: 'text', text: notice }] } },
      { type: 'context.append_loop_event', event: { type: 'step.begin', turnId: '1', step: 1 } },
      { type: 'usage.record', usage: { inputOther: 300, output: 20, inputCacheRead: 1000 }, model: 'kimi-code/k3' },
      { type: 'context.append_loop_event', event: { type: 'content.part', turnId: '1', step: 1, part: { type: 'text', text: '部署完成' } } },
      { type: 'context.append_loop_event', event: { type: 'step.end', turnId: '1', step: 1 } },
      { type: 'turn.ended', turnId: 1, reason: 'completed' },
      { type: 'turn.prompt', input: [{ type: 'text', text: '继续' }], origin: { kind: 'user' } },
      { type: 'context.append_loop_event', event: { type: 'step.begin', turnId: '2', step: 1 } },
      { type: 'context.append_loop_event', event: { type: 'content.part', turnId: '2', step: 1, part: { type: 'text', text: '好的' } } },
      { type: 'context.append_loop_event', event: { type: 'step.end', turnId: '2', step: 1 } },
    ]
    const { home, dir } = wireHome('self-round', wire.slice(0, 5))
    const child = createSession(SessionId('self-round'))
    const ctx = new Context()
    ctx.provide('sessionPersistence', fakeSessionPersistence())
    child.append('turn/start', { turn: 1 })
    child.append('user/message', createUserMessage({ content: [{ type: 'text', text: '部署' }], source: { kind: 'user' } }), { surfaceOp: 'append' })
    const first = await mirrorKimiSessionDelta(ctx, child, home, 'self-round', 0, { throughTurn: 1, settle: true })
    child.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    // The self round lands on the wire; the live driver offers it to the core,
    // which writes its start record — then the follow opens its turn.
    appendFileSync(join(dir, 'agents', 'main', 'wire.jsonl'), '\n' + wire.slice(5, 12).map(line => JSON.stringify(line)).join('\n'))
    child.append('local-agent/execution' as never, { phase: 'start', executionId: 'self-1', caller: 'cli', operation: 'prompt', parentSessionId: 'room-1', admittedAt: 1,
      cause: { kind: 'self', reason: 'background-task', taskId: 'bash-1', taskStatus: 'completed', notificationId: 'task:bash-1:completed' } } as never)
    child.append('turn/start', { turn: 2 })
    const second = await mirrorKimiSessionDelta(ctx, child, home, 'self-round', first.total, { throughTurn: 2, settle: true })
    child.append('turn/end', { turn: 2, reason: { kind: 'completed' } })
    // The human's next round is turn 3.
    appendFileSync(join(dir, 'agents', 'main', 'wire.jsonl'), '\n' + wire.slice(12).map(line => JSON.stringify(line)).join('\n'))
    child.append('turn/start', { turn: 3 })
    child.append('user/message', createUserMessage({ content: [{ type: 'text', text: '继续' }], source: { kind: 'user' } }), { surfaceOp: 'append' })
    await mirrorKimiSessionDelta(ctx, child, home, 'self-round', second.total, { throughTurn: 3, settle: true })
    child.append('turn/end', { turn: 3, reason: { kind: 'completed' } })

    const events = localAgentEvents(child)
    // One user message per human round; the notification is not the human's.
    expect(events.filter(event => event.type === 'user/message').map(event => (event.data as { turn?: number; content?: { text?: string }[] }).content?.[0]?.text)).toEqual(['部署', '继续'])
    const messages = events.filter(event => event.type === 'assistant/message').map(event => event.data as { turn: number; usage?: { inputTokens: number; outputTokens: number; cacheReadTokens?: number }; message: { content: { type: string; text?: string }[] } })
    expect(messages.map(message => [message.turn, message.message.content.find(block => block.type === 'text')?.text])).toEqual([[1, '完成后我会继续汇报'], [2, '部署完成'], [3, '好的']])
    // The self round's step carries its own usage record.
    expect(messages[1]!.usage).toEqual({ inputTokens: 300, outputTokens: 20, cacheReadTokens: 1000 })
    expect(second.usageAttached).toBe(true)
    expect(messages[2]!.usage).toBeUndefined()
    expectValidReleasedLog(child)
  })

  it('throughTurn holds a later turn\'s lines (and its boundary usage) for that turn, even when settling', async () => {
    const wire = [
      { type: 'turn.prompt', input: [{ type: 'text', text: '部署' }], origin: { kind: 'user' } },
      { type: 'context.append_loop_event', event: { type: 'content.part', turnId: '0', step: 1, part: { type: 'text', text: '去部署了' } } },
      { type: 'turn.ended', turnId: 0, reason: 'completed' },
      // kimi opened a turn of its own while round 1 was still settling.
      { type: 'turn.prompt', input: [{ type: 'text', text: '<notification>' }], origin: { kind: 'task', taskId: 'bash-1', status: 'completed', notificationId: 'task:bash-1:completed' } },
      { type: 'context.append_loop_event', event: { type: 'step.begin', turnId: '1', step: 1 } },
      { type: 'usage.record', usage: { inputOther: 9, output: 1 } },
      { type: 'context.append_loop_event', event: { type: 'content.part', turnId: '1', step: 1, part: { type: 'text', text: '后台结果' } } },
    ]
    const { home } = wireHome('through-turn', wire)
    const child = createSession(SessionId('through-turn'))
    const ctx = new Context()
    ctx.provide('sessionPersistence', fakeSessionPersistence())
    child.append('turn/start', { turn: 1 })
    child.append('user/message', createUserMessage({ content: [{ type: 'text', text: '部署' }], source: { kind: 'user' } }), { surfaceOp: 'append' })
    const delta = await mirrorKimiSessionDelta(ctx, child, home, 'through-turn', 0, { throughTurn: 1, settle: true })
    child.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    // Only round 1's two lines are consumed; turn 2's wait for the round that opens it.
    expect(delta.total).toBe(2)
    expect(delta.usage).toBeUndefined()
    expect(localAgentEvents(child).filter(event => event.type === 'assistant/message')).toHaveLength(1)
    expectValidReleasedLog(child)
  })

  it('counts a boundary usage record once while a held unit keeps the offset still (3.2M = 10 × 320k)', async () => {
    // In the wild (fbc8ba18 turn 43): the round's only wire step never closed,
    // so every poll re-read the same window and re-carried its usage record.
    const wire = [
      { type: 'turn.prompt', input: [{ type: 'text', text: '继续' }] },
      { type: 'usage.record', usage: { inputOther: 320112, inputCacheRead: 11264, output: 10 } },
      { type: 'context.append_loop_event', event: { type: 'content.part', turnId: 0, step: 1, part: { type: 'think', think: '在想' } } },
    ]
    const { home } = wireHome('held-usage', wire)
    const child = createSession(SessionId('held-usage'))
    const ctx = new Context()
    ctx.provide('sessionPersistence', fakeSessionPersistence())
    child.append('turn/start', { turn: 1 })
    let carried = 0
    let offset = 0
    for (let pass = 0; pass < 10; pass += 1) {
      const delta = await mirrorKimiSessionDelta(ctx, child, home, 'held-usage', offset, { turn: 1 })
      offset = delta.total
      carried += (delta.usageUnattached?.inputTokens ?? 0) + (delta.usageAttached === true ? delta.usage?.inputTokens ?? 0 : 0)
    }
    expect(carried).toBe(320112)
  })

  it('a poll between a step\'s usage record and its close leaves the usage to that step (bb05 turn 15: the final reply had none)', async () => {
    // kimi writes usage.record BEFORE the step's content; a live poll landing
    // in between used to count the record as the round's unattached rest,
    // mark it seen, and fold the reply without usage.
    const wire: object[] = [
      { type: 'turn.prompt', input: [{ type: 'text', text: '邀请他' }] },
      { type: 'context.append_loop_event', event: { type: 'step.begin', turnId: 0, step: 1 } },
      { type: 'usage.record', usage: { inputOther: 171920, inputCacheRead: 23040, output: 798 } },
      { type: 'context.append_loop_event', event: { type: 'content.part', turnId: 0, step: 1, part: { type: 'text', text: '我去邀请。' } } },
      { type: 'context.append_loop_event', event: { type: 'step.end', turnId: 0, step: 1 } },
      { type: 'context.append_loop_event', event: { type: 'step.begin', turnId: 0, step: 2 } },
      { type: 'usage.record', usage: { inputOther: 1006, inputCacheRead: 194816, output: 541 } },
    ]
    const { home, dir } = wireHome('boundary-usage', wire)
    const child = createSession(SessionId('boundary-usage'))
    const ctx = new Context()
    ctx.provide('sessionPersistence', fakeSessionPersistence())
    child.append('turn/start', { turn: 1 })
    const first = await mirrorKimiSessionDelta(ctx, child, home, 'boundary-usage', 0, { turn: 1 })
    expect(first.usageUnattached).toBeUndefined()
    appendFileSync(join(dir, 'agents', 'main', 'wire.jsonl'), '\n' + [
      { type: 'context.append_loop_event', event: { type: 'content.part', turnId: 0, step: 2, part: { type: 'text', text: '分工如下。' } } },
      { type: 'context.append_loop_event', event: { type: 'step.end', turnId: 0, step: 2 } },
    ].map(line => JSON.stringify(line)).join('\n'))
    await mirrorKimiSessionDelta(ctx, child, home, 'boundary-usage', first.total, { turn: 1 })
    const usages = localAgentEvents(child).filter(event => event.type === 'assistant/message')
      .map(event => (event.data as { usage?: { inputTokens: number } }).usage?.inputTokens)
    expect(usages).toEqual([171920, 1006])
  })

  it('folds in write order and vacates each written step for the live previews (dense, strictly sequential log)', async () => {
    const { home } = wireHome('vacate-order', fullWire)
    const child = createSession(SessionId('vacate-order'))
    const ctx = new Context()
    ctx.provide('sessionPersistence', fakeSessionPersistence())
    child.append('turn/start', { turn: 1 })
    // Live previews never decide a durable coordinate and are never written
    // by a fold: each fold takes the next step in write order and first tells
    // the driver, which moves any preview keyed there above it.
    const vacated: number[] = []
    await mirrorKimiSessionDelta(ctx, child, home, 'vacate-order', 0, {
      streams: {
        completeStreams: () => {},
        vacate: (_turn, step) => { vacated.push(step) },
      },
    })
    const steps = localAgentEvents(child).filter(event => event.type === 'step/start')
      .map(event => (event.data as { step: number }).step)
    expect(steps.length).toBeGreaterThan(1)
    expect(vacated).toEqual(steps)
    expect(steps).toEqual(Array.from({ length: steps.length }, (_, index) => index + 1))
    expectValidReleasedLog(child)
  })

  it('persists the wire execution interval beside the mirrored result', async () => {
    const { home } = wireHome('timed-tool', [
      { type: 'context.append_message', message: { role: 'user', content: [{ type: 'text', text: 'write' }] } },
      { type: 'context.append_loop_event', time: 1000, event: { type: 'tool.call', toolCallId: 'tc1', name: 'Write' } },
      { type: 'context.append_loop_event', time: 1350, event: { type: 'tool.result', toolCallId: 'tc1', result: { output: 'ok' } } },
    ])
    const child = createSession(SessionId('timed-tool'))
    const ctx = new Context()
    ctx.provide('sessionPersistence', fakeSessionPersistence())
    child.append('turn/start', { turn: 1 })
    await mirrorKimiSession(ctx, child, home)
    const result = localAgentEvents(child).find(event => event.type === 'tool/result')
    expect(result?.data.meta).toEqual({
      localAgentTiming: { version: 1, provider: 'kimi-cli', startedAt: 1000, endedAt: 1350, source: 'provider' },
    })
    expectValidReleasedLog(child)
  })

  it('persists model block timing in the native assistant stream', async () => {
    const { home } = wireHome('timed-stream', [
      { type: 'turn.prompt', time: 1000, input: [{ type: 'text', text: 'write' }] },
      { type: 'context.append_loop_event', time: 1000, event: { type: 'step.begin', turnId: 0, step: 1 } },
      { type: 'llm.request', time: 1000, turnStep: '1.1' },
      { type: 'context.append_loop_event', time: 1100, event: { type: 'content.part', turnId: 0, step: 1, part: { type: 'think', think: 'reason' } } },
      { type: 'context.append_loop_event', time: 1200, event: { type: 'tool.call', turnId: 0, step: 1, toolCallId: 'tc1', name: 'Write' } },
      { type: 'context.append_loop_event', time: 1300, event: { type: 'tool.result', toolCallId: 'tc1', result: { output: 'ok' } } },
      { type: 'context.append_loop_event', time: 1300, event: { type: 'step.end', turnId: 0, step: 1, llmFirstTokenLatencyMs: 50 } },
    ])
    const child = createSession(SessionId('timed-stream'))
    const ctx = new Context()
    ctx.provide('sessionPersistence', fakeSessionPersistence())
    child.append('turn/start', { turn: 1 })
    await mirrorKimiSession(ctx, child, home)
    const assistant = localAgentEvents(child).find(event => event.type === 'assistant/message')
    expect(assistant?.data.stream).toEqual([
      { type: 'chunk', time: 1050, chunk: { type: 'block-start', index: 0, blockType: 'reasoning' } },
      { type: 'chunk', time: 1100, chunk: { type: 'block-end', index: 0, block: { type: 'reasoning', text: 'reason' } } },
      { type: 'chunk', time: 1100, chunk: { type: 'block-start', index: 1, blockType: 'tool-call' } },
      { type: 'chunk', time: 1200, chunk: { type: 'block-end', index: 1, block: { type: 'tool-call', id: 'tc1', name: 'Write', arguments: '' } } },
    ])
    expectValidReleasedLog(child)
  })

  it('mirrors user prompts and folds assistant activity into messages', async () => {
    const { home } = wireHome('s1', fullWire)
    const child = createSession(SessionId('child-1'))
    const ctx = new Context()
    const persistence = fakeSessionPersistence()
    const append = persistence.append
    ctx.provide('sessionPersistence', persistence)
    // The provider owns the turn boundary in production; the released-log
    // reader admits steps only inside an open turn.
    child.append('turn/start', { turn: 1 })

    await mirrorKimiSession(ctx, child, home)

    const events = localAgentEvents(child)
    expect(events.filter(event => event.type === 'user/message').map(event => event.data.content)).toEqual([
      [{ type: 'text', text: '建个文件' }],
    ])
    const assistant = events.filter(event => event.type === 'assistant/message')
    expect(assistant.map(event => event.data.message.content)).toEqual([
      [{ type: 'reasoning', text: 'Simple task.' }],
      [{ type: 'text', text: '我开始了。' }],
      // The native lifecycle: the call is advertised by an assistant message
      // (the released-log reader pairs call and result against it).
      [{ type: 'tool-call', id: 'kimi-tool-3', name: 'Write', arguments: '' }],
      [{ type: 'text', text: '任务完成。' }],
    ])
    // Tool activity mirrors as a native tool/call + tool/result pair (the
    // wire line carried no ids, so the callId is the position fallback).
    const calls = events.filter(event => event.type === 'tool/call')
    expect(calls).toHaveLength(1)
    expect(calls[0]!.data).toMatchObject({ callId: 'kimi-tool-3', name: 'Write', arguments: '' })
    const results = events.filter(event => event.type === 'tool/result')
    expect(results).toHaveLength(1)
    // rc.1's tool-result message is the native tool role: the call id and the
    // error flag sit at the message top level, the content holds the raw
    // result blocks (the pre-V4 shape wrapped everything in one content
    // block — the mirror reads both, see session-mirror.ts).
    expect(results[0]!.data.message).toMatchObject({
      role: 'tool',
      toolCallId: 'kimi-tool-3',
      content: [{ type: 'text', text: 'Wrote 10 bytes' }],
      isError: false,
    })
    expect(results[0]!.sourceEventSeqs).toEqual([calls[0]!.seq])
    // assistant events attribute the kimi route
    expect(assistant[0]!.data.message.source).toEqual({ kind: 'model', provider: 'kimi-cli', model: 'unobserved' })
    // every folded step carries its step/start–step/end boundary pair
    expectStepBoundaries(child)
    // …and the whole log passes the released-log read path.
    expectValidReleasedLog(child)
    // the mirrored batch reaches persistence
    expect(append).toHaveBeenCalledWith(child.id, events)
  })

  it('holds a tool call whose result the wire has not recorded yet, folding the whole lifecycle when it lands', async () => {
    const pendingWire = [
      { type: 'turn.prompt', input: [{ type: 'text', text: '建个文件' }] },
      { type: 'context.append_loop_event', event: { type: 'tool.call', toolCall: { name: 'Write', args: { path: '/tmp/a.txt' } }, toolCallId: 'tc1' } },
    ]
    const { home, dir } = wireHome('s1', pendingWire)
    const child = createSession(SessionId('child-late'))
    const ctx = new Context()
    ctx.provide('sessionPersistence', fakeSessionPersistence())
    child.append('turn/start', { turn: 1 })

    // Mid-round pass: the unresulted call cannot close its step (the
    // released-log contract resolves every advertised call before step/end),
    // so the fold HOLDS — the offset stops before the line and nothing of it
    // is mirrored yet.
    let total = await mirrorKimiSession(ctx, child, home, 's1')
    expect(total).toBe(1) // only the user prompt folded
    expect(localAgentEvents(child).filter(event => event.type === 'tool/call')).toHaveLength(0)

    // The result lands in the wire later (merging into the call's line in
    // place); the next pass folds the whole native lifecycle — advertisement,
    // call, result — in one atomic step.
    appendFileSync(
      join(dir, 'agents', 'main', 'wire.jsonl'),
      '\n' + JSON.stringify({ type: 'context.append_loop_event', event: { type: 'tool.result', toolCallId: 'tc1', result: { output: 'Wrote 10 bytes' } } }),
    )
    total = await mirrorKimiSession(ctx, child, home, 's1', total)
    expect(total).toBe(2)
    const calls = localAgentEvents(child).filter(event => event.type === 'tool/call')
    expect(calls).toHaveLength(1)
    const results = localAgentEvents(child).filter(event => event.type === 'tool/result')
    expect(results).toHaveLength(1)
    expect(results[0]!.data.message).toMatchObject({
      role: 'tool',
      toolCallId: 'tc1',
      content: [{ type: 'text', text: 'Wrote 10 bytes' }],
      isError: false,
    })
    expect(results[0]!.sourceEventSeqs).toEqual([calls[0]!.seq])
    // The advertisement the released-log reader pairs the lifecycle against.
    const assistant = localAgentEvents(child).filter(event => event.type === 'assistant/message')
    expect(assistant).toHaveLength(1)
    expect(assistant[0]!.data.message.content).toEqual([{ type: 'tool-call', id: 'tc1', name: 'Write', arguments: '/tmp/a.txt' }])
    expectStepBoundaries(child)
    expectValidReleasedLog(child)
    // A third pass is a no-op (no duplicate fold).
    await mirrorKimiSession(ctx, child, home, 's1', total)
    expect(localAgentEvents(child).filter(event => event.type === 'tool/result')).toHaveLength(1)
  })

  it('the settle pass folds a never-answered call with an interrupted placeholder result', async () => {
    const pendingWire = [
      { type: 'turn.prompt', input: [{ type: 'text', text: '建个文件' }] },
      { type: 'context.append_loop_event', event: { type: 'tool.call', toolCall: { name: 'Write' }, toolCallId: 'tc2' } },
    ]
    const { home } = wireHome('s2', pendingWire)
    const child = createSession(SessionId('child-interrupted-tool'))
    const ctx = new Context()
    ctx.provide('sessionPersistence', fakeSessionPersistence())
    child.append('turn/start', { turn: 1 })

    // The round is over and the result never came: the settle pass folds the
    // call with the synthesized interrupted result instead of holding forever.
    const delta = await mirrorKimiSessionDelta(ctx, child, home, 's2', 0, { settle: true })
    expect(delta.total).toBe(2)
    const results = localAgentEvents(child).filter(event => event.type === 'tool/result')
    expect(results).toHaveLength(1)
    expect(results[0]!.data.message).toMatchObject({ role: 'tool', toolCallId: 'tc2', isError: true })
    expect(JSON.stringify(results[0]!.data.message.content)).toContain('中断')
    expectStepBoundaries(child)
    expectValidReleasedLog(child)
  })

  it('attaches the wire usage record to the final assistant message', async () => {
    const wire = [
      { type: 'context.append_message', message: { role: 'user', content: [{ type: 'text', text: '建个文件' }] } },
      { type: 'context.append_loop_event', event: { type: 'content.part', part: { type: 'text', text: '我开始了。' } } },
      { type: 'context.append_loop_event', event: { type: 'content.part', part: { type: 'text', text: '任务完成。' } } },
      { type: 'usage.record', model: 'kimi-code/k3', usage: { inputOther: 100, output: 25, inputCacheRead: 40, inputCacheCreation: 0 }, usageScope: 'turn', time: 1 },
    ]
    const { home } = wireHome('usage', wire)
    const child = createSession(SessionId('child-usage'))
    child.append('turn/start', { turn: 1 })
    await mirrorKimiSession(new Context(), child, home)

    const assistant = localAgentEvents(child).filter(event => event.type === 'assistant/message')
    expect(assistant).toHaveLength(2)
    // Only the last assistant message carries the usage; earlier steps omit it.
    expect(assistant[0]!.data.usage).toBeUndefined()
    expect(assistant[1]!.data.usage).toEqual({ inputTokens: 100, outputTokens: 25, cacheReadTokens: 40 })
    expectValidReleasedLog(child)
  })

  it('folds one wire step — think, reply and tool — into a single dsh step', async () => {
    // The wire's own LLM-request boundary: one step's parts share its number.
    const wire = [
      { type: 'turn.prompt', input: [{ type: 'text', text: '建个文件' }] },
      { type: 'llm.request', model: 'k3', thinkingEffort: 'high', maxTokens: 1_048_576 },
      { type: 'usage.record', model: 'kimi-code/k3', usage: { inputOther: 100, output: 25, inputCacheRead: 40, inputCacheCreation: 0 } },
      { type: 'context.append_loop_event', event: { type: 'step.begin', turnId: 0, step: 1 } },
      { type: 'context.append_loop_event', event: { type: 'content.part', turnId: 0, step: 1, part: { type: 'think', think: 'Simple task.' } } },
      { type: 'context.append_loop_event', event: { type: 'content.part', turnId: 0, step: 1, part: { type: 'text', text: '我开始了。' } } },
      { type: 'context.append_loop_event', event: { type: 'tool.call', turnId: 0, step: 1, toolCallId: 'call_1', toolCall: { name: 'Write' } } },
      { type: 'context.append_loop_event', event: { type: 'tool.result', toolCallId: 'call_1', result: { output: 'Wrote 10 bytes' } } },
      { type: 'context.append_loop_event', event: { type: 'step.end', turnId: 0, step: 1 } },
    ]
    const { home } = wireHome('step-fold', wire)
    const child = createSession(SessionId('child-step-fold'))
    const ctx = new Context()
    ctx.provide('sessionPersistence', fakeSessionPersistence())
    child.append('turn/start', { turn: 1 })
    await mirrorKimiSession(ctx, child, home)

    const events = localAgentEvents(child)
    const assistant = events.filter(event => event.type === 'assistant/message')
    expect(assistant).toHaveLength(1)
    expect(assistant[0]!.data).toMatchObject({ turn: 1, step: 1, usage: { inputTokens: 100, outputTokens: 25, cacheReadTokens: 40 } })
    expect(assistant[0]!.data.message.content).toEqual([
      { type: 'reasoning', text: 'Simple task.' },
      { type: 'text', text: '我开始了。' },
      { type: 'tool-call', id: 'call_1', name: 'Write', arguments: '' },
    ])
    // The tool lifecycle rides the same step.
    expect(events.filter(event => event.type === 'tool/call').map(event => (event.data as { step?: number }).step)).toEqual([1])
    expect(events.filter(event => event.type === 'tool/result')).toHaveLength(1)
    // The wire's llm.request declares the request config; the fold logs it as
    // a request/header in the host's own shape. The model follows the
    // usage.record's alias spelling — the same name the message source carries.
    const headers = events.filter(event => event.type === 'request/header')
    expect(headers).toHaveLength(1)
    expect(headers[0]!.data).toEqual({
      header: { config: { provider: 'kimi-cli', model: 'kimi-code/k3', reasoningEffort: 'high', maxTokens: 1_048_576 } },
      reason: 'initial',
    })
    expectStepBoundaries(child)
    expectValidReleasedLog(child)
  })

  it('holds an open wire step until the wire closes it, then folds the whole step', async () => {
    const wire = [
      { type: 'turn.prompt', input: [{ type: 'text', text: '建个文件' }] },
      { type: 'context.append_loop_event', event: { type: 'step.begin', turnId: 0, step: 1 } },
      { type: 'context.append_loop_event', event: { type: 'content.part', turnId: 0, step: 1, part: { type: 'think', think: 'Simple task.' } } },
    ]
    const { home, dir } = wireHome('step-hold', wire)
    const child = createSession(SessionId('child-step-hold'))
    const ctx = new Context()
    ctx.provide('sessionPersistence', fakeSessionPersistence())
    child.append('turn/start', { turn: 1 })

    const first = await mirrorKimiSessionDelta(ctx, child, home, 'step-hold', 0)
    // The open step's think part waits for the wire step to close (the live
    // channel renders it meanwhile) — only the prompt folded.
    expect(first.total).toBe(1)
    expect(localAgentEvents(child).filter(event => event.type === 'assistant/message')).toHaveLength(0)

    appendFileSync(join(dir, 'agents', 'main', 'wire.jsonl'), '\n' + [
      { type: 'context.append_loop_event', event: { type: 'content.part', turnId: 0, step: 1, part: { type: 'text', text: '任务完成。' } } },
      { type: 'context.append_loop_event', event: { type: 'step.end', turnId: 0, step: 1 } },
    ].map(line => JSON.stringify(line)).join('\n'))
    const second = await mirrorKimiSessionDelta(ctx, child, home, 'step-hold', first.total)
    expect(second.total).toBe(3)
    const assistant = localAgentEvents(child).filter(event => event.type === 'assistant/message')
    expect(assistant).toHaveLength(1)
    expect(assistant[0]!.data.message.content).toEqual([
      { type: 'reasoning', text: 'Simple task.' },
      { type: 'text', text: '任务完成。' },
    ])
    expectValidReleasedLog(child)
  })

  it('holds a wire-step group whose tool call lacks its result — the step folds whole, or interrupted at settle', async () => {
    const wire = [
      { type: 'turn.prompt', input: [{ type: 'text', text: '建个文件' }] },
      { type: 'context.append_loop_event', event: { type: 'step.begin', turnId: 0, step: 1 } },
      { type: 'context.append_loop_event', event: { type: 'content.part', turnId: 0, step: 1, part: { type: 'think', think: 'Simple task.' } } },
      { type: 'context.append_loop_event', event: { type: 'tool.call', turnId: 0, step: 1, toolCallId: 'call_1', toolCall: { name: 'Write' } } },
      { type: 'context.append_loop_event', event: { type: 'step.end', turnId: 0, step: 1 } },
    ]
    const { home, dir } = wireHome('step-tool-hold', wire)
    const child = createSession(SessionId('child-step-tool-hold'))
    const ctx = new Context()
    ctx.provide('sessionPersistence', fakeSessionPersistence())
    child.append('turn/start', { turn: 1 })

    // The step is closed but its tool result is not in — nothing of it folds.
    const first = await mirrorKimiSessionDelta(ctx, child, home, 'step-tool-hold', 0)
    expect(first.total).toBe(1)
    expect(localAgentEvents(child).filter(event => event.type === 'assistant/message')).toHaveLength(0)

    // The result merges into the call's line in place; the next pass folds
    // the whole step.
    appendFileSync(join(dir, 'agents', 'main', 'wire.jsonl'), '\n' + JSON.stringify(
      { type: 'context.append_loop_event', event: { type: 'tool.result', toolCallId: 'call_1', result: { output: 'Wrote 10 bytes' } } },
    ))
    const second = await mirrorKimiSessionDelta(ctx, child, home, 'step-tool-hold', first.total)
    expect(second.total).toBe(3)
    const assistant = localAgentEvents(child).filter(event => event.type === 'assistant/message')
    expect(assistant).toHaveLength(1)
    expect(assistant[0]!.data.message.content).toEqual([
      { type: 'reasoning', text: 'Simple task.' },
      { type: 'tool-call', id: 'call_1', name: 'Write', arguments: '' },
    ])
    expect(localAgentEvents(child).filter(event => event.type === 'tool/result')
      .map(event => event.data.message.isError)).toEqual([false])
    expectValidReleasedLog(child)
  })

  it('settle folds a closed-incomplete group — an unresulted call resolves interrupted', async () => {
    const wire = [
      { type: 'turn.prompt', input: [{ type: 'text', text: '建个文件' }] },
      { type: 'context.append_loop_event', event: { type: 'step.begin', turnId: 0, step: 1 } },
      { type: 'context.append_loop_event', event: { type: 'content.part', turnId: 0, step: 1, part: { type: 'think', think: 'Simple task.' } } },
      { type: 'context.append_loop_event', event: { type: 'tool.call', turnId: 0, step: 1, toolCallId: 'call_1', toolCall: { name: 'Write' } } },
      { type: 'context.append_loop_event', event: { type: 'step.end', turnId: 0, step: 1 } },
    ]
    const { home } = wireHome('step-settle', wire)
    const child = createSession(SessionId('child-step-settle'))
    const ctx = new Context()
    ctx.provide('sessionPersistence', fakeSessionPersistence())
    child.append('turn/start', { turn: 1 })

    await mirrorKimiSessionDelta(ctx, child, home, 'step-settle', 0, { settle: true })
    const assistant = localAgentEvents(child).filter(event => event.type === 'assistant/message')
    expect(assistant).toHaveLength(1)
    expect(assistant[0]!.data.message.content).toEqual([
      { type: 'reasoning', text: 'Simple task.' },
      { type: 'tool-call', id: 'call_1', name: 'Write', arguments: '' },
    ])
    expect(localAgentEvents(child).filter(event => event.type === 'tool/result')
      .map(event => event.data.message.isError)).toEqual([true])
    expectValidReleasedLog(child)
  })

  it('mirrors the most recent session across workspaces', async () => {
    const home = tempHome('kimi-mirror-newest-')
    const olderDir = join(home, 'sessions', 'wd_old', 'session_s1')
    mkdirSync(join(olderDir, 'agents', 'main'), { recursive: true })
    writeFileSync(join(olderDir, 'agents', 'main', 'wire.jsonl'), JSON.stringify(
      { type: 'context.append_message', message: { role: 'user', content: [{ type: 'text', text: '旧任务' }] } },
    ))
    const newerDir = join(home, 'sessions', 'wd_new', 'session_s2')
    mkdirSync(join(newerDir, 'agents', 'main'), { recursive: true })
    writeFileSync(join(newerDir, 'agents', 'main', 'wire.jsonl'), JSON.stringify(
      { type: 'context.append_message', message: { role: 'user', content: [{ type: 'text', text: '新任务' }] } },
    ))

    const child = createSession(SessionId('child-2'))
    await mirrorKimiSession(new Context(), child, home)

    const user = localAgentEvents(child).find(event => event.type === 'user/message')
    expect(user?.data.content).toEqual([{ type: 'text', text: '新任务' }])
  })

  it('mirrors a named session id instead of the newest', async () => {
    const { home } = wireHome('named', fullWire)
    const child = createSession(SessionId('child-3'))
    await mirrorKimiSession(new Context(), child, home, 'named')

    const user = localAgentEvents(child).find(event => event.type === 'user/message')
    expect(user?.data.content).toEqual([{ type: 'text', text: '建个文件' }])
  })

  it('resolves a session id that already carries the ACP directory prefix (never double-prefixes)', async () => {
    const { home } = wireHome('named', fullWire)
    const child = createSession(SessionId('child-3p'))
    await mirrorKimiSession(new Context(), child, home, 'session_named')

    const user = localAgentEvents(child).find(event => event.type === 'user/message')
    expect(user?.data.content).toEqual([{ type: 'text', text: '建个文件' }])
  })

  it('skips a wire user line the turn already carries (round-start append), but folds a different prompt text', async () => {
    const { home } = wireHome('dedupe', fullWire)
    const child = createSession(SessionId('child-dedupe'))
    // The live driver's round-start append: same turn, same text.
    child.append('turn/start', { turn: 1 })
    child.append('user/message', createUserMessage({
      content: [{ type: 'text', text: '建个文件' }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    await mirrorKimiSession(new Context(), child, home, 'dedupe')
    expect(localAgentEvents(child).filter(event => event.type === 'user/message')).toHaveLength(1)

    // A pre-existing message with DIFFERENT text does not suppress the fold.
    const child2 = createSession(SessionId('child-dedupe2'))
    child2.append('turn/start', { turn: 1 })
    child2.append('user/message', createUserMessage({
      content: [{ type: 'text', text: '别的问题' }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    await mirrorKimiSession(new Context(), child2, home, 'dedupe')
    expect(localAgentEvents(child2).filter(event => event.type === 'user/message')).toHaveLength(2)
  })

  it('keeps looking for a named session past earlier empty workspaces', async () => {
    // The named session lives in the SECOND workspace; the first contains a
    // directory for another session id, whose absent wire log reads as an
    // empty transcript rather than throwing. The mirror must not stop there.
    const home = tempHome('kimi-mirror-later-')
    const emptyDir = join(home, 'sessions', 'wd_first', 'session_other')
    mkdirSync(join(emptyDir, 'agents', 'main'), { recursive: true })
    const wireHome_ = wireHome('named-later', fullWire)
    // wireHome creates its own root; reuse its session under this home instead.
    const { dir } = wireHome_
    const target = join(home, 'sessions', 'wd_second', 'session_named-later')
    mkdirSync(join(target, 'agents', 'main'), { recursive: true })
    writeFileSync(join(target, 'agents', 'main', 'wire.jsonl'), readFileSync(join(dir, 'agents', 'main', 'wire.jsonl')))

    const child = createSession(SessionId('child-6'))
    await mirrorKimiSession(new Context(), child, home, 'named-later')

    const user = localAgentEvents(child).find(event => event.type === 'user/message')
    expect(user?.data.content).toEqual([{ type: 'text', text: '建个文件' }])
  })

  it('leaves the session untouched when no kimi session exists', async () => {
    const home = tempHome('kimi-mirror-empty-')
    const child = createSession(SessionId('child-4'))
    await mirrorKimiSession(new Context(), child, home)
    expect(localAgentEvents(child)).toEqual([])
  })

  it('leaves the session untouched when the newest session has no transcript', async () => {
    const home = tempHome('kimi-mirror-notranscript-')
    const dir = join(home, 'sessions', 'wd_x', 'session_s1')
    mkdirSync(join(dir, 'agents', 'main'), { recursive: true })
    const child = createSession(SessionId('child-5'))
    await mirrorKimiSession(new Context(), child, home)
    expect(localAgentEvents(child)).toEqual([])
  })
})

describe('session-mirror resume deltas', () => {
  it('mirrors two resume rounds without duplicating earlier messages (real fixture)', async () => {
    const fixtureWire = readFileSync(
      fileURLToPath(new URL('./fixtures/two-round-resume.wire.jsonl', import.meta.url)),
      'utf8',
    )
    // The fixture is the FULL two-round wire. Round 1's wire is everything up
    // to the second turn's user prompt ('继续上一个话题'); a real fresh round
    // saw only that prefix, then the resume round appended the rest.
    const round2PromptIndex = fixtureWire.split('\n').findIndex(line => line.includes('继续上一个话题'))
    const round1Wire = fixtureWire.split('\n').slice(0, round2PromptIndex).join('\n')

    const home = tempHome('kimi-mirror-resume-')
    const dir = join(home, 'sessions', 'wd_tmp_abc', 'session_resume')
    mkdirSync(join(dir, 'agents', 'main'), { recursive: true })
    const wirePath = join(dir, 'agents', 'main', 'wire.jsonl')

    const child = createSession(SessionId('child-resume'))
    const ctx = new Context()
    const persistence = fakeSessionPersistence()
    const append = persistence.append
    ctx.provide('sessionPersistence', persistence)
    // Round 1 mirrors what the wire contained then (turn/start already opened
    // by the provider, so the base turn is 1).
    child.append('turn/start', { turn: 1 })
    writeFileSync(wirePath, round1Wire)
    const round1Total = await mirrorKimiSession(ctx, child, home, 'resume', 0)
    const afterRound1 = localAgentEvents(child).length

    // Round 2 (resume): the full wire is now on disk; the offset must slice
    // ONLY the delta, so no round-1 message is duplicated. The provider
    // closes round 1's turn before opening the next one (production order).
    child.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    child.append('turn/start', { turn: 2 })
    writeFileSync(wirePath, fixtureWire)
    const round2Total = await mirrorKimiSession(ctx, child, home, 'resume', round1Total)
    const afterRound2 = localAgentEvents(child).length

    expect(round1Total).toBeGreaterThan(0)
    expect(round2Total).toBeGreaterThan(round1Total)
    // The delta appended new events; nothing from round 1 was re-mirrored.
    expect(afterRound2).toBeGreaterThan(afterRound1)

    const assistant = localAgentEvents(child).filter(event => event.type === 'assistant/message')
    const texts = assistant.map(event => JSON.stringify(event.data.message.content))
    expect(new Set(texts).size).toBe(texts.length)

    const userEvents = localAgentEvents(child).filter(event => event.type === 'user/message')
    // Two rounds, two real user prompts (the system-reminders are filtered).
    expect(userEvents).toHaveLength(2)
    // Rounds carry distinct dsh turn numbers on their assistant messages.
    const turns = new Set(assistant.map(event => (event.data as { turn?: number }).turn))
    expect(turns.has(1)).toBe(true)
    expect(turns.has(2)).toBe(true)
    // The resumed round's usage attaches PER WIRE STEP: one record per LLM
    // request rides its own step's message (the host session's own shape).
    const round2Usage = assistant
      .map(event => event.data as { turn?: number; usage?: { inputTokens?: number } })
      .filter(event => event.turn === 2 && event.usage !== undefined)
    expect(round2Usage.map(event => event.usage?.inputTokens)).toEqual([15817, 8360, 1160, 5698, 5268])
    // Grouped fold: one wire step's reasoning, reply and tool calls share ONE
    // dsh step's message (round 2 step 1).
    const round2First = assistant
      .map(event => event.data as { turn?: number; message?: { content?: { type: string }[] } })
      .filter(event => event.turn === 2)[0]
    expect(round2First?.message?.content.map(block => block.type)).toEqual(['reasoning', 'text', 'tool-call', 'tool-call'])
    expectValidReleasedLog(child)
  })

  it('tracks the mirror offset independently of a delegation record', async () => {
    // Regression for the double-mirror: the offset used to live inside the
    // delegation record, which is only written when the stderr hint parses.
    // The mirror bookkeeping must survive without a record.
    const { home } = wireHome('s1', fullWire)
    const child = createSession(SessionId('child-offset'))
    const ctx = new Context()
    const persistence = fakeSessionPersistence()
    const append = persistence.append
    ctx.provide('sessionPersistence', persistence)

    const total = await mirrorKimiSession(ctx, child, home, 's1', 0)
    expect(total).toBeGreaterThan(0)
    // Mirroring again from the recorded offset appends nothing new.
    const eventsBefore = localAgentEvents(child).length
    const totalAgain = await mirrorKimiSession(ctx, child, home, 's1', total)
    expect(totalAgain).toBe(total)
    expect(localAgentEvents(child).length).toBe(eventsBefore)
  })
})
