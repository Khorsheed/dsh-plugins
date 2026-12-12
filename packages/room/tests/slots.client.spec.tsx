// @vitest-environment jsdom
/** The browser half's apply: Remote mount, the slot entries, store wiring, teardown. */
import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { apply, inject } from '../src/client/index.ts'
import { InviteAgentAction } from '../src/client/InviteAgentAction.tsx'
import type { InviteAgentInjected, RoomComposerInjected, RoomSpeechInjected } from '../src/client/slots.ts'
import type { RoomState } from '../src/types.ts'
import type { SessionPanelActivity } from '@deepseek-ai/dsh-client-ui-session-panel/client'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

// The preset-visibility toggles apply register/unregister on the next
// animation frame; in the spec a frame is a zero timeout, so `settled()`
// flushes it.
beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0) as unknown as number)
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { clearTimeout(id) })
})

/** Flush the visibility controller's inventory fetch and the toggle's scheduled frame. */
async function settled(): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, 0))
}

/** An empty room state as the host's getState returns it. */
export const EMPTY_ROOM: RoomState = { members: [], relays: [], tasks: [], runs: [] }

/** Real cordis composition with the slot registry, locale runtime, and stub services. */
async function bench(options: {
  mountFails?: boolean
  /** Current session id and its cwd (undefined cwd = a session without one). */
  current?: { id: string; cwd?: string }
  /** Provide a uiWorkspace stub (the openSession route); absent = the service-less degrade. */
  uiWorkspace?: boolean
  activities?: boolean
} = {}) {
  const ctx = new Context()
  const activities: SessionPanelActivity[] = []
  const disposeActivity = vi.fn()
  await ctx.plugin(SlotRegistry).await()
  ctx.provide('locale', new LocaleRuntime(ctx))
  const remoteService = {
    $mount: options.mountFails === true
      ? vi.fn(async (): Promise<() => Promise<void>> => { throw new Error('already mounted') })
      : vi.fn(async (): Promise<() => Promise<void>> => async () => {}),
  }
  ctx.provide('remote', remoteService as never)
  const uiWorkspace = { openSession: vi.fn(), pickDirectory: vi.fn(), listDirectory: vi.fn() }
  if (options.uiWorkspace === true) ctx.provide('uiWorkspace', uiWorkspace as never)
  const remote = {
    invite: vi.fn(async () => ({ ok: true as const, value: { ok: true as const, value: { name: 'ada', pendingFirstTask: false } } })),
    listProviders: vi.fn(async () => ({ ok: true as const, value: { localAgentAvailable: true, providers: [] } })),
    isRoom: vi.fn(async ({ sessionId }: { sessionId: string }) => ({
      ok: true as const, value: sessionId === 'room-1',
    })),
    getState: vi.fn(async () => ({ ok: true as const, value: { ok: true as const, value: EMPTY_ROOM } })),
    postMessage: vi.fn(async () => ({
      ok: true as const,
      value: { ok: true as const, value: { parsed: { targets: [], text: 'x' }, seq: 1 } },
    })),
    cancel: vi.fn(async () => ({ ok: true as const, value: undefined })),
  }
  ctx.provide('remote.room', remote as never)
  const conversationEvents = { register: vi.fn(() => () => {}) }
  // Host 0.1.2's registry seat: uiConversation.events (the standalone
  // conversationEvents service is gone).
  ctx.provide('uiConversation', { events: conversationEvents } as never)
  const sessions = {
    open: vi.fn(),
    binding: vi.fn(() => undefined),
    list: createSnapshotStore({
      ids: options.current === undefined ? [] as string[] : [options.current.id],
      byId: options.current === undefined
        ? {}
        : { [options.current.id]: { id: options.current.id, retainedBy: { mainView: 1 }, ...(options.current.cwd === undefined ? {} : { cwd: options.current.cwd }) } },
      phase: 'pending',
      projectionsBySession: {},
      subagentsByParent: {}, jobsBySession: {}, currentAddress: undefined,
    }),
  }
  ctx.provide('sessions', sessions as never)
  const slots = ctx.get('slots') as SlotRegistry
  // The slot declarations as their owning packages declare them in production.
  slots.register({
    name: 'root',
    children: {
      'conversation.session.header.actions': { kind: 'list', scope: 'session' },
      'conversation.composer': { kind: 'chain', scope: 'session' },
      'conversation.view': { kind: 'list', scope: 'session' },
      'conversation.chat.node': { kind: 'keyed', scope: 'session' },
      'conversation.input.dock': { kind: 'list', scope: 'session' },
      'sidebar.right.pane.tab': { kind: 'keyed', scope: 'session' },
      'conversation.session.panel.activity.icon': { kind: 'keyed', scope: 'session', inline: true },
    },
  } as never, () => null)
  if (options.activities === true) {
    ctx.provide('sessionPanelActivities', {
      register: (activity: SessionPanelActivity) => {
        activities.push(activity)
        return disposeActivity
      },
    })
  }
  return { ctx, slots, remote, remoteService, sessions, conversationEvents, uiWorkspace, activities, disposeActivity }
}

