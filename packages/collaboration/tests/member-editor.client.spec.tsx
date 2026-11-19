// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MembershipPanel } from '../src/client/members-ui.tsx'
import { emptyGrant } from '../src/access/permissions.ts'

afterEach(cleanup)

it('restores each account’s grant and starts a new member with empty resources', async () => {
  const accounts = ['Alice', 'Bob'].map(name => ({ name, account: { providerId: 'test', tenantId: 'team', subjectId: name } }))
  const grant = { ...emptyGrant(), permissions: ['settings.write'], settings: ['theme'], workspaces: ['project'] }
  const alice = { ...accounts[0], id: 'alice', grant, expiresAt: new Date(2030, 5, 15, 12, 0).getTime() }
  const context = { accounts, accountSource: 'test', canManage: true, state: { enabled: true, members: [alice] },
    workspaces: [{ name: '游戏 A', id: 'project' }], settings: ['theme'] }
  const call = vi.fn().mockResolvedValue({ ok: true, value: context })
  render(<MembershipPanel ctx={{ get: () => ({ rpc: { call } }) }} />)
  fireEvent.click(await screen.findByText('编辑 Alice 的权限'))
  const select = screen.getByLabelText('协作账号') as HTMLSelectElement
  const expiry = screen.getByLabelText('授权到期时间') as HTMLInputElement
  expect(expiry.value).toBe('2030-06-15T12:00')
  fireEvent.change(select, { target: { value: select.options[2]!.value } })
  expect(expiry.value).toBe('')
  expect((screen.getByLabelText('游戏 A') as HTMLInputElement).checked).toBe(false)
  expect((screen.getByLabelText('修改指定设置') as HTMLInputElement).checked).toBe(false)
  expect(within(screen.getByLabelText('本次授权')).getByText('Bob 将获得的权限')).toBeTruthy()
  fireEvent.change(select, { target: { value: select.options[1]!.value } })
  expect((screen.getByLabelText('游戏 A') as HTMLInputElement).checked).toBe(true)
  expect((screen.getByLabelText('theme') as HTMLInputElement).checked).toBe(true)
  expect(expiry.value).toBe('2030-06-15T12:00')
})
