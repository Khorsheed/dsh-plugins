import { Context } from '@deepseek-ai/cordis'
import { Peer } from '@deepseek-ai/dsh-client-connection'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import Registry from '@deepseek-ai/dsh-typert-registry'
import Gateway from '@deepseek-ai/dsh-api-gateway'
import { SessionId } from '@deepseek-ai/dsh-session'
import { createSessionTestController } from 'collaboration-session-test-controller'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { it, expect } from 'vitest'
import { installMemberAccess, type CollaborationMembers } from '../src/access/service.ts'
import { emptyGrant } from '../src/access/permissions.ts'

it('uses real Session admission and stored authors, and rechecks revoked input before execution', async () => {
  const parent = join(import.meta.dirname, '../lib/test-member-session'); await mkdir(parent, { recursive: true })
  const home = await mkdtemp(join(parent, 'case-')), ctx = new Context()
  try {
    await ctx.plugin(Registry); await mountAgentLoopTestDependencies(ctx)
    const loop = await mountAgentLoopTestHarness(ctx)
    const shared = await loop.create(SessionId('shared'), {}, { cwd: home })
    await loop.create(SessionId('private'), {}, { cwd: home })
    await createSessionTestController(ctx, { defaultModelSelection: () => ({ provider: 'fixture', model: 'fixture' }), cwd: home })
    await ctx.plugin(Gateway)
    ctx.provide('connection', { createPeer: (options: any) => new Peer(ctx, options), fetch: { register: () => () => {} } } as never)
    ctx.provide('workspaceRegistry', { archivedSessionIds: [], get: (id: string) => id === 'project' ? { sessionIds: ['shared'] } : undefined } as never)
    installMemberAccess(ctx, home)
    await new Promise<void>(resolve => setTimeout(resolve, 0))
    const service = ctx.get('collaborationMembers') as CollaborationMembers; await service.ready
    await service.store.update({ action: 'enable', enabled: true, revision: 0 })
    const alice = { providerId: 'fixture', tenantId: 'team', subjectId: 'alice' }, bob = { ...alice, subjectId: 'bob' }
    for (const account of [alice, bob]) await service.store.update({ action: 'put', account, name: account.subjectId, expiresAt: null,
      revision: service.store.snapshot().revision, grant: { ...emptyGrant(), memberWorkspaces: ['project'] } })
    const a = service.admitVerifiedAccount(alice), b = service.admitVerifiedAccount(bob)
    const prompt = (peer: any, sessionId: string, requestId: string) => ctx.typertGateway.invoke({ peer, namespace: 'session', method: 'prompt', args: { request: { sessionId, requestId, mode: 'queue', content: [{ type: 'text', text: 'hello' }] } } })
    await expect(prompt(a, 'private', 'denied')).rejects.toMatchObject({ code: 'remote-access/denied' })
    await expect(prompt(a, 'shared', 'alice-1')).resolves.toEqual({ accepted: true })
    await expect(prompt(b, 'shared', 'bob-1')).resolves.toEqual({ accepted: true })
    const sources = shared.session.snapshotEvents().flatMap(event => event.type === 'agent/inbox/spliced' ? event.data.inserted.map(item => item.source) : [])
    // A turn rejected before step/start may replay its claim; authorship is the first admission of each request id.
    const admitted = new Map<string, (typeof sources)[number]>()
    for (const source of sources) if ('rpcId' in source && !admitted.has(source.rpcId)) admitted.set(source.rpcId, source)
    expect([...admitted.values()]).toEqual([
      { kind: 'user', rpcId: 'alice-1', principal: a.principal },
      { kind: 'user', rpcId: 'bob-1', principal: b.principal },
    ])
    const feedback = { request: { sessionId: 'shared', id: crypto.randomUUID(), text: 'Ready to play' } }
    const count = shared.session.snapshotEvents().length
    expect(await service.handle('collaborationMembers/addFeedback', { args: feedback }, a.signal, a)).toMatchObject({ ok: false })
    expect(shared.session.snapshotEvents()).toHaveLength(count)
    // Native model selection also changes the host default; ordinary participants do not inherit that permission.
    await expect(ctx.typertGateway.invoke({ peer: b as never, namespace: 'session', method: 'selectModel', args: { request: { sessionId: 'shared', provider: 'fixture', model: 'fixture' } } })).rejects.toMatchObject({ code: 'remote-access/denied' })
    await service.store.update({ action: 'revoke', revision: service.store.snapshot().revision, id: a.principal.memberId })
    const enter = (principal: any) => ctx.waterfall('agent/pre-step', {
      agent: shared, turn: 1, step: 1, signal: new AbortController().signal,
      modelSelection: { provider: 'fixture', model: 'fixture' }, messages: [],
    }, async () => ({ kind: 'enter', messages: [{ source: { kind: 'user', principal } }] }))
    await expect(enter(a.principal)).resolves.toEqual({ kind: 'reject' })
    await expect(enter(b.principal)).resolves.toMatchObject({ kind: 'enter' })
    await expect(prompt(b, 'shared', 'bob-2')).resolves.toEqual({ accepted: true })
  } finally { await ctx.fiber.dispose(); await rm(home, { recursive: true, force: true }) }
})
