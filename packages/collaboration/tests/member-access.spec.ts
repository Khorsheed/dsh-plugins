import { afterEach, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { Peer, HostConnectionService } from '@deepseek-ai/dsh-client-connection'
import Registry from '@deepseek-ai/dsh-typert-registry'
import Access from '@deepseek-ai/dsh-api-remote-access'
import Gateway from '@deepseek-ai/dsh-api-gateway'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import SettingsController from '@deepseek-ai/dsh-api-settings-controller'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { installMemberAccess, type CollaborationMembers } from '../src/access/service.ts'
import { TargetMembers } from '../src/access/members.ts'
import { emptyGrant, parseGrant } from '../src/access/permissions.ts'

const alice = { providerId: 'fixture', tenantId: 'team', subjectId: 'alice' }
const bob = { ...alice, subjectId: 'bob' }
const fixtures: { ctx: Context; root: string }[] = []
afterEach(async () => { for (const f of fixtures.splice(0)) { await f.ctx.fiber.dispose(); await rm(f.root, { recursive: true, force: true }) } })
/** Test transport supplies an already verified account; these tests do not claim to verify external login. */
class SessionProbe extends TypertRemoteService {
  constructor(ctx: Context) { super(ctx, 'session') }
  @Remote({ resources: { session: sessionId => sessionId } })
  prompt(sessionId: string, text: string, principal?: unknown) { return { text, principal: this.ctx.invocation!.peer.principal } }
  @Remote({ mode: 'stream', resources: { session: sessionId => sessionId } })
  async *follow(sessionId: string, signal: AbortSignal) {
    yield { sessionId }
    await new Promise<void>(resolve => signal.aborted ? resolve() : signal.addEventListener('abort', () => resolve(), { once: true }))
  }
  @Remote
  create(request: { workspaceId?: string; sessionId?: string; cwd?: string }) { return { sessionId: request.sessionId ?? 'created' } }
}
async function fixture(enable = true) {
  const parent = join(import.meta.dirname, '../lib/test-members'); await mkdir(parent, { recursive: true })
  const root = await mkdtemp(join(parent, 'case-')), ctx = new Context()
  fixtures.push({ ctx, root })
  await ctx.plugin(Registry); await ctx.plugin(Access); await ctx.plugin(Gateway)
  ctx.typert.resources.register('session', { field: 'sessionId' })
  await ctx.plugin(SessionProbe)
  const written: string[] = [], settingsWritten: string[] = [], secrets = new Map<string, string>()
  ctx.provide('settings', { writable: true,
    describe: () => ['local-agent', 'default-model'].map(ns => ({ ns, autoGenerate: true, schema: {}, value: {}, revision: 0, applies: 'live' })),
    update: async (ns: string) => { settingsWritten.push(ns) },
  } as never)
  ctx.provide('credentials', { describe: async (ref: string) => ({ set: secrets.has(ref) }), set: async (ref: string, value: string) => { written.push(ref); secrets.set(ref, value) }, unset: async (ref: string) => { secrets.delete(ref) } } as never)
  await ctx.plugin(SettingsController)
  ctx.provide('workspaceRegistry', { get: (id: string) => id === 'project' ? { sessionIds: ['shared'] } : undefined } as never)
  new HostConnectionService(ctx, [], {} as never)
  installMemberAccess(ctx, root)
  await new Promise<void>(resolve => setTimeout(resolve, 0))
  const service = ctx.get('collaborationMembers') as CollaborationMembers
  expect(service).toBeDefined(); await service.ready
  if (enable) await service.store.update({ action: 'enable', enabled: true, revision: 0 })
  const grant = async (account: typeof alice, patch: Partial<ReturnType<typeof emptyGrant>>, expiresAt: number | null = null) => service.store.update({
    action: 'put', revision: service.store.snapshot().revision, account, name: account.subjectId, grant: { ...emptyGrant(), ...patch }, expiresAt,
  })
  const call = (peer: any, namespace: string, method: string, args = {}) => ctx.typertGateway.invoke({ peer, namespace, method, args })
  return { ctx, root, service, grant, call, written, settingsWritten }
}

it('leaves existing local queues untouched until membership has been configured, then sweeps even when disabled', async () => {
  const f = await fixture(false)
  let reads = 0
  const cancelled: string[] = []
  f.ctx.provide('sessions', { list: () => [{ id: 'member', header: { origin: 'subagent' } }] } as never)
  f.ctx.provide('localAgent', {
    readMemberInbox: () => { reads++; return { messages: [{ id: 'pending', status: 'queued', authority: {
      principal: JSON.stringify({ kind: 'collaboration-member', memberId: 'removed', actor: alice }), action: 'session/prompt', sessionId: 'shared', args: '{}',
    } }] } },
    cancelExecution: (_member: string, id: string) => cancelled.push(id),
  } as never)
  await new Promise(resolve => setTimeout(resolve, 1100))
  expect(reads).toBe(0)
  await f.service.store.update({ action: 'enable', enabled: true, revision: 0 })
  await f.service.store.update({ action: 'enable', enabled: false, revision: 1 })
  reads = 0; cancelled.length = 0
  await new Promise(resolve => setTimeout(resolve, 1100))
  expect(reads).toBeGreaterThan(0)
  expect(cancelled).toContain('pending')
})

it('keeps conversation participation separate from credentials and fixes identity at admission', async () => {
  const f = await fixture()
  await f.grant(alice, { memberWorkspaces: ['project'] })
  const peer = f.service.admitVerifiedAccount(alice)
  expect(() => f.service.admitVerifiedAccount({ ...alice, tenantId: 'another-team' })).toThrow()
  expect(() => f.service.admitVerifiedAccount({ ...alice, subjectId: 'alice ' })).toThrow()
  expect(await f.call(peer, 'session', 'prompt', { sessionId: 'shared', text: 'hello', principal: { kind: 'owner' } })).toMatchObject({ principal: { kind: 'collaboration-member', actor: { subjectId: 'alice' } } })
  await expect(f.call(peer, 'session', 'prompt', { sessionId: 'private', text: 'hello' })).rejects.toMatchObject({ code: 'remote-access/denied' })
  await expect(f.call(peer, 'credentials', 'set', { ref: 'DEEPSEEK_API_KEY', value: 'fixture-value' })).rejects.toMatchObject({ code: 'remote-access/denied' })
  expect(f.written).toEqual([])
})

it('writes only explicitly granted credential references through the real credentials controller', async () => {
  const f = await fixture(); await f.grant(alice, { permissions: ['credentials.write'], credentials: ['DEEPSEEK_API_KEY'] })
  const peer = f.service.admitVerifiedAccount(alice)
  await f.call(peer, 'credentials', 'set', { ref: 'DEEPSEEK_API_KEY', value: 'fixture-value' })
  expect(f.written).toEqual(['DEEPSEEK_API_KEY'])
  await expect(f.call(peer, 'credentials', 'set', { ref: 'OTHER_API_KEY', value: 'fixture-value' })).rejects.toMatchObject({ code: 'remote-access/denied' })
  await expect(f.call(peer, 'credentials', 'describe', { refs: ['DEEPSEEK_API_KEY'] })).rejects.toMatchObject({ code: 'remote-access/denied' })
  await expect(f.call(peer, 'settings', 'describe')).rejects.toMatchObject({ code: 'remote-access/denied' })
})

it('refuses alternate cwd and private-session reuse when creating in a granted workspace', async () => {
  const f = await fixture(); await f.grant(alice, { memberWorkspaces: ['project'] })
  const peer = f.service.admitVerifiedAccount(alice)
  await expect(f.call(peer, 'session', 'create', { request: { workspaceId: 'project' } })).resolves.toEqual({ sessionId: 'created' })
  for (const request of [{}, { workspaceId: 'private' }, { workspaceId: 'project', cwd: '/home/user/private' }, { workspaceId: 'project', sessionId: 'private' }]) {
    await expect(f.call(peer, 'session', 'create', { request })).rejects.toMatchObject({ code: 'remote-access/denied' })
  }
})

it('separates host-wide redacted settings read from writes to selected plugin settings', async () => {
  const f = await fixture(); await f.grant(alice, { permissions: ['settings.read'] })
  let peer = f.service.admitVerifiedAccount(alice)
  expect(await f.call(peer, 'settings', 'describe')).toMatchObject({ namespaces: [{ ns: 'local-agent' }, { ns: 'default-model' }] })
  await expect(f.call(peer, 'settings', 'update', { ns: 'local-agent', patch: {} })).rejects.toMatchObject({ code: 'remote-access/denied' })
  await f.grant(alice, { permissions: ['settings.read', 'settings.write'], settings: ['local-agent'] })
  peer = f.service.admitVerifiedAccount(alice)
  expect(await f.call(peer, 'settings', 'update', { ns: 'local-agent', patch: {} })).toMatchObject({ ns: 'local-agent' })
  await expect(f.call(peer, 'settings', 'update', { ns: 'default-model', patch: {} })).rejects.toMatchObject({ code: 'remote-access/denied' })
  await expect(f.call(peer, 'settings', 'openSettingsDocument')).rejects.toMatchObject({ code: 'remote-access/denied' })
  expect(f.settingsWritten).toEqual(['local-agent'])
})

it('ends active streams at revocation without ending another member connection', async () => {
  const f = await fixture(); const grant = { memberWorkspaces: ['project'] }
  await f.grant(alice, grant); await f.grant(bob, grant)
  const a = f.service.admitVerifiedAccount(alice), b = f.service.admitVerifiedAccount(bob)
  const stream = await f.ctx.typertGateway.stream({ peer: a as never, namespace: 'session', method: 'follow', args: { sessionId: 'shared' } })
  const iter = stream[Symbol.asyncIterator](); expect((await iter.next()).done).toBe(false)
  const ended = iter.next().then(v => v.done, () => true)
  const state = f.service.store.snapshot()
  await f.service.store.update({ action: 'revoke', revision: state.revision, id: state.members.find(m => m.account.subjectId === 'alice')!.id })
  expect(await ended).toBe(true); expect(a.signal.aborted).toBe(true); expect(b.signal.aborted).toBe(false)
  expect(() => f.service.admitVerifiedAccount(alice)).toThrow('成员授权不存在')
  expect(await f.call(b, 'session', 'prompt', { sessionId: 'shared', text: 'ok' })).toMatchObject({ text: 'ok' })
})

it('expires active peer scopes and refuses later admission', async () => {
  const f = await fixture()
  // A filesystem flush under load can outlast a short real-time grant.
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  try {
    await f.grant(alice, { sharedSessions: ['shared'] }, Date.now() + 100)
    const peer = f.service.admitVerifiedAccount(alice)
    vi.advanceTimersByTime(99)
    expect(peer.signal.aborted).toBe(false)
    const aborted = new Promise(resolve => peer.signal.addEventListener('abort', resolve, { once: true }))
    await vi.advanceTimersByTimeAsync(1)
    await aborted
    expect(() => f.service.admitVerifiedAccount(alice)).toThrow()
  } finally { vi.useRealTimers() }
})

it('observes another process grant revocation before authorizing the next call', async () => {
  const f = await fixture(); await f.grant(alice, { memberWorkspaces: ['project'] })
  await f.grant(bob, { memberWorkspaces: ['project'] })
  const a = f.service.admitVerifiedAccount(alice), b = f.service.admitVerifiedAccount(bob)
  const other = new TargetMembers(f.root, { sessionsIn: () => [] }); await other.load()
  await other.update({ action: 'revoke', revision: other.snapshot().revision, id: a.principal.memberId })
  await expect(f.call(a, 'session', 'prompt', { sessionId: 'shared', text: 'stale' })).rejects.toMatchObject({ code: 'remote-access/denied' })
  expect(b.signal.aborted).toBe(false)
  expect(await f.call(b, 'session', 'prompt', { sessionId: 'shared', text: 'still admitted' })).toMatchObject({ text: 'still admitted' })
})

it('persists grants privately, rejects stale writes and does not reset corrupt membership', async () => {
  const f = await fixture(); await f.grant(alice, { permissions: ['plugins.read'] })
  const state = f.service.store.snapshot(), restored = new TargetMembers(f.root, { sessionsIn: () => [] })
  await restored.load(); expect(restored.snapshot()).toEqual(state)
  expect((await stat(join(f.root, 'members.json'))).mode & 0o777).toBe(0o600)
  await expect(f.service.store.update({ action: 'enable', enabled: false, revision: 0 })).rejects.toMatchObject({ code: 'conflict' })
  await writeFile(join(f.root, 'members.json'), '{broken')
  await expect(new TargetMembers(f.root, { sessionsIn: () => [] }).load()).rejects.toMatchObject({ code: 'storage-unavailable' })
  await expect(f.service.store.update({ action: 'enable', enabled: false, revision: state.revision })).rejects.toMatchObject({ code: 'storage-unavailable' })
  expect(await readFile(join(f.root, 'members.json'), 'utf8')).toBe('{broken')
})

it('prevents delegated membership administration from increasing its own authority', async () => {
  const f = await fixture(); await f.grant(alice, { permissions: ['members.read', 'members.manage'], sharedSessions: ['shared'] })
  const peer = f.service.admitVerifiedAccount(alice)
  const request = { action: 'put', revision: f.service.store.snapshot().revision, account: bob, name: 'Bob', expiresAt: null, grant: { ...emptyGrant(), permissions: ['credentials.write'], credentials: ['DEEPSEEK_API_KEY'] } }
  expect(await f.service.handle('collaborationMembers/update', { args: { request } }, peer.signal, peer)).toMatchObject({ ok: false, error: { code: 'access-denied' } })
  request.grant = { ...emptyGrant(), sharedSessions: ['shared'] }
  expect(await f.service.handle('collaborationMembers/update', { args: { request } }, peer.signal, peer)).toMatchObject({ ok: true })
  expect(f.service.admitVerifiedAccount(bob).principal.kind).toBe('collaboration-member')
})

it('reads prototype accounts without turning old access into workspace membership', async () => {
  const f = await fixture()
  const { members: [member], revision } = await f.grant(alice, { permissions: ['plugins.read'] })
  const file = join(f.root, 'members.json')
  await writeFile(file, JSON.stringify({ version: 1, enabled: true, revision, members: [{ ...member,
    grant: { permissions: ['plugins.read', 'canvas.edit'], sessions: [], workspaces: ['project'], settings: [], credentials: [], sharedSessions: ['review'] },
  }] }))
  const state = f.service.store.snapshot()
  expect(state.members[0]).toMatchObject({ id: member.id, grant: { ...emptyGrant(), sharedSessions: ['review'], permissions: ['plugins.read'] } })
  await f.grant(alice, state.members[0]!.grant)
  expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({ version: 2, members: [{ id: member.id, grant: state.members[0]!.grant }] })
})

it('rejects unreviewed methods, wildcard authority and collaboration configuration backdoors', () => {
  for (const patch of [{ workspaces: ['project'] }, { permissions: ['canvas.edit'] }, { permissions: ['pluginManager/newDangerousMethod'] }, { settings: ['*'] }, { credentials: ['COLLABORATION_MACHINE_TOKEN'] }, { settings: ['collaboration'] }]) {
    expect(() => parseGrant({ ...emptyGrant(), ...patch })).toThrow()
  }
})

it('coexists with native Gateway RPC registration on the real Connection service', async () => {
  const f = await fixture()
  const send = (method: string, args: object) => f.ctx.connection.createSharedFetchHandler('/api').fetch(new Request('http://fixture/api/' + method, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'client-request', rpcId: 'regression', method, payload: { args } }),
  }), f.ctx.connection.browserPeer).then(r => r.json())
  expect(await send('session/create', { request: {} })).toMatchObject({ result: { ok: true, value: { sessionId: 'created' } } })
  expect(await send('collaborationMembers/state', {})).toMatchObject({ result: { ok: true, value: { enabled: true } } })
  // The same exact route cannot accidentally admit a member as the browser owner.
  await f.grant(alice, { permissions: ['members.read'] })
  const peer = f.service.admitVerifiedAccount(alice)
  const request = new Request('http://fixture/api/collaborationMembers/state', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'client-request', rpcId: 'member', method: 'collaborationMembers/state', payload: { args: {} } }) })
  expect((await f.ctx.connection.createSharedFetchHandler('/api').fetch(request.clone(), peer as never)).status).toBe(403)
  expect(await (await f.service.fetch(request, peer)).json()).toMatchObject({ result: { ok: true } })
})

