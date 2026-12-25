import type { Link } from './tasks.ts'
import type { Project, Workbench } from './registry.ts'

export function linkFor(provider: Workbench, project: Project, title: string): Link {
  const label = [provider.title(), project.title, project.subtitle].filter(Boolean).join(' · ')
  return { provider, project, title, label }
}

/** Resolve only the chosen project's public description, never another transcript. */
export async function projectQuote(link: Link, signal: AbortSignal) {
  const { provider, project } = link
  const rows = await provider.list([project.sessionId], signal)
  signal.throwIfAborted()
  const live = rows.find(row => row.sessionId === project.sessionId && row.id === project.id &&
    row.objectId === project.objectId && row.title === project.title && row.subtitle === project.subtitle && row.actions.length)
  if (!live) throw Error('unavailable')
  const focus = live.focus?.()
  return deskQuote([provider.title(), live.title, live.subtitle,
    focus?.station && '站点 ' + focus.station, focus?.quiz && '试卷 ' + focus.quiz,
    !focus?.quiz && !focus?.station && focus?.view])
}

/** One human-readable, removable quote. A project title cannot close the quote. */
export function deskQuote(parts: (string | undefined | false)[]) {
  const labels = parts.filter((s): s is string => !!s).map(s =>
    s.replace(/[【】]/gu, ' ').replace(/\s+/gu, ' ').trim().slice(0, 180))
  return '【工作台 · ' + labels.join(' · ') + '】'
}
