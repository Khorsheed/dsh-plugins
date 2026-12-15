import { expect, it, vi } from 'vitest'
import { assignment, delegationTool } from '../src/tool.ts'
import { assignmentRequest, DELEGATE, newTaskPrefix, PERSONAL } from '../src/personal.ts'
import { Assignments, type Link } from '../src/client/tasks.ts'
import type { SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'

const target = 'session-project'
const callId = 'call1'
const start = { type: 'turn/start', data: {} }
const call = { type: 'tool/call', data: { name: DELEGATE, callId } }
function request(id = target, text = 'please review') {
  return { type: 'user/message', data: {
    source: { kind: 'user', rpcId: assignmentRequest(id, 'nonce') },
    content: [{ type: 'text', text: '[Delegate] Physics\n' + text }],
  } }
}

function fixture(address = target) {
  const agent = { session: { id: 'personal', snapshotEvents: () => [start, request(address), call] } }
  const resolver = { listCandidates: vi.fn(async () => [{ sessionId: target }]) }
  const room = {
    ensureRoom: vi.fn<Parameters<typeof delegationTool>[0]['ensureRoom']>(async () => ({ ok: true })),
    askHelp: vi.fn(async () => 'receipt'),
  }
  const controller = {
    create: vi.fn(async () => ({ agentPreset: 'dsh-learning', sessionId: target })),
    rename: vi.fn(async () => {}),
  }
  const tool = delegationTool(room, resolver, () => controller)
  const abort = new AbortController()
  const execute = () => tool.execute({ session: 'other', text: 'do something else' }, { agent, callId, signal: abort.signal })
  return { execute, agent, controller, resolver, room, abort }
}

it('sends only the explicit human task and the selected session, ignoring model overrides', async () => {
  const { execute, room, controller, agent } = fixture()
  expect(await execute()).toEqual({ text: 'receipt' })
  expect(room.ensureRoom).toHaveBeenCalledWith('personal')
  expect(room.askHelp).toHaveBeenCalledExactlyOnceWith({ sessionId: 'personal', session: target, text: 'please review' }, agent)
  expect(controller.create).not.toHaveBeenCalled()
})

it('rejects plain prompts, non-owner input, repeated calls and stale or ambiguous turns', () => {
  const user = request()
  const run = (events: Parameters<typeof assignment>[0]) => assignment(events, callId)
  for (const source of [
    { kind: 'user', rpcId: 'normal-prompt' },
    { ...user.data.source, principal: { kind: 'member' } },
    { ...user.data.source, kind: 'retry' },
    { ...user.data.source, kind: 'room-help' },
  ]) {
    expect(run([start, { ...user, data: { ...user.data, source } }, call])).toBeUndefined()
  }
  expect(run([start, user, start, call])).toBeUndefined()
  expect(run([start, user, user, call])).toBeUndefined()
  expect(run([start, user, call, { type: 'turn/end', data: {} }])).toBeUndefined()
  expect(run([start, request(target, ' '), call])).toBeUndefined()
  expect(run([start, request(target, 'x'.repeat(4001)), call])).toBeUndefined()
  expect(assignment([start, user, call, { ...call, data: { name: DELEGATE, callId: 'second' } }], 'second')).toBeUndefined()
})

it('requires an exact resolver match and respects cancellation before Room side effects', async () => {
  const { resolver, execute, room } = fixture()
  resolver.listCandidates.mockResolvedValueOnce([{ sessionId: 'similar' }])
  await execute()
  const cancelled = fixture()
  cancelled.abort.abort()
  await expect(cancelled.execute()).rejects.toThrow()
  expect(cancelled.room.ensureRoom).not.toHaveBeenCalled()
  expect(room.ensureRoom).not.toHaveBeenCalled()
  expect(room.askHelp).not.toHaveBeenCalled()
})

it('does not duplicate delivery or dispatch a local assignment to a colliding machine', async () => {
  const { execute, room } = fixture()
  await Promise.all([execute(), execute()])
  expect(room.askHelp).toHaveBeenCalledOnce()
  const collision = fixture()
  collision.room.ensureRoom.mockResolvedValue({ ok: true, state: {
    linked: [{ sessionId: target, title: 'Remote project', machine: { name: 'remote' } }],
  } })
  await collision.execute()
  expect(collision.room.askHelp).not.toHaveBeenCalled()
})

it('creates only a requested task mode with no workspace inheritance and checks the actual preset', async () => {
  const { controller, room, execute } = fixture(newTaskPrefix + 'dsh-learning')
  await execute()
  expect(controller.create).toHaveBeenCalledExactlyOnceWith({ agentPreset: 'dsh-learning' })
  expect(room.askHelp).toHaveBeenCalledOnce()
  const mismatch = fixture(newTaskPrefix + 'dsh-writing')
  await mismatch.execute()
  expect(mismatch.room.askHelp).not.toHaveBeenCalled()
  for (const mode of [PERSONAL, '', 'standard', 'dsh-../invalid']) {
    const blocked = fixture(newTaskPrefix + mode)
    await blocked.execute()
    expect(blocked.controller.create).not.toHaveBeenCalled()
  }
})

function desk() {
  const prompt = vi.fn(async () => ({ ok: true }))
  const ref = { sessionId: 'personal', binding: { session: { prompt } } } as unknown as SessionReference
  const project = { id: 'book', objectId: 'course', title: 'Physics', sessionId: target, actions: [{ label: 'Open', prepare: vi.fn() }] }
  const list = vi.fn(async () => [project])
  const link: Link = { project, provider: { id: 'study', title: () => 'Study', kind: 'book', owner: 'library', list }, title: 'Coach', label: 'Physics' }
  const valid = vi.fn(() => true)
  const tasks = new Assignments({
    gateway: () => ({ getState: vi.fn() }), current: () => 'personal', valid, open: vi.fn(),
    modes: async () => [{ id: 'dsh-learning', label: 'Study' }],
  })
  const signal = new AbortController()
  const send = () => tasks.send(ref, link, '[Delegate]', 'Draft a quiz', 'abc', signal.signal)
  return { prompt, project, send, list, tasks, signal, valid, ref }
}

it('rechecks the binding, coalesces rapid clicks and queues on the personal chat only', async () => {
  const { prompt, send, list } = desk()
  const result = send()
  expect(await send()).toBe('invalid')
  expect(await result).toBe('accepted')
  expect(list).toHaveBeenCalledOnce()
  expect(prompt).toHaveBeenCalledExactlyOnceWith([{ type: 'text', text: '[Delegate] Physics\nDraft a quiz' }], 'queue', undefined, assignmentRequest(target, 'abc'))
})

it('rejects a rebound project, a changed selection or a closed editor before sending', async () => {
  const { send, list, prompt, project, signal, valid } = desk()
  list.mockResolvedValueOnce([{ ...project, objectId: 'different' }])
  expect(await send()).toBe('invalid')
  valid.mockReturnValueOnce(true).mockReturnValueOnce(false)
  expect(await send()).toBe('invalid')
  const opened = send()
  signal.abort()
  expect(await opened).toBe('invalid')
  expect(prompt).not.toHaveBeenCalled()
})

it('rejects a removed preset before prompting and never reports a failed receipt as delivered', async () => {
  const { tasks, ref, prompt, signal } = desk()
  const send = (id: string) => tasks.send(ref, { id, label: 'Study' }, '[Delegate]', 'test', 'nonce', signal.signal)
  expect(await send('dsh-other')).toBe('invalid')
  expect(prompt).not.toHaveBeenCalled()
  prompt.mockRejectedValueOnce(Error('offline'))
  expect(await send('dsh-learning')).toBe('unknown')
  expect(prompt.mock.calls[0]).toContain(assignmentRequest(newTaskPrefix + 'dsh-learning', 'nonce'))
})
