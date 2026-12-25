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
  const context = await live.context?.(signal)
  signal.throwIfAborted()
  const clean = (text: string) => text.replace(/\s+/gu, ' ').trim().slice(0, 160)
  return JSON.stringify({
    modeId: provider.id, object: live.objectId, focus: live.focus?.(),
    mode: clean(provider.title()), project: clean(live.title),
    ...(live.subtitle && { detail: clean(live.subtitle) }),
    ...(context && { outline: context.slice(0, 20).map(line => clean(line).slice(0, 64)) }),
  })
}
