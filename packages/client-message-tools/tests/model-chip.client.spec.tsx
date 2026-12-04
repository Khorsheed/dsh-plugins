// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { ModelSelection } from '@deepseek-ai/dsh-api-remotes/client'
import type { ModelDirectoryState } from '@deepseek-ai/dsh-client-ui-model-selection/client'
import { ModelChip, modelMenuLayout, type ModelChipProps } from '../src/client/ModelChip.tsx'
import { zh } from '../src/client/locales.ts'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const t: ModelChipProps['t'] = makeTranslate(zh)

const TRIGGER = { name: /切换模型/ }

/** Ready directory: current route is deepseek-chat on effort 高, with one reasoning and one plain alternative. */
function state(over: Partial<ModelDirectoryState> = {}): ModelDirectoryState {
  return {
    current: { provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'high' },
    routable: true,
    groups: [
      {
        id: 'deepseek', name: 'DeepSeek',
        models: [
          {
            id: 'deepseek-chat', name: 'DeepSeek Chat',
            reasoning: { efforts: [{ id: 'low', name: '低' }, { id: 'high', name: '高' }], defaultEffort: 'low' },
          },
          {
            id: 'deepseek-reasoner', name: 'DeepSeek Reasoner',
            reasoning: { efforts: [{ id: 'max', name: 'Max' }], defaultEffort: 'max' },
          },
        ],
      },
      { id: 'openai', name: 'OpenAI', models: [{ id: 'gpt-5', name: 'GPT-5' }] },
    ],
    failures: [],
    status: 'ready',
    error: null,
    ...over,
  }
}

function props(over: {
  state?: ModelDirectoryState
  /** Mutable directory box; flip `box.current` plus rerender to move the directory mid-test. */
  box?: { current: ModelDirectoryState }
  selection?: ModelSelection
  disabled?: boolean
  loadModels?: () => void
  onSelection?: (selection: ModelSelection) => void
} = {}): ModelChipProps {
  const box = over.box ?? { current: over.state ?? state() }
  return {
    useModelDirectory: (select: (snapshot: ModelDirectoryState) => unknown) => select(box.current),
    loadModels: over.loadModels ?? vi.fn(),
    selection: over.selection ?? box.current.current ?? state().current!,
    disabled: over.disabled,
    onSelection: over.onSelection ?? vi.fn(),
    t,
  } as unknown as ModelChipProps
}

function openMenu(): void {
  fireEvent.click(screen.getByRole('button', TRIGGER))
}

describe('ModelChip trigger', () => {
  it('shows the current model and its resolved effort name', () => {
    render(<ModelChip {...props()} />)
    const trigger = screen.getByRole('button', { name: '切换模型，当前 DeepSeek Chat' })
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu')
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(trigger.getAttribute('title')).toBe('DeepSeek Chat · 高')
    expect(within(trigger).getByText('高')).toBeTruthy()
  })

  it('omits the effort segment for a model without reasoning metadata', () => {
    render(<ModelChip {...props({ state: state({ current: { provider: 'openai', model: 'gpt-5' } }) })} />)
    const trigger = screen.getByRole('button', { name: '切换模型，当前 GPT-5' })
    expect(trigger.getAttribute('title')).toBe('GPT-5')
    expect(trigger.textContent).not.toContain('默认')
  })

  it('keeps the draft model visible before the catalog resolves', () => {
    render(<ModelChip {...props({ state: state({ current: null, groups: [] }) })} />)
    expect(screen.getByRole('button', { name: '切换模型，当前 deepseek-chat' })).toBeTruthy()
  })

  it('falls back to the raw model id when the route is missing from the catalog', () => {
    render(<ModelChip {...props({ state: state({ groups: [] }) })} />)
    expect(screen.getByRole('button', { name: '切换模型，当前 deepseek-chat' })).toBeTruthy()
  })

  it('resolves the effort from the model default when the selection carries none', () => {
    render(<ModelChip {...props({ state: state({ current: { provider: 'deepseek', model: 'deepseek-chat' } }) })} />)
    expect(screen.getByRole('button', { name: '切换模型，当前 DeepSeek Chat' }).getAttribute('title'))
      .toBe('DeepSeek Chat · 低')
  })

  it('shows an unadvertised effort id verbatim', () => {
    const current = { provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'turbo' }
    render(<ModelChip {...props({ state: state({ current }) })} />)
    expect(screen.getByRole('button', { name: '切换模型，当前 DeepSeek Chat' }).getAttribute('title'))
      .toBe('DeepSeek Chat · turbo')
  })

  it('shows the provider-default label when neither selection nor model default an effort', () => {
    const flex: ModelDirectoryState = state({
      current: { provider: 'flex', model: 'flex-1' },
      groups: [{
        id: 'flex', name: 'Flex',
        models: [{ id: 'flex-1', name: 'Flex One', reasoning: { efforts: [{ id: 'a', name: 'A' }] } }],
      }],
    })
    render(<ModelChip {...props({ state: flex })} />)
    expect(screen.getByRole('button', { name: '切换模型，当前 Flex One' }).getAttribute('title'))
      .toBe('Flex One · 默认')
  })
})

