// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { applyPeople } from '../src/client/people-ui.tsx'
import { MachineAccess, MembershipPanel } from '../src/client/members-ui.tsx'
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

it('opens the sharing machine from a closed invitation panel and keeps the switch on its card', async () => {
  let enabled = false
  const openSettings = vi.fn(), admissionChanged = vi.fn()
  const call = vi.fn(async (_channel, method, { args }) => {
    if (method.endsWith('/update')) enabled = args.request.enabled
    const state = { revision: 2, enabled, members: [] }
    return { ok: true, value: method.endsWith('/update') ? state : { host: { name: '云端游戏机' }, owner: true, canManage: true, workspaces: [], state } }
  })
  const ctx = { get: (id: string) => id === 'connection' ? { rpc: { call } } : id === 'collaborationPeopleUi' ? { admissionChanged } : undefined }
  const panel = render(<MembershipPanel ctx={ctx} onOpenSettings={openSettings} />)
  expect(await screen.findByText(/云端游戏机.*协作者接入已关闭/)).toBeTruthy()
  expect(screen.queryByText('宿主管理')).toBeNull()
  expect(screen.queryByRole('switch')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /前往开启/ }))
  expect(openSettings).toHaveBeenCalledOnce()
  panel.unmount()
  render(<MachineAccess ctx={ctx} />)
  fireEvent.click(await screen.findByRole('switch', { name: '允许协作者接入' }))
  await screen.findByText('已开启')
  expect(admissionChanged).toHaveBeenCalledOnce()
  expect(call.mock.calls.find(([, method]) => method.endsWith('/update'))?.[2].args.request).toEqual({ revision: 2, action: 'enable', enabled: true })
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
  expect(await screen.findByText(enabled ? /1 人/ : /协作者接入已关闭/)).toBeTruthy()
  expect(screen.getByText('管理员')).toBeTruthy()
  expect(screen.queryAllByRole('button', { name: '邀请协作者' })).toHaveLength(enabled ? 3 : 0)
})

it('attributes owner messages to the profile in effect when the host recorded the message', async () => {
  const sources = [{ kind: 'user' }, { kind: 'user' }, { kind: 'user' }]
  const nodes = sources.map((source, i) => ({ data: { kind: 'user', source, time: i * 1000 } }))
  const state = { available: true, people: [{ label: 'Bob' }], additionalAccess: false,
    ownerProfiles: [{ name: 'Alice', avatar: '🌙', since: 100 }, { name: 'Alice QA', avatar: '🎮', since: 2000 }] }
  let Author: React.ComponentType<any> | undefined
  const scope = {
    connection: { rpc: { call: async () => ({ ok: true, value: state }) } },
    get: () => ({ binding: () => ({ target: () => ({ getSnapshot: () => ({ nodes }) }) }) }), provide: () => {}, inject: () => {},
    slots: {
      inject: (key: string, callback: () => void) => { if (key === 'conversation.chat.user.before') callback() },
      register: (_slot: unknown, renderer: React.ComponentType<any>) => { Author = renderer },
    },
  }
  applyPeople({ inject: (_keys: string[], apply: (ctx: unknown) => void) => apply(scope) })
  if (!Author) throw Error('Missing message author')
  const Label = Author
  render(<>{sources.map((source, i) => <Label key={i} sessionId="s" source={source} matched={{ name: '管理员', host: true }} />)}</>)
  await screen.findByText('管理员')
  expect(screen.getByText('Alice')).toBeTruthy()
  expect(screen.getByText('Alice QA')).toBeTruthy()
})
