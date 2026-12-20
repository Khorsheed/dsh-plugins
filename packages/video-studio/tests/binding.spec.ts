import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { VideoStudioService } from '../src/service.ts'

let root: string
let service: VideoStudioService

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'video-binding-'))
  service = new VideoStudioService(root)
})

afterEach(async () => {
  service.dispose()
  await rm(root, { recursive: true, force: true })
})

describe('video session binding', () => {
  it('lists lightweight targets, switches and unbinds', async () => {
    const one = await service.createProject({ name: '#23 对谈' })
    const two = await service.createProject({ name: '#24 复盘' })
    const initial = await service.bindingOverview('s1')
    expect(initial.bound).toBeNull()
    expect(initial.projects).toHaveLength(2)
    expect(initial.projects).toEqual(expect.arrayContaining([{ id: one.id, name: one.name }, { id: two.id, name: two.name }]))
    await service.bind('s1', two.id)
    await service.bind('private', one.id)
    expect(await service.projectCatalog(['s1'])).toEqual(expect.arrayContaining([
      { id: one.id, name: one.name, sessionIds: [] }, { id: two.id, name: two.name, sessionIds: ['s1'] },
    ]))
    expect((await service.bindingOverview('s1')).bound).toEqual({ id: two.id, name: two.name })
    await service.bind('s1', null)
    expect(await service.bound('s1')).toBeNull()
    expect((await service.bindingOverview('s1')).bound).toBeNull()
  })

  it('refuses a missing project without moving the existing binding', async () => {
    const project = await service.createProject({ name: '#23 对谈' })
    await service.bind('s1', project.id)
    await expect(service.bind('s1', 'missing')).rejects.toThrow()
    expect(await service.bound('s1')).toBe(project.id)
  })
})
