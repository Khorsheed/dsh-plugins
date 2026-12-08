import { useCallback, type ReactNode } from 'react'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import { SessionBindingChip } from '@khorsheed/dsh-client-ui-panel-kit/src/client/SessionBindingChip.tsx'
import { notifyWritten, subscribeWrites } from '@khorsheed/dsh-client-ui-agent-nav/src/client/index.ts'
import type { VideoBindingOverview } from '../../types.ts'
import { VIDEO_KIND } from '../definition.tsx'
import type {} from '../locales.ts'

export interface VideoBindInjected {
  readonly sessionId: SessionId
  readonly offered: () => boolean
  readonly subscribe: (listener: () => void) => () => void
  readonly bindingOverview: () => Promise<RemoteResult<VideoBindingOverview>>
  readonly bindProject: (projectId: string | null) => Promise<RemoteResult<void>>
  readonly openProject: (projectId: string) => void
}

export interface VideoBindChipProps extends VideoBindInjected {
  readonly t: TranslateNS<'videoStudio'>
}

export function VideoBindChip(props: VideoBindChipProps): ReactNode {
  const { t, sessionId, offered, subscribe, bindingOverview, bindProject, openProject } = props
  const subscribeChanges = useCallback((listener: () => void) => {
    const off = subscribe(listener)
    const offWrites = subscribeWrites(VIDEO_KIND, listener)
    return () => { off(); offWrites() }
  }, [subscribe])
  const overview = useCallback(async (): Promise<VideoBindingOverview> => {
    const result = await bindingOverview()
    if (!result.ok) throw new Error(result.error.message)
    return result.value
  }, [bindingOverview])
  const read = useCallback(async () => {
    const current = (await overview()).bound
    return current === null ? null : { id: current.id, title: current.name }
  }, [overview])
  const list = useCallback(async () => (await overview()).projects.map(project => ({ id: project.id, label: project.name })), [overview])
  const bind = useCallback(async (projectId: string | null) => {
    const result = await bindProject(projectId)
    if (!result.ok) throw new Error(result.error.message)
    notifyWritten({ kind: VIDEO_KIND, params: { projectId } })
  }, [bindProject])

  return <SessionBindingChip
    sessionId={sessionId}
    offered={offered}
    subscribe={subscribeChanges}
    read={read}
    list={list}
    bind={bind}
    open={openProject}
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
      open: t('bind.open'),
    }}
  />
}
