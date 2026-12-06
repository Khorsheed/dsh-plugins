import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { SubprocessHandle, SubprocessSpawnSpec } from '@deepseek-ai/dsh-subprocess'
import type { SubagentStartRequest } from '@deepseek-ai/dsh-subagent'
import { describe, expect, it, vi } from 'vitest'
import { KimiCliProvider } from '../src/kimi-cli-provider.ts'
import { injectMemberBridge, MEMBER_BRIDGE_SERVER_KEY } from '../src/member-bridge-config.ts'
import { fakeSessionPersistence } from './fake-persistence.ts'
import { createSession } from '../../../build/session-test.ts'


/** A stub child that prints a reply and exits 0 on a later tick. */
function stubChild(pid: number): SubprocessHandle {
  const stdout = new Readable({ read() {} })
  stdout.push('• done\n')
  stdout.push(null)
  const stderr = new Readable({ read() {} })
  stderr.push(null)
  return {
    pid,
    stdin: undefined,
    stdout,
    stderr,
    collected: {
      stdout: { readFrom: () => ({ text: '', nextOffset: 0, lossy: false }) },
      stderr: { readFrom: () => ({ text: '', nextOffset: 0, lossy: false }) },
    },
    done: new Promise<{ exitCode: number; signal: null }>((resolve) => {
      setImmediate(() => { resolve({ exitCode: 0, signal: null }) })
    }),
    terminate: () => undefined,
    waitForExit: async () => true,
  }
}

function mcpServers(homeDir: string): Record<string, unknown> {
  return (JSON.parse(readFileSync(join(homeDir, 'mcp.json'), 'utf8')) as { mcpServers: Record<string, unknown> }).mcpServers
}

describe('member-bridge-config', () => {
  it('writes static coordinates, preserving user servers and pruning only historical hexadecimal member keys', () => {
    const homeDir = mkdtempSync(join(tmpdir(), 'kimi-mcp-'))
    writeFileSync(join(homeDir, 'mcp.json'), JSON.stringify({
      mcpServers: {
        'user-server': { command: 'user-tool' },
        'dsh-member-deadbeef': { command: 'node', args: ['old.js'] },
        'dsh-membership': { command: 'user-membership' },
        'dsh-member-custom': { command: 'user-custom' },
      },
    }))

    injectMemberBridge(homeDir, MEMBER_BRIDGE_SERVER_KEY, { command: 'node', args: ['/bridge.js'] }, {
      DSH_MEMBER_SOCKET: '/h/member-bridge.sock',
    })

    const servers = mcpServers(homeDir)
    expect(servers['user-server']).toEqual({ command: 'user-tool' })
    expect(servers['dsh-member-deadbeef']).toBeUndefined()
    expect(servers['dsh-membership']).toEqual({ command: 'user-membership' })
    expect(servers['dsh-member-custom']).toEqual({ command: 'user-custom' })
    expect(servers[MEMBER_BRIDGE_SERVER_KEY]).toEqual({
      command: 'node',
      args: ['/bridge.js'],
      env: { DSH_MEMBER_SOCKET: '/h/member-bridge.sock' },
      toolTimeoutMs: 30 * 60_000,
    })
  })

  it('removes stale identity from the stable entry instead of deleting it between runs', () => {
    const homeDir = mkdtempSync(join(tmpdir(), 'kimi-mcp-'))
    writeFileSync(join(homeDir, 'mcp.json'), JSON.stringify({
      mcpServers: { [MEMBER_BRIDGE_SERVER_KEY]: { command: 'node', args: ['/bridge.js'], env: { DSH_MEMBER_TOKEN: 'stale' } } },
    }))
    injectMemberBridge(homeDir, MEMBER_BRIDGE_SERVER_KEY, { command: 'node', args: ['/bridge.js'] }, { DSH_MEMBER_SOCKET: '/h/member-bridge.sock' })
    injectMemberBridge(homeDir, MEMBER_BRIDGE_SERVER_KEY, { command: 'node', args: ['/bridge.js'] }, { DSH_MEMBER_SOCKET: '/h/member-bridge.sock' })

    const entry = mcpServers(homeDir)[MEMBER_BRIDGE_SERVER_KEY]
    expect(entry).toMatchObject({ env: { DSH_MEMBER_SOCKET: '/h/member-bridge.sock' } })
    expect(entry).not.toHaveProperty('env.DSH_MEMBER_TOKEN')
  })

  it('uses the model-visible server key without a member-specific suffix', () => {
    expect(MEMBER_BRIDGE_SERVER_KEY).toBe('dsh-member')
  })
})

