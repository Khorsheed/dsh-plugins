export interface TaskPeer {
  id: string
  name: string
  workspaceId?: string
  term: number
  remoteTerm?: number
  outgoing: import('../task-grants.ts').GrantStatus | 'releasing'
  decision?: 'denied' | 'pending'
  remoteWorkspace?: string
  supported: boolean
  online: boolean | null
  hidden: boolean
  backgroundTasks?: boolean
}
export async function machineTasks<T>(body: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api/collaboration.task-peers', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  })
  if (!response.ok) throw Error((await response.json().catch(() => null))?.error ?? '开发机连接暂不可用。')
  return response.json()
}
