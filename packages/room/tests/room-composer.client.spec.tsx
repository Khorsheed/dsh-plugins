// @vitest-environment jsdom
/** The room composer takeover: chain selector (room election + interaction yield), mention completion, dispatch submit, bare-message release, error line, the inherited environment surfaces (Stop, todo strip, queue strip, task capsule and tag, stats row). */
import { describe, expect, it, vi, afterEach } from 'vitest'
import { useSyncExternalStore } from 'react'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { UseProjection } from '@deepseek-ai/dsh-api-session-controller/client'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { ComposerChainProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { RoomComposer, roomInteractionKey, selectRoomComposer } from '../src/client/RoomComposer.tsx'
import type { DraftChip } from '../src/client/draft-chips.ts'
import { RoomStore, type RoomGateway } from '../src/client/room-store.ts'
import { RoomTaskTags } from '../src/client/task-tag.ts'
import { zh } from '../src/client/locales.ts'
import type {
  RoomComposerProps, RoomModelDirectory, RoomModelDirectoryState, RoomModelSelection, RoomMutationOutcome,
  RoomAttachmentsFace,
} from '../src/client/slots.ts'
import type { RoomDelivery, RoomState } from '../src/types.ts'

afterEach(() => {
  cleanup()
})

const SESSION = 'room-1' as SessionId

const STATE: RoomState = {
  members: [
    { name: 'main', kind: 'main-agent', invitedBy: 'human' },
    { name: 'ada', kind: 'cli', provider: 'kimi', invitedBy: 'human' },
    { name: 'bill', kind: 'cli', provider: 'codex', invitedBy: 'agent' },
  ],
  relays: [],
  tasks: [],
  runs: [],
  deliveries: [
    { id: '3:ada', dispatchSeq: 3, memberId: 'ada', status: 'running', origin: 'human', text: '出方案', task: 'msg-1', queuedAt: 1000, startedAt: 1100 },
    { id: '4:bill', dispatchSeq: 4, memberId: 'bill', status: 'uncertain', origin: 'human', text: '查日志', task: 'msg-2', queuedAt: 1200, startedAt: 1300 },
  ],
  jobs: [
    { id: 'msg-2', number: 2, title: '查日志', messages: [{ id: 'msg-2', time: 1200, text: '@bill 查日志' }], status: 'attention', startedAt: 1200, deliveries: ['4:bill'], members: ['bill'] },
    { id: 'msg-1', number: 1, title: '出方案', messages: [{ id: 'msg-1', time: 1000, text: '@ada 出方案' }], status: 'running', startedAt: 1000, deliveries: ['3:ada'], members: ['ada'] },
  ],
}

/** A store pre-primed with the STATE fixture. */
async function primedStore(state: RoomState = STATE): Promise<RoomStore> {
  const list = createSnapshotStore<{ current: SessionId | undefined }>({ current: undefined })
  const gateway: RoomGateway = {
    isRoom: async () => ({ ok: true, value: true }),
    getState: async () => ({ ok: true, value: { ok: true, value: state } }),
  }
  const store = new RoomStore({ sessions: { list } } as unknown as Context, gateway)
  await store.ensure(SESSION)
  return store
}

/** The session-snapshot slice the composer's inherited duties read. */
interface SessionSlice {
  readonly running: boolean
}

const IDLE: SessionSlice = { running: false }

/** The input-machine slice the composer reads and writes (the draft only). */
interface InputSlice {
  readonly draft: string
  /** The machine's reference chips (newer hosts); absent = the plain path. */
  readonly occurrences?: readonly DraftChip[]
}

type InputStore = ReturnType<typeof createSnapshotStore<InputSlice>>

interface Bench {
  roomStore: RoomStore
  area: HTMLTextAreaElement
  /**
   * The fake official input machine: setDraft writes the store (the draft IS
   * the machine now), submit must NEVER be called (busy admission stays out
   * of the dispatch path), persistDraft is a best-effort flush spy.
   */
  inputActions: { setDraft: ReturnType<typeof vi.fn>; submit: ReturnType<typeof vi.fn>; persistDraft: ReturnType<typeof vi.fn> }
  /** The machine's store — external writers (the quote path) push into it. */
  inputStore: InputStore
  /** The injected main-agent turn Stop (stubbed). */
  stop: ReturnType<typeof vi.fn>
  /** Re-render with some props replaced. */
  rerenderWith: (patch: Partial<RoomComposerProps>) => void
}

/** Render the composer with the framework shares stubbed (a stateful fake input machine backs the draft; stop is a spy). */
async function bench(
  submit: (sessionId: SessionId, text: string, targets?: readonly string[], task?: string) => Promise<RoomMutationOutcome>,
  options: {
    useProjection?: UseProjection | undefined
    t?: RoomComposerProps['t']
    session?: SessionSlice
    sessionPreset?: string
    state?: RoomState
    modeNames?: RoomComposerProps['modeNames']
    /** Prime (or share, across remounts) the machine's draft. */
    inputStore?: InputStore
    renderMemberConfiguration?: RoomComposerProps['renderMemberConfiguration']
    renderMemberInbox?: RoomComposerProps['renderMemberInbox']
    renderMemberTools?: ((id: string, placement: string) => ReactNode) | undefined
    stopMember?: (name: string) => void
    modelDirectory?: RoomModelDirectory
    openTasks?: (task?: string) => void
    taskTags?: RoomTaskTags
    /** Extra input actions (the chip-mode span edit). */
    extraInputActions?: Record<string, unknown>
    openReference?: (source: string, ref: string) => boolean
    listSessions?: RoomComposerProps['listSessions']
    insertSessionReference?: RoomComposerProps['insertSessionReference']
    setCoordinator?: RoomComposerProps['setCoordinator']
    controlMemberQueue?: RoomComposerProps['controlMemberQueue']
    withdrawDelivery?: RoomComposerProps['withdrawDelivery']
    updateDelivery?: RoomComposerProps['updateDelivery']
    updateNativeQueue?: RoomComposerProps['updateNativeQueue']
    busyEnter?: 'queue' | 'steer'
    restartRounds?: RoomComposerProps['restartRounds']
  } = {},
): Promise<Bench> {
  const roomStore = await primedStore(options.state)
  const sessionList = createSnapshotStore({
    byId: options.sessionPreset === undefined ? {} : {
      [SESSION]: { projectionValues: { agentPreset: options.sessionPreset } },
    },
  })
  const useSessions = (<T,>(selector: (snapshot: ReturnType<typeof sessionList.getSnapshot>) => T): T =>
    // eslint-disable-next-line react-hooks/rules-of-hooks -- the framework hook contract, faked
    useSyncExternalStore(sessionList.subscribe, () => selector(sessionList.getSnapshot()))) as unknown as RoomComposerProps['useSessions']
  const inputStore = options.inputStore ?? createSnapshotStore<InputSlice>({ draft: '' })
  const inputActions = {
    setDraft: vi.fn((text: string) => { inputStore.set({ draft: text }) }),
    submit: vi.fn(),
    persistDraft: vi.fn(),
    ...options.extraInputActions,
  }
  // The session standard kit's useInput: a reactive selector over the fake machine.
  const useInput = (<T,>(selector: (snapshot: InputSlice) => T): T =>
    // eslint-disable-next-line react-hooks/rules-of-hooks -- the framework hook contract, faked
    useSyncExternalStore(inputStore.subscribe, () => selector(inputStore.getSnapshot()))) as unknown as RoomComposerProps['useInput']
  const stop = vi.fn()
  const slice = options.session ?? IDLE
  const useSession = (<T,>(selector: (snapshot: SessionSlice) => T): T => selector(slice)) as unknown as RoomComposerProps['useSession']
  const props = {
    sessionId: SESSION,
    matched: { room: true },
    inputActions,
    useInput,
    useSessions,
    roomStore,
    submit,
    stop,
    setGoal: vi.fn(async () => ({ ok: true as const })),
    openTasks: options.openTasks,
    taskTags: options.taskTags,
    roomCwd: '/home/user/room',
    invite: vi.fn(async () => ({ ok: true as const, pendingFirstTask: false })),
    listProviders: vi.fn(async () => ({ localAgentAvailable: true, providers: [] })),
    browseDirectory: vi.fn(async () => null),
    modeNames: options.modeNames ?? (async () => new Map<string, string>()),
    renderMemberConfiguration: options.renderMemberConfiguration,
    renderMemberInbox: options.renderMemberInbox,
    renderMemberTools: options.renderMemberTools,
    stopMember: options.stopMember,
    modelDirectory: options.modelDirectory,
    openReference: options.openReference,
    listSessions: options.listSessions,
    insertSessionReference: options.insertSessionReference,
    setCoordinator: options.setCoordinator,
    controlMemberQueue: options.controlMemberQueue,
    withdrawDelivery: options.withdrawDelivery,
    updateDelivery: options.updateDelivery,
    updateNativeQueue: options.updateNativeQueue,
    useBusyEnter: (selector: (snapshot: 'queue' | 'steer') => unknown) => selector(options.busyEnter ?? 'queue'),
    restartRounds: options.restartRounds,
    useSession,
    // Default: a projection seat that serves nothing (no stats row, no todo strip).
    useProjection: options.useProjection === undefined
      ? (() => undefined) as unknown as UseProjection
      : options.useProjection,
    t: options.t ?? ((key: string) => key),
  } as unknown as RoomComposerProps
  const rendered = render(<RoomComposer {...props} />)
  const area = screen.getByRole('textbox') as HTMLTextAreaElement
  /** Re-render with some props replaced (a fresh injected face). */
  const rerenderWith = (patch: Partial<RoomComposerProps>): void => { rendered.rerender(<RoomComposer {...props} {...patch} />) }
  return { roomStore, area, inputActions, inputStore, stop, rerenderWith }
}

/** Change the draft with the caret at the end (a real typing position). */
function type(area: HTMLTextAreaElement, value: string): void {
  fireEvent.change(area, { target: { value, selectionStart: value.length, selectionEnd: value.length } })
}

describe('RoomComposer', () => {
  it('renders the textarea and a disabled send button on an empty draft', async () => {
    await bench(vi.fn())
    expect(screen.getByRole('textbox')).toBeDefined()
    expect((screen.getByRole('button', { name: 'composer.send' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('lists roster members on @ and inserts the picked name', async () => {
    const { area } = await bench(vi.fn())
    type(area, '@')
    // Only existing members — main agent included, no invite entry.
    const options = screen.getAllByRole('option')
    expect(options.map(option => option.textContent)).toEqual([
      'mainmember.kind.main', 'ada' + 'kimi', 'bill' + 'codex',
    ])
    // Keyboard: down to ada, Enter picks.
    fireEvent.keyDown(area, { key: 'ArrowDown' })
    fireEvent.keyDown(area, { key: 'Enter' })
    expect(area.value).toBe('@ada ')
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('filters candidates by the typed prefix and Esc closes the menu', async () => {
    const { area } = await bench(vi.fn())
    type(area, '@b')
    const options = screen.getAllByRole('option')
    expect(options).toHaveLength(1)
    expect(options[0]!.textContent).toContain('bill')
    fireEvent.keyDown(area, { key: 'Escape' })
    expect(screen.queryByRole('listbox')).toBeNull()
    // A later complete token re-opens completion after it.
    type(area, '@ada @')
    expect(screen.getAllByRole('option')).toHaveLength(3)
  })

  it('lists other sessions under the members — recent five (rooms marked) — and inserts a picked one as the host\'s chip', async () => {
    const sessions = [
      { sessionId: 's1', label: '开发剪辑插件', mention: '@[开发剪辑插件](dsh-session:czE)', createdAt: Date.now() },
      { sessionId: 'room-2', label: '读书会', mention: '@[读书会](dsh-session:x)', room: true },
      { sessionId: 's2', label: '山海经 3D 游戏共创', mention: '@[山海经](dsh-session:y)' },
      ...['a', 'b', 'c', 'd', 'e'].map(id => ({ sessionId: id, label: `会话 ${id}`, mention: `@[${id}](dsh-session:${id})` })),
    ]
    const listSessions = vi.fn(async () => sessions)
    const insertSessionReference = vi.fn(() => true)
    const { area } = await bench(vi.fn(), { listSessions, insertSessionReference, extraInputActions: { captureInsertion: () => ({ start: 0, end: 0, draftRev: 7 }), insertText: vi.fn() } })
    type(area, '去问问 @')
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(3 + 5))
    expect(screen.getByText('composer.at.members')).toBeDefined()
    expect(screen.getByText('composer.at.recent')).toBeDefined()
    expect(screen.getByText('composer.at.more')).toBeDefined()
    expect(screen.getByText('读书会').parentElement!.textContent).toContain('composer.at.room')

    // Fuzzy: the characters in order find the title.
    type(area, '去问问 @剪插')
    await waitFor(() => expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual([expect.stringContaining('开发剪辑插件')]))
    fireEvent.keyDown(area, { key: 'Enter' })
    expect(insertSessionReference).toHaveBeenCalledWith(sessions[0], { start: 4, end: 7, draftRev: 7 })
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('lists a room folded; → shows its members and picking one inserts the room under a 「成员（房间）」 label', async () => {
    const room = { sessionId: 'z', label: '游戏开发', mention: '@[游戏开发](dsh-session:eg)', room: true, members: [{ name: '游戏大师', kind: 'cli', provider: 'claude-local' }] }
    const insertSessionReference = vi.fn(() => true)
    const { area } = await bench(vi.fn(), { listSessions: vi.fn(async () => [room]), insertSessionReference, extraInputActions: { captureInsertion: () => ({ start: 0, end: 0, draftRev: 1 }), insertText: vi.fn() } })
    type(area, '@')
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(4))
    expect(screen.getAllByRole('option')[3]!.textContent).toContain('composer.at.room')
    for (let step = 0; step < 3; step += 1) fireEvent.keyDown(area, { key: 'ArrowDown' })
    fireEvent.keyDown(area, { key: 'ArrowRight' })
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(5))
    fireEvent.keyDown(area, { key: 'ArrowDown' })
    fireEvent.keyDown(area, { key: 'Enter' })
    expect(insertSessionReference).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'z', mention: '@[游戏大师（游戏开发）](dsh-session:eg)', displayTitle: '游戏大师（游戏开发）' }), { start: 0, end: 1, draftRev: 1 })
  })

  it('puts sessions kept on the member list in the members group, as the host\'s session mention', async () => {
    const insertSessionReference = vi.fn(() => true)
    const state = { members: [{ id: 'm-main', name: 'main', kind: 'main-agent', invitedBy: 'human' }], relays: [], tasks: [], runs: [], linked: [{ sessionId: 's1', title: '开发剪辑插件', time: 0 }] } as unknown as RoomState
    const { area } = await bench(vi.fn(), { state, listSessions: vi.fn(async () => [{ sessionId: 's1', label: '开发剪辑插件', mention: 'x' }]), insertSessionReference, extraInputActions: { captureInsertion: () => ({ start: 0, end: 0, draftRev: 1 }), insertText: vi.fn() } })
    type(area, '@开')
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(1))
    expect(screen.getByRole('option').textContent).toContain('team.external.linked')
    fireEvent.keyDown(area, { key: 'Enter' })
    expect(insertSessionReference).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 's1', mention: `@[开发剪辑插件](dsh-session:${Buffer.from(JSON.stringify('s1')).toString('base64url')})` }), expect.anything())
  })

  it('a re-render with a fresh face (the room ticks every second) does not cancel the session lookup', async () => {
    let resolve!: (rows: unknown[]) => void
    const listSessions = vi.fn(() => new Promise<never>((res) => { resolve = res as never }))
    const { area, rerenderWith } = await bench(vi.fn(), { listSessions })
    type(area, '@')
    await waitFor(() => expect(listSessions).toHaveBeenCalledTimes(1))
    const signal = (listSessions.mock.calls[0] as unknown as [string, AbortSignal])[1]
    // The room's per-second tick re-renders with a freshly built face.
    rerenderWith({ listSessions: vi.fn(async () => []) })
    expect(signal.aborted).toBe(false)
    resolve([{ sessionId: 's1', label: '开发剪辑插件', mention: 'x' }])
    await waitFor(() => expect(screen.getByText('开发剪辑插件')).toBeDefined())
  })

  it('falls back to the mention text when the host takes no chip', async () => {
    const listSessions = vi.fn(async () => [{ sessionId: 's1', label: '开发剪辑插件', mention: '@[开发剪辑插件](dsh-session:czE)' }])
    const { area } = await bench(vi.fn(), { listSessions })
    type(area, '@开发')
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(1))
    fireEvent.keyDown(area, { key: 'Enter' })
    expect(area.value).toBe('@[开发剪辑插件](dsh-session:czE) ')
  })

  it('submits an @-message as a dispatch and clears the draft', async () => {
    const submit = vi.fn(async (): Promise<RoomMutationOutcome> => ({ ok: true }))
    const { area, inputActions } = await bench(submit)
    type(area, '@ada 出方案')
    fireEvent.keyDown(area, { key: 'Enter' })
    await waitFor(() => { expect(submit).toHaveBeenCalledWith(SESSION, '@ada 出方案') })
    await waitFor(() => { expect(area.value).toBe('') })
    // The draft lives in the official machine: typing wrote it there and the
    // successful send cleared it there. The SUBMISSION never touches the
    // machine — busy admission stays out of the dispatch path.
    expect(inputActions.setDraft).toHaveBeenLastCalledWith('')
    expect(inputActions.submit).not.toHaveBeenCalled()
  })

  const NO_UPLOADS = {}
  it('pastes an image into the draft, shows it on the rail, and sends it with the message', async () => {
    const submit = vi.fn(async (): Promise<RoomMutationOutcome> => ({ ok: true }))
    const inputStore = createSnapshotStore<InputSlice>({ draft: '' })
    const ids = (): readonly string[] => (inputStore.getSnapshot() as { attachmentIds?: readonly string[] }).attachmentIds ?? []
    const prune = vi.fn(() => { inputStore.set({ ...inputStore.getSnapshot(), attachmentIds: [] } as InputSlice) })
    const { area, rerenderWith } = await bench(submit, { inputStore, extraInputActions: {
      // The real machine keeps attachment ids beside the draft text.
      setDraft: vi.fn((text: string) => { inputStore.set({ ...inputStore.getSnapshot(), draft: text }) }),
      addAttachments: (added: readonly string[]) => { inputStore.set({ ...inputStore.getSnapshot(), attachmentIds: [...ids(), ...added] } as InputSlice); return true },
      removeAttachment: () => true,
      pruneAttachments: prune,
    } })
    const file = new File(['x'], 'shot.png', { type: 'image/png' })
    const draftOf = { kind: 'image' as const, id: 'd1', file, previewUrl: 'blob:shot' }
    const face: RoomAttachmentsFace = {
      create: vi.fn(() => [draftOf]),
      resolve: requested => requested.includes('d1') ? [draftOf] : [],
      release: vi.fn(),
      retry: vi.fn(),
      uploads: { subscribe: () => () => {}, getSnapshot: () => NO_UPLOADS },
      serialize: vi.fn(async () => [{ type: 'image' as const, data: 'eA==', mediaType: 'image/png', name: 'shot.png' }]),
    }
    rerenderWith({ attachments: face })
    fireEvent.paste(area, { clipboardData: { files: [file], types: ['Files'] } })
    expect(face.create).toHaveBeenCalledWith(SESSION, [file])
    expect(await screen.findByAltText('shot.png')).toBeDefined()
    type(area, '@ada 看图')
    fireEvent.keyDown(area, { key: 'Enter' })
    await waitFor(() => { expect(submit).toHaveBeenCalledWith(SESSION, '@ada 看图', [], undefined, [{ type: 'image', data: 'eA==', mediaType: 'image/png', name: 'shot.png' }]) })
    await waitFor(() => { expect(face.release).toHaveBeenCalledWith('d1') })
    expect(prune).toHaveBeenCalledWith([])
  })

  it('a drop on the card is left to the official composer: it reaches the document listener, the card adds nothing itself', async () => {
    const submit = vi.fn(async (): Promise<RoomMutationOutcome> => ({ ok: true }))
    const inputStore = createSnapshotStore<InputSlice>({ draft: '' })
    const { area, rerenderWith } = await bench(submit, { inputStore, extraInputActions: { addAttachments: () => true, removeAttachment: () => {}, pruneAttachments: () => {} } })
    const create = vi.fn(() => [])
    rerenderWith({ attachments: { create, resolve: () => [], release: vi.fn(), retry: vi.fn(), uploads: { subscribe: () => () => {}, getSnapshot: () => NO_UPLOADS }, serialize: vi.fn(async () => []) } })
    const official = vi.fn()
    document.addEventListener('drop', official)
    const file = new File(['x'], 'shot.png', { type: 'image/png' })
    fireEvent.drop(area, { dataTransfer: { files: [file], types: ['Files'] } })
    document.removeEventListener('drop', official)
    // The official overlay sees the drop (and closes); the files land once, through it.
    expect(official).toHaveBeenCalledOnce()
    expect(create).not.toHaveBeenCalled()
  })

  it('members a restart interrupted get one 全部继续 that sends 继续 to all of them', async () => {
    const submit = vi.fn(async (): Promise<RoomMutationOutcome> => ({ ok: true }))
    const lost = 'Execution outcome is unknown after restart; reconcile before retrying'
    await bench(submit, { state: { ...STATE, runs: [
      { member: 'ada', state: 'failed', startedAt: 1, error: lost },
      { member: 'bill', state: 'failed', startedAt: 2, error: lost },
    ] } })
    fireEvent.click(screen.getByRole('button', { name: 'composer.continueAll' }))
    await waitFor(() => { expect(submit).toHaveBeenCalledWith(SESSION, 'composer.continueText', ['ada', 'bill']) })
  })

  it('全部继续 / 停止 go through the room\'s restart actions with the rounds\' run ids; no 待核对 anywhere', async () => {
    const restart = { continue: vi.fn(async (): Promise<RoomMutationOutcome> => ({ ok: true })), stop: vi.fn(async (): Promise<RoomMutationOutcome> => ({ ok: true })) }
    await bench(vi.fn(), { restartRounds: restart, state: { ...STATE, settings: { ...STATE.settings!, autoContinueAfterRestart: false }, runs: [
      { member: 'bill', runId: '4:bill', state: 'cancelled', endedBy: 'restart', startedAt: 1 },
    ], deliveries: [{ ...STATE.deliveries!.find(row => row.id === '4:bill')!, status: 'cancelled', endedBy: 'restart' }] } })
    fireEvent.click(screen.getByRole('button', { name: 'composer.continueAll' }))
    await waitFor(() => { expect(restart.continue).toHaveBeenCalledWith(['4:bill'], false) })
    const stopButton = screen.getByRole('button', { name: 'composer.stopInterrupted' }) as HTMLButtonElement
    await waitFor(() => { expect(stopButton.disabled).toBe(false) })
    fireEvent.click(stopButton)
    await waitFor(() => { expect(restart.stop).toHaveBeenCalledWith(['4:bill'], false) })
    expect(document.body.textContent).not.toContain('reconcile')
  })

  it('routes bare input through the room service', async () => {
    const submit = vi.fn(async (): Promise<RoomMutationOutcome> => ({ ok: true }))
    const { area, inputActions } = await bench(submit)
    type(area, '随便聊聊')
    fireEvent.keyDown(area, { key: 'Enter' })
    await waitFor(() => { expect(area.value).toBe('') })
    // Bare text dispatches through the room Remote (the host routes it to the
    // current coordinator) — the official machine carries the draft only,
    // never the submission.
    expect(inputActions.submit).not.toHaveBeenCalled()
    expect(submit).toHaveBeenCalledWith(SESSION, '随便聊聊')
  })

  it('reflects external machine-draft writes (the quote path) in the textarea', async () => {
    const inputStore = createSnapshotStore<InputSlice>({ draft: '' })
    const { area } = await bench(vi.fn(), { inputStore })
    expect(area.value).toBe('')
    // An external writer — quote-anything's 引用到当前会话 — drives the same
    // official input machine the fallback bar renders; the takeover follows.
    act(() => { inputStore.set({ draft: '> 况开场，从展开 Thinking 的日常体验切入。\n> —— 引用自「大模型心理学文章初稿组织」' }) })
    expect(area.value).toBe('> 况开场，从展开 Thinking 的日常体验切入。\n> —— 引用自「大模型心理学文章初稿组织」')
  })

  it('keeps the draft across a remount (the machine owns it, not the component)', async () => {
    const inputStore = createSnapshotStore<InputSlice>({ draft: '' })
    const first = await bench(vi.fn(), { inputStore })
    type(first.area, '写到一半')
    cleanup()
    const second = await bench(vi.fn(), { inputStore })
    expect(second.area.value).toBe('写到一半')
  })

  it('triggers the menu on a whitespace-preceded @ anywhere (line start, mid-sentence, sentence end), never on a glued @', async () => {
    const { area } = await bench(vi.fn())
    // Mid-sentence, whitespace-preceded.
    type(area, '让 @')
    expect(screen.getAllByRole('option')).toHaveLength(3)
    // Sentence end after CJK prose.
    type(area, '你现在在哪个目录 @')
    expect(screen.getAllByRole('option')).toHaveLength(3)
    // A glued @ (an email-style token) never opens the menu.
    type(area, '邮我 a@b')
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('matches a CJK member prefix mid-sentence', async () => {
    const state: RoomState = {
      ...STATE,
      members: [...STATE.members, { name: 'K酱', kind: 'cli', provider: 'kimi', invitedBy: 'human' }],
    }
    const { area } = await bench(vi.fn(), { state })
    type(area, '你现在在哪个目录 @K')
    const options = screen.getAllByRole('option')
    expect(options).toHaveLength(1)
    expect(options[0]!.textContent).toContain('K酱')
  })

  it('a menu pick mid-sentence addresses the member and dispatches the text verbatim', async () => {
    const submit = vi.fn(async (): Promise<RoomMutationOutcome> => ({ ok: true }))
    const { area, inputActions } = await bench(submit)
    type(area, 'K酱 你在哪个目录 @')
    // The mouse path: pick bill (third roster row) from the menu.
    fireEvent.mouseDown(screen.getAllByRole('option')[2]!)
    expect(area.value).toBe('K酱 你在哪个目录 @bill ')
    expect(screen.queryByRole('listbox')).toBeNull()
    fireEvent.keyDown(area, { key: 'Enter' })
    await waitFor(() => {
      expect(submit).toHaveBeenCalledWith(SESSION, 'K酱 你在哪个目录 @bill', ['bill'])
    })
    await waitFor(() => { expect(area.value).toBe('') })
    expect(inputActions.submit).not.toHaveBeenCalled()
  })

  it('a hand-typed mid-sentence mention stays prose for the coordinator', async () => {
    const submit = vi.fn(async (): Promise<RoomMutationOutcome> => ({ ok: true }))
    const { area, inputActions } = await bench(submit)
    // The caret sits after 吧: no active mention, Enter sends. The @ada inside
    // the sentence is prose, not addressing.
    type(area, '你去问 @ada 吧')
    fireEvent.keyDown(area, { key: 'Enter' })
    await waitFor(() => { expect(submit).toHaveBeenCalledWith(SESSION, '你去问 @ada 吧') })
    expect(inputActions.submit).not.toHaveBeenCalled()
  })

  it('shows the structured error line and keeps the draft on rejection', async () => {
    const submit = vi.fn(async (): Promise<RoomMutationOutcome> => ({ ok: false, message: '未知成员：ghost' }))
    const { area } = await bench(submit)
    type(area, '@ghost 干活')
    fireEvent.keyDown(area, { key: 'Enter' })
    await screen.findByRole('alert')
    expect(screen.getByRole('alert').textContent).toBe('未知成员：ghost')
    expect(area.value).toBe('@ghost 干活')
  })

  it('Enter while an IME composes (or the one closing it) commits the candidate, never sends', async () => {
    const submit = vi.fn(async () => ({ ok: true as const }))
    const { area } = await bench(submit)
    type(area, 'dsh')
    fireEvent.compositionStart(area)
    fireEvent.keyDown(area, { key: 'Enter', isComposing: true })
    fireEvent.compositionEnd(area)
    // Safari: the closing keydown arrives after compositionend.
    fireEvent.keyDown(area, { key: 'Enter' })
    fireEvent.keyUp(area, { key: 'Enter' })
    fireEvent.keyDown(area, { key: 'Enter', keyCode: 229 })
    expect(submit).not.toHaveBeenCalled()
    fireEvent.keyDown(area, { key: 'Enter' })
    await vi.waitFor(() => expect(submit).toHaveBeenCalledOnce())
  })

  it('renders the task capsule above the card; it and the amber attention capsule open the task page', async () => {
    const openTasks = vi.fn()
    await bench(vi.fn(), { openTasks, t: makeTranslate(zh) as RoomComposerProps['t'],
      state: { ...STATE, relays: [{ id: 'r1', from: 'ada', to: 'bill', content: 'x', state: 'pending', intent: { task: 'msg-2' } as never }] } })
    const taskCapsule = screen.getByTestId('room-task-capsule')
    expect(taskCapsule.textContent).toBe('1 个任务进行中')
    // The capsule sits before the composer card's textarea in tree order.
    const area = screen.getByRole('textbox')
    expect(taskCapsule.compareDocumentPosition(area) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    fireEvent.click(taskCapsule)
    expect(openTasks).toHaveBeenLastCalledWith()
    // A held message needs the human: straight to its task.
    fireEvent.click(screen.getByRole('button', { name: '⚠ 1 件需要处理' }))
    expect(openTasks).toHaveBeenLastCalledWith('msg-2')
  })

  it('names the coordinator a bare message goes to, with its provider', async () => {
    await bench(vi.fn(), { t: makeTranslate(zh) as RoomComposerProps['t'] })
    // STATE has no coordinator record: the room's own agent (main) coordinates.
    expect(screen.getByText('main')).toBeDefined()
    expect(screen.getByText('· 协调者 · DSH')).toBeDefined()
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).placeholder).toBe('跟main对话；@ 指定其他成员')
  })

  it('shows the coordinator mode and follows a handoff back to the native agent\'s room mode', async () => {
    const roster: RoomState = {
      ...STATE,
      members: [
        { id: 'legacy:1', name: 'main', kind: 'main-agent', invitedBy: 'human' },
        { id: 'm-ada', name: 'ada', kind: 'cli', provider: 'kimi', invitedBy: 'human', preset: 'dsh-writing' },
      ],
      coordinator: { version: 1, memberId: 'm-ada', previousMemberId: 'legacy:1', revision: 1, handoff: 'goal' },
      deliveries: [],
      jobs: [],
    }
    const { rerenderWith } = await bench(vi.fn(), {
      state: roster,
      sessionPreset: 'dsh-dev',
      modeNames: async () => new Map([
        ['dsh-writing', '写作模式'],
        ['dsh-dev', '开发模式'],
      ]),
      t: makeTranslate(zh) as RoomComposerProps['t'],
    })
    expect(await screen.findByText('· 协调者 · kimi · 写作模式')).toBeDefined()

    rerenderWith({ roomStore: await primedStore({ ...roster, coordinator: undefined }) })
    expect(await screen.findByText('· 协调者 · DSH · 开发模式')).toBeDefined()
  })

  it('the coordinator line opens the host menu and hands the role to the picked member', async () => {
    const setCoordinator = vi.fn(async () => ({ ok: true as const }))
    const roster: RoomState = {
      ...STATE,
      members: [
        { id: 'legacy:1', name: 'main', kind: 'main-agent', invitedBy: 'human' },
        { id: 'm-ada', name: 'ada', kind: 'cli', provider: 'kimi', role: '小说家', invitedBy: 'human' },
      ],
      deliveries: [],
      jobs: [],
    }
    await bench(vi.fn(), { t: makeTranslate(zh) as RoomComposerProps['t'], state: roster, setCoordinator })
    fireEvent.click(screen.getByRole('button', { name: /main.*协调者 · DSH/ }))
    expect(screen.getByText('切换协调者 · 之后不带 @ 的消息都交给他')).toBeDefined()
    expect(screen.getByText('小说家 · kimi')).toBeDefined()
    fireEvent.click(screen.getByRole('menuitem', { name: /ada/ }))
    await vi.waitFor(() => { expect(setCoordinator).toHaveBeenCalledWith('m-ada', 0) })
  })

  it('the coordinator switch waits while a member runs or a message is queued', async () => {
    const setCoordinator = vi.fn(async () => ({ ok: true as const }))
    const roster: RoomState = {
      ...STATE,
      members: [
        { id: 'legacy:1', name: 'main', kind: 'main-agent', invitedBy: 'human' },
        { id: 'm-ada', name: 'ada', kind: 'cli', provider: 'kimi', invitedBy: 'human' },
      ],
    }
    await bench(vi.fn(), { t: makeTranslate(zh) as RoomComposerProps['t'], state: roster, setCoordinator })
    // The menu still opens: it says why, and the other members are greyed out.
    const trigger = screen.getByRole('button', { name: /main.*协调者 · DSH/ }) as HTMLButtonElement
    expect(trigger.disabled).toBe(false)
    fireEvent.click(trigger)
    expect(screen.getByText('有成员正在运行或有消息在排队，结束后可切换协调者')).toBeDefined()
    const ada = screen.getByRole('menuitem', { name: /ada/ })
    expect(ada.getAttribute('aria-disabled') === 'true' || (ada as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(ada)
    expect(setCoordinator).not.toHaveBeenCalled()
  })

  it('a fresh room shows only the invite capsule', async () => {
    await bench(vi.fn(), { state: { ...STATE, deliveries: [], jobs: [] }, openTasks: vi.fn() })
    expect(screen.getByRole('button', { name: 'members.invite' })).toBeDefined()
    expect(screen.queryByTestId('room-task-capsule')).toBeNull()
  })

  it('queued room messages share one collapsed text dock, including their @ mention; a paused queue keeps its own capsule', async () => {
    const control = vi.fn(async () => undefined)
    const queued = (seq: number, text: string) => ({ id: `${seq}:m-ada`, dispatchSeq: seq, memberId: 'm-ada', status: 'queued' as const, origin: 'human' as const, text, preview: `@ada ${text}`, queuedAt: 1000 + seq, messageId: `msg-${seq}`, bubble: 'before' as const })
    const state: RoomState = {
      ...STATE,
      members: [
        { id: 'm-ada', name: 'ada', kind: 'cli', provider: 'kimi', invitedBy: 'human', childSessionId: 'child-ada' as SessionId },
        { id: 'm-bill', name: 'bill', kind: 'cli', provider: 'codex', invitedBy: 'human', childSessionId: 'child-bill' as SessionId },
      ],
      coordinator: { version: 1, memberId: 'm-ada', revision: 1, previousMemberId: 'm-bill', handoff: '' },
      deliveries: [queued(7, '第一条排队'), queued(9, '第二条排队')],
      restartFacts: { queuePaused: ['m-bill'] },
    }
    await bench(vi.fn(), { t: makeTranslate(zh) as RoomComposerProps['t'], state, openTasks: vi.fn() })
    expect(screen.queryByRole('button', { name: /⏳ 2 条消息在等 ada/ })).toBeNull()
    expect(screen.queryByText(/第一条排队/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '2 条排队消息' }))
    expect(screen.getByText('@ada 第一条排队')).toBeDefined()
    expect(screen.getByText('@ada 第二条排队')).toBeDefined()
    expect(screen.getByRole('button', { name: /⏸ bill 的队列已暂停/ }).textContent).toContain('去看看')
    cleanup()
    await bench(vi.fn(), { t: makeTranslate(zh) as RoomComposerProps['t'], state, openTasks: vi.fn(), controlMemberQueue: control })
    fireEvent.click(screen.getByRole('button', { name: /⏸ bill 的队列已暂停 ·\s*继续/ }))
    await vi.waitFor(() => { expect(control).toHaveBeenCalledWith('child-bill', 'resume') })
  })

  it('every still-queued room delivery stays actionable in the dock and leaves once admitted', async () => {
    const updateDelivery = vi.fn(async () => undefined)
    const row = (over: Partial<RoomDelivery>) => ({ id: '7:legacy:1', dispatchSeq: 7, memberId: 'legacy:1', status: 'queued' as const, origin: 'human' as const, text: '另外：师父不要死', queuedAt: 1000, messageId: 'msg-7', ...over })
    const base: RoomState = {
      ...STATE,
      members: [
        { id: 'legacy:1', name: 'main', kind: 'main-agent', invitedBy: 'human' },
        { id: 'm-ada', name: 'ada', kind: 'cli', provider: 'kimi', invitedBy: 'human' },
      ],
      deliveries: [row({}), row({ id: '8:m-ada', dispatchSeq: 8, memberId: 'm-ada', text: '给 ada 的', messageId: 'msg-8', bubble: 'before' })],
    }
    await bench(vi.fn(), { t: makeTranslate(zh) as RoomComposerProps['t'], state: base, updateDelivery })
    const strip = screen.getByTestId('room-queue-strip')
    expect(strip.textContent).not.toContain('待送达')
    fireEvent.click(screen.getByRole('button', { name: '2 条排队消息' }))
    expect(strip.textContent).toContain('另外：师父不要死')
    expect(screen.getByText('给 ada 的')).toBeDefined()
    fireEvent.click(screen.getAllByRole('button', { name: '删除排队消息' })[0]!)
    await vi.waitFor(() => { expect(updateDelivery).toHaveBeenCalledWith(7, 'legacy:1', { kind: 'remove' }) })
    cleanup()
    await bench(vi.fn(), { t: makeTranslate(zh) as RoomComposerProps['t'], state: { ...base, deliveries: [row({ status: 'running', bubble: 'after' })] } })
    expect(screen.queryByTestId('room-queue-strip')).toBeNull()
  })

  it('the task tag rides the next send as its task and clears; removing it leaves the filing to dsh', async () => {
    const taskTags = new RoomTaskTags()
    const submit = vi.fn(async () => ({ ok: true as const }))
    const { area } = await bench(submit, { taskTags })
    act(() => { taskTags.set(SESSION, { task: 'msg-1', label: '任务 1' }) })
    expect(screen.getByText('任务 1')).toBeDefined()
    expect(document.activeElement).toBe(area)
    type(area, '再补一个接口')
    fireEvent.keyDown(area, { key: 'Enter' })
    await vi.waitFor(() => expect(submit).toHaveBeenCalledWith(SESSION, '再补一个接口', [], 'msg-1'))
    await vi.waitFor(() => expect(screen.queryByText('任务 1')).toBeNull())

    act(() => { taskTags.set(SESSION, { task: 'new', label: '新任务' }) })
    fireEvent.click(screen.getByRole('button', { name: 'job.tagRemove' }))
    expect(screen.queryByText('新任务')).toBeNull()
    type(area, '随便聊聊')
    fireEvent.keyDown(area, { key: 'Enter' })
    await vi.waitFor(() => expect(submit).toHaveBeenLastCalledWith(SESSION, '随便聊聊'))
  })

  it('renders the stats row from the sessionStats and tokenUsage projections', async () => {
    const useProjection = ((key: string) => key === 'sessionStats'
      ? { turns: 2, steps: 3, llmMs: 45_200, toolMs: 0, ttftMs: 600, ttftSteps: 2, decodeMs: 2_000, decodeTokens: 80 }
      : key === 'tokenUsage'
        ? { uncachedInputTokens: 400, cacheReadTokens: 400, cacheWriteTokens: 200, outputTokens: 500 }
        : undefined) as unknown as UseProjection
    await bench(vi.fn(), { useProjection, t: makeTranslate(zh) as RoomComposerProps['t'] })
    expect(screen.getByText('2 轮 · 3 步')).toBeDefined()
    expect(screen.getByText('LLM 45.2s')).toBeDefined()
    // The speeds pair renders as one group.
    expect(screen.getByText('首 token 平均 0.3s · 40 tok/s')).toBeDefined()
    expect(screen.getByText('缓存命中 40%')).toBeDefined()
    expect(screen.getByText('输入 1K tok · 输出 500 tok')).toBeDefined()
  })

  it('renders no stats row when no projection value is served (silent degrade)', async () => {
    await bench(vi.fn(), { t: makeTranslate(zh) as RoomComposerProps['t'] })
    expect(screen.queryByText(/轮 · /)).toBeNull()
    expect(screen.queryByText(/tok/)).toBeNull()
  })
})

/** A minimal chain-currency owner: no pending interaction, an ordinary session. */
function owner(overrides: Partial<ComposerChainProps> = {}): ComposerChainProps {
  return {
    pendingInteraction: undefined,
    sessionId: SESSION,
    ...overrides,
  }
}

describe('selectRoomComposer', () => {
  it('elects a cached room session and declines a cache miss or a sessionless owner', () => {
    const cached = (id: SessionId): boolean => id === SESSION
    expect(selectRoomComposer(owner(), cached)).toEqual({ room: true })
    expect(selectRoomComposer(owner(), () => false)).toBeNull()
    expect(selectRoomComposer(owner({ sessionId: undefined }), cached)).toBeNull()
  })

  it('declines while an interaction is pending — the ApprovalPanel elects at priority 1', () => {
    const pending = owner({ pendingInteraction: { kind: 'question' } as never })
    expect(selectRoomComposer(pending, () => true)).toBeNull()
  })

  it('keeps the composer while the pending interaction is the room\'s own card (published for the session list only)', () => {
    const own = owner({ pendingInteraction: { key: roomInteractionKey('question', 'q1'), kind: 'question', sessionId: SESSION } as never })
    expect(selectRoomComposer(own, () => true)).toEqual({ room: true })
  })
})

describe('RoomComposer inherited environment duties', () => {
  it('keeps Send beside Stop while the coordinator runs and stops only the current turn', async () => {
    const { stop } = await bench(vi.fn(), {
      session: { running: true },
      t: makeTranslate(zh) as RoomComposerProps['t'],
    })
    expect((screen.getByRole('button', { name: '发送' }) as HTMLButtonElement).disabled).toBe(true)
    const stopButton = screen.getByRole('button', { name: '停止生成' }) as HTMLButtonElement
    expect(stopButton.disabled).toBe(false)
    fireEvent.click(stopButton)
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('accepts bare messages through the room while the coordinator is running', async () => {
    const submit = vi.fn(async (): Promise<RoomMutationOutcome> => ({ ok: true }))
    const { area, inputActions } = await bench(submit, { session: { running: true } })
    type(area, '排队等我')
    fireEvent.keyDown(area, { key: 'Enter' })
    await waitFor(() => { expect(area.value).toBe('') })
    expect(inputActions.submit).not.toHaveBeenCalled()
    expect(submit).toHaveBeenCalledWith(SESSION, '排队等我')
  })

  it('renders the todo strip from the todos projection and expands to the item list', async () => {
    const useProjection = ((key: string) => key === 'todos'
      ? [
        { content: '读代码', status: 'completed' },
        { content: '写补丁', status: 'in_progress' },
        { content: '跑测试', status: 'pending' },
      ]
      : undefined) as unknown as UseProjection
    await bench(vi.fn(), { useProjection, t: makeTranslate(zh) as RoomComposerProps['t'] })
    const strip = screen.getByTestId('room-todo-strip')
    expect(strip.textContent).toContain('任务')
    expect(strip.textContent).toContain('1 已完成')
    expect(strip.textContent).toContain('1 进行中')
    expect(strip.textContent).toContain('1 待处理')
    // Collapsed by default; the header expands to the status-glyph list.
    expect(screen.queryByText('写补丁')).toBeNull()
    fireEvent.click(within(strip).getByRole('button'))
    expect(screen.getByText('写补丁')).toBeDefined()
    expect(screen.getByText('跑测试').closest('li')?.getAttribute('data-status')).toBe('pending')
  })

  it('renders no todo strip when the projection is unserved, null, or an empty list', async () => {
    for (const value of [undefined, null, []]) {
      cleanup()
      const useProjection = ((key: string) => key === 'todos' ? value : undefined) as unknown as UseProjection
      await bench(vi.fn(), { useProjection, t: makeTranslate(zh) as RoomComposerProps['t'] })
      expect(screen.queryByTestId('room-todo-strip')).toBeNull()
    }
  })

  it('renders the queued-messages strip from the inbox projection (count header over one)', async () => {
    const useProjection = ((key: string) => key === 'inbox'
      ? {
        'next-turn': [
          { id: 'q1', content: [{ type: 'text', text: '第一条跟进' }], source: { kind: 'user' } },
          // Attachment blocks drop out of the preview; other non-text blocks flatten to [type].
          {
            id: 'q2',
            content: [
              { type: 'text', text: '带图  跟进' },
              { type: 'image', attachment: { attachmentId: 'a1' } },
              { type: 'tool_reference' },
            ],
            source: { kind: 'user', rpcId: 'r2' },
          },
        ],
        'next-step': [],
      }
      : undefined) as unknown as UseProjection
    await bench(vi.fn(), {
      session: { running: true },
      useProjection,
      t: makeTranslate(zh) as RoomComposerProps['t'],
    })
    const strip = screen.getByTestId('room-queue-strip')
    expect(strip.textContent).toContain('2 条排队消息')
    fireEvent.click(screen.getByRole('button', { name: /排队消息/ }))
    expect(screen.getByText('第一条跟进')).toBeDefined()
    expect(screen.getByText('带图 跟进 [tool_reference]')).toBeDefined()
  })

  it('a served-but-empty inbox projection hides the strip', async () => {
    const useProjection = ((key: string) => key === 'inbox'
      ? { 'next-turn': [], 'next-step': [] }
      : undefined) as unknown as UseProjection
    await bench(vi.fn(), {
      session: { running: true },
      useProjection,
    })
    expect(screen.queryByTestId('room-queue-strip')).toBeNull()
  })

  it('renders a single queued message directly and nothing without an inbox value', async () => {
    const useProjection = ((key: string) => key === 'inbox'
      ? { 'next-turn': [{ id: 'q1', content: [{ type: 'text', text: '唯一一条' }], source: { kind: 'user' } }], 'next-step': [] }
      : undefined) as unknown as UseProjection
    await bench(vi.fn(), { session: { running: true }, useProjection })
    expect(screen.getByTestId('room-queue-strip').textContent).toContain('唯一一条')
    cleanup()
    await bench(vi.fn())
    expect(screen.queryByTestId('room-queue-strip')).toBeNull()
  })
})

/** A stubbed official per-session directory: the shared store is real, select/load are spies. */
function modelDirectory(over: Partial<RoomModelDirectoryState> = {}) {
  const store = createSnapshotStore<RoomModelDirectoryState>({
    current: { provider: 'p1', model: 'm1' },
    groups: [
      {
        id: 'p1',
        name: 'Provider One',
        models: [
          { id: 'm1', name: 'Model One' },
          { id: 'm2', name: 'Model Two' },
        ],
      },
    ],
    status: 'ready',
    error: null,
    ...over,
  })
  return {
    store,
    load: vi.fn(async () => store.getSnapshot()),
    select: vi.fn(async (selection: RoomModelSelection): Promise<RemoteResult<void>> => {
      store.set({ ...store.getSnapshot(), current: selection })
      return { ok: true, value: undefined }
    }),
  }
}

describe('RoomComposer main-agent model picker', () => {
  it('renders no picker when the modelDirectories service is absent (silent degrade)', async () => {
    await bench(vi.fn())
    expect(screen.queryByRole('button', { name: 'composer.model.picker' })).toBeNull()
  })

  it('shows the current selection on the trigger, immediately before the send circle', async () => {
    await bench(vi.fn(), { modelDirectory: modelDirectory() })
    const trigger = screen.getByRole('button', { name: 'composer.model.picker' })
    expect(trigger.textContent).toContain('Model One')
    // The official composer's order: model seat → send, adjacent siblings.
    expect(trigger.parentElement!.nextElementSibling).toBe(screen.getByRole('button', { name: 'composer.send' }))
  })

  it('lists the directory models in the drilled-in model pane', async () => {
    await bench(vi.fn(), { modelDirectory: modelDirectory() })
    fireEvent.click(screen.getByRole('button', { name: 'composer.model.picker' }))
    // The root pane is the Model / Effort cell pair; drill into the model list.
    fireEvent.click(screen.getByRole('menuitem', { name: /composer\.model\.menu\.model/ }))
    const options = screen.getAllByRole('menuitemradio')
    expect(options.map(option => option.textContent)).toEqual(['Model One', 'Model Two'])
    // The current selection carries the checked radio.
    expect(options[0]!.getAttribute('aria-checked')).toBe('true')
    expect(options[1]!.getAttribute('aria-checked')).toBe('false')
  })

  it('selects through directory.select and re-labels from the shared store', async () => {
    const directory = modelDirectory()
    await bench(vi.fn(), { modelDirectory: directory })
    const trigger = screen.getByRole('button', { name: 'composer.model.picker' })
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('menuitem', { name: /composer\.model\.menu\.model/ }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Model Two' }))

    await waitFor(() => { expect(trigger.textContent).toContain('Model Two') })
    expect(directory.select).toHaveBeenCalledWith({ provider: 'p1', model: 'm2' })
  })

  it('shows the effort suffix in the trigger when the directory exposes reasoning metadata', async () => {
    const directory = modelDirectory({
      current: { provider: 'p1', model: 'm1', reasoningEffort: 'high' },
      groups: [
        {
          id: 'p1',
          name: 'Provider One',
          models: [
            {
              id: 'm1',
              name: 'Model One',
              reasoning: { efforts: [{ id: 'high', name: 'High' }, { id: 'low', name: 'Low' }] },
            },
          ],
        },
      ],
    })
    await bench(vi.fn(), { modelDirectory: directory })
    expect(screen.getByRole('button', { name: 'composer.model.picker' }).textContent).toContain('High')
  })

  it('surfaces a refused switch on the composer error line', async () => {
    const directory = modelDirectory()
    directory.select.mockRejectedValue(new Error('selectModel failed'))
    await bench(vi.fn(), { modelDirectory: directory, t: makeTranslate(zh) as RoomComposerProps['t'] })
    fireEvent.click(screen.getByRole('button', { name: zh['composer.model.picker'] }))
    fireEvent.click(screen.getByRole('menuitem', { name: new RegExp(zh['composer.model.menu.model']) }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Model Two' }))
    expect(await screen.findByRole('alert')).toBeDefined()
    expect(screen.getByRole('alert').textContent).toBe(zh['composer.model.failed'])
  })

  it('surfaces a refused switch answered as a settled RemoteResult and keeps the menu open', async () => {
    const directory = modelDirectory()
    directory.select.mockResolvedValue({ ok: false, error: { code: 'session/writer-held', message: 'held' } })
    await bench(vi.fn(), { modelDirectory: directory, t: makeTranslate(zh) as RoomComposerProps['t'] })
    fireEvent.click(screen.getByRole('button', { name: zh['composer.model.picker'] }))
    fireEvent.click(screen.getByRole('menuitem', { name: new RegExp(zh['composer.model.menu.model']) }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Model Two' }))
    expect(await screen.findByRole('alert')).toBeDefined()
    expect(screen.getByRole('alert').textContent).toBe(zh['composer.model.failed'])
    // The failure branch never closes the menu.
    expect(screen.getByRole('menu')).toBeDefined()
  })

  it('a settled ok RemoteResult closes the menu', async () => {
    const directory = modelDirectory()
    directory.select.mockResolvedValue({ ok: true, value: undefined })
    await bench(vi.fn(), { modelDirectory: directory, t: makeTranslate(zh) as RoomComposerProps['t'] })
    fireEvent.click(screen.getByRole('button', { name: zh['composer.model.picker'] }))
    fireEvent.click(screen.getByRole('menuitem', { name: new RegExp(zh['composer.model.menu.model']) }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Model Two' }))
    await waitFor(() => { expect(screen.queryByRole('menu')).toBeNull() })
    expect(screen.queryByRole('alert')).toBeNull()
  })
})


describe('Room queue and steer delivery', () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })

  const runningCodex: RoomState = {
    ...STATE,
    members: STATE.members.map(member => ({ ...member, id: member.name })),
    runs: [{ member: 'bill', runId: '20:bill', state: 'running', startedAt: 1 }],
    executions: [{ id: '20:bill', member: 'bill', memberId: 'bill', state: 'running', startedAt: 1, executionId: 'exec-bill', childSessionId: 'child-bill' as SessionId, steerCapability: 'available' }],
    deliveries: [{ id: '21:bill', dispatchSeq: 21, memberId: 'bill', status: 'queued', origin: 'human', text: '先补测试', preview: '@bill 先补测试', queuedAt: 2, messageId: 'msg-21', bubble: 'before' }],
  }

  it('edits and steers the original @ text through the room delivery action', async () => {
    const updateDelivery = vi.fn(async () => undefined)
    await bench(vi.fn(), { state: runningCodex, updateDelivery, t: makeTranslate(zh) as RoomComposerProps['t'] })
    expect(screen.getByText('@bill 先补测试')).toBeDefined()
    expect(screen.queryByText(/exec-bill|codex|Room adapter|吸收/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '编辑排队消息' }))
    const editor = screen.getByRole('textbox', { name: '编辑排队消息' })
    fireEvent.change(editor, { target: { value: '@bill 先补失败测试，再改实现' } })
    fireEvent.keyDown(editor, { key: 'Enter' })
    await vi.waitFor(() => expect(updateDelivery).toHaveBeenCalledWith(21, 'bill', { kind: 'edit', text: '@bill 先补失败测试，再改实现' }))
    fireEvent.click(await screen.findByRole('button', { name: '插话发送' }))
    await vi.waitFor(() => expect(updateDelivery).toHaveBeenCalledWith(21, 'bill', { kind: 'steer' }))
  })

  it('keeps an unsupported member queued and offers no steer action', async () => {
    const updateDelivery = vi.fn(async () => undefined)
    const state: RoomState = {
      ...runningCodex,
      deliveries: [{ ...runningCodex.deliveries![0]!, memberId: 'ada', id: '21:ada', preview: '@ada 先补测试' }],
      executions: runningCodex.executions!.map(row => ({ ...row, steerCapability: 'unsupported' as const })),
    }
    await bench(vi.fn(), { state, updateDelivery, t: makeTranslate(zh) as RoomComposerProps['t'] })
    expect((screen.getByRole('button', { name: '插话发送' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter', ctrlKey: true })
    expect(updateDelivery).not.toHaveBeenCalled()
  })

  it('sends an addressed draft with the shared busy-Enter preference and inverts it on the chord', async () => {
    const submit = vi.fn(async (): Promise<RoomMutationOutcome> => ({ ok: true }))
    const { area } = await bench(submit, { state: runningCodex, busyEnter: 'steer' })
    type(area, '@bill 先补测试')
    fireEvent.keyDown(area, { key: 'Enter' })
    await vi.waitFor(() => expect(submit).toHaveBeenCalledWith(SESSION, '@bill 先补测试', [], undefined, undefined, undefined, 'steer'))
    type(area, '@bill 下一条排队')
    fireEvent.keyDown(area, { key: 'Enter', ctrlKey: true })
    await vi.waitFor(() => expect(submit).toHaveBeenCalledWith(SESSION, '@bill 下一条排队'))
    expect(submit).not.toHaveBeenCalledWith(SESSION, expect.anything(), expect.anything(), undefined, undefined, undefined, 'queue')
  })

  it('uses the default queue preference for a capable target and steers on the chord', async () => {
    const submit = vi.fn(async (): Promise<RoomMutationOutcome> => ({ ok: true }))
    const { area } = await bench(submit, { state: runningCodex })
    type(area, '@bill 默认排队')
    fireEvent.keyDown(area, { key: 'Enter' })
    await vi.waitFor(() => expect(submit).toHaveBeenCalledWith(SESSION, '@bill 默认排队'))
    type(area, '@bill 改为插话')
    fireEvent.keyDown(area, { key: 'Enter', metaKey: true })
    await vi.waitFor(() => expect(submit).toHaveBeenCalledWith(SESSION, '@bill 改为插话', [], undefined, undefined, undefined, 'steer'))
  })

  it('routes the empty-draft chord through each native and room target, in order', async () => {
    const updateNativeQueue = vi.fn(async () => undefined)
    const updateDelivery = vi.fn(async () => undefined)
    await bench(vi.fn(), {
      state: runningCodex,
      session: { running: true },
      updateNativeQueue,
      updateDelivery,
      useProjection: ((key: string) => key === 'inbox' ? { 'next-turn': [{ id: 'native-1', content: [{ type: 'text', text: '原生排队' }], source: { kind: 'user' } }], 'next-step': [] } : undefined) as unknown as UseProjection,
      t: makeTranslate(zh) as RoomComposerProps['t'],
    })
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).placeholder).toBe('Cmd/Ctrl+Enter 插话发送全部排队消息')
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter', ctrlKey: true })
    await vi.waitFor(() => expect(updateDelivery).toHaveBeenCalledWith(21, 'bill', { kind: 'steer' }))
    expect(updateNativeQueue).toHaveBeenCalledWith('native-1', { kind: 'steer' })
    expect(updateNativeQueue.mock.invocationCallOrder[0]).toBeLessThan(updateDelivery.mock.invocationCallOrder[0]!)
  })
})

describe('external coordinator composer', () => {
  it('/ offers 压缩 compact; Enter completes it, an @mention prefix included; the coordinator\'s reminder renders in the row', async () => {
    const renderMemberTools = vi.fn((id: string, placement: string) => <span data-testid={`${placement}-${id}`} />)
    const state: RoomState = { ...STATE,
      members: STATE.members.map(member => ({ ...member, id: member.name, ...member.name === 'ada' ? { childSessionId: 'child-ada' as SessionId } : {} })),
      coordinator: { version: 1, memberId: 'ada', previousMemberId: 'main', revision: 1, handoff: 'goal' },
    }
    const { area, inputActions } = await bench(vi.fn(async () => ({ ok: true as const })), { state, renderMemberTools })
    expect(screen.getByTestId('composer-child-ada')).toBeDefined()
    type(area, '/co')
    expect(screen.getByRole('listbox', { name: 'composer.command.title' })).toBeDefined()
    fireEvent.keyDown(area, { key: 'Enter' })
    expect(inputActions.setDraft).toHaveBeenLastCalledWith('/compact')
    type(area, '@ada /')
    fireEvent.keyDown(area, { key: 'Tab' })
    expect(inputActions.setDraft).toHaveBeenLastCalledWith('@ada /compact')
    type(area, '/compact')
    expect(screen.queryByRole('listbox', { name: 'composer.command.title' })).toBeNull()
  })

  it('binds configuration and Stop to the coordinator and hides the former native todo/queue', async () => {
    const stopMember = vi.fn()
    const renderMemberConfiguration = vi.fn((id: string) => <div>Configuration for {id}</div>)
    const renderMemberInbox = vi.fn((id: string) => <div>Inbox for {id}</div>)
    const state: RoomState = { ...STATE,
      members: STATE.members.map(member => ({ ...member, id: member.name, ...member.name === 'ada' ? { childSessionId: 'child-ada' as SessionId } : {} })),
      coordinator: { version: 1, memberId: 'ada', previousMemberId: 'main', revision: 1, handoff: 'goal' },
      runs: [{ member: 'ada', state: 'running', startedAt: Date.now() }],
    }
    const submit = vi.fn(async () => ({ ok: true as const }))
    const { area, stop, inputActions } = await bench(submit, { state, stopMember, renderMemberConfiguration, renderMemberInbox,
      session: { running: true },
      useProjection: ((key: string) => key === 'inbox'
        ? { 'next-turn': [{ id: 'old', content: [{ type: 'text', text: 'old DSH input' }], source: { kind: 'user' } }], 'next-step': [] }
        : [{ content: 'old DSH todo', status: 'in_progress' }]) as unknown as UseProjection,
    })
    expect(screen.getByText('Configuration for child-ada')).toBeDefined()
    expect(screen.getByText('Inbox for child-ada')).toBeDefined()
    expect(screen.queryByText('old DSH todo')).toBeNull()
    expect(screen.queryByText('old DSH input')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'composer.stop' }))
    expect(stopMember).toHaveBeenCalledWith('ada')
    expect(stop).not.toHaveBeenCalled()
    type(area, 'next coordinator input')
    fireEvent.click(screen.getByRole('button', { name: 'composer.send' }))
    await waitFor(() => expect(submit).toHaveBeenCalledWith(SESSION, 'next coordinator input'))
    expect(inputActions.submit).not.toHaveBeenCalled()
  })
})

/**
 * A fake chip-aware machine: the draft is the clipboard projection, chips
 * fold to one character in detect coordinates, and `insertText` replaces a
 * detect span (deleting any chip inside it) under the revision CAS — the
 * host editor's contract, reduced to strings.
 */
function chipMachine(draft: string, chips: readonly DraftChip[]) {
  const inputStore = createSnapshotStore<InputSlice>({ draft, occurrences: chips })
  let rev = 0
  /** Detect index → clipboard index (a span edge never sits inside a chip). */
  const toClipboard = (detect: number, list: readonly DraftChip[]): number => {
    let shift = 0
    for (const item of list) {
      const at = item.offset - shift
      if (detect <= at) break
      shift += item.length - 1
    }
    return detect + shift
  }
  const insertText = vi.fn((text: string, span: { start: number; end: number; draftRev: number }) => {
    if (span.draftRev !== rev) return false
    const current = inputStore.getSnapshot()
    const list = current.occurrences ?? []
    const start = toClipboard(span.start, list)
    const end = toClipboard(span.end, list)
    const delta = text.length - (end - start)
    const next = list
      .filter(item => item.offset + item.length <= start || item.offset >= end)
      .map(item => item.offset >= end ? { ...item, offset: item.offset + delta } : item)
    rev += 1
    inputStore.set({ draft: current.draft.slice(0, start) + text + current.draft.slice(end), occurrences: next })
    return true
  })
  const captureInsertion = () => ({ start: 0, end: 0, draftRev: rev })
  return { inputStore, extraInputActions: { insertText, captureInsertion }, insertText }
}

describe('RoomComposer reference chips (chip-aware hosts)', () => {
  const QUOTE = '> 滚轮拉远拉近。\n> —— 引用\n'
  const quoteChip: DraftChip = { occurrenceId: 1, source: 'quote', ref: '{"v":1}', offset: 0, length: QUOTE.length, label: '引用「滚轮拉远拉近。」' }

  it('shows a chip row and only the typed text; typing after it keeps the chip', async () => {
    const machine = chipMachine(`${QUOTE} `, [quoteChip])
    const { area } = await bench(vi.fn(), { inputStore: machine.inputStore, extraInputActions: machine.extraInputActions })
    expect(screen.getByRole('button', { name: /引用「滚轮拉远拉近。」/ })).toBeTruthy()
    // The raw quote block never shows in the textarea — only the chip's trailing space.
    expect(area.value).toBe(' ')
    type(area, ' 镜头太晃')
    expect(machine.inputStore.getSnapshot()).toEqual({
      draft: `${QUOTE} 镜头太晃`,
      occurrences: [quoteChip],
    })
    expect(area.value).toBe(' 镜头太晃')
  })

  it('sends the full projection (the quote text included) through room dispatch', async () => {
    const submit = vi.fn(async () => ({ ok: true as const }))
    const machine = chipMachine(`${QUOTE} 镜头太晃`, [quoteChip])
    const { area } = await bench(submit, { inputStore: machine.inputStore, extraInputActions: machine.extraInputActions })
    fireEvent.keyDown(area, { key: 'Enter' })
    await waitFor(() => expect(submit).toHaveBeenCalledWith(SESSION, `${QUOTE} 镜头太晃`.trim()))
  })

  it('✕ removes the chip and keeps the typed text; a click previews through its source', async () => {
    const openReference = vi.fn(() => true)
    const machine = chipMachine(`${QUOTE} 镜头太晃`, [quoteChip])
    const { area } = await bench(vi.fn(), { inputStore: machine.inputStore, extraInputActions: machine.extraInputActions, openReference })
    fireEvent.click(screen.getByRole('button', { name: /引用「滚轮拉远拉近。」/ }))
    expect(openReference).toHaveBeenCalledWith('quote', '{"v":1}')
    fireEvent.click(screen.getByRole('button', { name: 'composer.chipRemove' }))
    expect(machine.inputStore.getSnapshot()).toEqual({ draft: ' 镜头太晃', occurrences: [] })
    expect(screen.queryByRole('button', { name: /引用「/ })).toBeNull()
    expect(area.value).toBe(' 镜头太晃')
  })

  it('falls back to the plain projection on a face without insertText', async () => {
    const inputStore = createSnapshotStore<InputSlice>({ draft: QUOTE, occurrences: [quoteChip] })
    const { area } = await bench(vi.fn(), { inputStore })
    expect(area.value).toBe(QUOTE)
    expect(screen.queryByRole('button', { name: /引用「/ })).toBeNull()
  })
})