it('includes true Agent children in the same directory, while excluding forks and children elsewhere', async () => {
  const f = await fixture()
  f.ctx.provide('sessions', { list: () => [
    { id: 'shared', header: { id: 'shared', cwd: '/home/user/project' } },
    { id: 'member', header: { id: 'member', origin: 'subagent', parentSession: 'shared', cwd: '/home/user/project' } },
    { id: 'private-child', header: { id: 'private-child', origin: 'subagent', parentSession: 'shared', cwd: '/home/user/private' } },
    { id: 'private-fork', header: { id: 'private-fork', parentSession: 'shared', cwd: '/home/user/project' } },
  ] } as never)
  await f.grant(alice, { memberWorkspaces: ['project'] })
  const peer = f.service.admitVerifiedAccount(alice)
  expect(await f.call(peer, 'session', 'prompt', { sessionId: 'member', text: 'continue' })).toMatchObject({ text: 'continue' })
  for (const sessionId of ['private-child', 'private-fork']) await expect(f.call(peer, 'session', 'prompt', { sessionId, text: 'denied' })).rejects.toMatchObject({ code: 'remote-access/denied' })
})

it('cancels only revoked native work and attributed local-agent executions, preserving another member queue', async () => {
  const f = await fixture()
  for (const account of [alice, bob]) await f.grant(account, { memberWorkspaces: ['project'] })
  const a = f.service.admitVerifiedAccount(alice), b = f.service.admitVerifiedAccount(bob)
  const cancelled: string[] = []
  const agent = { session: { id: 'shared' }, cancel: () => cancelled.push('native-alice') }
  await f.ctx.waterfall('agent/pre-step', { agent } as never, async () => ({ kind: 'enter', messages: [{ source: { kind: 'user', principal: a.principal } }] }) as never)
  f.ctx.provide('sessions', { list: () => [{ id: 'member', header: { origin: 'subagent' } }] } as never)
  f.ctx.provide('localAgent', { readMemberInbox: () => ({ messages: [a, b].map((peer, i) => ({ id: 'execution-' + i, status: i ? 'queued' : 'running', authority: { principal: JSON.stringify(peer.principal), action: 'session/prompt', sessionId: 'shared', args: '{}' } })) }), cancelExecution: (_member: string, id: string) => cancelled.push(id) } as never)
  await f.service.store.update({ action: 'revoke', revision: f.service.store.snapshot().revision, id: a.principal.memberId })
  expect(cancelled).toEqual(['native-alice', 'execution-0'])
  expect(b.signal.aborted).toBe(false)
})

