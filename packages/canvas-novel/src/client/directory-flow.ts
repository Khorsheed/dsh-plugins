import { createElement, type ComponentType } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { DirectoryFlowOwnerProps } from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots/client'

/** Resolve the host directory flow with the framework's Factory render share. */
export function createDirectoryFlow(
  ctx: Context,
  renderFactorySlot: PropsRenderFactories['renderFactorySlot'],
): ComponentType<DirectoryFlowOwnerProps> | undefined {
  if (ctx.slots.entries('sidebar.workspaces.directoryFlow').length === 0) return undefined
  return (owner) => {
    const entry = ctx.slots.entries('sidebar.workspaces.directoryFlow')[0]
    if (entry === undefined) return null
    const injected = typeof entry.inject === 'function' ? entry.inject() : entry.inject
    const component = entry.component as unknown as ComponentType<DirectoryFlowOwnerProps & Record<string, unknown>>
    return createElement(component, { ...injected, ...owner, renderFactorySlot })
  }
}
