// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { applyPeople } from '../src/client/people-ui.tsx'
import { MembershipPanel } from '../src/client/members-ui.tsx'
import { emptyGrant } from '../src/access/permissions.ts'

afterEach(cleanup)
function mount(initialSessionId?: string) {
  const accounts = ['Alice', 'Bob'].map(name => ({ name, account: { providerId: 'test', tenantId: 'team', subjectId: name } }))
  const grant = { ...emptyGrant(), permissions: ['settings.write'], settings: ['theme'], memberWorkspaces: ['project'] }
  const alice = { ...accounts[0], id: 'alice', grant, expiresAt: new Date(2030, 5, 15, 12).getTime() }
  const state = { revision: 4, enabled: true, members: [alice] }
  const context = { owner: true, accounts, accountSource: 'test', canManage: true, state,
    workspaces: [{ name: '游戏 A', id: 'project', sessions: [{ id: 'blank', name: 'blank' }, { id: 's', name: '试玩会' }, { id: 'untitled', name: 'untitled' }] }], settings: ['theme'] }
  const call = vi.fn(async (_channel, method, _args) => ({ ok: true, value: method.endsWith('/context') ? context : state }))
  const snapshot = { byId: { blank: { blank: true }, s: { blank: false, title: '试玩会' }, untitled: { blank: false } } }
  const sessions = { list: { subscribe: () => () => {}, getSnapshot: () => snapshot } }
  render(<MembershipPanel initialSessionId={initialSessionId} ctx={{ get: (key: string) => key === 'sessions' ? sessions : { rpc: { call } } }} />)
  return { call, grant }
}
it('removes one workspace membership while preserving unrelated settings and expiry', async () => {
  const { call } = mount()
  fireEvent.click(await screen.findByText('撤销此工作区授权'))
  await waitFor(() => expect(call.mock.calls.at(-1)?.[2].args.request).toMatchObject({ action: 'unshare', id: 'alice', resource: 'project', scope: 'memberWorkspaces' }))
})
it('creates a one-use session invitation without collecting an account', async () => {
  const { call } = mount()
  fireEvent.click(await screen.findByText('会话分享'))
  expect(Array.from((screen.getByLabelText('会话') as HTMLSelectElement).options, option => option.text)).toEqual(['试玩会', '未命名会话'])
  fireEvent.click(screen.getByText('邀请协作者'))
  expect(screen.queryByLabelText('协作账号')).toBeNull()
  fireEvent.click(screen.getByText('创建邀请链接'))
  await waitFor(() => expect(call.mock.calls.at(-1)?.[2].args.request).toMatchObject({ action: 'invite', kind: 'session', resource: 's', singleUse: true }))
})

it('keeps sharing from a conversation bound to that conversation', async () => {
  const { call } = mount('untitled')
  await screen.findByRole('heading', { name: '未命名会话' })
  expect(call.mock.calls[0]?.[2].args.request).toMatchObject({ view: 'panel', sessionId: 'untitled', includeTitles: false })
  expect(screen.queryByRole('tablist')).toBeNull()
  expect(screen.queryByRole('combobox', { name: '会话' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '创建邀请链接' }))
  await waitFor(() => expect(call.mock.calls.at(-1)?.[2].args.request).toMatchObject({
    kind: 'session', resource: 'untitled', singleUse: true,
  }))
})

it.each([false, true])('gates roster and toolbar invitations on host admission (%s)', async enabled => {
  const actions: React.ComponentType<{ sessionId: string }>[] = []
  let People: React.ComponentType<{ sessionId: string }> | undefined
  const scope = {
    connection: { rpc: { call: async () => ({ ok: true, value: { available: enabled, people: [], additionalAccess: false } }) } },
    get: (key: string) => key === 'remote.room' ? { getParticipants: async () => ({ ok: true, value: { available: true, people: [], additionalAccess: false } }) } : undefined, provide: () => {}, inject: () => {},
    slots: {
      inject: (name: string, register: () => void) => { register() },
      register: (slot: { id: string }, component: NonNullable<typeof People>) => {
        if (slot.id === 'collaboration-people') People = component
        if (slot.id === 'collaboration-session-share') actions.push(component)
      },
    },
  }
  applyPeople({ inject: (_keys: string[], apply: (ctx: unknown) => void) => apply(scope) })
  if (!People) throw Error('Missing members view')
  render(<><People sessionId="ordinary" />{actions.map((Action, i) => <Action key={i} sessionId="ordinary" />)}</>)
  expect(await screen.findByText(enabled ? /还没有其他协作者/ : /成员接入已关闭/)).toBeTruthy()
  expect(screen.getByText('宿主用户')).toBeTruthy()
  expect(screen.queryAllByRole('button', { name: '邀请协作者' })).toHaveLength(enabled ? 3 : 0)
})
