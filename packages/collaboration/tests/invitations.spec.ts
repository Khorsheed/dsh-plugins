import { describe, expect, it, vi } from 'vitest'
import { currentRoomScope, identityKey, SessionInvitations, participationPolicies, singleRecipient, type InvitationShare, type ShareRemote } from '../src/client/invitations.ts'

const key = 'provider:team:alice'
const access = { mode: 'selected' as const, shareAllowedSubjectIds: [key], deploymentAllowedSubjectIds: [], broadenedByDeploymentSubjects: false, identityKeyAcl: true }
const ok = <T>(value: T) => ({ ok: true as const, value })
const offers = [{ plugin: 'room', endpoints: ['room/isRoom', 'room/getState', 'room/postMessage', 'room/pendingCards', 'room/invite'] },
  { plugin: 'local-agent', endpoints: ['localAgentGateway/memberOf', 'localAgentGateway/promptMember', 'localAgentGateway/followMembers', 'localAgentGateway/futureAdmin'] },
  { plugin: 'game', endpoints: ['game/projectCards', 'game/workingFile'] }, { plugin: 'credentials', endpoints: ['credentials/set'] }]

function fixture() {
  let rows: InvitationShare[] = []
  const remote = {
    relay: vi.fn(async () => ok({ effective: 'https://relay.example.test' })),
    identity: vi.fn(async () => ok({ state: 'verified' })),
    list: vi.fn(async () => ok({ shares: rows })),
    capabilities: vi.fn(async () => ok({ capabilities: offers })),
    create: vi.fn(async (_request: Parameters<ShareRemote['create']>[0]) => ok({ shareId: 'share-a', link: 'https://relay.example.test/?shareId=share-a', access })),
    addSessions: vi.fn(async (_request: Parameters<ShareRemote['addSessions']>[0]) => ok({ sessionIds: ['parent', 'child'] })),
    setCapabilities: vi.fn(async (_request: Parameters<ShareRemote['setCapabilities']>[0]) => ok({})),
    stop: vi.fn(async (_request: Parameters<ShareRemote['stop']>[0]) => ok({ ok: true as const })),
  }
  const scope = vi.fn(async () => ({ room: true, children: ['child'] }))
  const controller = new SessionInvitations(remote, 'parent', scope)
  const share: InvitationShare = { shareId: 'share-a', sessionId: 'parent', sessionIds: ['parent', 'child'], access,
    link: 'https://relay.example.test/?shareId=share-a', sessionMode: 'write', allowsFork: false, viewerPluginAccess: 'custom', viewerPlugins: [], online: true }
  return { remote, scope, controller, share, setRows: (value: InvitationShare[]) => { rows = value } }
}

