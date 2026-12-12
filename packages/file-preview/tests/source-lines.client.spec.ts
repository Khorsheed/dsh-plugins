import { describe, expect, it, vi } from 'vitest'
import type { DocumentPreviewDefinition } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client'
import { DocumentPreviewChannel, supportsSourceLines } from '../src/client/source-lines.ts'

const text: DocumentPreviewDefinition = {
  id: 'text', extensions: [], loading: 'text-pages', sourceLines: true, title: () => 'Text',
}
const code: DocumentPreviewDefinition = {
  id: 'code', extensions: ['ts', 'tsx'], loading: 'text-pages', sourceLines: true, title: () => 'Code', priority: 'builtin',
}
const markdown: DocumentPreviewDefinition = {
  id: 'markdown', extensions: ['md'], loading: 'text-pages', title: () => 'Markdown',
}
const image: DocumentPreviewDefinition = {
  id: 'image', extensions: ['png'], binaryExtensions: ['png'], loading: 'bytes-complete', title: () => 'Image',
}

describe('official source-line preview capability', () => {
  it('accepts only the renderer selected for this suffix with source-line support', () => {
    expect(supportsSourceLines([text, code, markdown, image], '/work/src/a.ts')).toBe(true)
    expect(supportsSourceLines([text, code, markdown, image], '/work/README.md')).toBe(false)
    expect(supportsSourceLines([text, code, markdown, image], '/work/image.png')).toBe(false)
    expect(supportsSourceLines([text, code, markdown, image], '/work/unknown')).toBe(true)
    expect(supportsSourceLines([], '/work/a.ts')).toBe(false)
  })

  it('respects compound suffixes and renderer priority', () => {
    const specific: DocumentPreviewDefinition = { ...code, id: 'specific', extensions: ['test.ts'], sourceLines: false }
    expect(supportsSourceLines([text, code, specific], '/work/a.test.ts')).toBe(false)
    const external: DocumentPreviewDefinition = { ...specific, id: 'external', priority: 'extension' }
    expect(supportsSourceLines([text, code, external], '/work/a.test.ts')).toBe(false)
    expect(supportsSourceLines([{ ...text, sourceLines: false }, code], '/work/a.unknown')).toBe(false)
  })

  it('arms and disarms the optional registry without retaining listeners', () => {
    const channel = new DocumentPreviewChannel()
    const registryListeners = new Set<() => void>()
    const listeners = new Set<() => void>()
    let definitions: readonly DocumentPreviewDefinition[] = []
    const registry = {
      getSnapshot: () => definitions,
      subscribe: (listener: () => void) => {
        registryListeners.add(listener)
        return () => { registryListeners.delete(listener) }
      },
    }
    const notify = vi.fn()
    const off = channel.subscribe(notify)
    const disarm = channel.arm(registry)
    expect(channel.getSnapshot()).toBe(definitions)
    expect(notify).toHaveBeenCalledTimes(1)
    definitions = [text]
    for (const listener of registryListeners) listener()
    expect(channel.getSnapshot()).toBe(definitions)
    expect(notify).toHaveBeenCalledTimes(2)
    off()
    disarm()
    expect(registryListeners.size).toBe(0)
    expect(channel.getSnapshot()).toEqual([])
    expect(listeners.size).toBe(0)
    disarm()
  })
})
