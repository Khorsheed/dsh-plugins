/** Real Gateway and upstream share policy; identities/authority are fixtures, not Relay authentication. */
import { Context } from '@deepseek-ai/cordis'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import TypertGateway from '@deepseek-ai/dsh-api-gateway'
import RemoteAccess from '@deepseek-ai/dsh-api-remote-access'
import { Peer } from '@deepseek-ai/dsh-client-connection'
import { SessionId } from '@deepseek-ai/dsh-session'
import { createViewerAccessPolicy } from '@deepseek-ai/dsh-experimental-liveshare/src/host/viewer-access-policy.ts'
import { shareViewerPrincipal } from '@deepseek-ai/dsh-experimental-liveshare/src/host/viewer-principal.ts'
import { sharedToolNames } from '@deepseek-ai/dsh-experimental-liveshare/src/host/shared-tools.ts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Gateway from '../src/gateway.ts'
import SessionStore from '@deepseek-ai/dsh-session-store'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'


const roots: Context[] = []
afterEach(async () => { await Promise.all(roots.splice(0).map(ctx => ctx.fiber.dispose())) })
const actor = (subjectId: string) => ({ providerId: 'fixture', tenantId: 'team', subjectId, displayName: subjectId })
const endpoints = ['memberInbox', 'promptMember', 'stopMember', 'followMembers', 'followMemberOutput'].map(name => `localAgentGateway/${name}` as const)

async function setup() {
  const ctx = new Context(); roots.push(ctx)
  await ctx.plugin(TypertRegistry)
  await ctx.plugin(RemoteAccess)
  await ctx.plugin(TypertGateway)
  await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionDataService)
  ctx.typert.resources.register('session', { field: 'sessionId' })
  const sent = vi.fn((_id: string, _text: string, requestId: string) => requestId)
  const read = vi.fn(() => ({ paused: false, messages: [] }))
  const cancel = vi.fn(() => true)
  ctx.provide('localAgent', { enqueueMemberInput: sent, readMemberInbox: read, cancel,
    memberParentSession: () => 'parent', ensureParentLive: vi.fn(async () => ({})),
    liveStreams: { follow: async function* () {} },
  } as never)
  await ctx.plugin(Gateway)
  const sessions = ['parent', 'shared-child']
  const admitted = new Set(['alice', 'bob', 'viewer'])
  const policy = createViewerAccessPolicy({
    share: shareId => ({ shareId, sessionIds: sessions, allowsFork: false, viewerAdmitted: true,
      sessionMode: shareId === 'readers' ? 'view' : 'write', stopped: false, viewerPluginAccess: 'selected', viewerPlugins: [{
        plugin: 'local-agent', mode: 'selected', endpoints: shareId === 'readers'
          ? ['localAgentGateway/memberInbox', 'localAgentGateway/followMembers', 'localAgentGateway/followMemberOutput'] : endpoints,
      }] }),
    viewerAdmitted: (_shareId, identity) => admitted.has(identity.subjectId),
    sourceConfined: () => true,
    forks: { find: () => undefined, listForShare: () => [], allowsPrompt: () => ({ ok: false, code: 'fork-unknown-child' }) } as never,
    workspaces: () => [], offeredEndpoints: () => [{ plugin: 'local-agent', endpoints }],
  })
  ctx.remoteAccess.registerPolicy('share-viewer', policy)
  const peers = Object.fromEntries(['alice', 'bob', 'viewer'].map(name => [name, new Peer(ctx, {
    principal: shareViewerPrincipal(name === 'viewer' ? 'readers' : 'writers', actor(name)),
  })]))
  const call = (name: string, method: string, args: Record<string, unknown>) => ctx.typertGateway.invoke({
    peer: peers[name]!, namespace: 'localAgentGateway', method, args,
  })
  const stream = (name: string, requests: { memberId: string; channel: 'output' }[]) => ctx.typertGateway.stream({
    peer: peers[name]!, namespace: 'localAgentGateway', method: 'followMembers', args: { requests },
  })
  return { ctx, sent, read, cancel, call, stream, admitted, peers, sessions }
}

