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
