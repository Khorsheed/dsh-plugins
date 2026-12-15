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

const mainKey = 'dsh.workbench.mainChat'
const recentKey = 'dsh.workbench.lastProject'

export function readShortcut(key: 'main' | 'recent'): string {
  try { return localStorage.getItem(key === 'main' ? mainKey : recentKey) ?? '' } catch { return '' }
}

export function setMainChat(id: string) {
  try {
    if (id) localStorage.setItem(mainKey, id)
    else localStorage.removeItem(mainKey)
    return true
  } catch { return false }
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
