import type { Context } from '@deepseek-ai/cordis'
import type { RoomMachineSource } from './types.ts'

interface TaskAddress {
  id: string
  sessionId: string
  sessionTitle: string
  workspaceId: string
  sender: string
  text: string
  sentAt: number
}
export interface RoomHelpTask extends TaskAddress {
  operation: 'help'
  helpId: string
  op: 'request' | 'message'
  recipient?: string
}
export interface MemberTask extends TaskAddress {
  roomOnly: true
  memberId: string
  cwd?: string
  model?: string
  effort?: string
  role?: string
  preset?: string
  provider: string
  instructions?: string
  recipient: string
  operation: 'invite'
}
interface PeerService {
  choices?(): Promise<{ id: string; name: string }[]>
  discover?(id: string): Promise<void>
  sources(): RoomMachineSource[]
  sendHelp(host: string, task: RoomHelpTask): Promise<void>
  request(host: string, task: MemberTask): Promise<{ sessionId: string; reply: string }>
}
export function machineService(ctx: Context): PeerService | undefined {
  const service = ctx.get('collaborationMachineTasks') as Partial<PeerService> | undefined
  if (!service?.sources || !service.request) return undefined
  const peer = service as PeerService
  return {
    ...(peer.choices ? { choices: () => peer.choices!() } : {}),
    ...(peer.discover ? { discover: (id: string) => peer.discover!(id) } : {}),
    sources: () => peer.sources().filter(source => typeof source.canInvite === 'boolean'),
    sendHelp: (host, task) => peer.sendHelp(host, task),
    request: (host, task) => peer.request(host, task),
  }
}