describe('kimi-cli-provider member bridge injection', () => {
  const PARENT = 'parent-1'

  function memberRegistry(homeDir: string) {
    return {
      homeDir: () => homeDir,
      get: () => ({ displayName: 'Kimi Code' }),
      takeDelegationIntent: () => undefined,
      recordDelegation: () => {},
      getDelegation: () => undefined,
      recordRoundSettled: () => {},
      setKimiMirroredLines: () => {},
      reportRunProgress: () => {},
      kimiMirroredLines: () => undefined,
      registerMemberRun: vi.fn(() => 'token-xyz-1234'),
      unregisterMemberRun: vi.fn(),
      memberBridgeSocketPath: () => join(homeDir, 'member-bridge.sock'),
      memberBridgeCommand: () => ({ command: 'node', args: ['/bridge.js'] }),
    }
  }

  function request(): SubagentStartRequest {
    return {
      label: '委派',
      prompt: [{ type: 'text', text: '建个文件' }],
      parent: { session: { id: SessionId(PARENT), header: { cwd: '/tmp', delegationDepth: 0 } } },
      signal: new AbortController().signal,
    } as unknown as SubagentStartRequest
  }

  it('refuses an older CLI before its incomplete first-prompt tool baseline can run', async () => {
    const homeDir = mkdtempSync(join(tmpdir(), 'kimi-member-'))
    const ctx = new Context()
    const registry = memberRegistry(homeDir)
    const specs: SubprocessSpawnSpec[] = []
    ctx.provide('localAgent', registry as never)
    ctx.provide('room', { isRoom: async () => true } as never)
    ctx.provide('subprocess', { spawn: (spec: SubprocessSpawnSpec) => { specs.push(spec); return stubChild(4242) } } as never)
    ctx.provide('logger', { warn: () => {}, info: () => {} } as never)

    const provider = new KimiCliProvider(ctx, undefined, undefined, undefined, undefined, async () => '2.7.2')
    await expect(provider.start(request())).rejects.toThrow('member tools require Kimi Code CLI 2.8.1 or later')
    expect(specs).toHaveLength(0)
    expect(registry.registerMemberRun).not.toHaveBeenCalled()
  })

  it('does not block a non-room delegation on the older CLI', async () => {
    const homeDir = mkdtempSync(join(tmpdir(), 'kimi-member-'))
    const ctx = new Context()
    const registry = memberRegistry(homeDir)
    const specs: SubprocessSpawnSpec[] = []
    ctx.provide('localAgent', registry as never)
    ctx.provide('room', { isRoom: async () => false } as never)
    ctx.provide('subprocess', { spawn: (spec: SubprocessSpawnSpec) => { specs.push(spec); return stubChild(4242) } } as never)
    ctx.provide('logger', { warn: () => {}, info: () => {} } as never)

    const provider = new KimiCliProvider(ctx, undefined, undefined, undefined, undefined, async () => '2.7.2')
    const run = await provider.start(request())
    await run.result
    expect(specs.map(spec => spec.argv)).toEqual([['kimi', '-p', '建个文件']])
  })

  it('writes static bridge coordinates and carries the run token in the CLI process environment', async () => {
    const homeDir = mkdtempSync(join(tmpdir(), 'kimi-member-'))
    const ctx = new Context()
    const registry = memberRegistry(homeDir)
    const specs: SubprocessSpawnSpec[] = []
    ctx.provide('localAgent', registry as never)
    ctx.provide('subprocess', { spawn: (spec: SubprocessSpawnSpec) => { specs.push(spec); return stubChild(4242) } } as never)
    ctx.provide('logger', { warn: () => {}, info: () => {} } as never)

    const provider = new KimiCliProvider(ctx)
    const run = await provider.start(request())

    expect(registry.registerMemberRun).toHaveBeenCalledWith({
      childSessionId: expect.any(String),
      parentSessionId: PARENT,
      provider: 'kimi-cli',
    })
    expect(specs).toHaveLength(1)
    expect(specs[0]?.env).toMatchObject({
      KIMI_CODE_HOME: homeDir,
      DSH_MEMBER_SOCKET: join(homeDir, 'member-bridge.sock'),
      DSH_MEMBER_TOKEN: 'token-xyz-1234',
    })
    // The stable file carries no identity, so another process cannot overwrite it.
    const key = MEMBER_BRIDGE_SERVER_KEY
    expect(mcpServers(homeDir)[key]).toEqual({
      command: 'node',
      args: ['/bridge.js'],
      env: { DSH_MEMBER_SOCKET: join(homeDir, 'member-bridge.sock') },
      toolTimeoutMs: 30 * 60_000,
    })

    await run.result
    await vi.waitFor(() => {
      expect(registry.unregisterMemberRun).toHaveBeenCalledWith('token-xyz-1234')
    })
    expect(mcpServers(homeDir)[key]).toBeDefined()
  })

  it('injects the bridge for resume rounds too', async () => {
    const homeDir = mkdtempSync(join(tmpdir(), 'kimi-member-'))
    const ctx = new Context()
    const child = createSession(SessionId('child-run-1'))
    ctx.provide('sessions', { get: (id: SessionId) => (id === SessionId('child-run-1') ? child : undefined) } as never)
    ctx.provide('sessionPersistence', fakeSessionPersistence() as never)
    const registry = {
      ...memberRegistry(homeDir),
      takeDelegationIntent: () => ({ kind: 'resume', childSessionId: 'child-run-1', cliSessionId: 'run-1' }),
      acquireResumeLock: () => true,
      releaseResumeLock: () => {},
    }
    ctx.provide('localAgent', registry as never)
    ctx.provide('subprocess', { spawn: () => stubChild(4343) } as never)
    ctx.provide('logger', { warn: () => {}, info: () => {} } as never)

    const provider = new KimiCliProvider(ctx)
    const run = await provider.start(request())

    // The resume round registers under the EXISTING child session id.
    expect(registry.registerMemberRun).toHaveBeenCalledWith({
      childSessionId: 'child-run-1',
      parentSessionId: PARENT,
      provider: 'kimi-cli',
    })
    expect(mcpServers(homeDir)[MEMBER_BRIDGE_SERVER_KEY]).toBeDefined()

    await run.result
    await vi.waitFor(() => {
      expect(registry.unregisterMemberRun).toHaveBeenCalledWith('token-xyz-1234')
    })
  })

  it('isolates concurrent exec processes without rewriting their identity in the shared config', async () => {
    const homeDir = mkdtempSync(join(tmpdir(), 'kimi-member-'))
    const ctx = new Context()
    const registry = {
      ...memberRegistry(homeDir),
      registerMemberRun: vi.fn().mockImplementationOnce(() => 'token-first').mockImplementationOnce(() => 'token-second'),
    }
    const specs: SubprocessSpawnSpec[] = []
    ctx.provide('localAgent', registry as never)
    ctx.provide('subprocess', { spawn: (spec: SubprocessSpawnSpec) => { specs.push(spec); return stubChild(4343) } } as never)
    ctx.provide('logger', { warn: () => {}, info: () => {} } as never)

    const provider = new KimiCliProvider(ctx)
    await Promise.all([provider.start(request()), provider.start(request())])

    expect(specs).toHaveLength(2)
    expect(specs.map(spec => spec.env?.['DSH_MEMBER_TOKEN'])).toEqual(['token-first', 'token-second'])
    expect(mcpServers(homeDir)[MEMBER_BRIDGE_SERVER_KEY]).toMatchObject({
      env: { DSH_MEMBER_SOCKET: join(homeDir, 'member-bridge.sock') },
    })
    expect(mcpServers(homeDir)[MEMBER_BRIDGE_SERVER_KEY]).not.toHaveProperty('env.DSH_MEMBER_TOKEN')
  })

  it('degrades to a plain run when the core predates the member channel', async () => {
    const homeDir = mkdtempSync(join(tmpdir(), 'kimi-member-'))
    const ctx = new Context()
    ctx.provide('localAgent', {
      homeDir: () => homeDir,
      takeDelegationIntent: () => undefined,
      recordDelegation: () => {},
      getDelegation: () => undefined,
      recordRoundSettled: () => {},
      setKimiMirroredLines: () => {},
      reportRunProgress: () => {},
      kimiMirroredLines: () => undefined,
    } as never)
    ctx.provide('subprocess', { spawn: () => stubChild(4242) } as never)
    ctx.provide('logger', { warn: () => {}, info: () => {} } as never)

    const provider = new KimiCliProvider(ctx)
    const run = await provider.start(request())

    expect((await run.result).stopReason).toBe('completed')
    // No member API on the core: no mcp.json is written at all.
    expect(existsSync(join(homeDir, 'mcp.json'))).toBe(false)
  })
})
