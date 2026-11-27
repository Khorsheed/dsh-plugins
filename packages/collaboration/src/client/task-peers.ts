export interface TaskPeer {
  id: string
  name: string
  workspaceId?: string
}
export async function machineTasks<T>(body: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api/collaboration.task-peers', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  })
  if (!response.ok) throw Error('开发机连接暂不可用。')
  return response.json()
}
