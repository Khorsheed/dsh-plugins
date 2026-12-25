import type { LibraryRoute } from './store.ts'

/** Mounted desk route only. The durable last-paper shortcut may name a different page. */
const routes = new Map<string, LibraryRoute>()
const listeners = new Map<string, Set<() => void>>()

export function showReading(id: string, route: LibraryRoute) {
  routes.set(id, route)
  listeners.get(id)?.forEach(refresh => refresh())
  return () => {
    if (routes.get(id) === route) routes.delete(id)
  }
}

export function watchReading(id: string, refresh: () => void) {
  const set = listeners.get(id) ?? new Set()
  listeners.set(id, set)
  set.add(refresh)
  return () => { set.delete(refresh); if (!set.size) listeners.delete(id) }
}

export function reading(id: string, project: string, book: string) {
  const route = routes.get(id)
  if (!route || !('projectId' in route) || route.projectId !== project ||
    !('resourceId' in route) || route.resourceId !== book) return
  return { view: route.view, ...('nodeId' in route && { station: route.nodeId }),
    ...('quizId' in route && { quiz: route.quizId }) }
}
