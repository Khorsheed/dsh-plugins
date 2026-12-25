// @vitest-environment jsdom
/** The members tab and the invite/edit dialog. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useSyncExternalStore } from 'react'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MembersView } from '../src/client/MembersView.tsx'
import { RoomStore, type RoomGateway } from '../src/client/room-store.ts'
import { zh } from '../src/client/locales.ts'
import { NAME_POOL, rollName } from '../src/client/name-pool.ts'
import type { LocalAgentModelInfo } from '@khorsheed/dsh-local-agent/types'
import type {
  MembersViewProps, RoomMembersInjected, RoomModelDirectory, RoomModelDirectoryState,
} from '../src/client/slots.ts'
import type { RoomProviderList, RoomState } from '../src/types.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const t = makeTranslate(zh)
const SESSION = 'room-1' as SessionId

const STATE: RoomState = {
  members: [
    { name: 'main', kind: 'main-agent', invitedBy: 'human' },
    { name: 'ada', kind: 'cli', provider: 'kimi', invitedBy: 'human', childSessionId: 'child-1' as SessionId, instructions: '后端' },
    { name: 'bill', kind: 'cli', provider: 'codex', invitedBy: 'agent', childSessionId: 'child-2' as SessionId },
    { name: 'cathy', kind: 'cli', provider: 'kimi', invitedBy: 'human' },
  ],
  relays: [],
  tasks: [],
  runs: [{ member: 'bill', state: 'running', startedAt: Date.now() }],
}

const PROVIDERS: RoomProviderList = {
  localAgentAvailable: true,
  providers: [
    { provider: 'kimi', displayName: 'Kimi Code', harness: 'kimi', authenticated: true },
    { provider: 'codex', displayName: 'Codex', harness: 'codex', authenticated: false },
  ],
}

interface Bench {
  face: RoomMembersInjected & {
    openSession: ReturnType<typeof vi.fn>
    removeMember: ReturnType<typeof vi.fn>
    restoreMember: ReturnType<typeof vi.fn>
    updateMember: ReturnType<typeof vi.fn>
    invite: ReturnType<typeof vi.fn>
    listProviders: ReturnType<typeof vi.fn>
    browseDirectory: ReturnType<typeof vi.fn>
    modelSurface: ReturnType<typeof vi.fn>
    memberModel: ReturnType<typeof vi.fn>
    setMemberModel: ReturnType<typeof vi.fn>
  }
}

/** A pickable model surface (settings layer effective, two choices). */
function modelInfo(over: Partial<LocalAgentModelInfo> = {}): LocalAgentModelInfo {
  return {
    effective: 'kimi-k2',
    source: 'settings',
    settings: 'kimi-k2',
    choices: ['kimi-k2', 'kimi-k1'],
    live: false,
    switchable: true,
    ...over,
  }
}

/** A stubbed official per-session directory (the main-agent card's hint source). */
function modelDirectory(over: Partial<RoomModelDirectoryState> = {}): RoomModelDirectory {
  const store = createSnapshotStore<RoomModelDirectoryState>({
    current: { provider: 'p1', model: 'm1' },
    groups: [
      { id: 'p1', name: 'Provider One', models: [{ id: 'm1', name: 'Model One' }] },
    ],
    status: 'ready',
    error: null,
    ...over,
  })
  return {
    store,
    load: vi.fn(async () => store.getSnapshot()),
    select: vi.fn(async () => ({ ok: true as const, value: undefined })),
  }
}

/** The member card carrying the given name. */
function cardOf(name: string): HTMLElement {
  return document.querySelector(`[data-member="${name}"]`) as HTMLElement
}

/** The edit dialog's model input (the edit-mode placeholder). */
function editModelInput(): HTMLInputElement {
  return screen.getByPlaceholderText(zh['invite.modelPlaceholderEdit']) as HTMLInputElement
}

/** Render the tab against a primed store and a vi.fn inject face. */
async function bench(options: {
  room?: boolean
  state?: RoomState
  sessionPreset?: string
  modeNames?: RoomMembersInjected['modeNames']
  providers?: RoomProviderList
  modelSurface?: LocalAgentModelInfo
  memberModel?: (child: string) => Promise<LocalAgentModelInfo | null | undefined>
  setMemberModel?: (child: string, model?: string) => Promise<{ ok: true } | { ok: false; error: string }>
  modelDirectory?: RoomModelDirectory
  listDirectory?: RoomMembersInjected['listDirectory']
  workspaceList?: RoomMembersInjected['workspaceList']
  renderMemberConfiguration?: RoomMembersInjected['renderMemberConfiguration']
  renderHarnessModelPicker?: RoomMembersInjected['renderHarnessModelPicker']
  renderMemberModelPicker?: RoomMembersInjected['renderMemberModelPicker']
  readMemberSelection?: RoomMembersInjected['readMemberSelection']
  saveMemberSelection?: RoomMembersInjected['saveMemberSelection']
} = {}): Promise<Bench> {
  const isRoom = options.room !== false
  const state = options.state ?? STATE
  const list = createSnapshotStore<{ current: SessionId | undefined }>({ current: undefined })
  const sessionList = createSnapshotStore({
    byId: options.sessionPreset === undefined ? {} : {
      [SESSION]: { projectionValues: { agentPreset: options.sessionPreset } },
    },
  })
  const useSessions = (<T,>(selector: (snapshot: ReturnType<typeof sessionList.getSnapshot>) => T): T =>
    // eslint-disable-next-line react-hooks/rules-of-hooks -- the framework hook contract, faked
    useSyncExternalStore(sessionList.subscribe, () => selector(sessionList.getSnapshot()))) as unknown as MembersViewProps['useSessions']
  const gateway: RoomGateway = {
    isRoom: async () => ({ ok: true, value: isRoom }),
    getState: async () => isRoom
      ? { ok: true, value: { ok: true, value: state } }
      : { ok: true, value: { ok: false, error: { code: 'not-a-room' } } },
  }
  const roomStore = new RoomStore({ sessions: { list } } as unknown as Context, gateway)
  await roomStore.ensure(SESSION)
  const face = {
    roomStore,
    roomCwd: '/home/user/room',
    modeNames: options.modeNames ?? (async () => new Map<string, string>()),
    openSession: vi.fn(),
    removeMember: vi.fn(async (name: string) => ({ ok: true as const, value: { name, stopped: false, cancelledDeliveries: 1, notified: [] } })),
    restoreMember: vi.fn(async () => ({ ok: true as const })),
    updateMember: vi.fn(async () => ({ ok: true as const })),
    invite: vi.fn(async () => ({ ok: true as const, pendingFirstTask: false })),
    listProviders: vi.fn(async () => options.providers ?? PROVIDERS),
    browseDirectory: vi.fn(async () => '/home/user/web' as string | null),
    listDirectory: options.listDirectory,
    workspaceList: options.workspaceList,
    modelSurface: vi.fn(async () => options.modelSurface),
    memberModel: vi.fn(options.memberModel ?? (async () => undefined)),
    setMemberModel: vi.fn(options.setMemberModel ?? (async () => ({ ok: true as const }))),
    modelDirectory: options.modelDirectory,
    renderMemberConfiguration: options.renderMemberConfiguration,
    renderHarnessModelPicker: options.renderHarnessModelPicker,
    renderMemberModelPicker: options.renderMemberModelPicker,
    readMemberSelection: options.readMemberSelection,
    saveMemberSelection: options.saveMemberSelection,
  }
  const props = { sessionId: SESSION, ...face, useSessions, t } as unknown as MembersViewProps
  render(<MembersView {...props} />)
  return { face: face as Bench['face'] }
}