it('keeps workspace participation separate from session-only invitations on the same account', async () => {
  const f = await fixture()
  await f.grant(alice, { memberWorkspaces: ['project'], sharedSessions: ['review'] })
  const peer = f.service.admitVerifiedAccount(alice)
  const allows = (id: string, action: string) => f.ctx.remoteAccess.decide({ principal: peer.principal, action, resources: [{ kind: 'session', id }] }).kind === 'allow'
  expect(allows('shared', 'session/prompt')).toBe(true)
  expect(allows('review', 'session/prompt')).toBe(false)
  expect(allows('review', 'game/sessionGame')).toBe(true)
  expect(allows('review', 'game/workspaceGames')).toBe(false)
  expect(allows('review', 'workspaceFiles/list')).toBe(false)
  expect(allows('review', 'canvas/editSharedCard')).toBe(false)
  expect(allows('review', 'collaborationMembers/addFeedback')).toBe(false)
  expect(allows('uninvited', 'collaborationMembers/addFeedback')).toBe(false)
  expect(allows('shared', 'session/attachment')).toBe(false) // the checked HTTP view serves logged images
})

it('retires targeted invitations and removes only the selected direct grant', async () => {
  const { service } = await fixture()
  const store = service.store
  const update = (patch: object) => store.update({ ...patch, revision: store.snapshot().revision })
  await expect(update({ action: 'invite', kind: 'workspace', resource: 'project', title: 'Project', recipient: bob })).rejects.toThrow()
  const grant = { ...emptyGrant(), memberWorkspaces: ['project', 'other'], sharedSessions: ['shared'] }
  const saved = await update({ action: 'put', account: bob, name: 'Bob', expiresAt: null, grant })
  const member = saved.members.find(m => m.name === 'Bob')!
  const next = await update({ action: 'unshare', id: member.id, scope: 'memberWorkspaces', resource: 'project' })
  expect(next.members.find(m => m.id === member.id)?.grant).toEqual({ ...grant, memberWorkspaces: ['other'] })
})

