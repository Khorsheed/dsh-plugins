import { expect, it, vi } from 'vitest'
import { installRecent } from '../src/recent.ts'

it('limits recent titles to the owner and excludes archives, children, blanks and paths', async () => {
  type Scope = Parameters<typeof installRecent>[0]
  let read!: Parameters<Scope['webServer']['register']>[0]['resource']
  const listSessions = vi.fn(async () => Array.from({ length: 30 }, (_, i) => ({
    header: { id: String(i), cwd: '/home/user/project', createdAt: i, origin: i === 28 ? 'subagent' : 'main' },
  })))
  installRecent({
    sessionQuery: { listSessions },
    workspaceRegistry: { archivedSessionIds: ['29'] },
    sessionProjections: { getProjectionsFromCache: ({ id }, keys, options) => {
      if (id === '26') return options?.acceptLowerFormatVersion && keys.join() === 'title'
        ? { values: { title: 'legacy title' } } : undefined
      if (id === '25') throw new Error('corrupt entry')
      return { values: { title: 'title' + id, sessionListMetadata: { blank: id === '27' } } }
    } },
    webServer: { register: route => { read = route.resource; return () => {} } },
    effect: () => {},
  })
  const req = new Request('https://host.example/dsh-mobile/recent')
  expect((await read(req)).status).toBe(403)
  expect((await read(req, { principal: { kind: 'viewer' } })).status).toBe(403)
  expect(listSessions).not.toHaveBeenCalled()
  const rows = await (await read(req, { principal: { kind: 'owner' } })).json()
  expect(rows).toHaveLength(16)
  expect(rows[0]).toEqual({ id: '26', title: 'legacy title', updatedAt: 26 })
  expect(rows[1].id).toBe('24')
})
