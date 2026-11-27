import { oncePath } from '../member-link.ts'
import type { RegistryState } from '../registry.ts'
import { MACHINE_SETTINGS_HASH, type Connections } from './connections.ts'

/** Talks through the native authenticated carrier, never an invented owner Peer. */
export async function loadRegistry(connections: Connections, signal: AbortSignal): Promise<void> {
  let state: RegistryState & { participantInvitations?: boolean; taskWorkspaces?: { id: string; name: string }[] }
  const call = async (method: string, payload: unknown): Promise<RegistryState> => {
    const response = await fetch('/api/collaboration.registry', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ method, payload }), signal })
    if (!response.ok) throw Error(response.status === 401 || response.status === 403 ? '需要以入口宿主管理员身份登录。' : '入口配置暂不可用。')
    const result = await response.json()
    if (!result.ok) throw Error(result.error.message)
    return result.value
  }
  const access = async (id: string, method: string, checkSignal?: AbortSignal, loginUrl?: string) => {
    const response = await fetch('/api/collaboration.access', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ method, id, loginUrl }), signal: checkSignal ? AbortSignal.any([signal, checkSignal]) : signal })
    if (!response.ok) throw Error(response.status === 401 || response.status === 403 ? '请重新登录入口宿主。' : '连接服务暂不可用。')
    const result = await response.json()
    if (!result.ok) throw Error(result.error.message)
    return result.value
  }
  const publish = () => {
    if (signal.aborted) return
    connections.setManaged({
      entryId: state.entry.id,
      currentId: state.entry.id,
      open: (id, settings) => location.assign((id === state.entry.id ? '/' : '/api/collaboration.open?id=' + encodeURIComponent(id)) + (settings ? MACHINE_SETTINGS_HASH : '')),
      ...(state.taskWorkspaces ? { taskWorkspaces: state.taskWorkspaces, setTaskWorkspace: (id: string, workspaceId: string | null) => update({ action: 'task-workspace', id, workspaceId }) } : {}),
      admission: (id, signal) => access(id, 'admission', signal),
      destinations: [{ ...state.entry, address: location.origin + '/' }, ...state.machines],
      add: (name, address) => update({ action: 'add', name, address }),
      ...(state.participantInvitations ? { join: async (name: string, address: string) => {
        const response = await fetch('/api/collaboration.participant', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ method: 'join', name, address, revision: state.revision }), signal })
        const result = await response.json()
        if (!result.ok) { state = await call('state', {}); publish(); throw Error(result.error.message) }
        state = await call('state', {}); publish()
        const url = new URL(address)
        if (oncePath.test(url.pathname)) url.pathname = url.pathname.replace('/once/', '/membership/')
        const joined = state.machines.find(m => m.address === url.href)
        if (joined?.kind === 'member') await connections.check(joined.id)
      } } : {}),
      rename: (id, name) => update({ action: 'rename', id, name }),
      remove: id => update({ action: 'remove', id }),
      access: (id, method, loginUrl, checkSignal) => access(id, method, checkSignal, loginUrl),
    })
  }
  const update = async (patch: object) => {
    try { state = await call('update', { ...patch, revision: state.revision }); publish() }
    catch (error) {
      // Refresh on conflict without replaying a user's write against new state.
      try { state = await call('state', {}); publish() } catch {}
      throw error
    }
  }
  state = await call('state', {}); publish()
}

/** A remote view can navigate through the entry but cannot administer it. */
export async function loadView(connections: Connections, signal: AbortSignal): Promise<void> {
  const response = await fetch('__entry/state', { signal })
  if (!response.ok) throw Error('开发机连接已失效，请返回入口重新打开。')
  const state = await response.json()
  const manage = async () => { location.assign(state.entryOrigin + '/collaboration/return/' + state.entryId) }
  connections.setManaged({
    entryId: state.entryId, currentId: state.currentId, destinations: state.destinations,
    open: id => location.assign(state.entryOrigin + '/collaboration/return/' + encodeURIComponent(id)),
    add: manage, rename: manage, remove: manage,
  })
}
