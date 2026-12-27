import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { SessionId } from '@deepseek-ai/dsh-session'

/** Real isolated entities, never the user's existing workspace registry. */
export async function seedCatalog(ctx: any, config: any, primary: string) {
  const workspaces = []
  const readable = new Set<string>([primary])
  for (const [index, name] of ['CapCut', 'Writing', 'PRIVATE_WORKSPACE'].entries()) {
    const path = index === 0 ? config.projectRoot : join(config.projectRoot, name)
    await mkdir(path, { recursive: true })
    const workspace = await ctx.workspaceRegistry.create(path, name)
    workspaces.push(workspace)
    if (index === 0) await workspace.attachSession(primary)
    for (let n = 0; n < 2; n++) {
      const digit = String(3 + index * 2 + n)
      const id = SessionId(`${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`)
      await ctx.agents.create({ sessionId: id, meta: { cwd: path } })
      const promoted = await ctx.room.ensureRoom(id, { routing: { mode: 'discussion' } })
      await ctx.get('sessionTitle').rename(promoted.session, index === 0 ? ['世界-山海经', '世界-埃及神话'][n] : index === 1 ? ['开发备忘', '协作设计'][n] : 'PRIVATE_UNGRANTED')
      await ctx.room.postDiscussionMessage({ sessionId: id, requestId: 'catalog-seed', text: `${config.id.toUpperCase()} ${name} ${n} 内容检索样例`, author: { source: 'multi-host-probe', id: 'Alice', displayName: 'Alice' } })
      await workspace.attachSession(id)
      await ctx.sessions.flush(promoted.session)
      if (index < 2) readable.add(id)
    }
  }
  const emptyPath = join(config.projectRoot, 'new-project')
  await mkdir(emptyPath, { recursive: true })
  workspaces.splice(2, 0, await ctx.workspaceRegistry.create(emptyPath, '新项目'))
  const freeId = SessionId('99999999-9999-4999-8999-999999999999')
  const freePath = join(config.projectRoot, 'unregistered')
  await mkdir(freePath, { recursive: true })
  await ctx.agents.create({ sessionId: freeId, meta: { cwd: freePath } })
  const free = await ctx.room.ensureRoom(freeId, { routing: { mode: 'discussion' } })
  await ctx.get('sessionTitle').rename(free.session, '未分组备忘')
  await ctx.room.postDiscussionMessage({ sessionId: freeId, requestId: 'ungrouped-seed', text: '未分组会话', author: { source: 'multi-host-probe', id: 'Alice', displayName: 'Alice' } })
  await ctx.sessions.flush(free.session)
  readable.add(freeId)
  return {
    bindings(principal: any, sessionActions: string[]) {
      const visible = workspaces.slice(0, 3)
      const writable = (id: string) => visible.some(w => w.id === id) && !(principal.actor === 'Bob' && id === workspaces[1].id)
      const canCreate = ({ args }: any) => !args || writable(args.request?.workspaceId) && !args.request?.cwd
        ? { kind: 'allow' } : { kind: 'deny', reason: 'fixture-workspace-read-only' }
      // Newly created Sessions inherit membership of their fixture Workspace.
      const ids = new Set([...readable, ...visible.flatMap(w => w.sessionIds)])
      ids.delete('22222222-2222-4222-8222-222222222222')
      return [
        { role: { name: 'catalog-read', resource: 'global', actions: ['session/searchStream', 'agentPresets/list', 'permissionPresets/catalog', 'settings/describe', 'pluginManager/listBundles', 'pluginManager/listPlugins', 'pluginInventory/list'] }, resource: { kind: 'global' } },
        { role: { name: 'catalog-create', resource: 'global', actions: ['session/create'] }, resource: { kind: 'global' }, condition: canCreate },
        ...visible.map(w => ({ role: { name: 'catalog-workspace', resource: 'workspace', actions: ['workspace/follow', ...(writable(w.id) ? ['session/create', 'workspace/rename', 'workspace/insertBefore', 'workspace/insertSessionBefore'] : [])] }, resource: { kind: 'workspace', id: w.id } })),
        ...[...ids].map(id => ({ role: { name: 'catalog-session', resource: 'session', actions: [...sessionActions, 'session/searchStream', 'session/create', 'session/rename', 'workspace/pinSession', 'workspace/unpinSession', 'workspace/archiveSession', 'workspace/unarchiveSession'] }, resource: { kind: 'session', id }, condition: (request: any) => request.action === 'session/create' ? canCreate(request) : { kind: 'allow' } })),
      ]
    },
  }
}