describe('room client apply', () => {
  it('declares the services it uses', () => {
    expect(inject).toEqual(['slots', 'sessions', 'remote', 'locale'])
  })

  it('registers room runs and routes navigation and stop through the existing public channels', async () => {
    const { ctx, slots, remote, uiWorkspace, activities, disposeActivity } = await bench({
      current: { id: 'room-1' }, uiWorkspace: true, activities: true,
    })
    const running: RoomState = {
      members: [{ id: 'ada', name: 'Ada', kind: 'cli', invitedBy: 'human', childSessionId: 'child-ada' as never }],
      relays: [], tasks: [], runs: [],
      deliveries: [{
        id: 'run-ada', dispatchSeq: 1, memberId: 'ada', status: 'running', origin: 'human',
        text: 'Inspect', queuedAt: 80, startedAt: 100,
      }],
      executions: [{
        id: 'run-ada', runId: 'run-ada', member: 'Ada', memberId: 'ada',
        childSessionId: 'child-ada' as never, state: 'running', startedAt: 100,
      }],
    }
    remote.getState.mockResolvedValue({ ok: true, value: { ok: true, value: running } })
    const fiber = ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    await settled()
    expect(activities.map(activity => activity.id)).toEqual(['room-runs'])
    expect(activities[0]).toMatchObject({ group: { id: 'background-jobs', order: 300 } })
    expect(slots.entries('conversation.session.panel.activity.icon').map(entry => entry.options.key)).toContain('room-runs')
    const observed = activities[0]!.observe('room-1' as never)
    const off = observed.subscribe(() => {})
    await settled()
    const item = observed.getSnapshot()[0]
    expect(item).toMatchObject({ id: 'run-ada', status: 'running', text: 'Inspect', time: 100 })
    if (item?.action?.kind === 'goto') item.action.onClick()
    expect(uiWorkspace.openSession).toHaveBeenCalledWith('child-ada')
    await expect(item?.onStop?.()).resolves.toBe(true)
    expect(remote.cancel).toHaveBeenCalledWith({ sessionId: 'room-1', name: 'Ada' })
    off()
    await fiber.dispose()
    expect(disposeActivity).toHaveBeenCalledTimes(1)
    expect(slots.entries('conversation.session.panel.activity.icon')).toHaveLength(0)
  })

  it('mounts the Remote, registers the fifteen node Definitions, the activity-calls Turn data and the slot entries with the right shapes', async () => {
    const { ctx, slots, remoteService, conversationEvents } = await bench()
    await ctx.plugin({ inject: [...inject], apply }).await()
    await settled()
    expect(remoteService.$mount).toHaveBeenCalledTimes(1)
    // Fifteen node Definitions (M9: room-auto-continue) plus the member-activity Turn-data Definition.
    expect(conversationEvents.register).toHaveBeenCalledTimes(17)

    const header = slots.entries('conversation.session.header.actions')
    expect(header).toHaveLength(1)
    expect(header[0]!.options.id).toBe('room-invite-agent')

    const composer = slots.entries('conversation.composer')
    expect(composer).toHaveLength(1)
    expect(composer[0]!.options.priority).toBe(-10)
    // The chain selector declines while nothing is cached (no session here).
    const select = (composer[0] as { select?: (owner: object) => unknown }).select
    expect(select).toBeTypeOf('function')
    expect(select!({ pendingInteraction: undefined })).toBeNull()

    const views = slots.entries('conversation.view')
    expect(views).toHaveLength(1)
    expect(views[0]!.options.id).toBe('room-members')
    expect((views[0]!.options.label as () => string)()).toBe('Members')

    const nodes = slots.entries('conversation.chat.node').map(entry => entry.options.key)
    expect(nodes).toEqual(['room-speech', 'room-run', 'room-event', 'room-relay', 'room-dispatch', 'room-receipt', 'room-auto-continue', 'room-compaction', 'room-inbox', 'room-approval', 'room-question', 'room-decision', 'room-help', 'room-help-reply', 'room-help-request'])

    // The dock capsules no longer occupy the input dock: that seat hides with
    // the official fallback under the composer takeover, so the takeover
    // renders the capsules itself and the dock stays untouched.
    expect(slots.entries('conversation.input.dock')).toHaveLength(0)
  })

  it('still registers every surface when the Remote mount fails (already mounted elsewhere)', async () => {
    const { ctx, slots } = await bench({ mountFails: true })
    await ctx.plugin({ inject: [...inject], apply }).await()
    await settled()
    expect(slots.entries('conversation.session.header.actions')).toHaveLength(1)
    expect(slots.entries('conversation.composer')).toHaveLength(1)
    expect(slots.entries('conversation.view')).toHaveLength(1)
    expect(slots.entries('conversation.chat.node')).toHaveLength(15)
  })

  it('the header action face invites through the Remote bound to the session (its own cwd rides as the placeholder)', async () => {
    const { ctx, slots, remote } = await bench({ current: { id: 's-1', cwd: '/home/user/work' } })
    await ctx.plugin({ inject: [...inject], apply }).await()
    const entry = slots.entries('conversation.session.header.actions')[0]!
    const face = (entry.inject as unknown as (sessionId: string) => InviteAgentInjected)('s-1')
    expect(face.roomCwd).toBe('/home/user/work')
    const outcome = await face.invite({ provider: 'kimi-cli', name: 'ada' })
    expect(outcome).toEqual({ ok: true, pendingFirstTask: false })
    expect(remote.invite).toHaveBeenCalledWith({ sessionId: 's-1', provider: 'kimi-cli', name: 'ada' })
  })

  it('the invite face routes native picks and browse listings through uiWorkspace', async () => {
    const { ctx, slots, uiWorkspace } = await bench({ uiWorkspace: true })
    await ctx.plugin({ inject: [...inject], apply }).await()
    const entry = slots.entries('conversation.session.header.actions')[0]!
    const face = (entry.inject as unknown as (sessionId: string) => InviteAgentInjected)('s-1')
    const listing = {
      path: '/home/user', home: '/home/user', crumbs: [],
      entries: [{ name: 'project', path: '/home/user/project', hidden: false }], truncated: false,
    }
    uiWorkspace.pickDirectory.mockResolvedValue('/home/user/picked')
    uiWorkspace.listDirectory.mockResolvedValue(listing)
    await expect(face.browseDirectory()).resolves.toBe('/home/user/picked')
    const controller = new AbortController()
    await expect(face.listDirectory?.('/home/user', controller.signal)).resolves.toBe(listing)
    expect(uiWorkspace.listDirectory).toHaveBeenCalledWith('/home/user', controller.signal)
  })

  it('the invite face distinguishes a missing native picker from cancellation', async () => {
    const { ctx, slots } = await bench()
    await ctx.plugin({ inject: [...inject], apply }).await()
    const entry = slots.entries('conversation.session.header.actions')[0]!
    const face = (entry.inject as unknown as (sessionId: string) => InviteAgentInjected)('s-1')
    expect(face.listDirectory).toBeUndefined()
    await expect(face.browseDirectory()).rejects.toThrow('native directory picker unavailable')
  })

  it('the composer selector claims exactly the cached-room sessions', async () => {
    const { ctx, slots } = await bench()
    await ctx.plugin({ inject: [...inject], apply }).await()
    const entry = slots.entries('conversation.composer')[0]!
    const select = (entry as unknown as { select: (owner: object) => unknown }).select
    // No session, or an uncached one: decline (the official bar stays).
    expect(select({ pendingInteraction: undefined, sessionId: undefined })).toBeNull()
    expect(select({ pendingInteraction: undefined, sessionId: 'plain' })).toBeNull()
    // Prime the cache through the injected store (the isRoom stub: only 'room-1' is a room).
    // The composer inject binds the task-board actions to the session id.
    const face = (entry.inject as unknown as (sessionId: string) => RoomComposerInjected)('room-1')
    await face.roomStore.ensure('room-1' as never)
    expect(select({ pendingInteraction: undefined, sessionId: 'room-1' })).toEqual({ room: true })
  })

  it('the @ menu reads the host\'s session candidates through their RemoteResult, rooms flagged with members', async () => {
    const { ctx, slots, remote } = await bench()
    const candidates = vi.fn(async (_sessionId: string, query: string) => ({ ok: true as const, value: [
      { sessionId: 'plain-1', label: '开发剪辑插件', mention: '@[开发剪辑插件](dsh-session:a)' },
      { sessionId: 'room-1', label: '游戏开发', mention: '@[游戏开发](dsh-session:b)' },
    ].filter(row => query === '' || row.label.includes(query)) }))
    ctx.provide('remote.sessionReferenceResolver', { candidates } as never)
    remote.getState.mockResolvedValue({ ok: true as const, value: { ok: true as const, value: { ...EMPTY_ROOM, members: [{ name: '游戏大师', kind: 'cli', provider: 'claude-local', invitedBy: 'agent' }] } } } as never)
    await ctx.plugin({ inject: [...inject], apply }).await()
    const entry = slots.entries('conversation.composer')[0]!
    const face = (entry.inject as unknown as (sessionId: string) => RoomComposerInjected)('room-x')
    const rows = await face.listSessions!('', new AbortController().signal)
    expect(rows).toMatchObject([
      { sessionId: 'plain-1', label: '开发剪辑插件' },
      { sessionId: 'room-1', room: true, members: [{ name: '游戏大师', provider: 'claude-local' }] },
    ])
    // An archived session is never offered.
    ctx.provide('workspaces', { list: { getSnapshot: () => ({ archivedSessionIds: ['plain-1'] }) } } as never)
    expect((await face.listSessions!('', new AbortController().signal)).map(row => row.sessionId)).toEqual(['room-1'])
    candidates.mockResolvedValueOnce({ ok: false } as never)
    expect(await face.listSessions!('', new AbortController().signal)).toHaveLength(0)
  })

  it('openSession routes through uiWorkspace and swallows its synchronous refusal (alpha.2)', async () => {
    const { ctx, slots, uiWorkspace } = await bench({ uiWorkspace: true })
    await ctx.plugin({ inject: [...inject], apply }).await()
    const entry = slots.entries('conversation.chat.node').find(node => node.options.key === 'room-speech')!
    const face = (entry.inject as unknown as () => RoomSpeechInjected)()
    face.openSession('child-1' as never)
    expect(uiWorkspace.openSession).toHaveBeenCalledWith('child-1')
    // alpha.2's openSession throws synchronously on an unretainable target — the gesture degrades.
    uiWorkspace.openSession.mockImplementation(() => { throw new Error('cannot retain') })
    expect(() => { face.openSession('gone' as never) }).not.toThrow()
  })

  it('openSession degrades to a no-op without the uiWorkspace service', async () => {
    const { ctx, slots } = await bench()
    await ctx.plugin({ inject: [...inject], apply }).await()
    const entry = slots.entries('conversation.chat.node').find(node => node.options.key === 'room-speech')!
    const face = (entry.inject as unknown as () => RoomSpeechInjected)()
    expect(() => { face.openSession('child-1' as never) }).not.toThrow()
  })

  it('opens the task page in the optional host sidebar and disposes its registration', async () => {
    const { ctx, slots } = await bench({ current: { id: 'room-1' } })
    const openTab = vi.fn()
    const unregister = vi.fn()
    const register = vi.fn(() => unregister)
    ctx.provide('sidebarRight', { openTab } as never)
    ctx.provide('sidebarRightTabs', { register } as never)
    const fiber = ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    await settled()
    expect(register).toHaveBeenCalledWith(expect.objectContaining({ id: '@khorsheed/dsh-room/tasks', kind: 'room-tasks' }))
    expect(slots.entries('sidebar.right.pane.tab').map(entry => entry.options.key)).toContain('@khorsheed/dsh-room/tasks')
    const composer = slots.entries('conversation.composer')[0]!
    const face = (composer.inject as unknown as (sessionId: string) => RoomComposerInjected)('room-1')
    // 任务 and 团队 share one sidebar page: only the collaboration kind registers.
    expect(register).toHaveBeenCalledTimes(1)
    face.openTasks?.()
    expect(openTab).toHaveBeenCalledWith('room-tasks', { params: { view: 'tasks' } })
    face.openTasks?.('msg-1')
    expect(openTab).toHaveBeenCalledWith('room-tasks', { params: { view: 'tasks', task: 'msg-1' } })
    await fiber.dispose()
    expect(unregister).toHaveBeenCalled()
  })

  it('sends a stable retry ID through the Remote and retires it after acknowledgement', async () => {
    const { ctx, slots, remote } = await bench()
    await ctx.plugin({ inject: [...inject], apply }).await()
    const entry = slots.entries('conversation.composer')[0]!
    const face = (entry.inject as unknown as (sessionId: string) => RoomComposerInjected)('room-1')
    remote.postMessage.mockRejectedValueOnce(new Error('reply lost'))
    await expect(face.submit('room-1' as never, 'original')).rejects.toThrow('reply lost')
    await face.submit('room-1' as never, 'original')
    const calls = remote.postMessage.mock.calls as unknown as [{ requestId: string }][]
    expect(calls[0]![0].requestId).toBeTypeOf('string')
    expect(calls[1]![0].requestId).toBe(calls[0]![0].requestId)
    await face.submit('room-1' as never, 'original')
    expect(calls[2]![0].requestId).not.toBe(calls[0]![0].requestId)
  })

  it('the composer entry never touches the undeclared remote.commands proxy; /compact probes it at send time', async () => {
    const { ctx, slots, remoteService } = await bench()
    // The host proxy throws on a service missing from `inject`.
    Object.defineProperty(remoteService, 'commands', { get: () => { throw new Error('cannot get property "remote.commands" without inject') } })
    await ctx.plugin({ inject: [...inject], apply }).await()
    const entry = slots.entries('conversation.composer')[0]!
    const face = (entry.inject as unknown as (sessionId: string) => RoomComposerInjected)('room-1')
    expect(await face.runCommand!('room-1' as never, '/compact')).toEqual(expect.any(String))
    const execute = vi.fn(async () => ({ ok: true, value: {} }))
    ctx.provide('remote.commands', { execute } as never)
    expect(await face.runCommand!('room-1' as never, '/compact')).toBeNull()
    expect(execute).toHaveBeenCalledWith('room-1', '/compact', [])
  })

  it('collapses every contribution on teardown', async () => {
    const { ctx, slots } = await bench()
    const fiber = ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    await fiber.dispose()
    expect(slots.entries('conversation.session.header.actions')).toHaveLength(0)
    expect(slots.entries('conversation.composer')).toHaveLength(0)
    expect(slots.entries('conversation.view')).toHaveLength(0)
    expect(slots.entries('conversation.chat.node')).toHaveLength(0)
    expect(slots.entries('conversation.input.dock')).toHaveLength(0)
  })

  it('the header action chip opens the invite dialog on click', async () => {
    const face: InviteAgentInjected = {
      roomCwd: '/home/user/room',
      invite: vi.fn(async () => ({ ok: true as const, pendingFirstTask: false })),
      listProviders: vi.fn(async () => ({ localAgentAvailable: true, providers: [] })),
      browseDirectory: vi.fn(async () => null),
      listNames: vi.fn(() => []),
      // The criterion's fail-open stub: everything shows.
      roomChrome: { show: () => true, subscribe: () => () => {} },
    }
    render(<InviteAgentAction {...({ ...face, t: (key: string) => key } as never)} />)
    fireEvent.click(screen.getByRole('button', { name: 'action.inviteAgent' }))
    expect(await screen.findByRole('dialog')).toBeDefined()
    expect(face.listProviders).toHaveBeenCalled()
  })
})
