/**
 * The session-header badge (`conversation.session.header.utilities`): ONE
 * capsule (branch icon + branch name + counts) opening the worktrees
 * right-Sidebar tab (changes / commits / repo files), rendered only in
 * repository sessions. Status is expressed by the counts color (warn tint
 * when there are uncommitted changes) rather than a jarring outline. The
 * capsule re-fetches whenever the active worktree changes (a tab switch bumps
 * the version), so it tracks the switched worktree's branch.
 *
 * The badge used to carry a second, folder capsule opening the local-files
 * browser in EVERY session; 2026-09-10 the workspace capsule left the header
 * (file browsing converged on the sidebar / conversation-tab entries), while
 * the browser surface itself (shell.overlay) stays mounted.
 */
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { IconBranchOutlineMedium } from './icons.tsx'
import type { SessionSummary } from '../types.ts'
import type { WorktreesBadgeProps } from './contract.ts'
import css from './Badge.module.css'

export function WorktreesBadge(props: WorktreesBadgeProps): ReactNode {
  const { sessionId, visibility } = props
  const shown = useSyncExternalStore(visibility.subscribe, () => visibility.show(sessionId))
  return shown && sessionId ? <RepositoryBadge key={sessionId} {...props} sessionId={sessionId} /> : null
}

function RepositoryBadge({ sessionId, summary, open, subscribeVersion, subscribeSessionEvents, t }: WorktreesBadgeProps & { sessionId: NonNullable<WorktreesBadgeProps['sessionId']> }): ReactNode {
  const [data, setData] = useState<SessionSummary | null>(null)

  useEffect(() => {
    let generation = 0
    const refetch = async () => {
      const request = ++generation
      const result = await summary(sessionId).catch(() => null)
      if (request === generation && result?.ok) setData(result.value)
    }
    void refetch()
    const unsubscribeVersion = subscribeVersion(refetch)
    const unsubscribeSession = subscribeSessionEvents(id => {
      if (id === sessionId) void refetch()
    })
    const onVisibility = () => {
      if (!document.hidden) void refetch()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', refetch)
    return () => {
      generation++
      unsubscribeVersion()
      unsubscribeSession()
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('focus', refetch)
    }
  }, [sessionId, summary, subscribeVersion, subscribeSessionEvents])

  if (!data?.isRepo) return null

  const hasChanges = data.dirty > 0
    || data.uncommitted.additions > 0 || data.uncommitted.deletions > 0
    || data.committed.additions > 0 || data.committed.deletions > 0
  const totalAdd = data.uncommitted.additions + data.committed.additions
  const totalDel = data.uncommitted.deletions + data.committed.deletions
  const branchLabel = data.branch ?? t('summary.detached')
  const hoverBreakdown = `${t('summary.uncommitted', {
    add: String(data.uncommitted.additions), del: String(data.uncommitted.deletions),
  })} / ${t('summary.committed', {
    add: String(data.committed.additions), del: String(data.committed.deletions),
  })}`

  return (
    <span
      className={`${css.badge} ${hasChanges ? css.dirty : css.clean}`}
      role="status"
      aria-label={t('aria.badge')}
    >
      <button
        type="button"
        className={css.zone}
        title={`${branchLabel} · ${hoverBreakdown}`}
        aria-label={t('aria.openDrawer')}
        onClick={() => { open('worktree') }}
      >
        <IconBranchOutlineMedium />
        <span className={css.zoneText}>{branchLabel}</span>
        <span className={`${css.counts} ${hasChanges ? css.countsDirty : ''}`}>+{totalAdd} −{totalDel}</span>
      </button>
    </span>
  )
}
