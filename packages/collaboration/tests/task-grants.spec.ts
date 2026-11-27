import { describe, it, expect } from 'vitest'
import { grantAction, grantWire, outgoingStatus, receiveGrant, validWire, type GrantRecord } from '../src/task-grants.ts'

describe('paired workspace authorization', () => {
  it('keeps requests and decisions across retries, and only the receiver opens a workspace', () => {
    const a: GrantRecord = {}, b: GrantRecord = {}
    receiveGrant(a, grantWire(b))
    grantAction(a, 'request')
    const request = grantWire(a)
    receiveGrant(b, request)
    expect(grantWire(b).status).toBe('pending')
    expect(b.taskWorkspaceId).toBeUndefined()
    grantAction(b, 'deny')
    expect(receiveGrant(b, request)).toBe(false)
    receiveGrant(a, grantWire(b))
    expect(outgoingStatus(a.grants)).toBe('denied')
    grantAction(a, 'request'); receiveGrant(b, grantWire(a))
    grantAction(b, 'allow', 'mac'); receiveGrant(a, grantWire(b))
    expect(outgoingStatus(a.grants)).toBe('granted')
    const staleApproval = grantWire(b)
    grantAction(b, 'revoke'); receiveGrant(a, grantWire(b))
    expect(receiveGrant(a, staleApproval)).toBe(false)
    expect(outgoingStatus(a.grants)).toBe('none')
  })

  it('deduplicates a release and preserves a newer grant and the independent direction', () => {
    const a: GrantRecord = {}, b: GrantRecord = { taskWorkspaceId: 'legacy', nativeMembers: true }
    receiveGrant(a, grantWire(b)); grantAction(a, 'allow', 'cloud')
    grantAction(a, 'release')
    const release = grantWire(a)
    grantAction(b, 'allow', 'new'); receiveGrant(b, release)
    expect(b.taskWorkspaceId).toBe('new')
    receiveGrant(a, grantWire(b)); grantAction(a, 'release'); receiveGrant(b, grantWire(a))
    expect(b.taskWorkspaceId).toBeUndefined()
    expect(a.taskWorkspaceId).toBe('cloud')
    expect(receiveGrant(b, release)).toBe(false)
    expect(validWire({ ...release, seen: -1 })).toBe(false)
  })
})
