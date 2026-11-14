import type { RegistryState } from '../registry.ts'
import type { Connections } from './connections.ts'

/** Talks through the native authenticated carrier, never an invented owner Peer. */
export async function loadRegistry(connections: Connections, signal: AbortSignal): Promise<void> {
  let state: RegistryState
  const call = async (method: string, payload: unknown): Promise<RegistryState> => {
    const response = await fetch('/api/collaboration.registry', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ method, payload }), signal })
    if (!response.ok) throw Error(response.status === 401 || response.status === 403 ? '需要以入口宿主管理员身份登录。' : '入口配置暂不可用。')
    const result = await response.json()
    if (!result.ok) throw Error(result.error.message)
    return result.value
  }
  const publish = () => {
    if (signal.aborted) return
    connections.setManaged({
      entryId: state.entry.id,
      destinations: [{ ...state.entry, address: location.origin + '/' }, ...state.machines],
      add: (name, address) => update({ action: 'add', name, address }),
      rename: (id, name) => update({ action: 'rename', id, name }),
      remove: id => update({ action: 'remove', id }),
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