it('opens member panels without reading conversation histories or the account directory', async () => {
  const { ctx, service } = await fixture(false)
  const sessionIds = Array.from({ length: 340 }, (_, i) => 'session-' + i)
  Object.assign(ctx.get('workspaceRegistry')!, { list: () => [{ id: 'project', title: 'Project', sessionIds }] })
  ctx.provide('sessionQuery', { readTitleSnapshots: () => { throw Error('unexpected history read') } } as never)
  ctx.provide('collaborationAdmission', { accounts: () => { throw Error('unexpected account lookup') } } as never)
  const peer = ctx.connection.createPeer({ principal: { kind: 'owner' }, interactions: 'answer' })
  const context = (request: object) => service.handle('collaborationMembers/context', { args: { request } }, peer.signal, peer)
  const panel = await context({ view: 'panel' })
  expect(panel).toMatchObject({ ok: true, value: { state: { enabled: false }, workspaces: [{ id: 'project' }] } })
  expect((panel as any).value.workspaces[0].sessions).toHaveLength(340)
  const pinned = await context({ view: 'panel', sessionId: 'session-17' })
  expect((pinned as any).value.workspaces[0].sessions).toEqual([{ id: 'session-17', name: 'session-17' }])
})

it('lists workspace collaborators and session guests only within their current scopes', async () => {
  const { ctx, service, grant } = await fixture()
  await grant(bob, { memberWorkspaces: ['project'] })
  await grant(alice, { sharedSessions: ['shared'] })
  const owner = ctx.connection.createPeer({ principal: { kind: 'owner' }, interactions: 'answer' })
  const people = async (sessionId: string) => {
    const result = await service.handle('collaborationMembers/people', { args: { request: { sessionId } } }, owner.signal, owner)
    expect(result.ok).toBe(true)
    return (result as any).value.people
  }
  expect(await people('shared')).toMatchObject([{ mode: 'write', label: bob.subjectId }, { mode: 'view', label: alice.subjectId }])
  expect(await people('private')).toEqual([])
  await grant(bob, { memberWorkspaces: [] })
  expect(await people('shared')).toMatchObject([{ label: alice.subjectId }])
})