describe('participant member boundaries with the upstream policy', () => {
  it('allows only explicitly shared children even when the endpoint is offered globally', async () => {
    const f = await setup()
    await expect(f.call('alice', 'memberInbox', { childSessionId: 'shared-child' })).resolves.toMatchObject({ messages: [] })
    await expect(f.call('alice', 'memberInbox', { childSessionId: 'foreign-child' })).rejects.toMatchObject({ code: 'remote-access/denied' })
    await expect(f.call('alice', 'promptMember', { childSessionId: 'foreign-child', text: 'do not run' })).rejects.toMatchObject({ code: 'remote-access/denied' })
    await expect(f.call('alice', 'stopMember', { childSessionId: 'foreign-child' })).rejects.toMatchObject({ code: 'remote-access/denied' })
    expect(f.read).toHaveBeenCalledOnce(); expect(f.sent).not.toHaveBeenCalled(); expect(f.cancel).not.toHaveBeenCalled()
  })

  it('separates readers from writers and removes only the revoked participant', async () => {
    const f = await setup()
    await expect(f.call('viewer', 'memberInbox', { childSessionId: 'shared-child' })).resolves.toMatchObject({ messages: [] })
    await expect(f.call('viewer', 'promptMember', { childSessionId: 'shared-child', text: 'no' })).rejects.toMatchObject({ code: 'remote-access/denied' })
    for (const name of ['alice', 'bob']) await expect(f.call(name, 'promptMember', { childSessionId: 'shared-child', text: name, requestId: name })).resolves.toMatchObject({ ok: true })
    f.admitted.delete('alice'); f.ctx.remoteAccess.invalidate()
    await expect(f.call('alice', 'memberInbox', { childSessionId: 'shared-child' })).rejects.toMatchObject({ code: 'remote-access/denied' })
    await expect(f.call('bob', 'memberInbox', { childSessionId: 'shared-child' })).resolves.toMatchObject({ messages: [] })
    expect(f.sent).toHaveBeenCalledTimes(2)
  })

  it('requires every member in a multiplexed feed to be shared', async () => {
    const f = await setup()
    const allowed = await f.stream('alice', [{ memberId: 'shared-child', channel: 'output' }])
    expect(await allowed[Symbol.asyncIterator]().next()).toMatchObject({ done: true })
    await expect(f.stream('alice', [{ memberId: 'shared-child', channel: 'output' }, { memberId: 'foreign-child', channel: 'output' }])).rejects.toMatchObject({ code: 'remote-access/denied' })
  })

  it('does not infer child access from sharing its parent', async () => {
    const f = await setup(); f.sessions.splice(1); f.ctx.remoteAccess.invalidate()
    await expect(f.call('alice', 'memberInbox', { childSessionId: 'shared-child' })).rejects.toMatchObject({ code: 'remote-access/denied' })
  })

  it('records the current upstream gap: view permits prompting, and write does not include CLI delegation', async () => {
    const f = await setup()
    expect(f.ctx.remoteAccess.decide({ principal: f.peers.viewer!.principal, action: 'session/prompt',
      resources: [{ kind: 'session', id: SessionId('parent') }] })).toEqual({ kind: 'allow' })
    expect(f.ctx.remoteAccess.decide({ principal: f.peers.viewer!.principal, action: 'session/cancel',
      resources: [{ kind: 'session', id: SessionId('parent') }] })).toEqual({ kind: 'allow' })
    expect(sharedToolNames('write')).toContain('write')
    expect(sharedToolNames('write')).not.toContain('bash')
    expect(sharedToolNames('write')).not.toContain('subagent')
    expect(sharedToolNames('write')).not.toContain('room_invite')
  })
})
