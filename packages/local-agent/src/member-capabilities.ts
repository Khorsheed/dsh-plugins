import type { Context } from '@deepseek-ai/cordis'
import type { LocalAgentHarness } from './index.ts'
import type { LocalAgentSteerCapability } from './types.ts'

export interface LocalAgentMemberCapabilities {
  readonly prepare: boolean
  readonly coordinate: boolean
  readonly continuation: boolean
  readonly queue: boolean
  readonly steer: LocalAgentSteerCapability
  readonly interrupt: boolean
  readonly reloadProcess: boolean
  readonly startProcess: boolean
  readonly backgroundTasks: boolean
  readonly modelSelection: boolean
  readonly modeTools: boolean
}

export interface LocalAgentCapabilityHost {
  harnessForProvider(provider: string): LocalAgentHarness | undefined
  memberBinding(childSessionId: string): { readonly provider: string } | undefined
  canCoordinateRoom(childSessionId: string): boolean
  canStartMemberProcess?(childSessionId: string): boolean
  steerCapability(childSessionId: string, executionId: string): LocalAgentSteerCapability
}

export function memberCapabilities(
  ctx: Context,
  host: LocalAgentCapabilityHost,
  childSessionId: string,
  executionId?: string,
  providerHint?: string,
): LocalAgentMemberCapabilities {
  const binding = host.memberBinding(childSessionId)
  const provider = binding?.provider ?? providerHint
  const harness = provider === undefined ? undefined : host.harnessForProvider(provider)
  const delegated = provider !== undefined
    && harness?.delegationProvider === provider
    && ctx.get('subagents')?.getProvider(provider) !== undefined
  const presets = ctx.get('agentPresets') as { mount?: unknown } | undefined
  const tools = ctx.get('tools') !== undefined
  return {
    prepare: delegated && harness?.prepareMember !== undefined,
    coordinate: delegated && host.canCoordinateRoom(childSessionId),
    continuation: delegated,
    queue: delegated,
    steer: executionId === undefined ? 'unsupported' : host.steerCapability(childSessionId, executionId),
    interrupt: delegated,
    reloadProcess: delegated && harness?.reloadMember !== undefined,
    startProcess: delegated && harness?.startMember !== undefined
      && (host.canStartMemberProcess?.(childSessionId) ?? harness.canStartMember?.(childSessionId) === true),
    backgroundTasks: delegated && harness?.backgroundTasks !== undefined,
    modelSelection: delegated && harness?.modelBroker !== undefined,
    modeTools: delegated && tools && typeof presets?.mount === 'function',
  }
}
