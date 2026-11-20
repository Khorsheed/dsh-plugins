import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { guestAccount, guestHeaders, guestRoute, redeemGuest } from '../src/access/guest.ts'
import { TargetMembers } from '../src/access/members.ts'

const cleanups: (() => Promise<unknown>)[] = []
afterEach(async () => { for (const clean of cleanups.splice(0).reverse()) await clean() })
it('redeems once across simultaneous same-name joiners, recovers a lost response and scopes leave to its holder', async () => {
  const root = await mkdtemp(join(tmpdir(), 'collaboration-once-'))
  cleanups.push(() => rm(root, { recursive: true, force: true }))
  const store = new TargetMembers(root, { sessionsIn: () => [] }); await store.load()
  await store.update({ action: 'enable', revision: 0, enabled: true })
  const invited = await store.update({ action: 'invite', singleUse: true, recipient: null, revision: 1, kind: 'session', resource: 'only-this-session', title: 'Play', expiresAt: null })
  const id = invited.invites![0]!.id
  const server = createServer((req, res) => {
    if (req.url === '/who') { res.end(guestAccount(req, store)?.displayName ?? 'none'); return }
    void guestRoute(req, res, 'host', store)
  })
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  cleanups.push(() => new Promise<void>(resolve => server.close(() => resolve())))
  const origin = 'http://127.0.0.1:' + (server.address() as { port: number }).port
  const address = origin + '/collaboration/once/host/' + id
  expect((await fetch(address)).status).toBe(200)
  const homes = [join(root, 'bob'), join(root, 'bob-too')]
  const redeem = (home: string) => redeemGuest(home, address, 'Bob', AbortSignal.timeout(4000))
  const attempts = await Promise.allSettled(homes.map(redeem))
  expect(attempts.filter(a => a.status === 'fulfilled')).toHaveLength(1)
  const winner = attempts.findIndex(a => a.status === 'fulfilled')
  const joined = await redeem(homes[winner]!)
  expect((await fetch(address)).status).toBe(410)
  const member = store.snapshot().members[0]!
  expect(store.effectiveMember(member.id)?.grant.sharedSessions).toEqual(['only-this-session'])
  const proof = await guestHeaders(homes[winner]!, new URL(joined.address))
  const other = await guestHeaders(homes[1 - winner]!, new URL(joined.address))
  expect(await (await fetch(origin + '/who', { headers: proof })).text()).toBe('Bob')
  expect((await fetch(joined.address, { method: 'POST', headers: other })).ok).toBe(false)
  await store.update({ action: 'enable', enabled: false, revision: store.snapshot().revision })
  expect((await fetch(joined.address, { method: 'POST', headers: proof })).ok).toBe(true)
  await store.update({ action: 'enable', enabled: true, revision: store.snapshot().revision })
  expect(await (await fetch(origin + '/who', { headers: proof })).text()).toBe('none')
  await expect(redeem(homes[winner]!)).rejects.toThrow()
})
