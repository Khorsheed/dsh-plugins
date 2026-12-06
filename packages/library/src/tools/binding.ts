import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { actingSessionIdOf, landed, unwrap, type Exec, type ToolKit } from './kit.ts'

/** Explicit project switches follow the acting session's room desk. */
export async function switchProject(kit: ToolKit, exec: Exec | undefined, projectId?: string, resourceId?: string): Promise<JsonValue> {
  const session = actingSessionIdOf(exec)
  if (!session) throw new Error('Switching projects needs a session')
  if (!projectId) {
    const result = unwrap(await kit.service.setBinding(session, null))
    return landed(exec, result, { view: 'today' }, '图书馆', undefined, undefined, true) as unknown as JsonValue
  }
  const exists = !resourceId || (await kit.service.getResource({ projectId, resourceId })).ok
  const binding = { projectId, ...(exists && resourceId ? { resourceId } : {}) }
  const result = unwrap(await kit.service.setBinding(session, binding))
  kit.announceBinding(exec)
  const note = exists ? {} : { note: `no resource ${JSON.stringify(resourceId)} in this project — bound the project only${kit.textbookList(exec)}` }
  const dest = exists && resourceId ? { view: 'book' as const, projectId, resourceId } : { view: 'project' as const, projectId }
  return landed(exec, { ...result, ...note }, dest, '切换学习项目', undefined, undefined, true) as unknown as JsonValue
}
