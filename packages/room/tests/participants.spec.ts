import { describe, expect, it } from 'vitest'
import { sessionParticipants } from '../src/participants.ts'

const grant = (session: string, key: string, mode: 'view' | 'write' = 'write') => ({
  sessionIds: [session], sessionMode: mode, link: 'https://private.example.test/invitation', shareId: 'private-id',
  access: { mode: 'selected', identityKeyAcl: true, shareAllowedSubjectIds: [key], deploymentAllowedSubjectIds: [], broadenedByDeploymentSubjects: false },
})
describe('Session human membership projection', () => {
  it('scopes grants to the requested Session without leaking links or other Sessions', async () => {
    const service = { list: async () => ({ shares: [grant('a', 'p:t:alice'), grant('b', 'p:t:secret')] }) }
    expect(await sessionParticipants(service, 'a')).toEqual({ available: true, additionalAccess: false, people: [{ identityKey: 'p:t:alice', label: 'alice', mode: 'write' }] })
    expect(await sessionParticipants(service, 'missing')).toEqual({ available: true, additionalAccess: false, people: [] })
  })
  it('excludes expired shares, merges duplicate accounts and does not claim broad ACLs are a full roster', async () => {
    const rows = [grant('a', 'p:t:alice', 'view'), grant('a', 'p:t:alice'), { ...grant('a', 'p:t:expired'), expiresAt: '2000-01-01' }, { ...grant('a', 'p:t:org'), access: undefined }]
    const result = await sessionParticipants({ list: async () => ({ shares: rows }) } as any, 'a')
    expect(result.people).toEqual([{ identityKey: 'p:t:alice', label: 'alice', mode: 'write' }])
    expect(result.additionalAccess).toBe(true)
  })
  it('does not invent online status, handles missing sharing and removes revoked grants on the next read', async () => {
    expect((await sessionParticipants(undefined, 'a')).available).toBe(false)
    let rows = [grant('a', 'p:t:alice'), grant('a', 'p:t:bob')]
    const service = { list: async () => ({ shares: rows }) }
    expect((await sessionParticipants(service, 'a')).people).toHaveLength(2)
    rows = rows.slice(1)
    expect((await sessionParticipants(service, 'a')).people.map(p => p.label)).toEqual(['bob'])
  })
})
