import { expect, it, vi } from 'vitest'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import { createMobileSessionRecovery, type MobileRecoverySessions } from '../src/client/sessionRecovery.ts'

function fixture(openState: 'open' | 'error' = 'error', current = true) {
  const state = {
    ids: current ? ['s1'] : [], byId: Object.fromEntries(current ? [['s1', { id: 's1', retainedBy: { mainView: 1 } }]] : []),
    phase: 'ready', projectionsBySession: {},
  } as SessionListState
  const release = vi.fn(), ready = Promise.resolve({})
  const sessions = {
    list: { getSnapshot: () => state },
    refresh: vi.fn(async () => {}),
    binding: vi.fn(() => ({ session: { getSnapshot: () => ({ openState }) } })),
    retain: vi.fn(() => ({ ready, release })),
  } as unknown as MobileRecoverySessions
  return { sessions, release }
}

it('refreshes authoritative running state and reopens only an errored current follow', async () => {
  const f = fixture()
  await createMobileSessionRecovery(() => f.sessions)()
  expect(f.sessions.refresh).toHaveBeenCalledOnce()
  expect(f.sessions.retain).toHaveBeenCalledExactlyOnceWith('s1', { source: 'mobileRecovery' })
  expect(f.release).toHaveBeenCalledOnce()
})

it('leaves healthy follows and the absence of a main session alone', async () => {
  for (const f of [fixture('open'), fixture('error', false)]) {
    await createMobileSessionRecovery(() => f.sessions)()
    expect(f.sessions.refresh).toHaveBeenCalledOnce()
    expect(f.sessions.retain).not.toHaveBeenCalled()
  }
})

it('coalesces foreground requests and runs once more when a request arrives during refresh', async () => {
  const f = fixture('open')
  let first = Promise.withResolvers<void>()
  f.sessions.refresh = vi.fn().mockImplementationOnce(() => first.promise).mockResolvedValue(undefined)
  const recover = createMobileSessionRecovery(() => f.sessions)
  const one = recover(), two = recover()
  expect(f.sessions.refresh).toHaveBeenCalledOnce()
  first.resolve()
  await Promise.all([one, two])
  expect(f.sessions.refresh).toHaveBeenCalledTimes(2)
})

it('allows a later foreground request to retry a failed refresh', async () => {
  const f = fixture('open')
  f.sessions.refresh = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined)
  const recover = createMobileSessionRecovery(() => f.sessions)
  await expect(recover()).rejects.toThrow('offline')
  await recover()
  expect(f.sessions.refresh).toHaveBeenCalledTimes(2)
})

it('does not reopen a follow from a session scope replaced during refresh', async () => {
  const old = fixture()
  const latest = fixture()
  let sessions = old.sessions
  const pending = Promise.withResolvers<void>()
  old.sessions.refresh = vi.fn(() => pending.promise)
  const recover = createMobileSessionRecovery(() => sessions)
  const first = recover()
  sessions = latest.sessions
  const next = recover()
  pending.resolve()
  await Promise.all([first, next])
  expect(old.sessions.retain).not.toHaveBeenCalled()
  expect(latest.sessions.retain).toHaveBeenCalledExactlyOnceWith('s1', { source: 'mobileRecovery' })
})
