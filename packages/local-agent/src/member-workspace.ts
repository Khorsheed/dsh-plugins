import type { Session } from '@deepseek-ai/dsh-session'

/** Optional public workspace service; child cwd remains immutable and is never reassigned. */
interface Workspaces {
  resolveByPath(path: string): Promise<{ readonly sessionIds: readonly string[]; attachSession(id: Session['id']): Promise<void> } | undefined>
}

/** Register a persisted member in an existing workspace for its exact canonical cwd. */
export async function attachMemberWorkspace(session: Session, service: unknown): Promise<void> {
  if (!session.header.parentSession || !session.header.cwd) return
  const registry = service as Partial<Workspaces> | undefined
  if (typeof registry?.resolveByPath !== 'function') return
  const workspace = await registry.resolveByPath(session.header.cwd)
  if (!workspace || workspace.sessionIds.includes(session.id)) return
  // The host revalidates stored cwd on attach. Never create a workspace or
  // attach a member to its parent's directory when its own cwd differs.
  await workspace.attachSession(session.id)
}
