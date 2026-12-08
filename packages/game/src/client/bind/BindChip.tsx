import { useCallback, type ReactNode } from 'react'
import type { SessionId } from '@deepseek-ai/dsh-api-remotes/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import { SessionBindingChip } from '@khorsheed/dsh-client-ui-panel-kit/src/client/SessionBindingChip.tsx'
import { subscribeWrites } from '@khorsheed/dsh-client-ui-agent-nav/src/client/index.ts'
import type { GameBindingOverview, GameResult } from '../../types.ts'
import { GAME_KIND } from '../definition.tsx'
import type {} from '../locales.ts'

export interface GameBindInjected {
  readonly sessionId: SessionId
  readonly offered: () => boolean
  readonly subscribe: (listener: () => void) => () => void
  readonly bindingOverview: () => Promise<RemoteResult<GameBindingOverview>>
  readonly bindProject: (projectId: string | null) => Promise<RemoteResult<GameResult>>
  readonly openProject: (projectId: string) => void
}

export interface GameBindChipProps extends GameBindInjected {
  readonly t: TranslateNS<'game'>
}

export function GameBindChip(props: GameBindChipProps): ReactNode {
  const { t, sessionId, offered, subscribe, bindingOverview, bindProject, openProject } = props
  const subscribeChanges = useCallback((listener: () => void) => {
    const off = subscribe(listener)
    const offWrites = subscribeWrites(GAME_KIND, listener)
    return () => { off(); offWrites() }
  }, [subscribe])
  const overview = useCallback(async (): Promise<GameBindingOverview> => {
    const result = await bindingOverview()
    if (!result.ok) throw new Error(result.error.message)
    return result.value
  }, [bindingOverview])
  const read = useCallback(async () => {
    const current = (await overview()).bound
    return current === null ? null : { id: current.id, title: current.title }
  }, [overview])
  const list = useCallback(async () => (await overview()).projects.map(project => ({ id: project.id, label: project.title })), [overview])
  const bind = useCallback(async (projectId: string | null) => {
    const result = await bindProject(projectId)
    if (!result.ok) throw new Error(result.error.message)
    if (!result.value.ok) throw new Error(result.value.error)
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
      loading: t('loading'),
      readFailed: t('bind.readFailed'),
      missing: t('bind.missing'),
      failed: t('bind.failed'),
      unbind: t('bind.unbind'),
      open: t('bind.open'),
    }}
  />
}
