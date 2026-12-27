// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import type { ComponentType, ReactNode } from 'react'
import { apply } from '../src/client/implementation.tsx'

interface SidebarLayerProps {
  readonly wide: boolean
  readonly children?: ReactNode
  readonly useRemoteAccess?: (capability: string) => boolean
}

function sidebarLayer(name: 'sidebar.session.action' | 'sidebar.footer.action'): ComponentType<SidebarLayerProps> {
  let layer: ComponentType<SidebarLayerProps> | undefined
  const ctx = {
    inject: vi.fn(),
    effect: vi.fn(),
    get: vi.fn(),
    provide: vi.fn(),
    slots: {
      inject: (key: string, register: () => ComponentType<SidebarLayerProps>) => {
        if (key === name) layer = register()
        return vi.fn()
      },
      register: (_options: unknown, component: ComponentType<SidebarLayerProps>) => component,
      spec: vi.fn(),
    },
  }
  apply(ctx)
  if (!layer) throw Error(`Missing ${name} layer`)
  return layer
}

afterEach(cleanup)

describe('plugin settings', () => {
  it('registers the manager under its own package configuration', () => {
    const configurations: Array<{ options: { name: string; key?: string }; component: ComponentType<{ view: 'summary' | 'page' }> }> = []
    const ctx = {
      inject: vi.fn(),
      effect: vi.fn(),
      get: vi.fn(),
      provide: vi.fn(),
      slots: {
        inject: (key: string, register: () => unknown) => {
          if (key.startsWith('plugins.')) {
            const registered = register() as { options: { name: string; key?: string }; component: ComponentType<{ view: 'summary' | 'page' }> }
            configurations.push(registered)
          }
          return vi.fn()
        },
        register: (options: { name: string; key?: string }, component: ComponentType<{ view: 'summary' | 'page' }>) => ({ options, component }),
        spec: vi.fn(),
      },
    }
    apply(ctx)

    expect(configurations).toHaveLength(1)
    expect(configurations[0]!.options).toMatchObject({ name: 'plugins.bundle.config', key: '@khorsheed/dsh-collaboration' })
    const Summary = configurations[0]!.component
    render(<Summary view="summary" />)
    expect(screen.getByText('管理自己的开发机、接受协作邀请，在本地和共享会话之间切换。')).toBeTruthy()
  })
})

describe('collapsed sidebar', () => {
  it('hides the picker and returns native session actions without a layout wrapper', () => {
    const SessionAction = sidebarLayer('sidebar.session.action')
    const { container, rerender } = render(<SessionAction wide={false}><button aria-label="导入 DeepSeek 会话" /></SessionAction>)

    expect(screen.queryByRole('combobox', { name: '切换开发机' })).toBeNull()
    expect(container.firstChild).toBe(screen.getByRole('button', { name: '导入 DeepSeek 会话' }))

    rerender(<SessionAction wide><button aria-label="导入 DeepSeek 会话" /></SessionAction>)
    expect(screen.getByRole('combobox', { name: '切换开发机' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '导入 DeepSeek 会话' })).toBeTruthy()
  })

  it('hides the read-only footer picker without hiding it in the expanded sidebar', () => {
    const FooterAction = sidebarLayer('sidebar.footer.action')
    const denyCreate = () => false
    const { container, rerender } = render(<FooterAction wide={false} useRemoteAccess={denyCreate} />)

    expect(container.firstChild).toBeNull()

    rerender(<FooterAction wide useRemoteAccess={denyCreate} />)
    expect(screen.getByRole('combobox', { name: '切换开发机' })).toBeTruthy()
  })
})