describe('official per-recipient participation shares', () => {
  it('requires a full identity, creates selected access and grants only audited Session endpoints', async () => {
    const f = fixture()
    await expect(f.controller.invite('Alice', 'project')).rejects.toThrow('完整')
    expect(f.remote.create).not.toHaveBeenCalled()
    expect(await f.controller.invite(key, 'project')).toContain('shareId=share-a')
    expect(f.remote.create).toHaveBeenCalledWith({ sessionId: 'parent', sessionTitle: 'project', accessMode: 'selected', allowedSubjectIds: [key], sessionMode: 'write', allowsFork: false, ttlMinutes: 1440 })
    expect(f.remote.addSessions).toHaveBeenCalledWith({ shareId: 'share-a', sessionIds: ['child'] })
    const policies = f.remote.setCapabilities.mock.calls[0]![0] as any
    expect(policies.viewerPluginAccess).toBe('custom')
    expect(policies.viewerPlugins.flatMap((p: any) => p.endpoints)).toEqual(['room/isRoom', 'room/getState', 'room/postMessage', 'localAgentGateway/memberOf', 'localAgentGateway/promptMember', 'localAgentGateway/followMembers'])
    expect(f.remote.stop).not.toHaveBeenCalled()
  })

  it('does not publish without configured, verified official identity', async () => {
    const f = fixture(); f.remote.identity.mockResolvedValue(ok({ state: 'expired' }))
    await expect(f.controller.invite(key, 'project')).rejects.toThrow('登录')
    expect(f.remote.create).not.toHaveBeenCalled()
  })

  it('refuses missing essential member methods before creating a share', async () => {
    const f = fixture(); f.remote.capabilities.mockResolvedValue(ok({ capabilities: offers.slice(0, 1) }))
    await expect(f.controller.invite(key, 'project')).rejects.toThrow('续聊')
    expect(f.remote.create).not.toHaveBeenCalled()
  })

  it('stops an incomplete share on child/capability failure and reports uncertain cleanup honestly', async () => {
    const f = fixture(); f.remote.setCapabilities.mockRejectedValue(Error('capability refused'))
    await expect(f.controller.invite(key, 'project')).rejects.toThrow('capability refused')
    expect(f.remote.stop).toHaveBeenCalledWith({ shareId: 'share-a' })
    f.remote.stop.mockRejectedValue(Error('offline'))
    await expect(f.controller.invite(key, 'project')).rejects.toThrow('无法确认停止分享 share-a')
  })

  it('explains unsupported child workspace scope and withdraws the partial invitation', async () => {
    const f = fixture()
    f.remote.addSessions.mockResolvedValueOnce({ ok: false, error: { code: 'liveshareShares/session-workspace-mismatch' } } as any)
    await expect(f.controller.invite(key, 'project')).rejects.toThrow('同一工作区')
    expect(f.remote.stop).toHaveBeenCalledExactlyOnceWith({ shareId: 'share-a' })
    expect(f.remote.setCapabilities).not.toHaveBeenCalled()
  })

  it('stops widened ACLs and mismatched links before granting any plugin capability', async () => {
    const f = fixture()
    f.remote.create.mockResolvedValueOnce(ok({ shareId: 'share-a', link: 'https://relay.example.test/?shareId=share-a', access: { ...access, broadenedByDeploymentSubjects: true } }))
    await expect(f.controller.invite(key, 'project')).rejects.toThrow('扩大')
    f.remote.create.mockResolvedValueOnce(ok({ shareId: 'share-a', link: 'https://foreign.example.test/?shareId=share-a', access }))
    await expect(f.controller.invite(key, 'project')).rejects.toThrow('不匹配')
    expect(f.remote.stop).toHaveBeenCalledTimes(2)
    expect(f.remote.setCapabilities).not.toHaveBeenCalled()
  })

  it('retains independent shares after refresh and stops only the chosen one even if login is expired', async () => {
    const f = fixture(); f.setRows([f.share, { ...f.share, shareId: 'share-b', access: { ...access, shareAllowedSubjectIds: ['provider:team:bob'] } }])
    expect((await f.controller.read()).shares).toHaveLength(2)
    await expect(f.controller.invite(key, 'project')).rejects.toThrow('已有')
    f.remote.identity.mockRejectedValue(Error('Relay unavailable'))
    await f.controller.stop('share-a')
    expect(f.remote.stop).toHaveBeenCalledExactlyOnceWith({ shareId: 'share-a' })
  })

  it('rejects overlapping create clicks before publishing a second invitation', async () => {
    const f = fixture(); let finish!: () => void
    f.remote.create.mockImplementationOnce(async () => { await new Promise<void>(resolve => { finish = resolve }); return ok({ shareId: 'share-a', link: 'https://relay.example.test/?shareId=share-a', access }) })
    const first = f.controller.invite(key, 'project')
    await vi.waitFor(() => expect(f.remote.create).toHaveBeenCalledOnce())
    await expect(f.controller.invite('provider:team:bob', 'project')).rejects.toThrow('尚未完成')
    finish(); await first
  })

  it('does not broaden a customized share or keep stale removed children while synchronizing', async () => {
    const f = fixture(); f.setRows([{ ...f.share, viewerPluginAccess: 'all' }])
    await expect(f.controller.syncMembers('share-a')).rejects.toThrow('自定义')
    f.setRows([{ ...f.share, sessionIds: ['parent', 'foreign'] }])
    await expect(f.controller.syncMembers('share-a')).rejects.toThrow('额外或已移除')
    expect(f.remote.addSessions).not.toHaveBeenCalled()
    f.setRows([f.share]); await f.controller.syncMembers('share-a')
    expect(f.remote.addSessions).toHaveBeenCalledOnce()
  })

  it('supports ordinary Sessions without upgrading them to Room', async () => {
    const f = fixture(); f.scope.mockResolvedValue({ room: false, children: [] })
    await f.controller.invite(key, 'ordinary')
    expect(f.remote.addSessions).not.toHaveBeenCalled()
    expect(f.remote.setCapabilities).toHaveBeenCalledWith({ shareId: 'share-a', viewerPluginAccess: 'custom', viewerPlugins: [] })
    expect(participationPolicies(offers, { room: false, children: [] })).toEqual([])
  })

  it('checks durable Room membership and independent registry parent ownership', async () => {
    expect(await currentRoomScope({ get: () => undefined }, 'parent')).toEqual({ room: false, children: [] })
    const room = { isRoom: vi.fn(async () => ok(true)), getState: vi.fn(async () => ok({ ok: true, value: { members: [{ childSessionId: 'child' }] } })) }
    const memberOf = vi.fn(async () => ok({ parentSessionId: 'foreign' }))
    const ctx = { get: (name: string) => name === 'remote.room' ? room : { memberOf } }
    await expect(currentRoomScope(ctx, 'parent')).rejects.toThrow('归属')
    memberOf.mockResolvedValue(ok({ parentSessionId: 'parent' }))
    expect(await currentRoomScope(ctx, 'parent')).toEqual({ room: true, children: ['child'] })
  })

  it('keeps identities tenant-bound and rejects legacy or broadened single-user summaries', () => {
    expect(identityKey('p:t:a%3Ab')).toBe('p:t:a%3Ab')
    expect(singleRecipient(access)).toBe(key)
    expect(singleRecipient({ ...access, deploymentAllowedSubjectIds: ['other'] })).toBeUndefined()
    expect(singleRecipient({ ...access, shareAllowedSubjectIds: ['alice'] })).toBeUndefined()
    expect(singleRecipient({ ...access, mode: 'open' })).toBeUndefined()
  })
})
