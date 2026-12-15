import { expect, it, vi } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { PersonalSession, findPersonal, personalIds, type HostRow } from '../src/client/assistant.ts'
import { PERSONAL } from '../src/personal.ts'

const id = 'assistant' as SessionId
const another = 'second' as SessionId
const personal: HostRow = { sessionId: id, blank: false, projections: { values: { agentPreset: PERSONAL } } }
const other = { ...personal, sessionId: another }

function session() {
  let stored: SessionId | undefined
  const host = {
    available: vi.fn(async () => true),
    lookup: vi.fn(async () => stored),
    refresh: vi.fn(async () => {}),
    ids: vi.fn(() => stored ? [stored] : []),
    create: vi.fn(async () => { stored = id; return id }),
    rename: vi.fn(async () => {}),
  }
  return { host, manager: new PersonalSession(host) }
}

it('creates only on demand and joins multiple opens even before a prompt', async () => {
  const { host, manager } = session()
  expect(host.create).not.toHaveBeenCalled()
  const first = manager.connect()
  expect(manager.connect()).toBe(first)
  expect(await first).toBe(id)
  expect(await manager.connect()).toBe(id)
  expect(host.create).toHaveBeenCalledOnce()
  expect(host.rename).toHaveBeenCalledExactlyOnceWith(id)
})

it('honors the host on a cold browser before its local list has caught up', async () => {
  const { host, manager } = session()
  host.lookup.mockResolvedValue(id)
  host.refresh.mockImplementation(async () => { host.ids.mockReturnValue([id]) })
  expect(await manager.connect()).toBe(id)
  expect(host.create).not.toHaveBeenCalled()
  expect(host.rename).not.toHaveBeenCalled()
})

it('does not create on missing presets, unavailable lists or a client/host disagreement', async () => {
  const { host, manager } = session()
  host.available.mockResolvedValueOnce(false)
  await expect(manager.connect()).rejects.toThrow('unavailable')
  host.lookup.mockRejectedValueOnce(Error('offline'))
  await expect(manager.connect()).rejects.toThrow('offline')
  host.ids.mockReturnValueOnce([id])
  await expect(manager.connect()).rejects.toThrow('unavailable')
  expect(host.create).not.toHaveBeenCalled()
  expect(await manager.connect()).toBe(id)
})

it('never switches to another chat during creation or makes another after a failed title write', async () => {
  const { host, manager } = session()
  host.rename.mockRejectedValueOnce(Error('title unavailable'))
  host.ids.mockReturnValueOnce([]).mockReturnValueOnce([another])
  await expect(manager.connect()).rejects.toThrow('unavailable')
  expect(await manager.connect()).toBe(id)
  expect(host.create).toHaveBeenCalledOnce()
})

it('requires the dedicated preset, excludes children and archived chats, and ignores titles', () => {
  const project = { sessionId: another, blank: false, title: 'Personal Agent', projections: { values: { agentPreset: 'dsh-learning' } } }
  expect(findPersonal([project], [])).toBeUndefined()
  expect(findPersonal([personal], [id])).toBeUndefined()
  expect(findPersonal([{ ...personal, parentSessionId: another }], [])).toBeUndefined()
  expect(findPersonal([{ ...personal, origin: 'side' }], [])).toBeUndefined()
  expect(findPersonal([{ ...personal, origin: 'subagent' }], [])).toBeUndefined()
  expect(findPersonal([project, personal], [])).toBe(id)
  const list = { ids: [id, another], byId: {
    [id]: { blank: false, projectionValues: personal.projections?.values },
    [another]: { blank: false, projectionValues: project.projections.values },
  } }
  expect(personalIds(list, [])).toEqual([id])
  expect(personalIds(list, [id])).toEqual([])
})

it('prefers existing history to a blank, consistently orders blanks, and never guesses between two histories', () => {
  expect(findPersonal([{ ...other, blank: true }, personal], [])).toBe(id)
  expect(findPersonal([{ ...other, blank: true }, { ...personal, blank: true }], [])).toBe(id)
  expect(() => findPersonal([other, personal], [])).toThrow('ambiguous')
})
