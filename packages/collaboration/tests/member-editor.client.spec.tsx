// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MembershipPanel } from '../src/client/members-ui.tsx'
import { emptyGrant } from '../src/access/permissions.ts'

afterEach(cleanup)
function mount() {
  const accounts = ['Alice', 'Bob'].map(name => ({ name, account: { providerId: 'test', tenantId: 'team', subjectId: name } }))
  const grant = { ...emptyGrant(), permissions: ['settings.write', 'canvas.read'], settings: ['theme'], workspaces: ['project'] }
  const alice = { ...accounts[0], id: 'alice', grant, expiresAt: new Date(2030, 5, 15, 12).getTime() }
  const state = { revision: 4, enabled: true, members: [alice] }
  const context = { accounts, accountSource: 'test', canManage: true, state,
    workspaces: [{ name: '游戏 A', id: 'project', sessions: [{ id: 's', name: '试玩会' }] }], settings: ['theme'] }
  const call = vi.fn(async (_channel, method, _args) => ({ ok: true, value: method.endsWith('/update') ? state : context }))
  render(<MembershipPanel ctx={{ get: () => ({ rpc: { call } }) }} />)
  return { call, grant }
}
it('preserves custom grants, unrelated host settings and expiry until an explicit upgrade is saved', async () => {
  const { call, grant } = mount()
  fireEvent.click(await screen.findByText('编辑 Alice 的权限'))
  expect((screen.getByLabelText('授权到期时间') as HTMLInputElement).value).toBe('2030-06-15T12:00')
  expect(screen.queryByLabelText('查看会话绑定画布的文字卡片')).toBeNull()
  fireEvent.click(screen.getByText('保存成员授权'))
  await waitFor(() => expect(call.mock.calls.at(-1)?.[2].args.request.grant).toEqual(grant))
  fireEvent.click(await screen.findByText('编辑 Alice 的权限'))
  fireEvent.click(screen.getByText('升级为工作区成员'))
  fireEvent.click(screen.getByText('保存成员授权'))
  await waitFor(() => expect(call.mock.calls.at(-1)?.[2].args.request.grant).toEqual({ ...grant, workspaces: [], memberWorkspaces: ['project'] }))
})
it('invites a new account to one session without workspace or host access', async () => {
  const { call } = mount()
  fireEvent.click(await screen.findByText('会话分享'))
  fireEvent.click(screen.getByText('分享会话'))
  const select = screen.getByLabelText('协作账号') as HTMLSelectElement
  fireEvent.change(select, { target: { value: select.options[2]!.value } })
  expect((screen.getByLabelText('授权到期时间') as HTMLInputElement).value).toBe('')
  fireEvent.click(screen.getByText('保存成员授权'))
  await waitFor(() => expect(call.mock.calls.at(-1)?.[2].args.request.grant).toEqual({ ...emptyGrant(), sessions: [], sharedSessions: ['s'] }))
})