describe('ModelChip menu lifecycle', () => {
  it('loads the directory on mount and again when the menu opens, not when it closes', () => {
    const loadModels = vi.fn()
    render(<ModelChip {...props({ loadModels })} />)
    expect(loadModels).toHaveBeenCalledTimes(1)
    openMenu()
    expect(loadModels).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('menu', { name: '模型与推理等级' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', TRIGGER))
    expect(loadModels).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('keeps the menu open on an inside pointer and closes it on an outside one', () => {
    render(<ModelChip {...props()} />)
    openMenu()
    fireEvent.mouseDown(screen.getByRole('menu'))
    expect(screen.getByRole('menu')).toBeTruthy()
    fireEvent.mouseDown(document.body)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('closes the menu on Escape and ignores other keys', () => {
    render(<ModelChip {...props()} />)
    openMenu()
    fireEvent.keyDown(document, { key: 'Enter' })
    expect(screen.getByRole('menu')).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('shows the empty notice when the loaded directory has no groups', () => {
    render(<ModelChip {...props({ state: state({ current: null, groups: [] }) })} />)
    openMenu()
    expect(screen.getByText('暂无可用模型')).toBeTruthy()
  })
})

describe('ModelChip menu positioning', () => {
  it('renders through a portal and scrolls the current model into view', async () => {
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    render(<ModelChip {...props()} />)
    openMenu()
    const menu = screen.getByRole('menu')
    expect(menu.parentElement).toBe(document.body)
    expect(menu.getAttribute('data-menu-material')).toBe('translucent')
    expect(screen.getByRole('group', { name: 'DeepSeek' })).toBeTruthy()
    expect(screen.getByRole('menuitemradio', { name: 'DeepSeek Chat' }).getAttribute('data-current-model')).toBe('true')
    await vi.waitFor(() => { expect(scroll).toHaveBeenCalledWith({ block: 'nearest' }) })
  })

  it('places a compact menu above the trigger, aligned to its left edge', () => {
    expect(modelMenuLayout({ top: 600, bottom: 628, left: 240 }, { width: 1000, height: 768 }))
      .toEqual({ left: 240, width: 280, maxHeight: 320, bottom: 176 })
  })

  it('uses the larger space below the trigger without shifting away from the editor', () => {
    expect(modelMenuLayout({ top: 20, bottom: 48, left: 100 }, { width: 1000, height: 768 }))
      .toEqual({ left: 100, width: 280, maxHeight: 320, top: 56 })
  })

  it('clamps the menu to the right viewport edge', () => {
    expect(modelMenuLayout({ top: 600, bottom: 628, left: 900 }, { width: 1000, height: 768 }))
      .toEqual({ left: 708, width: 280, maxHeight: 320, bottom: 176 })
  })

  it('bounds width and height to the available viewport space', () => {
    expect(modelMenuLayout({ top: 200, bottom: 230, left: 280 }, { width: 300, height: 400 }))
      .toEqual({ left: 12, width: 276, maxHeight: 192, bottom: 208 })
  })

  it('keeps internal menu scrolling open and closes on an outside scroll', () => {
    render(<ModelChip {...props()} />)
    openMenu()
    fireEvent.scroll(screen.getByRole('menu'))
    expect(screen.getByRole('menu')).toBeTruthy()
    fireEvent.scroll(document)
    expect(screen.queryByRole('menu')).toBeNull()
  })
})

describe('ModelChip selection', () => {
  it('ignores re-selecting the current model and submits a full selection for another', async () => {
    const onSelection = vi.fn(async () => true)
    render(<ModelChip {...props({ onSelection })} />)
    openMenu()
    const current = screen.getByRole('menuitemradio', { name: 'DeepSeek Chat' })
    expect(current.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(current)
    expect(onSelection).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('menuitemradio', { name: 'GPT-5' }))
    expect(onSelection).toHaveBeenCalledWith({ provider: 'openai', model: 'gpt-5' })
    await act(async () => {})
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('includes the model default effort when switching to a reasoning model', () => {
    const onSelection = vi.fn(async () => true)
    render(<ModelChip {...props({ onSelection })} />)
    openMenu()
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'DeepSeek Reasoner' }))
    expect(onSelection).toHaveBeenCalledWith({ provider: 'deepseek', model: 'deepseek-reasoner', reasoningEffort: 'max' })
  })

  it('submits an effort change and ignores the already-active effort', () => {
    const onSelection = vi.fn(async () => true)
    render(<ModelChip {...props({ onSelection })} />)
    openMenu()
    const active = screen.getByRole('menuitemradio', { name: '高' })
    expect(active.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(active)
    expect(onSelection).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('menuitemradio', { name: '低' }))
    expect(onSelection).toHaveBeenCalledWith({ provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'low' })
  })

  it('offers a provider-default effort row that clears the selected effort', () => {
    const flex: ModelDirectoryState = state({
      current: { provider: 'flex', model: 'flex-1', reasoningEffort: 'a' },
      groups: [{
        id: 'flex', name: 'Flex',
        models: [{ id: 'flex-1', name: 'Flex One', reasoning: { efforts: [{ id: 'a', name: 'A' }] } }],
      }],
    })
    const onSelection = vi.fn(async () => true)
    render(<ModelChip {...props({ state: flex, onSelection })} />)
    openMenu()
    const providerDefault = screen.getByRole('menuitemradio', { name: '默认' })
    expect(providerDefault.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(providerDefault)
    expect(onSelection).toHaveBeenCalledWith({ provider: 'flex', model: 'flex-1' })
  })

  it('checks the provider-default row and ignores re-selecting it when no effort is selected', () => {
    const flex: ModelDirectoryState = state({
      current: { provider: 'flex', model: 'flex-1' },
      groups: [{
        id: 'flex', name: 'Flex',
        models: [{ id: 'flex-1', name: 'Flex One', reasoning: { efforts: [{ id: 'a', name: 'A' }] } }],
      }],
    })
    const onSelection = vi.fn(async () => true)
    render(<ModelChip {...props({ state: flex, onSelection })} />)
    openMenu()
    const providerDefault = screen.getByRole('menuitemradio', { name: '默认' })
    expect(providerDefault.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(providerDefault)
    expect(onSelection).not.toHaveBeenCalled()
  })

  it('renders the draft route independently of the directory current route', () => {
    render(<ModelChip {...props({ selection: { provider: 'openai', model: 'gpt-5' } })} />)
    expect(screen.getByRole('button', { name: '切换模型，当前 GPT-5' })).toBeTruthy()
  })

  it('disables draft changes while the parent edit is saving', () => {
    const onSelection = vi.fn()
    render(<ModelChip {...props({ disabled: true, onSelection })} />)
    expect(screen.getByRole<HTMLButtonElement>('button', TRIGGER).disabled).toBe(true)
    expect(onSelection).not.toHaveBeenCalled()
  })
})

describe('ModelChip busy', () => {
  it('disables the trigger and menu actions while a selection is in flight', () => {
    const onSelection = vi.fn(async () => true)
    const box = { current: state() }
    const view = render(<ModelChip {...props({ box, onSelection })} />)
    openMenu()
    // The directory flips to selecting while the menu is open (a submit landed on another seat).
    box.current = state({ status: 'selecting' })
    view.rerender(<ModelChip {...props({ box, onSelection })} />)
    expect(screen.getByRole<HTMLButtonElement>('button', TRIGGER).disabled).toBe(true)
    const other = screen.getByRole('menuitemradio', { name: 'GPT-5' }) as HTMLButtonElement
    const effort = screen.getByRole('menuitemradio', { name: '低' }) as HTMLButtonElement
    expect(other.disabled).toBe(true)
    expect(effort.disabled).toBe(true)
    // jsdom suppresses click dispatch on disabled controls, so no selection is submitted.
    fireEvent.click(other)
    fireEvent.click(effort)
    expect(onSelection).not.toHaveBeenCalled()
  })
})
