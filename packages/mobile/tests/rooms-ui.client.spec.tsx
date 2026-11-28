// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MobileRoomNavigation, openMobileMembers } from '../src/client/MobileRooms.tsx'
import { MobileRooms, type RoomMembersUi } from '../src/client/rooms.ts'
import type { NavigationCapabilities } from '../src/client/navigation.ts'
import { en } from '../src/client/locales.ts'
const instances: MobileRooms[] = []
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
})
afterEach(() => { cleanup(); instances.splice(0).forEach(r => r.dispose()); vi.useRealTimers(); vi.restoreAllMocks() })
function fixture(options: { ordinary?: boolean; failFirst?: boolean; membersUi?: RoomMembersUi } = {}) {
  let members = [{ name: 'main', kind: 'main-agent' }, { name: 'ada', kind: 'cli', provider: 'codex-local', childSessionId: 'child-1' }]
  const openSession = vi.fn(), invite = vi.fn(async (request: Record<string, unknown>) => {
    members = [...members, { name: request.name as string, kind: 'cli' }]
    return { ok: true, value: { ok: true, value: { name: request.name } } }
  }), updateMember = vi.fn().mockResolvedValue({ ok: true, value: { ok: true, value: {} } })
  const getState = vi.fn(async () => {
    if (options.failFirst && getState.mock.calls.length === 1) return { ok: false }
    if (options.ordinary) return { ok: true, value: { ok: false, error: { code: 'not-a-room' } } }
    return { ok: true, value: { ok: true, value: { members, runs: [] } } }
  })
  const rooms = new MobileRooms(() => ({
    getState, invite, updateMember,
    listProviders: async () => ({ ok: true, value: { localAgentAvailable: true, providers: [{ provider: 'codex-local', displayName: 'Codex', authenticated: true }] } }),
  })); instances.push(rooms)
  rooms.setMembersUi(options.membersUi)
  const state = { ids: ['room-1'], byId: { 'room-1': { id: 'room-1', retainedBy: { mainView: 1 } } } }
  const navigation = { sessions: { list: { getSnapshot: () => state, subscribe: () => () => {} } }, workspace: { openSession } } as unknown as NavigationCapabilities
  render(<MobileRoomNavigation rooms={rooms} navigation={navigation} prepareNavigation={() => {}} t={key => en[key]}/>)
  return { openSession, invite, updateMember, getState }
}
it('opens the real child identity and distinguishes main from invitable members', async () => {
  const { openSession } = fixture(); fireEvent.click(await screen.findByRole('button', { name: en.members }))
  expect(screen.getByRole('button', { name: /main.*Main agent/ }).disabled).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: /ada.*codex-local/ }))
  expect(openSession).toHaveBeenCalledExactlyOnceWith('child-1')
})
it('opens the installed Room invite action, never a second mutation implementation', async () => {
  document.documentElement.setAttribute('data-dsh-mobile', '')
  const anchor = document.createElement('div'); anchor.innerHTML = '<div data-slot="main.conversation"><div data-slot="conversation.session.header.actions"><button aria-label="Invite agent">Invite agent</button></div></div>'; document.body.append(anchor)
  const action = vi.fn(); anchor.querySelector('button')!.onclick = action
  const { invite } = fixture(); fireEvent.click(await screen.findByRole('button', { name: en.members }))
  fireEvent.click(screen.getByRole('button', { name: en.inviteMember }))
  expect(action).toHaveBeenCalledOnce(); expect(invite).not.toHaveBeenCalled()
  anchor.remove(); document.documentElement.removeAttribute('data-dsh-mobile')
})

it('opens the Room invitation for an eligible ordinary session without a header button', async () => {
  const invite = vi.fn((_sessionId: string, onClose: () => void) =>
    <button onClick={onClose}>Close invitation</button>)
  const { getState } = fixture({
    ordinary: true,
    membersUi: { canInvite: () => true, invite, edit: async () => null },
  })
  await act(async () => {})
  act(() => { openMobileMembers('room-1', true) })
  fireEvent.click(await screen.findByRole('button', { name: 'Close invitation' }))
  expect(invite).toHaveBeenCalledExactlyOnceWith('room-1', expect.any(Function))
  expect(screen.queryByRole('button', { name: 'Close invitation' })).toBeNull()
  expect(getState).toHaveBeenCalledTimes(2)
})

it('opens and closes the Room editor without a conversation tab', async () => {
  const edit = vi.fn(async (_sessionId: string, _name: string, onClose: () => void) =>
    <button onClick={onClose}>Close Room editor</button>)
  const { getState } = fixture({ membersUi: { edit } })
  const shortcut = await screen.findByRole('button', { name: en.members })
  expect(shortcut.hasAttribute('data-mobile-member-editor')).toBe(true)
  fireEvent.click(shortcut)
  fireEvent.click(screen.getByRole('button', { name: new RegExp(en.memberSettings + ' ada') }))
  fireEvent.click(await screen.findByRole('button', { name: 'Close Room editor' }))
  expect(edit).toHaveBeenCalledExactlyOnceWith('room-1', 'ada', expect.any(Function))
  expect(screen.queryByRole('button', { name: 'Close Room editor' })).toBeNull()
  expect(getState).toHaveBeenCalledTimes(2)
})

it('does not poll ordinary sessions and only revalidates them on an explicit resume', async () => {
  vi.useFakeTimers()
  const { getState } = fixture({ ordinary: true })
  await act(async () => { await vi.advanceTimersByTimeAsync(0) })
  expect(getState).toHaveBeenCalledOnce()
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
  expect(getState).toHaveBeenCalledOnce()
  window.dispatchEvent(new Event('dsh-mobile-foreground'))
  await act(async () => { await vi.advanceTimersByTimeAsync(0) })
  expect(getState).toHaveBeenCalledTimes(2)
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
  expect(getState).toHaveBeenCalledTimes(2)
})

it('keeps the existing cadence for a real room and skips background reads', async () => {
  vi.useFakeTimers()
  const { getState } = fixture()
  await act(async () => { await vi.advanceTimersByTimeAsync(0) })
  expect(getState).toHaveBeenCalledOnce()
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  await act(async () => { await vi.advanceTimersByTimeAsync(7_000) })
  expect(getState).toHaveBeenCalledOnce()
  hidden.mockReturnValue(false)
  window.dispatchEvent(new Event('dsh-mobile-foreground'))
  await act(async () => { await vi.advanceTimersByTimeAsync(7_000) })
  expect(getState).toHaveBeenCalledTimes(2)
  await act(async () => { await vi.advanceTimersByTimeAsync(7_000) })
  expect(getState).toHaveBeenCalledTimes(3)
})

it('backs off an unknown transport failure and resumes the room cadence after recovery', async () => {
  vi.useFakeTimers()
  const { getState } = fixture({ failFirst: true })
  await act(async () => { await vi.advanceTimersByTimeAsync(0) })
  expect(getState).toHaveBeenCalledOnce()
  await act(async () => { await vi.advanceTimersByTimeAsync(6_999) })
  expect(getState).toHaveBeenCalledOnce()
  await act(async () => { await vi.advanceTimersByTimeAsync(1) })
  expect(getState).toHaveBeenCalledTimes(2)
  await act(async () => { await vi.advanceTimersByTimeAsync(7_000) })
  expect(getState).toHaveBeenCalledTimes(3)
})
