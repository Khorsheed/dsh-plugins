import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { memberCapabilities, type LocalAgentCapabilityHost } from '../src/member-capabilities.ts'
import type { LocalAgentHarness } from '../src/index.ts'

const PROVIDER = 'fake-cli'

function harness(overrides: Partial<LocalAgentHarness> = {}): LocalAgentHarness {
  return {
    name: 'fake', displayName: 'Fake', homeEnvVar: 'FAKE_HOME', delegationProvider: PROVIDER,
    records: { listSessions: async () => [] },
    ...overrides,
  }
}

function mount(harnessValue: LocalAgentHarness | undefined, overrides: Partial<LocalAgentCapabilityHost> = {}) {
  const ctx = new Context()
  ctx.provide('subagents', { getProvider: (name: string) => name === PROVIDER ? { name } : undefined })
  ctx.provide('agentPresets', { mount: async () => ({ id: 'fake' }) })
  ctx.provide('tools', {})
  const host: LocalAgentCapabilityHost = {
    harnessForProvider: () => harnessValue,
    memberBinding: () => ({ provider: PROVIDER }),
    canCoordinateRoom: () => true,
    steerCapability: () => 'available',
    ...overrides,
  }
  return { ctx, host }
}

describe('memberCapabilities', () => {
  it('resolves static provider declarations and execution-scoped answers in one place', () => {
    const { ctx, host } = mount(harness({
      prepareMember: async () => {},
      reloadMember: () => ({ done: Promise.resolve<'respawned'>('respawned') }),
      startMember: async () => 'respawned',
      canStartMember: () => true,
      backgroundTasks: async () => ({ supported: true, tasks: [], processAlive: true }),
      modelBroker: { modelInfo: () => ({ choices: [], switchable: true }) },
    }))
    expect(memberCapabilities(ctx, host, 'member-a', 'execution-a')).toEqual({
      prepare: true,
      coordinate: true,
      continuation: true,
      queue: true,
      steer: 'available',
      interrupt: true,
      reloadProcess: true,
      startProcess: true,
      backgroundTasks: true,
      modelSelection: true,
      modeTools: true,
    })
  })

  it('does not inherit capabilities from an unknown member or an unregistered provider', () => {
    const { ctx, host } = mount(undefined)
    expect(memberCapabilities(ctx, host, 'unknown')).toEqual({
      prepare: false,
      coordinate: false,
      continuation: false,
      queue: false,
      steer: 'unsupported',
      interrupt: false,
      reloadProcess: false,
      startProcess: false,
      backgroundTasks: false,
      modelSelection: false,
      modeTools: false,
    })
  })

  it('keeps dynamic readiness separate from provider support', () => {
    const { ctx, host } = mount(harness({
      prepareMember: async () => {},
      startMember: async () => 'respawned',
      canStartMember: () => false,
    }), {
      canCoordinateRoom: () => false,
      steerCapability: () => 'not-running',
    })
    const result = memberCapabilities(ctx, host, 'member-a', 'execution-a')
    expect(result.prepare).toBe(true)
    expect(result.coordinate).toBe(false)
    expect(result.startProcess).toBe(false)
    expect(result.steer).toBe('not-running')
  })

  it('uses the roster provider before first binding and the core start gate', () => {
    const { ctx, host } = mount(harness({
      prepareMember: async () => {},
      startMember: async () => 'respawned',
      canStartMember: () => true,
    }), {
      memberBinding: () => undefined,
      canCoordinateRoom: () => false,
      canStartMemberProcess: () => false,
    })
    expect(memberCapabilities(ctx, host, 'fresh-member', undefined, PROVIDER)).toMatchObject({
      prepare: true,
      coordinate: false,
      startProcess: false,
    })
  })

  it('reports unsupported optional surfaces instead of inventing them', () => {
    const { ctx, host } = mount(harness({ delegationProvider: 'other' }))
    const result = memberCapabilities(ctx, host, 'member-a')
    expect(result.continuation).toBe(false)
    expect(result.prepare).toBe(false)
    expect(result.backgroundTasks).toBe(false)
    expect(result.modelSelection).toBe(false)
    expect(result.modeTools).toBe(false)
  })
})
