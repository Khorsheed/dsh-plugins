import { describe, expect, it, vi } from 'vitest'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { LocalAgentMemberContext } from '../src/types.ts'
import {
  LOCAL_AGENT_ACTIVITY_ID, localAgentActivityItems, observeLocalAgentActivity,
  type LocalAgentActivityActions, type LocalAgentActivityObservationOptions,
} from '../src/client/session-panel-activity.ts'

const sid = (value: string): SessionId => value as SessionId
const t = ((key: string) => key) as LocalAgentActivityActions['t']

function listState(externalRunning = false): SessionListState {
  return {
    byId: {
      external: {
        id: sid('external'), title: 'External session', running: externalRunning, updatedAt: 300,
        origin: 'subagent', parentId: sid('root'),
        projectionValues: {
          tokenUsage: { uncachedInputTokens: 3, outputTokens: 4, cacheReadTokens: 1, cacheWriteTokens: 2 },
          subagentTiming: { settledMs: 0, active: { since: 120, through: 130 } },
        },
      },
      deep: {
        id: sid('deep'), running: false, updatedAt: 450,
        projectionValues: { subagentTiming: { settledMs: 200, lastTurnCompleted: true, lastTurnEndedAt: 450 } },
      },
      facade: {
        id: sid('facade'), title: 'Caller delivered run', running: false, updatedAt: 150,
        origin: 'subagent', parentId: sid('root'),
        projectionValues: { subagentTiming: { settledMs: 0, active: { since: 140, through: 150 } } },
      },
      native: {
        id: sid('native'), title: 'Native child', running: true, updatedAt: 300,
        origin: 'subagent', parentId: sid('root'), subagent: { address: { mode: 'one-shot' } },
      },
    },
    projectionsBySession: {
      root: {
        state: 'ready',
        values: {
          subagentCatalog: [
            { id: sid('external'), mode: 'external', label: 'Review the changes', name: 'kimi-cli', createdAt: 100 },
            { id: sid('native'), mode: 'one-shot', label: 'Native child', createdAt: 110 },
          ],
        },
      },
      native: {
        state: 'ready',
        values: { subagentCatalog: [{ id: sid('deep'), mode: 'external', label: 'Nested external', createdAt: 200 }] },
      },
    },
  } as unknown as SessionListState
}

function actions(readContext: LocalAgentActivityActions['readContext']): LocalAgentActivityActions {
  return {
    readContext,
    openHandler: (child, parent) => () => [child, parent],
    stopHandler: () => async () => true,
    t,
  }
}

