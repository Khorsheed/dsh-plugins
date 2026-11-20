// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MembershipPanel } from '../src/client/members-ui.tsx'
import { emptyGrant } from '../src/access/permissions.ts'

afterEach(cleanup)
function mount(initialSessionId?: string) {
  const accounts = ['Alice', 'Bob'].map(name => ({ name, account: { providerId: 'test', tenantId: 'team', subjectId: name } }))
  const grant = { ...emptyGrant(), permissions: ['settings.write'], settings: ['theme'], memberWorkspaces: ['project'] }
  const alice = { ...accounts[0], id: 'alice', grant, expiresAt: new Date(2030, 5, 15, 12).getTime() }
  const state = { revision: 4, enabled: true, members: [alice] }
  const context = { owner: !!initialSessionId, accounts, accountSource: 'test', canManage: true, state,
    workspaces: [{ name: '游戏 A', id: 'project', sessions: [{ id: 'blank', name: 'blank' }, { id: 's', name: '试玩会' }, { id: 'untitled', name: 'untitled' }] }], settings: ['theme'] }
  const call = vi.fn(async (_channel, method, _args) => ({ ok: true, value: method.endsWith('/update') ? state : context }))
  const snapshot = { byId: { blank: { blank: true }, s: { blank: false, title: '试玩会' }, untitled: { blank: false } } }
  const sessions = { list: { subscribe: () => () => {}, getSnapshot: () => snapshot } }
  render(<MembershipPanel initialSessionId={initialSessionId} ctx={{ get: (key: string) => key === 'sessions' ? sessions : { rpc: { call } } }} />)
  return { call, grant }
}
it('removes one workspace membership while preserving unrelated settings and expiry', async () => {
  const { call, grant } = mount()
  fireEvent.click(await screen.findByText('编辑 Alice 的权限'))
  expect((screen.getByLabelText('授权到期时间') as HTMLInputElement).value).toBe('2030-06-15T12:00')
  fireEvent.click(screen.getByRole('checkbox', { name: '游戏 A' }))
  fireEvent.click(screen.getByText('保存成员授权'))
  await waitFor(() => expect(call.mock.calls.at(-1)?.[2].args.request.grant).toEqual({ ...grant, memberWorkspaces: [] }))
})
it('invites a new account to one session without workspace or host access', async () => {
  const { call } = mount()
  fireEvent.click(await screen.findByText('会话分享'))
  expect(Array.from((screen.getByLabelText('会话') as HTMLSelectElement).options, option => option.text)).toEqual(['试玩会', '未命名会话'])
  fireEvent.click(screen.getByText('分享会话'))
  const select = screen.getByLabelText('协作账号') as HTMLSelectElement
  fireEvent.change(select, { target: { value: select.options[2]!.value } })
  expect((screen.getByLabelText('授权到期时间') as HTMLInputElement).value).toBe('')
  fireEvent.click(screen.getByText('保存成员授权'))
  await waitFor(() => expect(call.mock.calls.at(-1)?.[2].args.request.grant).toEqual({ ...emptyGrant(), sharedSessions: ['s'] }))
})

it('keeps sharing from a conversation bound to that conversation', async () => {
  const { call } = mount('untitled')
  await screen.findByRole('heading', { name: '未命名会话' })
  expect(screen.queryByRole('tablist')).toBeNull()
  expect(screen.queryByRole('combobox', { name: '会话' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '邀请协作者' }))
  fireEvent.click(screen.getByRole('button', { name: '创建邀请链接' }))
  await waitFor(() => expect(call.mock.calls.at(-1)?.[2].args.request).toMatchObject({
    kind: 'session', resource: 'untitled', singleUse: true,
  }))
})
