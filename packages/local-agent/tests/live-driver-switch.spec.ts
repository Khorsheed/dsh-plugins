import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { LiveDriverGenerations, type LiveDriverGeneration } from '../src/live-driver-switch.ts'
import type { SettingsFace } from '../src/settings-face.ts'

class Generation implements LiveDriverGeneration {
  hosted = true
  drain = vi.fn(async () => { this.hosted = false })
  disposeAll = vi.fn(async () => {})
  hasRuntime(): boolean { return this.hosted }
}

function mount(initial: boolean) {
  let current = { live: initial }
  let listener: ((next: { live: boolean }) => void) | undefined
  const face: SettingsFace<{ live: boolean }> = {
    get: () => current,
    watch: (next) => {
      listener = next
      return () => { listener = undefined }
    },
  }
  const ctx = new Context()
  const created: Generation[] = []
  const generations = new LiveDriverGenerations(ctx, face, () => {
    const generation = new Generation()
    created.push(generation)
    return generation
  }, 'test-provider')
  return {
    ctx,
    generations,
    created,
    set(live: boolean) {
      current = { live }
      listener?.(current)
    },
  }
}

describe('LiveDriverGenerations', () => {
  it('creates one active generation lazily and reuses it for every member', () => {
    const m = mount(false)
    expect(m.created).toHaveLength(0)
    expect(m.generations.resolve('member-a')).toBeUndefined()
    m.set(true)
    m.set(true)
    expect(m.created).toHaveLength(1)
    expect(m.generations.resolve('member-a')).toBe(m.created[0])
    expect(m.generations.resolve('member-b')).toBe(m.created[0])
    m.generations.dispose()
    expect(m.created[0]?.disposeAll).toHaveBeenCalledOnce()
  })

  it('drains the retiring generation instead of interrupting its rounds', async () => {
    const m = mount(true)
    const first = m.created[0]!
    m.set(false)
    expect(first.drain).toHaveBeenCalledOnce()
    expect(first.disposeAll).not.toHaveBeenCalled()
    expect(m.generations.resolve('member-a')).toBeUndefined()
    await first.drain.mock.results[0]!.value
    m.set(true)
    expect(m.created).toHaveLength(2)
    expect(m.generations.resolve('member-a')).toBe(m.created[1])
  })

  it('blocks a new generation while the retiring one still hosts the member', async () => {
    const m = mount(true)
    const first = m.created[0]!
    let finish!: () => void
    first.drain.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve }))
    m.set(false)
    m.set(true)
    const second = m.created[1]!
    expect(m.generations.resolve('member-a')).toBeUndefined()
    first.hosted = false
    expect(m.generations.resolve('member-a')).toBe(second)
    m.generations.dispose()
    expect(first.disposeAll).toHaveBeenCalledOnce()
    expect(second.disposeAll).toHaveBeenCalledOnce()
    finish()
    await first.drain.mock.results[0]!.value
  })

  it('logs a failed drain and disposes the next active generation once', async () => {
    const m = mount(true)
    const first = m.created[0]!
    first.drain.mockRejectedValueOnce(new Error('drain failed'))
    const warn = vi.spyOn(m.ctx.logger, 'warn')
    m.set(false)
    await vi.waitFor(() => expect(warn).toHaveBeenCalledWith('test-provider: live driver drain failed: drain failed'))
    m.set(true)
    const second = m.created[1]!
    m.generations.dispose()
    expect(first.disposeAll).not.toHaveBeenCalled()
    expect(second.disposeAll).toHaveBeenCalledOnce()
  })
})
