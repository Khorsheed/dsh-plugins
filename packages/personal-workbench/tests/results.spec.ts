import { expect, it, vi } from 'vitest'
import { deliveries, resolveDelivery } from '../src/client/results.ts'

const request = { type: 'user/message', data: { source: { kind: 'room-help', room: 'pa', help: 'job' } } }
const call = { type: 'tool/call', data: { name: 'library_quiz', callId: 'call' } }
const content = [{ type: 'text', text: '⟦dsh-nav⟧{"kind":"library","params":{"view":"quiz","quizId":"q"}}' }]
const result = { type: 'tool/result', data: { message: { source: { callId: 'call' }, content } } }
const events = [request, call, result]

it('associates writes only with their actual task and tool call', () => {
  expect(deliveries(events, 'pa', 'job')).toEqual([{ tool: 'library_quiz', content }])
  expect(deliveries(events, 'pa', 'other')).toEqual([])
  expect(deliveries(events, 'other', 'job')).toEqual([])
  expect(deliveries([request, result], 'pa', 'job')).toEqual([])
  expect(deliveries([...events, request], 'pa', 'job')).toEqual([])
  expect(deliveries([request, call, { type: 'turn/end', data: {} }, result], 'pa', 'job')).toEqual([])
  expect(deliveries([request, call, { ...result, type: 'assistant/message' }], 'pa', 'job')).toEqual([])
  expect(deliveries([request, call, { ...result, data: { message: { ...result.data.message, isError: true } } }], 'pa', 'job')).toEqual([])
})

it('revalidates the project through its provider, releasing the hidden reference even after a stale result', async () => {
  const release = vi.fn()
  const entries = events.map(event => ({ type: 'event', event }))
  const assistant = { current: () => 'pa', retain: () => ({ release, binding: { eventSource: { getSnapshot: () => ({ entries }) } } }) }
  const task = { id: 'job', state: 'replied', target: { sessionId: 'coach' } }
  const host = { ids: () => ['coach'], valid: () => true, preset: () => 'dsh-learning' }
  const project = { sessionId: 'coach', result: () => ({ label: 'Quiz', prepare: async () => ({ view: 'quiz', quizId: 'q' }) }) }
  const provider = { preset: 'dsh-learning', factory: 'panel', list: async () => [project] }
  const open = () => resolveDelivery(host as never, [provider as never], assistant as never, task as never, new AbortController().signal)
  expect(await open()).toMatchObject({ project, params: { quizId: 'q' } })
  project.sessionId = 'replacement'
  expect(await open()).toBeUndefined()
  expect(release).toHaveBeenCalledTimes(2)
})
