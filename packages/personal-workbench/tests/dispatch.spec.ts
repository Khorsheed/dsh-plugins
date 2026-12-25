import { expect, it, vi } from 'vitest'
import { dispatch, hasWork } from '../src/dispatch.ts'
import { ProjectCatalog } from '../src/catalog.ts'
import { taskRequest } from '../src/tool.ts'

const job = { mode: 'learning', id: 'math/algebra', station: 'bridge' }
const signal = new AbortController().signal

function fixture(ids: string[] = ['coach']) {
  const catalog = new ProjectCatalog()
  const bind = vi.fn(async (id: string) => { ids.push(id); return true })
  const task = { preset: 'dsh-learning', sessions: ids, bind, continuity: { tool: 'library_notes', field: 'node', value: 'bridge' },
    async prepare(station?: string) { return station === 'bridge' ? 'library_quiz node=bridge' : undefined } }
  catalog.register({ mode: 'learning', async list() { return [{ id: job.id, title: 'Math', task }] } })
  const host = {
    list: vi.fn(async () => ids.map(id => ({ id, preset: task.preset }))),
    create: vi.fn(async () => 'new'),
    send: vi.fn(async () => 'queued'),
  }
  return { catalog, host, bind }
}

it('only admits a direct first task call and strips the other desk project', () => {
  const source = { kind: 'user', rpcId: 'owner' }
  const events = [{ type: 'turn/start', data: {} }, { type: 'user/message', data: { source,
    content: [{ type: 'text', text: '> [Workbench] {"project":"neuroscience"} \n出衔接站题目' }] } },
  { type: 'tool/call', data: { name: 'personal_task', callId: 'first' } }]
  expect(taskRequest(events, 'first')?.text).toBe('出衔接站题目')
  expect(taskRequest(events, 'other')).toBeUndefined()
  source.kind = 'room-help'
  expect(taskRequest(events, 'first')).toBeUndefined()
})

it('reuses the coach and scopes discovery to the current request', async () => {
  const { catalog, host } = fixture()
  catalog.record(host, 'one', [job])
  expect(catalog.discovered(host, 'two', job)).toBe(false)
  expect(catalog.discovered(host, 'one', job)).toBe(true)
  await dispatch(catalog, job, '出题', host, signal)
  expect(host.create).not.toHaveBeenCalled()
  expect(host.send).toHaveBeenCalledWith('coach', expect.stringContaining('node=bridge'))
})

it('binds a new worker before queueing and refuses stale agents, ambiguous bindings and unknown stations', async () => {
  const { catalog, host, bind } = fixture([])
  await dispatch(catalog, job, 'quiz', host, signal)
  expect(bind).toHaveBeenCalledWith('new')
  expect(host.send).toHaveBeenCalledTimes(1)
  host.list.mockResolvedValueOnce([{ id: 'new', preset: 'dsh-learning' }]).mockResolvedValueOnce([])
  await dispatch(catalog, job, 'quiz', host, signal)
  await dispatch(catalog, { ...job, station: 'wrong' }, 'quiz', host, signal)
  expect(host.send).toHaveBeenCalledTimes(1)
  const other = fixture(['a', 'b'])
  await dispatch(other.catalog, job, 'quiz', other.host, signal)
  expect(other.host.send).not.toHaveBeenCalled()
})

it('never accepts model-selected arbitrary routes and honors manual-only policy', async () => {
  const { catalog, host } = fixture()
  await dispatch(catalog, { ...job, specialist: true }, 'quiz', host, signal)
  catalog.policy.delegation = 'manual'
  await dispatch(catalog, job, 'quiz', host, signal)
  expect(host.send).not.toHaveBeenCalled()
  expect(host.create).not.toHaveBeenCalled()
})

it('picks the one bound coach that successfully wrote the station lesson', async () => {
  const { catalog, host } = fixture(['empty', 'coach'])
  const note = { type: 'tool-call', id: 'a', name: 'library_notes', arguments: '{"node":"bridge"}' }
  await dispatch(catalog, job, 'quiz', {
    ...host, async hasWork(id, hint) {
      return hasWork([
        { type: 'assistant/message', data: { message: { content: [note] } } },
        { type: 'tool/result', data: { message: { source: { callId: 'a' }, isError: id !== 'coach' } } },
      ], hint)
    },
  }, signal)
  expect(host.send).toHaveBeenCalledExactlyOnceWith('coach', expect.stringContaining('quiz'))
})

it('only allows the operator-configured specialist on a fresh worker', async () => {
  const { catalog, host } = fixture()
  catalog.policy.specialist = { provider: 'local', model: 'worker' }
  await dispatch(catalog, { ...job, specialist: true }, 'quiz', host, signal)
  expect(host.create).toHaveBeenCalledWith('dsh-learning', 'Math', catalog.policy.specialist)
  expect(host.send).toHaveBeenCalledWith('new', expect.stringContaining('quiz'))
})
