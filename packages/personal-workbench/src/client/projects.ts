import type { Project, Workbench } from './registry.ts'

/** Never group by title. Providers without an object identity keep their original rows. */
export function groupProjects(items: readonly Project[]) {
  const groups = new Map<string, Project[]>()
  for (const item of items) {
    const key = item.objectId ? 'object:' + item.objectId : 'item:' + item.id
    const group = groups.get(key)
    if (!group) groups.set(key, [item])
    else if (!group.some(p => p.sessionId === item.sessionId)) group.push(item)
  }
  return Array.from(groups, ([key, rows]) => ({ key, rows }))
}

const preference = (owner: Workbench, id: string) =>
  'dsh.workbench.session.' + JSON.stringify([owner.owner, owner.id, id])

const recentKey = 'dsh.workbench.lastProject'

export function readShortcut(): string {
  try { return localStorage.getItem(recentKey) ?? '' } catch { return '' }
}

/** A shortcut is a lookup key, never a cached title, command or grant. */
export function projectKey(owner: Workbench, item: Project) {
  return JSON.stringify([owner.owner, owner.id, item.objectId ?? null, item.id, item.sessionId])
}

export function rememberProject(owner: Workbench, item: Project) {
  rememberSession(owner, item)
  try { localStorage.setItem(recentKey, projectKey(owner, item)) } catch { /* Optional shortcut. */ }
}

export function rememberSession(owner: Workbench, item: Project) {
  if (!item.objectId) return
  try { localStorage.setItem(preference(owner, item.objectId), item.sessionId) } catch { /* Optional preference. */ }
}

export function preferred(owner: Workbench, rows: readonly Project[]): Project {
  const first = rows[0]!
  if (first.objectId) {
    try {
      const id = localStorage.getItem(preference(owner, first.objectId))
      return rows.find(row => row.sessionId === id) ?? first
    } catch { /* Storage unavailable. */ }
  }
  return first
}
