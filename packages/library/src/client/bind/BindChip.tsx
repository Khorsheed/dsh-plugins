/**
 * The library adapter for the shared session-binding chip.
 * @module @khorsheed/dsh-library/client/bind
 */
import { useCallback, type ReactNode } from 'react'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import { SessionBindingChip } from '@khorsheed/dsh-client-ui-panel-kit/src/client/SessionBindingChip.tsx'
import type { LibraryBinding, LibraryBindingLabel, LibraryOutcome, LibraryProjectSummary } from '../../types.ts'
import type {} from '../locales.ts'
import { subscribeWrites } from '@khorsheed/dsh-client-ui-agent-nav/src/client/index.ts'
import { LIBRARY_KIND } from '../definition.tsx'

export interface LibraryBindInjected {
  sessionId: string
  offered: () => boolean
  subscribe: (listener: () => void) => () => void
  bindingLabel: () => Promise<RemoteResult<LibraryBindingLabel | null>>
  bindTarget: (binding: LibraryBinding | null) => Promise<RemoteResult<LibraryOutcome<{ binding: LibraryBinding | null }>>>
  listProjects: () => Promise<RemoteResult<{ projects: LibraryProjectSummary[] }>>
}

export interface LibraryBindChipProps extends LibraryBindInjected {
  readonly t: TranslateNS<'library'>
}

function idOf(binding: LibraryBinding): string {
  return binding.resourceId === undefined ? `project:${binding.projectId}` : `resource:${binding.projectId}:${binding.resourceId}`
}

export function LibraryBindChip(props: LibraryBindChipProps): ReactNode {
  const { t, sessionId, offered, subscribe, bindingLabel, bindTarget, listProjects } = props
  const subscribeChanges = useCallback((listener: () => void) => {
    const off = subscribe(listener)
    const offWrites = subscribeWrites(LIBRARY_KIND, listener)
    return () => { off(); offWrites() }
  }, [subscribe])
  const read = useCallback(async () => {
    const current = await bindingLabel()
    if (!current.ok) throw new Error(current.error.message)
    if (current.value === null) return null
    return { id: idOf(current.value.binding), title: current.value.title ?? null }
  }, [bindingLabel])
  const list = useCallback(async () => {
    const result = await listProjects()
    if (!result.ok) throw new Error(result.error.message)
    return result.value.projects.flatMap(project => [
      { id: `project:${project.id}`, label: t('bind.wholeProject', { project: project.name }) },
      ...project.resources.filter(resource => resource.kind === 'book' || resource.kind === 'course').map(resource => ({
        id: `resource:${project.id}:${resource.id}`,
        label: `　${resource.title}`,
      })),
    ])
  }, [listProjects, t])
  const bind = useCallback(async (id: string | null) => {
    let binding: LibraryBinding | null = null
    if (id?.startsWith('project:')) binding = { projectId: id.slice('project:'.length) }
    else if (id?.startsWith('resource:')) {
      const [, projectId, resourceId] = id.split(':')
      if (projectId !== undefined && resourceId !== undefined) binding = { projectId, resourceId }
    }
    const result = await bindTarget(binding)
    if (!result.ok) throw new Error(result.error.message)
    if (!result.value.ok) throw new Error(result.value.error)
  }, [bindTarget])

  return <SessionBindingChip
    sessionId={sessionId}
    offered={offered}
    subscribe={subscribeChanges}
    read={read}
    list={list}
    bind={bind}
    labels={{
      aria: t('bind.aria'),
      heading: t('bind.heading'),
      unbound: t('bind.unbound'),
      bound: title => t('bind.bound', { title }),
      empty: t('bind.empty'),
      loading: t('state.loading'),
      readFailed: t('bind.readFailed'),
      missing: t('bind.missing'),
      failed: t('bind.failed'),
      unbind: t('bind.unbind'),
    }}
  />
}
