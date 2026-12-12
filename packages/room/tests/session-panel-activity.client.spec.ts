import { describe, expect, it, vi } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { RoomState } from '../src/types.ts'
import {
  ROOM_ACTIVITY_ID, observeRoomActivity, roomActivityItems, type RoomActivityActions,
} from '../src/client/session-panel-activity.ts'

const sid = (value: string): SessionId => value as SessionId
const t = ((key: string, params?: Record<string, unknown>) => `${key}:${params?.member ?? ''}`) as RoomActivityActions['t']

function state(): { -readonly [K in keyof RoomState]: RoomState[K] } {
  return {
    members: [
      { id: 'ada', name: 'Ada', kind: 'cli', provider: 'kimi-cli', invitedBy: 'human', childSessionId: sid('child-ada') },
      { id: 'main', name: 'Main', kind: 'main-agent', invitedBy: 'human' },
    ],
    relays: [], tasks: [], runs: [],
    deliveries: [{
      id: 'run-ada', dispatchSeq: 1, memberId: 'ada', status: 'running', origin: 'human',
      text: 'Inspect the\nworkspace', queuedAt: 80, startedAt: 100,
    }],
    executions: [{
      id: 'run-ada', runId: 'run-ada', member: 'Ada', memberId: 'ada', childSessionId: sid('child-ada'),
      state: 'running', startedAt: 100, provider: 'kimi-cli', model: 'k2',
    }],
  }
}

function actions(): RoomActivityActions {
  return {
    openHandler: id => () => id,
    stopHandler: () => async () => true,
    t,
  }
}

describe('room Session panel activity', () => {
  it('maps pending questions to attention and keeps answering in the room', async () => {
    const current = state()
    current.askLog = [{ id: 'q1', member: 'Ada', questions: [], state: 'pending', runId: 'run-ada', time: 140 }]
    const [item] = roomActivityItems(current, sid('room'), actions())
    expect(item).toMatchObject({
      id: 'run-ada', status: 'attention', text: 'Inspect the workspace', time: 140,
      details: { statusText: 'question.waiting:Ada', description: ['Ada', 'kimi-cli', 'k2'] },
    })
    if (item?.action?.kind === 'goto') expect(item.action.onClick()).toBe(sid('room'))
    await expect(item?.onStop?.()).resolves.toBe(true)
    current.askLog = []
    const [running] = roomActivityItems(current, sid('room'), actions())
    expect(running?.status).toBe('running')
    if (running?.action?.kind === 'goto') expect(running.action.onClick()).toBe(sid('child-ada'))
  })

  it('maps queued, terminal, failed and canceled execution records with their real times', () => {
    const current = state()
    current.deliveries = [
      { id: 'queued', dispatchSeq: 1, memberId: 'ada', status: 'queued', origin: 'human', text: 'Wait', queuedAt: 20 },
      { id: 'done', dispatchSeq: 2, memberId: 'ada', status: 'done', origin: 'human', text: 'Done', queuedAt: 30, startedAt: 40, endedAt: 90 },
      { id: 'failed', dispatchSeq: 3, memberId: 'ada', status: 'failed', origin: 'human', text: 'Fail', queuedAt: 35, endedAt: 95, error: 'boom' },
    ]
    current.executions = [
      { id: 'done', member: 'Ada', memberId: 'ada', state: 'done', startedAt: 40, elapsedMs: 50, tokens: 11 },
      { id: 'failed', member: 'Ada', memberId: 'ada', state: 'failed', startedAt: 50, elapsedMs: 45 },
      { id: 'canceled', member: 'Ada', memberId: 'ada', state: 'cancelled', startedAt: 60, elapsedMs: 10 },
      { id: 'uncertain', member: 'Ada', memberId: 'ada', state: 'uncertain', startedAt: 70 },
    ]
    const items = roomActivityItems(current, sid('room'), actions())
    expect(items.map(item => [item.id, item.status, item.time])).toEqual([
      ['uncertain', 'failed', null], ['canceled', 'canceled', 70], ['failed', 'failed', 95],
      ['done', 'done', 90], ['queued', 'waiting', 20],
    ])
    expect(items.find(item => item.id === 'queued')?.onStop).toBeUndefined()
    expect(items.find(item => item.id === 'done')?.details?.usage).toEqual({ tokens: 11, durationMs: 50 })
    expect(items.find(item => item.id === 'failed')?.details?.description).toContain('boom')
    expect(items.find(item => item.id === 'uncertain')?.time).toBeNull()
    current.askLog = [{ id: 'legacy', member: 'Ada', questions: [], state: 'pending', time: 150 }]
    expect(roomActivityItems(current, sid('room'), actions()).every(item => item.status !== 'attention')).toBe(true)
  })

  it('memoizes, honors room visibility and releases only its own listeners', async () => {
    const current = state()
    const storeListeners = new Set<() => void>()
    const localeListeners = new Set<() => void>()
    let visible = false
    let revision = 0
    const observed = observeRoomActivity(sid('room'), {
      store: {
        getCached: () => current,
        ensure: vi.fn(async () => {}),
        subscribe: listener => {
          storeListeners.add(listener)
          return () => { storeListeners.delete(listener) }
        },
      },
      locale: {
        getSnapshot: () => ({ revision }),
        subscribe: listener => {
          localeListeners.add(listener)
          return () => { localeListeners.delete(listener) }
        },
      },
      visible: () => visible,
      ...actions(),
    })
    const notify = vi.fn()
    const dispose = observed.subscribe(notify)
    const empty = observed.getSnapshot()
    expect(empty).toEqual([])
    expect(observed.getSnapshot()).toBe(empty)
    for (const listener of storeListeners) listener()
    expect(observed.getSnapshot()).toBe(empty)
    expect(notify).toHaveBeenCalledTimes(1)

    visible = true
    for (const listener of storeListeners) listener()
    expect(observed.getSnapshot()).toHaveLength(1)
    const populated = observed.getSnapshot()
    revision += 1
    for (const listener of localeListeners) listener()
    expect(observed.getSnapshot()).not.toBe(populated)

    dispose()
    expect(storeListeners.size).toBe(0)
    expect(localeListeners.size).toBe(0)
  })

  it('does not reuse another plugin activity id', () => {
    expect(ROOM_ACTIVITY_ID).not.toBe('local-agent-runs')
    expect(ROOM_ACTIVITY_ID).not.toBe('background-jobs')
    expect(ROOM_ACTIVITY_ID).not.toBe('subagents')
  })
})
