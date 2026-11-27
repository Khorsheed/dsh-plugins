import type { Context } from '@deepseek-ai/cordis'
import type { RoomMachineSource } from './types.ts'

export interface PeerTask {
  id: string
  memberId: string
  sessionId: string
  sessionTitle: string
  workspaceId: string
  cwd?: string
  model?: string
  effort?: string
  role?: string
  preset?: string
  provider: string
  instructions?: string
  sender: string
  recipient: string
  operation: 'invite' | 'message'
  text: string
  sentAt: number
}
interface PeerService {
  sources(): RoomMachineSource[]
  request(host: string, task: PeerTask): Promise<{ sessionId: string; reply: string }>
}
export function machineService(ctx: Context): PeerService | undefined {
  const service = ctx.get('collaborationMachineTasks') as Partial<PeerService> | undefined
  if (!service?.sources || !service.request) return undefined
  const peer = service as PeerService
  return {
    sources: () => peer.sources().filter(source => typeof source.canInvite === 'boolean'),
    request: (host, task) => peer.request(host, task),
  }
}
