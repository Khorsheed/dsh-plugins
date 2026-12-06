// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { HarnessModelPicker, type ModelDirectoryFace } from '../src/client/HarnessModelPicker.tsx'
import type { LocalAgentModelDirectory } from '../src/types.ts'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)
const t = (key: keyof typeof zh): string => zh[key]
const ready: LocalAgentModelDirectory = { entries: [{ value: 'alias', label: 'Full Native Label', resolvedModel: 'resolved-model-id', source: 'native' }], customInput: true, complete: true, status: 'ready', refreshing: false, revision: 2 }
const untilAbort = (signal: AbortSignal): Promise<void> => new Promise(resolve => { if (signal.aborted) resolve(); else signal.addEventListener('abort', () => resolve(), { once: true }) })
function open(container: HTMLElement) { act(() => { container.querySelector('details')!.open = true; fireEvent(container.querySelector('details')!, new Event('toggle')) }) }

describe('harness model picker', () => {
  it('chooses the first candidate only when unset and incorporates the native directory without reopening', async () => {
    let complete!: () => void
    const result = new Promise<void>(resolve => { complete = resolve })
    const face: ModelDirectoryFace = {
      read: vi.fn(async () => ready),
      follow: vi.fn(async function* (signal) {
        yield { ...ready, entries: [], status: 'loading', complete: false, revision: 1 } as LocalAgentModelDirectory
        await result
        yield ready
        await untilAbort(signal)
      }),
    }
    const change = vi.fn()
    const view = render(<HarnessModelPicker face={face} value="" onChange={change} t={t} />)
    expect(face.follow).toHaveBeenCalledTimes(1)
    open(view.container)
    await screen.findByText(new RegExp(zh['configuration.directory.loading']))
    await act(async () => complete())
    const option = await screen.findByRole('option', { name: /Full Native Label/ })
    expect(option.textContent).toContain('alias → resolved-model-id')
    await waitFor(() => expect(change).toHaveBeenCalledWith('alias'))
    fireEvent.click(option)
    expect(view.container.querySelector('details')!.open).toBe(false)
    open(view.container)
    expect(screen.queryByLabelText(zh['configuration.effort'])).toBeNull()
    expect(screen.queryByText(zh['configuration.details'])).toBeNull()
    fireEvent.change(screen.getByLabelText(zh['configuration.custom']), { target: { value: 'custom-outside-model' } })
    fireEvent.click(screen.getByRole('button', { name: zh['configuration.customApply'] }))
    expect(change).toHaveBeenLastCalledWith('custom-outside-model')
  })

  it('keeps an inherited empty model while editing, but still allows an explicit choice', async () => {
    const face: ModelDirectoryFace = { read: async () => ready, follow: async function* (signal) { yield ready; await untilAbort(signal) } }
    const change = vi.fn()
    const view = render(<HarnessModelPicker face={face} value="" onChange={change} autoSelect={false} t={t} />)
    open(view.container)
    const option = await screen.findByRole('option', { name: /Full Native Label/ })
    expect(change).not.toHaveBeenCalled()
    expect(screen.getByText(zh['configuration.choose'])).toBeTruthy()
    fireEvent.click(option)
    expect(change).toHaveBeenCalledWith('alias')
  })

  it('preserves a saved choice even when it is absent from a refreshed directory', async () => {
    const face: ModelDirectoryFace = { read: async () => ready, follow: async function* (signal) { yield ready; await untilAbort(signal) } }
    const change = vi.fn()
    const view = render(<HarnessModelPicker face={face} value="previous-user-model" onChange={change} t={t} />)
    open(view.container)
    await screen.findByRole('option', { name: /Full Native Label/ })
    expect(change).not.toHaveBeenCalled()
    expect(screen.getByText('previous-user-model')).toBeTruthy()
    expect(screen.queryByText(zh['configuration.default'])).toBeNull()
  })

  it('dismisses on outside pointer or Escape, returns keyboard focus, and never submits on dismissal', async () => {
    const face: ModelDirectoryFace = { read: async () => ready, follow: async function* (signal) { yield ready; await untilAbort(signal) } }
    const change = vi.fn()
    const view = render(<HarnessModelPicker face={face} value="alias" onChange={change} t={t} />)
    open(view.container)
    await screen.findByRole('option', { name: /Full Native Label/ })
    fireEvent.pointerDown(screen.getByLabelText(zh['configuration.search']))
    expect(view.container.querySelector('details')!.open).toBe(true)
    fireEvent.pointerDown(document.body)
    expect(view.container.querySelector('details')!.open).toBe(false)
    open(view.container)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(view.container.querySelector('details')!.open).toBe(false)
    expect(document.activeElement).toBe(view.container.querySelector('summary'))
    expect(change).not.toHaveBeenCalled()
    open(view.container)
    await screen.findByRole('option', { name: /Full Native Label/ })
  })

  it('hides the previous provider directory immediately when its ownership changes', async () => {
    const first: ModelDirectoryFace = { read: async () => ready, follow: async function* (signal) { yield ready; await untilAbort(signal) } }
    const second: ModelDirectoryFace = { read: async () => null, follow: async function* (signal) { await untilAbort(signal) } }
    const view = render(<HarnessModelPicker face={first} value="" onChange={() => {}} t={t} />)
    open(view.container)
    await screen.findByRole('option', { name: /Full Native Label/ })
    view.rerender(<HarnessModelPicker face={second} value="" onChange={() => {}} t={t} />)
    expect(screen.queryByRole('option', { name: /Full Native Label/ })).toBeNull()
    await waitFor(() => expect(screen.getByText(zh.loading)).toBeTruthy())
  })

  it('with the effort prop the menu offers the effort row and reports both halves without closing', async () => {
    const withEffort: LocalAgentModelDirectory = {
      ...ready,
      entries: [{ value: 'alias', label: 'Full Native Label', resolvedModel: 'resolved-model-id', source: 'native',
        reasoning: { default: 'low', options: [{ value: 'low', label: 'Low' }, { value: 'high', label: 'High' }] } }],
    }
    const face: ModelDirectoryFace = { read: async () => withEffort, follow: async function* (signal) { yield withEffort; await untilAbort(signal) } }
    const change = vi.fn()
    const effortChange = vi.fn()
    const view = render(<HarnessModelPicker face={face} value="alias" onChange={change} effort={{ value: '', onChange: effortChange }} t={t} />)
    open(view.container)
    // The root pane renders before the directory lands; wait for it (the
    // model row shows the entry label) before reading the effort row.
    await screen.findAllByText(/Full Native Label/)
    const effortRow = await screen.findByRole('button', { name: new RegExp(zh['configuration.effort']) })
    expect(effortRow.textContent).toContain('Low')
    fireEvent.click(effortRow)
    fireEvent.click(await screen.findByRole('option', { name: /High/ }))
    expect(effortChange).toHaveBeenCalledWith('high')
    // The menu stays open (pane navigation, like the member configuration card).
    expect(view.container.querySelector('details')!.open).toBe(true)
  })

  const toggleFormSelect = (summary: HTMLElement): void => {
    const details = summary.closest('details')!
    details.open = !details.open
    fireEvent(details, new Event('toggle'))
  }

  it('as form fields: anchored model and effort menus, whose blank effort is the model default', async () => {
    const two: LocalAgentModelDirectory = {
      ...ready,
      entries: [
        { value: 'alias', label: 'Full Native Label', source: 'native', reasoning: { default: 'low', options: [{ value: 'low', label: 'Low' }, { value: 'max', label: 'Max' }] } },
        { value: 'small', label: 'Small', source: 'native', reasoning: { default: 'low', options: [{ value: 'low', label: 'Low' }] } },
      ],
    }
    const face: ModelDirectoryFace = { read: async () => two, follow: async function* (signal) { yield two; await untilAbort(signal) } }
    const change = vi.fn()
    const effortChange = vi.fn()
    render(<HarnessModelPicker face={face} value="alias" onChange={change} effort={{ value: 'max', onChange: effortChange }} fields={{ select: 'sel' }} t={t} />)
    expect(document.querySelector('select')).toBeNull()
    const model = await screen.findByRole('combobox', { name: zh['configuration.model'] })
    await waitFor(() => { expect(model.getAttribute('aria-disabled')).toBe('false') })
    toggleFormSelect(screen.getByRole('combobox', { name: zh['configuration.effort'] }))
    expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual([`${zh['configuration.effortDefault']}（Low）`, 'Low', 'Max✓'])
    fireEvent.click(screen.getByRole('option', { name: 'Low', exact: true }))
    expect(effortChange).toHaveBeenLastCalledWith('low')
    toggleFormSelect(model)
    const search = screen.getByRole('searchbox', { name: zh['configuration.search'] })
    fireEvent.change(search, { target: { value: 'small' } })
    expect(screen.getAllByRole('option')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: zh['configuration.clearSearch'] }))
    expect(screen.getAllByRole('option')).toHaveLength(2)
    expect(document.activeElement).toBe(search)
    fireEvent.click(screen.getByRole('option', { name: /Small/ }))
    expect(change).toHaveBeenLastCalledWith('small')
    expect(effortChange).toHaveBeenLastCalledWith('')
    toggleFormSelect(model)
    fireEvent.change(screen.getByLabelText(zh['configuration.custom']), { target: { value: 'custom-outside-model' } })
    fireEvent.click(screen.getByRole('button', { name: zh['configuration.customApply'] }))
    expect(change).toHaveBeenLastCalledWith('custom-outside-model')
  })

  it('as form fields: resolves an aliased model for its effort options and selected row', async () => {
    const aliased: LocalAgentModelDirectory = {
      ...ready,
      entries: [{ value: 'alias', label: 'Full Native Label', resolvedModel: 'resolved-model-id', source: 'native',
        reasoning: { default: 'high', options: [{ value: 'low', label: 'Low' }, { value: 'high', label: 'High' }] } }],
    }
    const face: ModelDirectoryFace = { read: async () => aliased, follow: async function* (signal) { yield aliased; await untilAbort(signal) } }
    render(<HarnessModelPicker face={face} value="resolved-model-id" onChange={() => {}} effort={{ value: '', onChange: () => {} }} fields={{ select: 'sel' }} t={t} />)
    const effort = await screen.findByRole('combobox', { name: zh['configuration.effort'] })
    await waitFor(() => { expect(effort.getAttribute('aria-disabled')).toBe('false') })
    toggleFormSelect(screen.getByRole('combobox', { name: zh['configuration.model'] }))
    expect(screen.getByRole('option', { name: /Full Native Label/ }).getAttribute('aria-selected')).toBe('true')
    fireEvent.pointerDown(effort)
    toggleFormSelect(effort)
    expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual([`${zh['configuration.effortDefault']}（High）✓`, 'Low', 'High'])
    expect(screen.queryByText(zh['configuration.effortUnknown'])).toBeNull()
  })

  it('places a directory failure under the model field, not the effort field', async () => {
    const face: ModelDirectoryFace = { read: async () => null, follow: async function* () { throw new Error('Member feed disconnected') } }
    render(<HarnessModelPicker face={face} value="alias" onChange={() => {}} effort={{ value: '', onChange: () => {} }} fields={{}} t={t} />)
    const alert = await screen.findByRole('alert')
    const model = screen.getByRole('combobox', { name: zh['configuration.model'] })
    const effort = screen.getByRole('combobox', { name: zh['configuration.effort'] })
    expect(alert.textContent).toBe('Member feed disconnected')
    expect(alert.parentElement?.contains(model)).toBe(true)
    expect(alert.parentElement?.contains(effort)).toBe(false)
    expect(alert.className).toContain('formNotice')
  })
})