it('edits only the authenticated profile, without granting access to another session', async () => {
  const { service, grant, ctx, root } = await fixture(false)
  const rpc = (peer: any, method: string, request: object) => service.handle('collaborationMembers/' + method,
    { args: { request } }, new AbortController().signal, peer)
  const owner = ctx.connection.browserPeer
  expect(await rpc(owner, 'profile', { sessionId: 'shared', name: 'Alice', avatar: '🌙' })).toMatchObject({ ok: true })
  await service.store.update({ action: 'enable', revision: service.store.snapshot().revision, enabled: true })
  await grant(bob, { sharedSessions: ['shared'] })
  const peer = service.admitVerifiedAccount(bob)
  expect(await rpc(peer, 'profile', { sessionId: 'private', name: 'Wrong', avatar: '' })).toMatchObject({ ok: false })
  expect(await rpc(peer, 'profile', { sessionId: 'shared', name: 'B', avatar: '🎮', id: 'owner' })).toMatchObject({ ok: true })
  expect(await rpc(peer, 'profile', { sessionId: 'shared', name: ' ', avatar: '' })).toMatchObject({ ok: false })
  expect(await rpc(owner, 'people', { sessionId: 'shared' })).toMatchObject({ ok: true, value: {
    ownerProfiles: [{ name: 'Alice', avatar: '🌙' }], people: [{ label: 'B', avatar: '🎮' }],
  } })
  const stored = JSON.parse(await readFile(join(root, 'members.json'), 'utf8'))
  expect(stored.members[0].grant.sharedSessions).toEqual(['shared'])
  expect(stored.ownerProfiles[0].name).toBe('Alice')
})
