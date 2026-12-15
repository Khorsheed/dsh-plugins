import { expect, it, vi } from 'vitest'
import { compactGuide } from '../src/tool.ts'
import { linkFor, projectQuote } from '../src/client/context.ts'
import type { Project, Workbench } from '../src/client/registry.ts'

function fixture() {
  const context = vi.fn(async () => Array.from({ length: 100 }, (_, i) => (i + 1) + ' · Chapter'))
  const row: Project = {
    id: 'binding', objectId: 'book', sessionId: 'private', title: 'Math', subtitle: 'Algebra', context,
    actions: [{ label: 'Open', prepare: vi.fn() }],
  }
  const list = vi.fn(async () => [row])
  const provider: Workbench = { id: 'learning', owner: 'library', kind: 'library', title: () => '学习', list }
  return { link: linkFor(provider, row, 'private chat'), context, list, row }
}

it('describes only the confirmed binding and bounds its outline', async () => {
  const { link, list } = fixture()
  const signal = new AbortController().signal
  const text = await projectQuote(link, signal)
  expect(list).toHaveBeenCalledWith(['private'], signal)
  expect(text).not.toContain('private')
  expect(JSON.parse(text)).toMatchObject({ mode: '学习', project: 'Math', detail: 'Algebra' })
  expect(JSON.parse(text).outline).toHaveLength(20)
  expect(JSON.parse(text).outline[1]).toBe('2 · Chapter')
})

it('refuses a changed textbook and an abandoned request before reading its contents', async () => {
  const { link, list, row, context } = fixture()
  list.mockResolvedValueOnce([{ ...row, subtitle: 'Geometry' }])
  await expect(projectQuote(link, new AbortController().signal)).rejects.toThrow()
  await expect(projectQuote(link, AbortSignal.abort())).rejects.toThrow()
  expect(context).not.toHaveBeenCalled()
})

it('keeps host rules, leaves unfamiliar guides intact and defers the known reference', () => {
  const start = 'cua.getCapabilities() Consent. '
  const end = 'Before dispatch, macOS checks for a quiet interval.'
  const guide = start + 'Signatures show resolved return values after await. ## Accessibility tree API ' + end
  expect(compactGuide(guide)).toContain(start)
  expect(compactGuide(guide)).toContain(end)
  expect(compactGuide(guide)).toContain('personal_computer_guide')
  expect(compactGuide(guide)).not.toContain('## Accessibility tree')
  expect(compactGuide(guide.replace(end, ''))).toBe(guide.replace(end, ''))
})
