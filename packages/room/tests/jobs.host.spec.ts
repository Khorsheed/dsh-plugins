/**
 * Tasks: a human message that led to work, its follow-ups (filed by the
 * composer tag, the coordinator or the decision model) and everything its
 * work spawned, recorded at write time.
 */
import { appendRoomEvent } from '../src/append.ts'
import { roomEvents } from '../src/records.ts'
import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { SubagentResult, SubagentRun } from '@deepseek-ai/dsh-subagent'
import RoomService from '../src/index.ts'
import { resolveTaskRef } from '../src/jobs.ts'
import { MERGED_BACKLOG_TEXT, RESTART_STOPPED_TEXT, SUPERSEDED_BACKLOG_TEXT } from '../src/dispatch.ts'
import { createRoom } from './promote.ts'
import { withRunEntry } from './run-entry-shim.ts'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { createLiveSession } from '../../build/session-test.ts'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'


function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => { resolve = res })
  return { promise, resolve }
}

const finish = (text: string): SubagentResult => ({ output: [{ type: 'text', text }], stopReason: 'completed' })

/** A room with kimi and bill whose rounds wait on per-provider flights; `taskAnswer` scripts the attribution model. */
async function boot(taskAnswer?: { answer: string; probability: number }) {
  const ctx = new Context()
  const agent = { followup: vi.fn(), send: vi.fn(), whenIdle: vi.fn(async () => {}), cancel: vi.fn() }
  ctx.provide('agents', {
    get: () => agent,
    create: vi.fn(async (request: { sessionId: SessionId; meta?: Record<string, unknown> }) => {
      const session = (await createLiveSession(ctx, request.sessionId, { meta: request.meta ?? {} }))
      return { agent: { id: session.id, session }, dispose: async () => {} }
    }),
  } as never)
  if (taskAnswer !== undefined) {
    ctx.provide('typesafe', {
      judge: vi.fn(async (input: { questions: { id: string }[] }) => ({ ok: true, judgement: { decisions: input.questions.map(question => question.id === 'task'
        ? { id: 'task', answer: taskAnswer.answer, probabilities: { [taskAnswer.answer]: taskAnswer.probability } }
        : { id: question.id, answer: 0.9 }) } })),
    } as never)
  }
  const flights = new Map<string, ReturnType<typeof deferred<SubagentResult>>[]>()
  const run = (provider: string): SubagentRun => {
    const flight = deferred<SubagentResult>()
    flights.set(provider, [...flights.get(provider) ?? [], flight])
    return { id: SessionId(`child-${provider}`), localAgent: undefined, result: flight.promise, dispose: async () => {} }
  }
  const facade = {
    start: vi.fn(async (_parent: string, provider: string) => run(provider)),
    resume: vi.fn(async (_parent: string, provider: string) => run(provider)),
    cancel: vi.fn((child: string) => {
      const provider = child.replace('child-', '')
      flights.get(provider)?.at(-1)?.resolve({ output: [], stopReason: 'aborted' })
      return true
    }),
  }
  const stub = withRunEntry(facade, ctx)
  ctx.provide('localAgent', stub as never)
  await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(RoomService)
  const service = ctx.get('room') as RoomService
  const sessionId = await createRoom(ctx, service)
  await service.invite({ sessionId, provider: 'kimi', name: 'kimi' })
  await service.invite({ sessionId, provider: 'codex', name: 'bill' })
  const state = async () => {
    const result = await service.getState({ sessionId })
    if (!result.ok) throw new Error('room unavailable')
    return result.value
  }
  return { ctx, service, sessionId, flights, facade, state, stub }
}