describe('local-agent Session panel activity', () => {
  it('maps only external runs, with usage, navigation and real stop results', async () => {
    const items = localAgentActivityItems(listState(), sid('root'), actions(id => ({
      provider: 'kimi-cli', harnessDisplayName: 'Kimi Code', state: id === 'deep' ? 'idle' : 'running',
    })))
    expect(items.map(item => item.id)).toEqual(['external', 'deep', 'facade'])
    expect(items[0]).toMatchObject({
      status: 'running', text: 'Review the changes', time: 120,
      details: { description: ['kimi-cli', 'Kimi Code'], usage: { tokens: 10 } },
    })
    expect(items[1]).toMatchObject({
      status: 'done', time: 450, weight: 0, details: { usage: { durationMs: 200 } },
    })
    expect(items[0]?.details?.usage?.durationMs).toBeUndefined()
    expect(items.every(item => item.mergePriority === 10)).toBe(true)
    expect(items[2]).toMatchObject({ id: 'facade', status: 'running', time: 140 })
    await expect(items[0]?.onStop?.()).resolves.toBe(true)
    expect(items[0]?.action).toEqual({ kind: 'goto', onClick: expect.any(Function) })
    if (items[0]?.action?.kind === 'goto') expect(items[0].action.onClick()).toEqual([sid('external'), sid('root')])
  })

  it('requires family membership for caller-delivered children instead of trusting lineage alone', () => {
    expect(localAgentActivityItems(listState(), sid('root'), actions(() => null))).toEqual([])
  })

  it('does not infer a running member when the family no longer has a record or has not answered yet', () => {
    const list = listState(true)
    expect(localAgentActivityItems(list, sid('root'), actions(() => null))).toEqual([])
    const [item] = localAgentActivityItems(list, sid('root'), actions(() => undefined))
    expect(item?.status).toBe('inactive')
    expect(item?.onStop).toBeUndefined()
  })

  it('memoizes snapshots, follows member state and releases every subscription', async () => {
    let list = listState()
    const listListeners = new Set<() => void>()
    const localeListeners = new Set<() => void>()
    const contextListeners = new Map<string, Set<() => void>>()
    const contextValues = new Map<string, LocalAgentMemberContext>()
    const subscriptions = new Map<string, number>()
    const sessions = {
      list: {
        getSnapshot: () => list,
        subscribe: (listener: () => void) => {
          listListeners.add(listener)
          return () => { listListeners.delete(listener) }
        },
      },
      refreshProjections: vi.fn(async (_id: SessionId) => {}),
    }
    const contexts = {
      get: (id: string) => contextValues.get(id),
      subscribe: (id: string, listener: () => void) => {
        const listeners = contextListeners.get(id) ?? new Set<() => void>()
        listeners.add(listener)
        contextListeners.set(id, listeners)
        subscriptions.set(id, (subscriptions.get(id) ?? 0) + 1)
        return () => {
          listeners.delete(listener)
          subscriptions.set(id, (subscriptions.get(id) ?? 0) - 1)
        }
      },
    }
    const options: LocalAgentActivityObservationOptions = {
      sessions: sessions as LocalAgentActivityObservationOptions['sessions'],
      contexts,
      locale: {
        getSnapshot: () => ({ revision: 0 }),
        subscribe: listener => {
          localeListeners.add(listener)
          return () => { localeListeners.delete(listener) }
        },
      },
      openHandler: actions(() => undefined).openHandler,
      stopHandler: actions(() => undefined).stopHandler,
      t,
    }
    const observed = observeLocalAgentActivity(sid('root'), options)
    expect(sessions.refreshProjections).not.toHaveBeenCalled()
    const notify = vi.fn()
    const dispose = observed.subscribe(notify)
    expect(sessions.refreshProjections.mock.calls.map(call => call[0])).toEqual([sid('root'), sid('native')])
    expect([...subscriptions.entries()]).toEqual([['external', 1], ['deep', 1], ['facade', 1]])
    const initial = observed.getSnapshot()
    expect(observed.getSnapshot()).toBe(initial)
    expect(initial.map(item => item.status)).toEqual(['inactive', 'done', 'inactive'])

    contextValues.set('external', { provider: 'kimi-cli', state: 'running' })
    for (const listener of contextListeners.get('external') ?? []) listener()
    expect(observed.getSnapshot()[0]?.status).toBe('running')
    expect(notify).toHaveBeenCalledTimes(1)
    for (const listener of listListeners) listener()
    expect(observed.getSnapshot()[0]?.onStop).toBe(observed.getSnapshot()[0]?.onStop)

    const changed = { ...list }
    list = changed
    for (const listener of listListeners) listener()
    expect(observed.getSnapshot()).not.toBe(initial)

    const notificationsBeforeDispose = notify.mock.calls.length
    dispose()
    expect([...subscriptions.values()]).toEqual([0, 0, 0])
    expect(listListeners.size).toBe(0)
    expect(localeListeners.size).toBe(0)
    for (const listener of contextListeners.get('external') ?? []) listener()
    expect(notify).toHaveBeenCalledTimes(notificationsBeforeDispose)
  })

  it('prefers the durable member label and records a Room source without using the workspace as a name', () => {
    const items = localAgentActivityItems(listState(), sid('root'), actions(id => id === 'facade'
      ? { provider: 'acceptance-cli', label: 'tester', caller: 'room', state: 'running' }
      : undefined))
    expect(items[2]).toMatchObject({
      text: 'tester',
      mergePriority: 10,
      details: { description: ['activity.source.room'] },
    })
  })

  it('has an activity id distinct from the official jobs and subagent sections', () => {
    expect(LOCAL_AGENT_ACTIVITY_ID).not.toBe('background-jobs')
    expect(LOCAL_AGENT_ACTIVITY_ID).not.toBe('subagents')
  })
})
