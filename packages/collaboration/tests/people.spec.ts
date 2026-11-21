import { describe, expect, it } from 'vitest'
import { actorKey, humanAuthor, authorSide, PeopleStore } from '../src/client/people.ts'

describe('human attribution', () => {
  it('uses full identities even for identical display names and subjects in different tenants', () => {
    const actor = { providerId: 'p', tenantId: 'one', subjectId: 'alice', displayName: 'Alex' }
    const author = humanAuthor({ kind: 'user', principal: { kind: 'share-viewer', actor } })!
    expect(author.name).toBe('Alex')
    expect(authorSide(author, true, actorKey(actor))).toBe('self')
    expect(authorSide(author, true, actorKey({ ...actor, tenantId: 'two' }))).toBe('other')
    expect(authorSide(author, true)).toBe('unknown')
  })
  it('does not assign a personal name to historical owner input or decorate system input', () => {
    expect(humanAuthor({ kind: 'system' })).toBeUndefined()
    const host = humanAuthor({ kind: 'user' })!
    expect(host.name).toBe('宿主用户')
    expect(authorSide(host, false)).toBe('self')
    expect(authorSide(host, true)).toBe('other')
  })
  it('shares in-flight reads and forgets stale attribution on a failed refresh', async () => {
    let fail = false, calls = 0
    const store = new PeopleStore(async () => { calls++; if (fail) throw Error(); return { available: true, people: [], additionalAccess: false, currentIdentityKey: 'p:t:alice' } })
    await Promise.all([store.refresh('a'), store.refresh('a')]); expect(calls).toBe(1)
    expect(store.snapshot('a')?.currentIdentityKey).toBe('p:t:alice')
    fail = true; await store.refresh('a'); expect(store.snapshot('a')).toEqual({ available: false, people: [], additionalAccess: false })
  })
})