describe('tasks', () => {
  it('a human @-message that leads to work is a task; the room agent\'s delegations from that turn join it', async () => {
    const bench = await boot()
    await bench.service.postMessage({ sessionId: bench.sessionId, text: '@kimi 实现登录接口' })
    await vi.waitFor(() => expect(bench.facade.start).toHaveBeenCalledOnce())
    // The room's own agent, answering that message, delegates more work.
    await bench.service.messageMember({ sessionId: bench.sessionId, member: 'bill', text: '准备测试' })
    const state = await bench.state()
    expect(state.jobs).toHaveLength(1)
    const [job] = state.jobs!
    expect(job).toMatchObject({ number: 1, title: '实现登录接口', status: 'running' })
    expect(job!.deliveries).toHaveLength(2)
    expect(job!.members).toHaveLength(2)
    // Both member rounds name that task to the core (batch 5 S5): the human
    // message's round and the delegation the room agent sent while answering it.
    const run = (bench.facade as unknown as { run: ReturnType<typeof vi.fn> }).run
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2))
    const requests = run.mock.calls.map(call => call[0] as { task?: { sessionId: string; id: string }; cause?: { kind: string } })
    const root = roomEvents(bench.ctx.sessions.get(bench.sessionId)!).find(event => event.type === 'room/dispatch' && event.data.origin === 'human')
    expect(requests.map(request => request.task)).toEqual([
      { sessionId: bench.sessionId, id: root?.type === 'room/dispatch' ? root.data.task : '' },
      { sessionId: bench.sessionId, id: root?.type === 'room/dispatch' ? root.data.task : '' },
    ])
    expect(requests.map(request => request.cause?.kind)).toEqual(['human', 'member'])
  })

  it('a follow-up while a task is open is filed by the decision model; the coordinator can re-file it as new', async () => {
    const bench = await boot({ answer: '1', probability: 0.88 })
    await bench.service.postMessage({ sessionId: bench.sessionId, text: '@kimi 实现登录接口' })
    await vi.waitFor(() => expect(bench.facade.start).toHaveBeenCalledOnce())
    await bench.service.postMessage({ sessionId: bench.sessionId, text: '@bill 顺便把注册也测一下' })
    await vi.waitFor(() => expect(roomEvents(bench.ctx.sessions.get(bench.sessionId)!).filter(event => event.type === 'user/message')).toHaveLength(2))
    let state = await bench.state()
    expect(state.jobs).toHaveLength(1)
    expect(state.jobs![0]!.messages).toMatchObject([{ text: '@kimi 实现登录接口' }, { text: '@bill 顺便把注册也测一下', by: 'model', probability: 0.88 }])
    // The filing is recorded with its model call.
    const decisions = roomEvents(bench.ctx.sessions.get(bench.sessionId)!).flatMap(event => event.type === 'room/decision' ? [event.data] : [])
    expect(decisions).toMatchObject([{ scenario: 'task-filing', outcome: '1', probability: 0.88, about: { task: { number: 1 } }, call: { request: { questions: [{ id: 'task', type: 'choice' }] } } }])
    // Each human dispatch names its own message; the filed follow-up's task is the first message, not its own.
    const events = roomEvents(bench.ctx.sessions.get(bench.sessionId)!)
    const humanIds = events.flatMap(event => event.type === 'user/message' && event.data.source.kind === 'user' ? [String(event.data.id)] : [])
    const humanDispatches = events.flatMap(event => event.type === 'room/dispatch' && event.data.origin === 'human' ? [event.data] : [])
    expect(humanDispatches.map(dispatch => dispatch.messageId)).toEqual(humanIds)
    expect(humanDispatches[1]!.task).toBe(humanIds[0])
    // S9: the filing decision names the task it filed the message under.
    expect(decisions[0]!.task).toBe(humanIds[0])

    // The room's agent answering that follow-up decides it is new work after all.
    const sent = await bench.service.messageMember({ sessionId: bench.sessionId, member: 'kimi', text: '另起：写部署脚本', task: 'new' })
    expect(sent.ok).toBe(true)
    state = await bench.state()
    expect(state.jobs).toHaveLength(2)
    expect(state.jobs![0]!.title).toBe('顺便把注册也测一下')
    expect(state.jobs![0]!.messages[0]!.by).toBeUndefined()
    expect(await bench.service.messageMember({ sessionId: bench.sessionId, member: 'kimi', text: 'x', task: '9' }))
      .toEqual({ ok: false, error: { code: 'unknown-task' } })
  })

  it('with automatic filing off an untagged follow-up is a new task, unasked and unrecorded', async () => {
    const bench = await boot({ answer: '1', probability: 0.88 })
    expect(await bench.service.setSettings({ sessionId: bench.sessionId, autoTaskFiling: false })).toMatchObject({ ok: true, value: { autoTaskFiling: false } })
    await bench.service.postMessage({ sessionId: bench.sessionId, text: '@kimi 实现登录接口' })
    await vi.waitFor(() => expect(bench.facade.start).toHaveBeenCalledOnce())
    await bench.service.postMessage({ sessionId: bench.sessionId, text: '@bill 顺便把注册也测一下' })
    expect((await bench.state()).jobs).toHaveLength(2)
    expect(roomEvents(bench.ctx.sessions.get(bench.sessionId)!).some(event => event.type === 'room/decision')).toBe(false)
  })

  it('the composer\'s tag files the next message under that task without asking the model', async () => {
    const bench = await boot({ answer: 'new', probability: 0.99 })
    await bench.service.postMessage({ sessionId: bench.sessionId, text: '@kimi 实现登录接口' })
    await vi.waitFor(() => expect(bench.facade.start).toHaveBeenCalledOnce())
    const job = (await bench.state()).jobs![0]!
    await bench.service.setTaskHint({ sessionId: bench.sessionId, task: job.id })
    await bench.service.postMessage({ sessionId: bench.sessionId, text: '@bill 也看看注册' })
    await vi.waitFor(() => expect(roomEvents(bench.ctx.sessions.get(bench.sessionId)!).filter(event => event.type === 'user/message')).toHaveLength(2))
    const state = await bench.state()
    expect(state.jobs).toHaveLength(1)
    expect(state.jobs![0]!.messages.at(-1)).toMatchObject({ text: '@bill 也看看注册', by: 'human' })
  })

  it('a member\'s sub-delegation nests under its own delivery in the same task', async () => {
    const bench = await boot()
    await bench.service.postMessage({ sessionId: bench.sessionId, text: '@kimi 实现登录接口' })
    await vi.waitFor(() => expect(bench.facade.start).toHaveBeenCalledOnce())
    await vi.waitFor(async () => expect((await bench.state()).members.find(member => member.name === 'kimi')?.childSessionId).toBe('child-kimi'))
    await bench.service.receiveMemberMessage({ from: 'child-kimi', to: 'bill', content: '帮我写测试', parentSessionId: bench.sessionId, provenance: { provider: 'kimi' } })
    const state = await bench.state()
    const [kimiRow, billRow] = state.deliveries!.filter(row => row.origin !== 'report')
    expect(billRow).toMatchObject({ task: kimiRow!.task, parent: kimiRow!.id })
    expect(kimiRow!.startedAt).toBeTypeOf('number')
  })

  it('stopping a task cancels its running and queued work', async () => {
    const bench = await boot()
    await bench.service.postMessage({ sessionId: bench.sessionId, text: '@kimi 实现登录接口' })
    await vi.waitFor(() => expect(bench.facade.start).toHaveBeenCalledOnce())
    await vi.waitFor(async () => expect((await bench.state()).members.find(member => member.name === 'kimi')?.childSessionId).toBe('child-kimi'))
    await bench.service.messageMember({ sessionId: bench.sessionId, member: 'kimi', text: '再补一个接口' })
    const job = (await bench.state()).jobs![0]!
    expect(await bench.service.stopJob({ sessionId: bench.sessionId, task: job.id })).toEqual({ ok: true, value: { stopped: 2 } })
    await bench.service.engine.idle()
    const state = await bench.state()
    expect(state.jobs![0]!.status).toBe('stopped')
    expect(bench.facade.resume).not.toHaveBeenCalled()
  })

  it('a human message continues a member\'s round a restart cut off; stopping a task stops its interrupted round, and neither needs the human first', async () => {
    const bench = await boot()
    const room = bench.ctx.sessions.get(bench.sessionId)!
    appendRoomEvent(room, 'room/settings', { autoContinueAfterRestart: false })
    const kimi = (await bench.state()).members.find(member => member.name === 'kimi')!
    const bill = (await bench.state()).members.find(member => member.name === 'bill')!
    // Rounds the previous process started and never settled — a legacy
    // `uncertain` edge in the room, closed as interrupted in the core.
    const lost = (member: typeof kimi, id: string) => {
      const dispatch = appendRoomEvent(room, 'room/dispatch', { id, targets: [member.name], targetIds: [member.id!], text: `旧活 ${member.name}`, origin: 'human', task: id })
      appendRoomEvent(room, 'room/delivery-state', { id: `${dispatch.seq}:${member.id}`, dispatchSeq: dispatch.seq, memberId: member.id!, state: 'uncertain', error: 'Host restarted before a durable settlement; reconcile before retrying' })
      appendRoomEvent(room, 'room/run-state', { member: member.name, runId: `${dispatch.seq}:${member.id}`, state: 'running', startedAt: Date.now() - 5_000 })
      bench.stub.seedLedgerRow(member.id!, { id: `exec-${id}`, key: `${dispatch.seq}:${member.id}`, caller: 'room', status: 'cancelled', interrupted: 'restart' })
      return `${dispatch.seq}:${member.id}`
    }
    const kimiLost = lost(kimi, 'lost-kimi')
    lost(bill, 'lost-bill')
    // A closed round needs nobody: the task is not 「需要处理」.
    expect((await bench.state()).jobs!.find(job => job.id === 'lost-bill')!.status).not.toBe('attention')

    await bench.service.postMessage({ sessionId: bench.sessionId, text: '@kimi 新活' })
    await vi.waitFor(() => expect(bench.facade.start).toHaveBeenCalledOnce())
    expect((await bench.state()).deliveries!.filter(row => row.memberId === kimi.id).map(row => [row.text, row.status]))
      .toEqual([['旧活 kimi', 'cancelled'], ['新活', 'running']])
    expect(roomEvents(room).findLast(event => event.type === 'room/dispatch')?.data).toMatchObject({ continues: [kimiLost] })

    expect(await bench.service.stopJob({ sessionId: bench.sessionId, task: 'lost-bill' })).toEqual({ ok: true, value: { stopped: 1 } })
    expect((await bench.state()).jobs!.find(job => job.id === 'lost-bill')!.status).toBe('stopped')
    expect(roomEvents(room).filter(event => event.type === 'room/delivery-state' && event.data.memberId === bill.id).at(-1)?.data).toMatchObject({ state: 'cancelled', text: RESTART_STOPPED_TEXT, endedBy: 'restart' })
  })

  it('messages that queued behind a lost round are never merged or superseded: they wait for its continuation, then go out one by one', async () => {
    const bench = await boot()
    const room = bench.ctx.sessions.get(bench.sessionId)!
    appendRoomEvent(room, 'room/settings', { autoContinueAfterRestart: false })
    const kimi = (await bench.state()).members.find(member => member.name === 'kimi')!
    const bill = (await bench.state()).members.find(member => member.name === 'bill')!
    const lost = appendRoomEvent(room, 'room/dispatch', { id: 'lost', targets: ['kimi'], targetIds: [kimi.id!], text: '旧活', origin: 'human', task: 'lost' })
    appendRoomEvent(room, 'room/delivery-state', { id: `${lost.seq}:${kimi.id}`, dispatchSeq: lost.seq, memberId: kimi.id!, state: 'uncertain', error: 'Host restarted before a durable settlement; reconcile before retrying' })
    appendRoomEvent(room, 'room/run-state', { member: 'kimi', runId: `${lost.seq}:${kimi.id}`, state: 'running', startedAt: Date.now() - 5_000 })
    // Queued behind the lost round (the restart lost the in-memory queue).
    appendRoomEvent(room, 'room/dispatch', { id: 'q1', targets: ['kimi'], targetIds: [kimi.id!], text: '补充：先跑测试', origin: 'member', from: bill.id!, task: 'lost' })
    await bench.service.postMessage({ sessionId: bench.sessionId, text: '@kimi 继续' })
    await vi.waitFor(() => expect(bench.facade.start).toHaveBeenCalledOnce())
    const prompt = JSON.stringify(bench.facade.start.mock.calls[0])
    expect(prompt).toContain('继续')
    expect(prompt).not.toContain('补充：先跑测试')
    expect((await bench.state()).deliveries!.filter(row => row.memberId === kimi.id).map(row => [row.text, row.status]))
      .toEqual([['旧活', 'cancelled'], ['补充：先跑测试', 'queued'], ['继续', 'running']])
    expect(roomEvents(room).some(event => event.type === 'room/delivery-state' && (event.data.text === MERGED_BACKLOG_TEXT || event.data.text === SUPERSEDED_BACKLOG_TEXT))).toBe(false)
  })

  it('resolves task references', () => {
    const jobs = [{ id: 'a', number: 1 }, { id: 'b', number: 2 }] as never
    expect([resolveTaskRef(jobs, 'new'), resolveTaskRef(jobs, '2'), resolveTaskRef(jobs, '任务 1'), resolveTaskRef(jobs, '#2'), resolveTaskRef(jobs, '7')])
      .toEqual(['new', 'b', 'a', 'b', undefined])
  })
})