describe('MembersView', () => {
  it('shows the agent section for a plain session (inviting IS the promotion)', async () => {
    const { face } = await bench({ room: false })
    expect(document.querySelector('svg')).not.toBeNull()
    expect(screen.getByText('智能体')).toBeDefined()
    expect(screen.getByText(/邀请后，可以在对话中/)).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: '邀请智能体' }))
    expect(await screen.findByRole('dialog')).toBeDefined()
    expect(face.listProviders).toHaveBeenCalled()
  })

  it('renders member cards with avatar letters, provider/kind, and status chips', async () => {
    await bench()
    // main: kind label, no instructions row; editable (name, role,
    // instructions, the session model) but never removable.
    const mainCard = cardOf('main')
    expect(mainCard.textContent).toContain('原生 DSH')
    expect(mainCard.textContent).not.toContain('未设置角色')
    expect(mainCard.textContent).toContain('编辑')
    expect(mainCard.textContent).not.toContain('移除')
    // ada: provider, role instructions, idle chip, trajectory + edit + remove,
    // and the avatar tile carries the member's initial.
    const adaCard = cardOf('ada')
    expect(adaCard.textContent).toContain('Aada')
    expect(adaCard.textContent).toContain('kimi')
    expect(adaCard.textContent).toContain('后端')
    expect(adaCard.textContent).toContain('空闲')
    expect(adaCard.textContent).toContain('轨迹→')
    expect(adaCard.textContent).toContain('编辑')
    expect(adaCard.textContent).toContain('移除')
    // bill: the running chip with elapsed; no instructions → the placeholder.
    const billCard = cardOf('bill')
    expect(billCard.textContent).toContain('运行中')
    expect(billCard.textContent).toContain('未设置角色')
  })

  it('shows CLI modes and the main agent\'s current room mode, with id fallback and no empty chip', async () => {
    const state: RoomState = {
      ...STATE,
      members: [
        { name: 'main', kind: 'main-agent', invitedBy: 'human' },
        { name: 'ada', kind: 'cli', provider: 'kimi', invitedBy: 'human', preset: 'dsh-writing' },
        { name: 'bill', kind: 'cli', provider: 'codex', invitedBy: 'human' },
        { name: 'cathy', kind: 'cli', provider: 'kimi', invitedBy: 'human', preset: 'dsh-custom' },
      ],
    }
    await bench({
      state,
      sessionPreset: 'dsh-dev',
      modeNames: async () => new Map([
        ['dsh-writing', '写作模式'],
        ['dsh-dev', '开发模式'],
      ]),
    })
    await waitFor(() => {
      expect(cardOf('ada').textContent).toContain('写作模式')
      expect(cardOf('main').textContent).toContain('开发模式')
    })
    expect(cardOf('cathy').textContent).toContain('dsh-custom')
    expect(cardOf('bill').textContent).not.toContain('模式')
  })

  it('keeps the preset id visible when the mode-name read fails', async () => {
    const state: RoomState = {
      ...STATE,
      members: [{ name: 'ada', kind: 'cli', provider: 'kimi', invitedBy: 'human', preset: 'dsh-writing' }],
    }
    await bench({ state, modeNames: async () => { throw new Error('unavailable') } })
    await waitFor(() => { expect(cardOf('ada').textContent).toContain('dsh-writing') })
  })

  it('carries no interrupt action — interrupt lives on the run surfaces', async () => {
    await bench()
    expect(screen.queryByRole('button', { name: '中断' })).toBeNull()
    expect(screen.queryByText('中断')).toBeNull()
  })

  it('the trajectory action opens the child session', async () => {
    const { face } = await bench()
    const adaCard = cardOf('ada')
    fireEvent.click(Array.from(adaCard.querySelectorAll('button')).find(b => b.textContent === '轨迹→')!)
    expect(face.openSession).toHaveBeenCalledWith('child-1')
  })

  it('the running chip jumps into the member session', async () => {
    const { face } = await bench()
    fireEvent.click(screen.getByRole('button', { name: /运行中/ }))
    expect(face.openSession).toHaveBeenCalledWith('child-2')
  })

  it('greys the trajectory action when the member has no child session', async () => {
    await bench()
    const cathyCard = cardOf('cathy')
    const trajectory = Array.from(cathyCard.querySelectorAll('button')).find(b => b.textContent === '轨迹→')!
    expect((trajectory as HTMLButtonElement).disabled).toBe(true)
  })

  it('the dashed invite card opens the invite dialog', async () => {
    await bench()
    fireEvent.click(screen.getByRole('button', { name: '邀请智能体' }))
    await screen.findByRole('dialog')
  })

  it('remove opens an in-card confirmation that states the consequences; cancel removes nothing', async () => {
    const { face } = await bench()
    const confirm = vi.fn(() => true)
    vi.stubGlobal('confirm', confirm)
    const removeButton = Array.from(cardOf('ada').querySelectorAll('button')).find(b => b.textContent === '移除')!
    fireEvent.click(removeButton)
    const layer = within(cardOf('ada')).getByRole('dialog', { name: '移除 ada？' })
    // Never the browser's native dialog.
    expect(confirm).not.toHaveBeenCalled()
    // Focus opens on cancel: a stray Enter removes nobody.
    expect(document.activeElement?.textContent).toBe('取消')
    fireEvent.click(within(layer).getByRole('button', { name: '取消' }))
    expect(within(cardOf('ada')).queryByRole('dialog')).toBeNull()
    expect(face.removeMember).not.toHaveBeenCalled()
  })

  it('confirming removes, then offers a one-line summary with undo', async () => {
    const { face } = await bench()
    fireEvent.click(Array.from(cardOf('ada').querySelectorAll('button')).find(b => b.textContent === '移除')!)
    const layer = within(cardOf('ada')).getByRole('dialog')
    fireEvent.click(within(layer).getByRole('button', { name: '移除' }))
    await waitFor(() => { expect(face.removeMember).toHaveBeenCalledWith('ada') })
    await screen.findByText('已移除 ada，取消 1 条排队消息')
    fireEvent.click(screen.getByRole('button', { name: '撤销' }))
    await waitFor(() => { expect(face.restoreMember).toHaveBeenCalledWith('ada') })
  })

  it('the edit dialog saves instructions through updateMember', async () => {
    const { face } = await bench()
    const adaCard = cardOf('ada')
    fireEvent.click(Array.from(adaCard.querySelectorAll('button')).find(b => b.textContent === '编辑')!)
    expect(screen.getByText('编辑 ada')).toBeDefined()
    const area = screen.getByRole('dialog').querySelector('textarea')!
    expect((area as HTMLTextAreaElement).value).toBe('后端')
    fireEvent.change(area, { target: { value: '后端 + 评审' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => { expect(face.updateMember).toHaveBeenCalledWith('ada', { instructions: '后端 + 评审' }) })
    await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
  })

  it('the edit dialog renames and re-cwds a member (clears ride as null)', async () => {
    const { face } = await bench()
    const adaCard = cardOf('ada')
    fireEvent.click(Array.from(adaCard.querySelectorAll('button')).find(b => b.textContent === '编辑')!)
    const dialog = await screen.findByRole('dialog')
    // Name and cwd are prefilled from the member record (the name input is
    // the one with the dice's placeholder).
    const nameInput = screen.getByPlaceholderText('ada') as HTMLInputElement
    expect(nameInput.value).toBe('ada')
    fireEvent.change(nameInput, { target: { value: 'K酱' } })
    // Empty the instructions: a clear, not a rejection.
    fireEvent.change(dialog.querySelector('textarea')!, { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => {
      expect(face.updateMember).toHaveBeenCalledWith('ada', { rename: 'K酱', instructions: null })
    })
  })

  it('a name that cannot be saved says why instead of only greying 保存', async () => {
    const { face } = await bench()
    fireEvent.click(Array.from(cardOf('ada').querySelectorAll('button')).find(b => b.textContent === '编辑')!)
    await screen.findByRole('dialog')
    const nameInput = screen.getByPlaceholderText('ada') as HTMLInputElement
    fireEvent.change(nameInput, { target: { value: 'KIMI 游戏大师' } })
    expect(screen.getByRole('alert').textContent).toBe('名字需非空、无空白、不含 @')
    expect((screen.getByRole('button', { name: '保存' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(nameInput, { target: { value: 'KIMI游戏大师' } })
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => { expect(face.updateMember).toHaveBeenCalledWith('ada', expect.objectContaining({ rename: 'KIMI游戏大师' })) })
  })

  it('the invite dialog greys logged-out providers and submits the invite', async () => {
    const { face } = await bench()
    face.invite.mockResolvedValue({ ok: true, pendingFirstTask: true })
    fireEvent.click(screen.getByRole('button', { name: '邀请智能体' }))
    const dialog = await screen.findByRole('dialog')
    await waitFor(() => { expect(face.listProviders).toHaveBeenCalled() })
    await waitFor(() => { expect(screen.getByRole('combobox', { name: 'Provider' }).textContent).toBe('Kimi Code') })
    fireEvent.click(screen.getByRole('combobox', { name: 'Provider' }))
    const codex = screen.getByRole('menuitem', { name: /Codex/ }) as HTMLButtonElement
    expect(screen.queryByText('成员来源')).toBeNull()
    expect(codex.disabled).toBe(true)
    expect(dialog.textContent).toContain('置灰的 provider 凭据不可用')

    fireEvent.change(screen.getByPlaceholderText('ada'), { target: { value: 'dora' } })
    // Empty inherits the room cwd (the placeholder). Both the official
    // picker and direct path editing feed the same submitted value.
    const cwdInput = screen.getByText('工作目录（可选）')
      .closest('label')!.querySelector('input')!
    expect((cwdInput as HTMLInputElement).placeholder).toBe('/home/user/room')
    expect((cwdInput as HTMLInputElement).readOnly).toBe(false)
    expect(cwdInput.closest('details')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '浏览…' }))
    await waitFor(() => { expect((cwdInput as HTMLInputElement).value).toBe('/home/user/web') })
    fireEvent.change(cwdInput, { target: { value: '/home/user/manual' } })
    expect((cwdInput as HTMLInputElement).value).toBe('/home/user/manual')
    const textareas = dialog.querySelectorAll('textarea')
    fireEvent.change(textareas[0]!, { target: { value: '搭页面' } })
    fireEvent.change(textareas[1]!, { target: { value: '前端' } })
    fireEvent.click(screen.getByRole('button', { name: '邀请入队' }))
    await waitFor(() => {
      expect(face.invite).toHaveBeenCalledWith({
        provider: 'kimi', name: 'dora', instructions: '前端', cwd: '/home/user/manual', firstTask: '搭页面',
      })
    })
    await screen.findByText('已邀请 dora 并开始工作')
  })

  it('shows the receiving machine modes and provider auth without offering an unsupported invitation', async () => {
    const providers = { localAgentAvailable: false, providers: [],
      machines: [{ id: 'peer', name: 'Desk Mac', cwd:'/home/user/docs', workspaceId: 'docs', workspace: 'Notes', canInvite: false, providers: [{provider:'dsh-cli',displayName:'Remote DSH',authenticated:true}, {provider:'codex-local',displayName:'Codex',authenticated:false}], presets:[{id:'writing',name:'远端写作',isDefault:false}] }] }
    const { face } = await bench({ providers })
    fireEvent.click(screen.getByRole('button', { name: '邀请智能体' }))
    const source = await screen.findByLabelText('成员来源')
    expect(source.textContent).toContain('本机')
    fireEvent.click(source)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Desk Mac' }))
    fireEvent.click(screen.getByRole('combobox', { name: 'Provider' }))
    await screen.findByRole('menuitem', { name: 'Remote DSH' })
    expect((screen.getByRole('menuitem', { name: /Codex/ }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(screen.getByRole('combobox', { name: '模式' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '远端写作' }))
    const cwd = screen.getByRole('textbox', {name:'工作目录（可选）'}) as HTMLInputElement
    expect(cwd.value).toBe('/home/user/docs')
    fireEvent.change(cwd, { target: { value: '/home/user/other' } })
    expect(cwd.value).toBe('/home/user/other')
    fireEvent.click(screen.getByRole('button', { name: '浏览…' }))
    fireEvent.click(await screen.findByRole('button', { name: /Notes.*docs/ }))
    expect(cwd.value).toBe('/home/user/docs')
    expect(face.browseDirectory).not.toHaveBeenCalled()
    fireEvent.change(screen.getByPlaceholderText('ada'), { target: { value: 'reader' } })
    fireEvent.click(screen.getByRole('button', { name: '邀请入队' }))
    expect((screen.getByRole('button', {name:'邀请入队'}) as HTMLButtonElement).disabled).toBe(true)
    expect(face.invite).not.toHaveBeenCalled()
  })

  it('only fetches remote capabilities after the specific machine is chosen', async () => {
    const { face } = await bench({ providers: { ...PROVIDERS, machineChoices: [{ id: 'peer', name: 'Desk' }] } })
    fireEvent.click(screen.getByRole('button', { name: '邀请智能体' }))
    fireEvent.click(await screen.findByLabelText('成员来源'))
    expect(face.listProviders.mock.calls.every(args => !args[1])).toBe(true)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Desk', exact: true }))
    expect(face.listProviders).toHaveBeenCalledWith(expect.anything(), 'peer')
    expect(await screen.findByText(/开发机不可用或未授权/)).toBeTruthy()
  })

  it('uses the selected host’s model fields and carries the editable directory with the invitation', async () => {
    const directory = {
      entries: [{ value: 'target-model', label: 'Target model', source: 'native' as const }],
      status: 'ready' as const, complete: true, customInput: false, refreshing: false, revision: 1,
    }
    const { face } = await bench({
      providers: { ...PROVIDERS, machines: [{ id: 'peer', name: 'Desk', workspace: 'Notes',
        workspaceId: 'notes', cwd: '/home/user/notes', canInvite: true, providers: [
          { provider: 'kimi', displayName: 'Remote Kimi', harness: 'kimi', authenticated: true, directory },
        ] }] },
      renderHarnessModelPicker: (_name, props, source) => source && <button onClick={() => {
        props.onChange(source.entries[0]!.value)
        props.effort?.onChange('high')
      }}>Target picker</button>,
    })
    fireEvent.click(screen.getByRole('button', { name: '邀请智能体' }))
    fireEvent.click(await screen.findByLabelText('成员来源'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Desk', exact: true }))
    fireEvent.click(await screen.findByRole('button', { name: 'Target picker' }))
    fireEvent.change(screen.getByRole('textbox', { name: '工作目录（可选）' }), { target: { value: '/home/user/project' } })
    fireEvent.change(screen.getByPlaceholderText('ada'), { target: { value: 'dora' } })
    fireEvent.click(screen.getByRole('button', { name: '邀请入队' }))
    await waitFor(() => expect(face.invite).toHaveBeenCalledWith({
      name: 'dora', machineId: 'peer', provider: 'kimi', model: 'target-model', effort: 'high', cwd: '/home/user/project',
    }))
  })

  it('omits cwd from the invite when the field is left empty (inherit)', async () => {
    const { face } = await bench()
    fireEvent.click(screen.getByRole('button', { name: '邀请智能体' }))
    const dialog = await screen.findByRole('dialog')
    await waitFor(() => { expect(screen.getByRole('combobox', { name: 'Provider' }).textContent).toBe('Kimi Code') })
    fireEvent.change(screen.getByPlaceholderText('ada'), { target: { value: 'dora' } })
    // The advanced drawer (folded on invite) holds the role instructions.
    fireEvent.change(dialog.querySelectorAll('textarea')[1]!, { target: { value: '前端' } })
    fireEvent.click(screen.getByRole('button', { name: '邀请入队' }))
    await waitFor(() => {
      expect(face.invite).toHaveBeenCalledWith({ provider: 'kimi', name: 'dora', instructions: '前端' })
    })
  })

  it('the model field sits in the main form (out of the advanced drawer), right after the provider row', async () => {
    await bench()
    fireEvent.click(screen.getByRole('button', { name: '邀请智能体' }))
    const dialog = await screen.findByRole('dialog')
    await waitFor(() => { expect(screen.getByRole('combobox', { name: 'Provider' }).textContent).toBe('Kimi Code') })
    // Promoted: the 默认模型 label lives outside the folded advanced drawer.
    const details = dialog.querySelector('details') as HTMLDetailsElement
    expect(details.textContent).not.toContain('默认模型')
    const labels = [...dialog.querySelectorAll('[class*="label"]')].map(node => node.textContent)
    expect(labels.indexOf('默认模型')).toBeGreaterThan(labels.indexOf('Provider'))
    expect(labels.indexOf('默认模型')).toBeLessThan(labels.indexOf('称呼（@ 寻址名）'))
  })

  it('the fallback model menu prefills the saved harness choice', async () => {
    const { face } = await bench({ modelSurface: modelInfo() })
    fireEvent.click(screen.getByRole('button', { name: '邀请智能体' }))
    const dialog = await screen.findByRole('dialog')
    await waitFor(() => { expect(screen.getByRole('combobox', { name: 'Provider' }).textContent).toBe('Kimi Code') })
    const modelInput = screen.getByLabelText('默认模型') as HTMLInputElement
    // The surface lands once the harnessModel read resolves, keyed by the
    // provider's roster harness name; a saved choice is carried into the invitation.
    await waitFor(() => { expect(face.modelSurface).toHaveBeenCalledWith('kimi') })
    await waitFor(() => { expect(modelInput.placeholder).toBe('跟随该 provider 默认：kimi-k2') })
    expect(modelInput.value).toBe('kimi-k2')
    expect(dialog.querySelector('datalist')).toBeNull()

    // The legacy fallback keeps its default item, but selects the saved model.
    fireEvent.click(screen.getByRole('button', { name: '选择模型' }))
    const items = screen.getAllByRole('menuitem')
    expect(items[0].textContent).toBe('默认（跟随该 provider 默认：kimi-k2）')
    expect(items[0].className).not.toContain('selected')
    expect(items.slice(1).map(item => item.textContent)).toEqual(['kimi-k2', 'kimi-k1'])
  })

  it('picking a menu model fills the field and the invite submits it', async () => {
    const { face } = await bench({ modelSurface: modelInfo() })
    fireEvent.click(screen.getByRole('button', { name: '邀请智能体' }))
    await screen.findByRole('dialog')
    await waitFor(() => { expect(screen.getByRole('combobox', { name: 'Provider' }).textContent).toBe('Kimi Code') })
    await waitFor(() => { expect(face.modelSurface).toHaveBeenCalledWith('kimi') })
    fireEvent.click(screen.getByRole('button', { name: '选择模型' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'kimi-k2' }))
    expect((screen.getByLabelText('默认模型') as HTMLInputElement).value).toBe('kimi-k2')

    fireEvent.change(screen.getByPlaceholderText('ada'), { target: { value: 'dora' } })
    fireEvent.click(screen.getByRole('button', { name: '邀请入队' }))
    await waitFor(() => {
      expect(face.invite).toHaveBeenCalledWith({ provider: 'kimi', name: 'dora', model: 'kimi-k2' })
    })
  })

  it('the shared picker carries the effort choice into the invite', async () => {
    const { face } = await bench({
      modelSurface: modelInfo(),
      renderHarnessModelPicker: (_harness, props) => (
        <button
          type="button"
          aria-label="stub-picker"
          onClick={() => { props.onChange('kimi-k2'); props.effort?.onChange('high') }}
        />
      ),
    })
    fireEvent.click(screen.getByRole('button', { name: '邀请智能体' }))
    await screen.findByRole('dialog')
    await waitFor(() => { expect(screen.getByRole('combobox', { name: 'Provider' }).textContent).toBe('Kimi Code') })
    await waitFor(() => { expect(face.modelSurface).toHaveBeenCalledWith('kimi') })
    fireEvent.click(screen.getByRole('button', { name: 'stub-picker' }))
    fireEvent.change(screen.getByPlaceholderText('ada'), { target: { value: 'dora' } })
    fireEvent.click(screen.getByRole('button', { name: '邀请入队' }))
    await waitFor(() => {
      expect(face.invite).toHaveBeenCalledWith({ provider: 'kimi', name: 'dora', model: 'kimi-k2', effort: 'high' })
    })
  })

  it('the 默认 item clears the field back to follow-default; the invite then omits the model', async () => {
    const { face } = await bench({ modelSurface: modelInfo() })
    fireEvent.click(screen.getByRole('button', { name: '邀请智能体' }))
    await screen.findByRole('dialog')
    await waitFor(() => { expect(screen.getByRole('combobox', { name: 'Provider' }).textContent).toBe('Kimi Code') })
    await waitFor(() => { expect(face.modelSurface).toHaveBeenCalledWith('kimi') })
    fireEvent.click(screen.getByRole('button', { name: '选择模型' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'kimi-k1' }))
    fireEvent.click(screen.getByRole('button', { name: '选择模型' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '默认（跟随该 provider 默认：kimi-k2）' }))
    expect((screen.getByLabelText('默认模型') as HTMLInputElement).value).toBe('')

    fireEvent.change(screen.getByPlaceholderText('ada'), { target: { value: 'dora' } })
    fireEvent.click(screen.getByRole('button', { name: '邀请入队' }))
    await waitFor(() => {
      expect(face.invite).toHaveBeenCalledWith({ provider: 'kimi', name: 'dora' })
    })
  })

  it('keeps the model field a plain input when the harness serves no surface (family absent or brokerless)', async () => {
    const { face } = await bench({ modelSurface: undefined })
    fireEvent.click(screen.getByRole('button', { name: '邀请智能体' }))
    const dialog = await screen.findByRole('dialog')
    await waitFor(() => { expect(screen.getByRole('combobox', { name: 'Provider' }).textContent).toBe('Kimi Code') })
    const modelInput = screen.getByLabelText('默认模型') as HTMLInputElement
    await waitFor(() => { expect(face.modelSurface).toHaveBeenCalledWith('kimi') })
    expect(modelInput.placeholder).toBe('留空 = 跟随该 provider 的默认模型')
    expect(screen.queryByRole('button', { name: '选择模型' })).toBeNull()
    expect(dialog.querySelector('datalist')).toBeNull()
  })

  it('shows the host rejection inside the dialog and keeps it open', async () => {
    const { face } = await bench()
    face.invite.mockResolvedValue({ ok: false, message: '名字已被占用' })
    fireEvent.click(screen.getByRole('button', { name: '邀请智能体' }))
    const dialog = await screen.findByRole('dialog')
    await waitFor(() => { expect(screen.getByRole('combobox', { name: 'Provider' }).textContent).toBe('Kimi Code') })
    fireEvent.change(screen.getByPlaceholderText('ada'), { target: { value: 'ada' } })
    fireEvent.change(dialog.querySelectorAll('textarea')[1]!, { target: { value: '后端' } })
    fireEvent.click(screen.getByRole('button', { name: '邀请入队' }))
    await screen.findByRole('alert')
    expect(screen.getByRole('alert').textContent).toBe('名字已被占用')
    expect(screen.getByRole('dialog')).toBeDefined()
  })

  it('degrades the provider section when the facade is absent', async () => {
    await bench({ providers: { localAgentAvailable: false, providers: [] } })
    fireEvent.click(screen.getByRole('button', { name: '邀请智能体' }))
    await screen.findByText(/没有装本机 Agent 委派插件/)
    expect((screen.getByRole('button', { name: '邀请入队' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('the dialog separates the public role from the private instructions', async () => {
    await bench()
    fireEvent.click(screen.getByRole('button', { name: '邀请智能体' }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain('职责')
    expect(dialog.textContent).toContain('其他成员和团队视图只看到这一项')
    expect(dialog.textContent).toContain('指令（只给它自己）')
    expect(dialog.textContent).toContain('其他成员看不到')
    expect(screen.getByPlaceholderText(/你是这个 room 的后端工程师/)).toBeDefined()
  })

  it('instructions are optional: a blank role is omitted from the invite, not sent', async () => {
    const { face } = await bench()
    fireEvent.click(screen.getByRole('button', { name: '邀请智能体' }))
    await screen.findByRole('dialog')
    await waitFor(() => { expect(screen.getByRole('combobox', { name: 'Provider' }).textContent).toBe('Kimi Code') })
    fireEvent.change(screen.getByPlaceholderText('ada'), { target: { value: 'dora' } })
    fireEvent.click(screen.getByRole('button', { name: '邀请入队' }))
    await waitFor(() => {
      expect(face.invite).toHaveBeenCalledWith({ provider: 'kimi', name: 'dora' })
    })
  })

  it('a member\'s mode is one dropdown defaulting to none, and there is no native dsh option', async () => {
    const { face } = await bench({ providers: { ...PROVIDERS, presets: [
      { id: 'standard', name: '标准模式', isDefault: true },
      { id: 'review', name: '审查模式', description: '只读', isDefault: false },
    ] } })
    fireEvent.click(screen.getByRole('button', { name: '邀请智能体' }))
    await screen.findByRole('dialog')
    await waitFor(() => { expect(screen.getByRole('combobox', { name: 'Provider' }).textContent).toBe('Kimi Code') })
    fireEvent.click(screen.getByRole('combobox', { name: 'Provider' }))
    // Native dsh sub-members were retired: the provider list offers only CLIs.
    expect(screen.getAllByRole('menuitem').map(option => option.textContent)).toEqual(['Kimi Code', 'Codex（凭据不可用）'])
    fireEvent.keyDown(document, { key: 'Escape' })
    const mode = () => screen.getByRole('combobox', { name: '模式' })
    expect(mode().textContent).toContain('不带模式')
    fireEvent.click(mode())
    expect(screen.getAllByRole('menuitem').map(option => option.textContent)).toEqual(['不带模式', '标准模式', '审查模式'])
    fireEvent.click(screen.getByRole('menuitem', { name: '审查模式' }))
    fireEvent.change(screen.getByPlaceholderText('ada'), { target: { value: 'rev' } })
    fireEvent.click(screen.getByRole('button', { name: '邀请入队' }))
    await waitFor(() => {
      expect(face.invite).toHaveBeenCalledWith({ provider: 'kimi', name: 'rev', preset: 'review' })
    })
  })

  it('a failed browse keeps the field and explains the miss inline', async () => {
    const { face } = await bench()
    face.browseDirectory.mockRejectedValue(new Error('no native capability'))
    fireEvent.click(screen.getByRole('button', { name: '邀请智能体' }))
    await screen.findByRole('dialog')
    await waitFor(() => { expect(screen.getByRole('combobox', { name: 'Provider' }).textContent).toBe('Kimi Code') })
    fireEvent.click(screen.getByRole('button', { name: '浏览…' }))
    await screen.findByText(/打不开选文件夹的窗口/)
  })

  it('a cancelled native pick neither changes the path nor opens the browse fallback', async () => {
    const listDirectory = vi.fn()
    const { face } = await bench({ listDirectory })
    face.browseDirectory.mockResolvedValue(null)
    fireEvent.click(screen.getByRole('button', { name: '邀请智能体' }))
    await screen.findByRole('dialog')
    fireEvent.click(screen.getByRole('button', { name: '浏览…' }))
    await waitFor(() => { expect(face.browseDirectory).toHaveBeenCalledOnce() })
    expect(screen.queryByRole('dialog', { name: '选择工作目录' })).toBeNull()
    expect(screen.queryByText(/打不开选文件夹的窗口/)).toBeNull()
    expect(listDirectory).not.toHaveBeenCalled()
  })

  it('falls back to directory browsing, supports crumbs and typed paths, and fills the chosen cwd', async () => {
    const home = {
      path: '/home/user', home: '/home/user',
      crumbs: [{ name: 'Home', path: '/home/user', hidden: false }],
      entries: [{ name: 'project', path: '/home/user/project', hidden: false }], truncated: false,
    }
    const project = {
      path: '/home/user/project', home: '/home/user',
      crumbs: [...home.crumbs, { name: 'project', path: '/home/user/project', hidden: false }],
      entries: [{ name: 'src', path: '/home/user/project/src', hidden: false }], truncated: false,
    }
    const capcut = {
      path: '/home/user/CapCut', home: '/home/user',
      crumbs: [...home.crumbs, { name: 'CapCut', path: '/home/user/CapCut', hidden: false }],
      entries: [], truncated: false,
    }
    const listDirectory = vi.fn(async (path?: string) => {
      if (path === '/home/user/project') return project
      if (path === '/home/user/CapCut') return capcut
      if (path === undefined || path === '/home/user') return home
      throw new Error('unreadable')
    })
    const { face } = await bench({ listDirectory })
    face.browseDirectory.mockRejectedValue(new Error('native pick unavailable'))
    fireEvent.click(screen.getByRole('button', { name: '邀请智能体' }))
    await screen.findByRole('dialog')
    fireEvent.click(screen.getByRole('button', { name: '浏览…' }))

    const browser = await screen.findByRole('dialog', { name: '选择工作目录' })
    fireEvent.click(await within(browser).findByRole('button', { name: 'project' }))
    await within(browser).findByRole('button', { name: 'src' })
    fireEvent.click(within(browser).getByRole('button', { name: 'Home' }))
    await within(browser).findByRole('button', { name: 'project' })

    const path = within(browser).getByRole('textbox', { name: '目录路径' })
    fireEvent.change(path, { target: { value: '/home/user/CapCut' } })
    fireEvent.click(within(browser).getByRole('button', { name: '前往' }))
    await waitFor(() => { expect((path as HTMLInputElement).value).toBe('/home/user/CapCut') })
    fireEvent.click(within(browser).getByRole('button', { name: '使用此目录' }))

    await waitFor(() => { expect(screen.queryByRole('dialog', { name: '选择工作目录' })).toBeNull() })
    expect((screen.getByRole('textbox', { name: '工作目录（可选）' }) as HTMLInputElement).value).toBe('/home/user/CapCut')
    expect(listDirectory.mock.calls.map(call => call[0])).toEqual([undefined, '/home/user/project', '/home/user', '/home/user/CapCut'])
  })

  it('searches saved workspaces by title or path fragment without reading the filesystem', async () => {
    const listDirectory = vi.fn()
    const workspaceList = createSnapshotStore({
      items: [
        { workspaceId: 'w1', title: '灵感空间', path: '/home/user/code/dsh-plugins' },
        { workspaceId: 'w2', title: '其他项目', path: '/home/user/code/other' },
      ],
    })
    const { face } = await bench({ listDirectory, workspaceList })
    face.browseDirectory.mockRejectedValue(new Error('native pick unavailable'))
    fireEvent.click(screen.getByRole('button', { name: '邀请智能体' }))
    await screen.findByRole('dialog')
    fireEvent.click(screen.getByRole('button', { name: '浏览…' }))
    const browser = await screen.findByRole('dialog', { name: '选择工作目录' })
    const search = within(browser).getByRole('searchbox', { name: '搜索已有工作区' })
    fireEvent.change(search, { target: { value: '灵感' } })
    expect(within(browser).getByRole('button', { name: /灵感空间/ })).toBeDefined()
    expect(within(browser).queryByRole('button', { name: /其他项目/ })).toBeNull()
    fireEvent.change(search, { target: { value: 'dsh' } })
    expect(within(browser).queryByRole('button', { name: /其他项目/ })).toBeNull()
    fireEvent.click(within(browser).getByRole('button', { name: /灵感空间/ }))
    expect((screen.getByRole('textbox', { name: '工作目录（可选）' }) as HTMLInputElement).value).toBe('/home/user/code/dsh-plugins')
    expect(listDirectory).not.toHaveBeenCalled()
  })

  it('hides hidden directories by default, reveals them on demand, and finds them with a dot-led filter', async () => {
    const home = {
      path: '/home/user', home: '/home/user',
      crumbs: [{ name: 'Home', path: '/home/user', hidden: false }],
      entries: [
        { name: 'project', path: '/home/user/project', hidden: false },
        { name: '.kimi', path: '/home/user/.kimi', hidden: true },
      ],
      truncated: false,
    }
    const listDirectory = vi.fn(async () => home)
    const { face } = await bench({ listDirectory })
    face.browseDirectory.mockRejectedValue(new Error('native pick unavailable'))
    fireEvent.click(screen.getByRole('button', { name: '邀请智能体' }))
    await screen.findByRole('dialog')
    fireEvent.click(screen.getByRole('button', { name: '浏览…' }))
    const browser = await screen.findByRole('dialog', { name: '选择工作目录' })
    await within(browser).findByRole('button', { name: 'project' })
    expect(within(browser).queryByRole('button', { name: '.kimi' })).toBeNull()
    const hidden = within(browser).getByRole('checkbox', { name: '显示隐藏目录' })
    fireEvent.click(hidden)
    expect(within(browser).getByRole('button', { name: '.kimi' })).toBeDefined()
    fireEvent.click(hidden)
    const search = within(browser).getByRole('searchbox', { name: '筛选子目录' })
    fireEvent.change(search, { target: { value: '.kim' } })
    expect(within(browser).getByRole('button', { name: '.kimi' })).toBeDefined()
    expect(within(browser).queryByRole('button', { name: 'project' })).toBeNull()
    fireEvent.change(search, { target: { value: 'proj' } })
    expect(within(browser).getByRole('button', { name: 'project' })).toBeDefined()
    expect(within(browser).queryByRole('button', { name: '.kimi' })).toBeNull()
  })

  it('previews the member card live as the form changes', async () => {
    await bench()
    fireEvent.click(screen.getByRole('button', { name: '邀请智能体' }))
    const dialog = await screen.findByRole('dialog')
    await waitFor(() => { expect(screen.getByRole('combobox', { name: 'Provider' }).textContent).toBe('Kimi Code') })
    // Empty name: the placeholder identity, always idle, no action foot.
    const preview = dialog.querySelector('[data-member="新成员"]') as HTMLElement
    expect(preview).not.toBeNull()
    expect(preview.textContent).toContain('Kimi Code')
    expect(preview.textContent).toContain('空闲')
    expect(preview.textContent).toContain('未设置角色')
    expect(preview.textContent).not.toContain('轨迹→')
    expect(preview.textContent).not.toContain('移除')
    // Typing a name re-renders the card; the preview avatar stays neutral
    // (no --member-color inline — the name-hash color joins on the roster).
    fireEvent.change(screen.getByPlaceholderText('ada'), { target: { value: 'dex' } })
    const updated = dialog.querySelector('[data-member="dex"]') as HTMLElement
    expect(updated).not.toBeNull()
    const tile = updated.querySelector('[class*="avatarTile"]') as HTMLElement
    expect(tile.style.getPropertyValue('--member-color')).toBe('')
    // The one filled action: the submit button carries the primary class.
    expect(screen.getByRole('button', { name: '邀请入队' }).className).toContain('_primary')
    // Role instructions ride the preview too (advanced drawer stays folded).
    fireEvent.change(dialog.querySelectorAll('textarea')[1]!, { target: { value: '后端' } })
    expect((dialog.querySelector('[data-member="dex"]') as HTMLElement).textContent).toContain('后端')
  })

  it('the name dice rolls a pool name that is neither taken nor current', async () => {
    await bench()
    fireEvent.click(screen.getByRole('button', { name: '邀请智能体' }))
    await screen.findByRole('dialog')
    const nameInput = screen.getByPlaceholderText('ada') as HTMLInputElement
    fireEvent.click(screen.getByRole('button', { name: '随机起名' }))
    expect(NAME_POOL).toContain(nameInput.value)
    // The roster (main/ada/bill/cathy) is never rolled.
    expect(['main', 'ada', 'bill', 'cathy']).not.toContain(nameInput.value)
    // The preview card follows the rolled name.
    expect(screen.getByRole('dialog').querySelector(`[data-member="${nameInput.value}"]`)).not.toBeNull()
    // A second roll never repeats the displayed name.
    const first = nameInput.value
    fireEvent.click(screen.getByRole('button', { name: '随机起名' }))
    expect(nameInput.value).not.toBe(first)
    expect(NAME_POOL).toContain(nameInput.value)
  })

  it('the advanced drawer is folded on invite and open on edit', async () => {
    await bench()
    fireEvent.click(screen.getByRole('button', { name: '邀请智能体' }))
    const dialog = await screen.findByRole('dialog')
    const details = dialog.querySelector('details') as HTMLDetailsElement
    expect(details.textContent).toContain('高级设置')
    expect(details.open).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    const adaCard = cardOf('ada')
    fireEvent.click(Array.from(adaCard.querySelectorAll('button')).find(b => b.textContent === '编辑')!)
    const editDialog = await screen.findByRole('dialog')
    expect((editDialog.querySelector('details') as HTMLDetailsElement).open).toBe(true)
  })

  it('the member card shows the effective model from memberModel, appended to the provider line', async () => {
    await bench({
      memberModel: async (child) => child === 'child-1' ? modelInfo() : null,
    })
    // ada (child-1): the broker's effective model joins the provider line.
    const adaCard = cardOf('ada')
    await waitFor(() => { expect(adaCard.textContent).toContain('kimi · kimi-k2') })
    // bill (child-2): a null answer (brokerless harness) renders no hint —
    // the pre-broker card exactly. cathy (never dispatched) and main take none.
    const billCard = cardOf('bill')
    expect(billCard.textContent).not.toContain('kimi-k2')
    expect(billCard.textContent).toContain('codex')
    expect(cardOf('cathy').textContent).not.toContain('kimi-k2')
    expect(cardOf('main').textContent).toContain('原生 DSH')
  })

  it('renders no model hint when the gateway answer never comes (RPC failure stays invisible)', async () => {
    await bench() // default memberModel: undefined on every call
    const adaCard = cardOf('ada')
    await waitFor(() => { expect(adaCard.textContent).toContain('空闲') })
    expect(adaCard.textContent).toContain('kimi')
    expect(adaCard.textContent).not.toContain(' · ')
  })

  it('a started member edits model and effort in the invite picker\'s selects and saves them through its control', async () => {
    // Stand-in for local-agent's member-control form face: two plain selects.
    const renderMemberModelPicker = vi.fn((_id: string, props: { value: string; onChange(value: string): void; effort?: { value: string; onChange(value: string): void } }) => (
      <span>
        <select aria-label="picker-model" value={props.value} onChange={event => { props.onChange(event.target.value) }}>
          <option value="kimi-k2">kimi-k2</option><option value="kimi-k1">kimi-k1</option>
        </select>
        <select aria-label="picker-effort" value={props.effort?.value} onChange={event => { props.effort?.onChange(event.target.value) }}>
          <option value="high">high</option><option value="low">low</option>
        </select>
      </span>
    ))
    const saveMemberSelection = vi.fn(async () => ({ ok: true as const, deferred: true }))
    const { face } = await bench({
      renderMemberConfiguration: () => <div>live control</div>,
      renderMemberModelPicker,
      readMemberSelection: async () => ({ model: 'kimi-k2', effort: 'high', busy: false }),
      saveMemberSelection,
    })
    fireEvent.click(Array.from(cardOf('ada').querySelectorAll('button')).find(b => b.textContent === '编辑')!)
    const dialog = await screen.findByRole('dialog')
    const model = await within(dialog).findByLabelText('picker-model') as HTMLSelectElement
    expect(model.value).toBe('kimi-k2')
    expect(within(dialog).queryByText('live control')).toBeNull()
    expect(renderMemberModelPicker).toHaveBeenCalledWith('child-1', expect.objectContaining({ fields: expect.any(Object) }))
    fireEvent.change(model, { target: { value: 'kimi-k1' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))
    await waitFor(() => { expect(saveMemberSelection).toHaveBeenCalledWith('child-1', { model: 'kimi-k1', effort: 'high' }) })
    // Nothing else changed: no roster write; the deferred save is announced.
    expect(face.updateMember).not.toHaveBeenCalled()
    expect(await screen.findByText('已保存，ada 这一轮结束后用新的模型和强度')).toBeDefined()
  })

  it('edits only a role without pinning an inherited model', async () => {
    const saveMemberSelection = vi.fn(async () => ({ ok: true as const, deferred: false }))
    const { face } = await bench({
      renderMemberConfiguration: () => <div>live control</div>,
      renderMemberModelPicker: vi.fn(() => <span>picker</span>),
      readMemberSelection: async () => ({ model: '', effort: '', busy: false }),
      saveMemberSelection,
    })
    fireEvent.click(Array.from(cardOf('ada').querySelectorAll('button')).find(b => b.textContent === '编辑')!)
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByRole('textbox', { name: /^职责/ }), { target: { value: '只改职责' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))
    await waitFor(() => { expect(face.updateMember).toHaveBeenCalledWith('ada', { role: '只改职责' }) })
    expect(saveMemberSelection).not.toHaveBeenCalled()
    expect(face.setMemberModel).not.toHaveBeenCalled()
  })

  it('uses the provider directory for a member that has never started', async () => {
    const renderHarnessModelPicker = vi.fn((_harness: string, props: { value: string; onChange(value: string): void; effort?: { value: string; onChange(value: string): void } }) => (
      <span>
        <select aria-label="picker-model" value={props.value} onChange={event => { props.onChange(event.target.value) }}>
          <option value="">default</option><option value="kimi-k1">kimi-k1</option>
        </select>
        <select aria-label="picker-effort" value={props.effort?.value} onChange={event => { props.effort?.onChange(event.target.value) }}>
          <option value="">default</option><option value="high">high</option>
        </select>
      </span>
    ))
    const { face } = await bench({ renderHarnessModelPicker })
    fireEvent.click(Array.from(cardOf('cathy').querySelectorAll('button')).find(button => button.textContent === '编辑')!)
    const dialog = await screen.findByRole('dialog')
    await waitFor(() => { expect(renderHarnessModelPicker).toHaveBeenCalledWith('kimi', expect.objectContaining({ fields: expect.any(Object) })) }, { timeout: 3000 })
    await within(dialog).findByLabelText('picker-model')
    fireEvent.change(within(dialog).getByLabelText('picker-model'), { target: { value: 'kimi-k1' } })
    fireEvent.change(within(dialog).getByLabelText('picker-effort'), { target: { value: 'high' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))
    await waitFor(() => { expect(face.updateMember).toHaveBeenCalledWith('cathy', { model: 'kimi-k1', effort: 'high' }) })
  })

  it('edits the room\'s own agent: name and role on the roster, the model on the session directory', async () => {
    const directory = modelDirectory()
    const { face } = await bench({ modelDirectory: directory })
    fireEvent.click(Array.from(cardOf('main').querySelectorAll('button')).find(b => b.textContent === '编辑')!)
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain('原生 DSH · 这个会话本身')
    expect(within(dialog).queryByText('工作目录（可选）')).toBeNull()
    const model = within(dialog).getByRole('combobox', { name: '模型' })
    expect(model.textContent).toContain('Model One')
    fireEvent.change(within(dialog).getByDisplayValue('main'), { target: { value: 'boss' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))
    await waitFor(() => { expect(face.updateMember).toHaveBeenCalledWith('main', { rename: 'boss' }) })
    // The model did not move: the session directory is untouched.
    expect(directory.select).not.toHaveBeenCalled()
  })

  it('the main-agent card shows the session model from the official directory', async () => {
    await bench({ modelDirectory: modelDirectory() })
    const mainCard = cardOf('main')
    await waitFor(() => { expect(mainCard.textContent).toContain('原生 DSH · Model One') })
    // CLI members stay on their own memberModel surface (default: no hint).
    expect(cardOf('ada').textContent).not.toContain('Model One')
  })

  it('shows and saves the model default effort when no override was recorded', async () => {
    const directory = modelDirectory({
      groups: [{ id: 'p1', name: 'Provider One', models: [{
        id: 'm1', name: 'Model One',
        reasoning: { defaultEffort: 'off', efforts: [{ id: 'off', name: 'Off' }, { id: 'low', name: 'Low' }, { id: 'high', name: 'High' }, { id: 'max', name: 'Max' }] },
      }] }],
    })
    const { face } = await bench({ modelDirectory: directory })
    fireEvent.click(Array.from(cardOf('main').querySelectorAll('button')).find(b => b.textContent === '编辑')!)
    const dialog = await screen.findByRole('dialog')
    const effort = within(dialog).getByRole('combobox', { name: '推理强度' }) as HTMLButtonElement
    expect(effort.textContent).toBe('Off')
    expect(effort.disabled).toBe(false)
    fireEvent.click(effort)
    fireEvent.click(screen.getByRole('menuitem', { name: 'High' }))
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))
    await waitFor(() => { expect(directory.select).toHaveBeenCalledWith({ provider: 'p1', model: 'm1', reasoningEffort: 'high' }) })
    expect(face.updateMember).not.toHaveBeenCalled()
  })

  it('searches native models across names, ids and provider groups', async () => {
    const directory = modelDirectory({
      current: { provider: 'deepseek', model: 'flash' },
      groups: [
        { id: 'deepseek', name: 'DeepSeek API', models: [{ id: 'flash', name: 'DeepSeek-V4.1-Flash' }, { id: 'pro', name: 'DeepSeek-V4-Pro' }] },
        { id: 'other', name: 'Other API', models: [{ id: 'other-model', name: 'Other Model' }] },
      ],
    })
    await bench({ modelDirectory: directory })
    fireEvent.click(Array.from(cardOf('main').querySelectorAll('button')).find(b => b.textContent === '编辑')!)
    const dialog = await screen.findByRole('dialog')
    const model = within(dialog).getByRole('combobox', { name: '模型' })
    fireEvent.click(model)
    const search = screen.getByRole('searchbox', { name: '搜索模型名称或 ID' })
    expect(screen.getAllByRole('menuitem')).toHaveLength(3)
    fireEvent.change(search, { target: { value: 'flash' } })
    expect(screen.getAllByRole('menuitem').map(option => option.textContent)).toEqual(['DeepSeek-V4.1-Flash'])
    expect(screen.queryByText('Other API')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '清空搜索' }))
    expect(screen.getAllByRole('menuitem')).toHaveLength(3)
    expect(document.activeElement).toBe(search)
    fireEvent.change(search, { target: { value: 'other api' } })
    expect(screen.getAllByRole('menuitem').map(option => option.textContent)).toEqual(['Other Model'])
    expect(screen.getByText('Other API')).not.toBeNull()
    fireEvent.change(search, { target: { value: 'missing' } })
    expect(screen.queryAllByRole('menuitem')).toHaveLength(0)
    expect(screen.getByText('没有匹配的模型')).not.toBeNull()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.getByRole('dialog')).toBe(dialog)
    fireEvent.click(model)
    expect(screen.getAllByRole('menuitem')).toHaveLength(3)
    expect(directory.select).not.toHaveBeenCalled()
  })

  it('the edit dialog leads with the member\'s card and shows provider and mode as fixed facts', async () => {
    await bench({ providers: { ...PROVIDERS, presets: [{ id: 'dsh-video', name: '剪辑模式', isDefault: false }] } })
    fireEvent.click(Array.from(cardOf('ada').querySelectorAll('button')).find(b => b.textContent === '编辑')!)
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).queryByText('预览')).toBeNull()
    const locked = dialog.querySelector('dl')!
    expect(locked.textContent).toContain('Provider')
    expect(locked.textContent).toContain('kimi')
    expect(locked.textContent).toContain('不带模式')
    // The old "set at invite" sentence is gone (the 模式工具 line took its place).
    expect(dialog.textContent).not.toContain('邀请时定下')
    expect(within(dialog).queryByRole('combobox', { name: '模式' })).toBeNull()
  })

  it('the edit dialog prefills the member\'s effective model and serves the broker choices', async () => {
    const { face } = await bench({
      memberModel: async (child) => child === 'child-1' ? modelInfo() : null,
    })
    const adaCard = cardOf('ada')
    fireEvent.click(Array.from(adaCard.querySelectorAll('button')).find(b => b.textContent === '编辑')!)
    const dialog = await screen.findByRole('dialog')
    const input = editModelInput()
    await waitFor(() => { expect(input.value).toBe('kimi-k2') })
    expect(face.memberModel).toHaveBeenCalledWith('child-1')
    // The menu rides the member's own choices (memberModel, not harnessModel).
    await waitFor(() => { expect(screen.getByRole('button', { name: '选择模型' })).toBeTruthy() })
    fireEvent.click(screen.getByRole('button', { name: '选择模型' }))
    const items = screen.getAllByRole('menuitem')
    // The leading 默认 item means "clear the override, follow settings" here;
    // the prefilled effective model reads checked.
    expect(items[0].textContent).toBe('默认（用默认模型）')
    expect(items.slice(1).map(item => item.textContent)).toEqual(['kimi-k2', 'kimi-k1'])
    expect(dialog.querySelector('datalist')).toBeNull()
  })

  it('renders the shared member configuration panel and saves metadata without a second model write', async () => {
    const renderConfiguration = vi.fn((id: string) => <div>Shared configuration: {id}</div>)
    const { face } = await bench({ renderMemberConfiguration: renderConfiguration, memberModel: async () => modelInfo() })
    fireEvent.click(Array.from(cardOf('ada').querySelectorAll('button')).find(b => b.textContent === '编辑')!)
    await screen.findByText('Shared configuration: child-1')
    expect(screen.queryByRole('button', { name: '选择模型' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(face.setMemberModel).not.toHaveBeenCalled()
    expect(face.updateMember).not.toHaveBeenCalled()
  })

  it('the compatibility edit delegates model ownership to core without duplicating it in the room journal', async () => {
    const { face } = await bench({
      memberModel: async (child) => child === 'child-1' ? modelInfo() : null,
    })
    const adaCard = cardOf('ada')
    fireEvent.click(Array.from(adaCard.querySelectorAll('button')).find(b => b.textContent === '编辑')!)
    await screen.findByRole('dialog')
    const input = editModelInput()
    await waitFor(() => { expect(input.value).toBe('kimi-k2') })
    fireEvent.change(input, { target: { value: 'kimi-k1' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => { expect(face.setMemberModel).toHaveBeenCalledWith('child-1', 'kimi-k1') })
    await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
    expect(face.updateMember).not.toHaveBeenCalled()
    await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
  })

  it('clearing the model field only clears the core override for a started member', async () => {
    const { face } = await bench({
      memberModel: async (child) => child === 'child-1' ? modelInfo({ source: 'override', override: 'kimi-k2' }) : null,
    })
    const adaCard = cardOf('ada')
    fireEvent.click(Array.from(adaCard.querySelectorAll('button')).find(b => b.textContent === '编辑')!)
    await screen.findByRole('dialog')
    const input = editModelInput()
    await waitFor(() => { expect(input.value).toBe('kimi-k2') })
    fireEvent.change(input, { target: { value: ' ' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => { expect(face.setMemberModel).toHaveBeenCalledWith('child-1', undefined) })
    await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
    expect(face.updateMember).not.toHaveBeenCalled()
  })

  it('a broker refusal rides the dialog error line and aborts the save (no journal write, no close)', async () => {
    const { face } = await bench({
      memberModel: async (child) => child === 'child-1' ? modelInfo() : null,
      setMemberModel: async () => ({ ok: false as const, error: 'localAgent: a round is in flight' }),
    })
    const adaCard = cardOf('ada')
    fireEvent.click(Array.from(adaCard.querySelectorAll('button')).find(b => b.textContent === '编辑')!)
    await screen.findByRole('dialog')
    const input = editModelInput()
    await waitFor(() => { expect(input.value).toBe('kimi-k2') })
    fireEvent.change(input, { target: { value: 'kimi-k1' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByRole('alert')).toBeDefined()
    expect(screen.getByRole('alert').textContent).toBe('localAgent: a round is in flight')
    expect(face.updateMember).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBeDefined()
  })

  it('a never-started member persists the model through updateMember alone (no broker call)', async () => {
    const { face } = await bench()
    const cathyCard = cardOf('cathy')
    fireEvent.click(Array.from(cathyCard.querySelectorAll('button')).find(b => b.textContent === '编辑')!)
    await screen.findByRole('dialog')
    // No child session yet: the field opens on the journaled intent (empty).
    const input = editModelInput()
    expect(input.value).toBe('')
    fireEvent.change(input, { target: { value: 'kimi-k2' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => { expect(face.updateMember).toHaveBeenCalledWith('cathy', { model: 'kimi-k2' }) })
    expect(face.setMemberModel).not.toHaveBeenCalled()
  })
})

describe('rollName', () => {
  it('never rolls a taken or the current name, and exhausts cleanly', () => {
    for (let index = 0; index < 50; index += 1) {
      const rolled = rollName(['main', 'ada'], 'bill')!
      expect(rolled).not.toBe('ada')
      expect(rolled).not.toBe('bill')
      expect(NAME_POOL).toContain(rolled)
    }
    // Pool minus taken minus current is empty → undefined.
    expect(rollName(NAME_POOL.filter(name => name !== 'ada'), 'ada')).toBeUndefined()
  })
})
