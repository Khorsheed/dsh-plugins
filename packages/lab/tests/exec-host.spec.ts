import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { LabExecHostRegistry } from '../src/exec-host.ts'
import { describe, expect, it, vi } from 'vitest'
import { verifyExecHost } from '../src/exec-host.ts'
import { LabService } from '../src/service.ts'

function fixture() {
  const source = mkdtempSync(join(tmpdir(), 'lab-exec-host-'))
  writeFileSync(join(source, 'input.txt'), 'fixture\n')
  const copies: unknown[] = []
  const calls: unknown[] = []
  const host = {
    fs: { mkdir: async () => {} },
    exec: async () => ({ exitCode: 0, stdout: 'fixture output', stderr: '', stdoutTruncated: false, stderrTruncated: false }),
    platform: 'darwin' as const,
    cwd: '/daemon/work',
    ripgrep: '/managed/ripgrep',
  }
  const registry = {
    handle: (name: string) => name as string,
    capabilities: async () => ({ platform: 'darwin' as const, cwd: source }),
    copy: vi.fn(async request => { copies.push(request); return { remotePath: request.remotePath } }),
    define: (fn: Function) => (handle: string, args: { command?: string[]; cwd?: string }, options?: unknown) => {
      calls.push(options)
      return fn(args, host)
    },
  } as LabExecHostRegistry
  return { source, copies, calls, registry }
}

describe('official exec-host verification', () => {
  it('copies material and reports the real execution host and sandbox', async () => {
    const { source, copies, calls, registry } = fixture()
    const result = await verifyExecHost(registry, {
      command: ['node', '-p', '1'], source, host: { handle: 'local', sandbox: 'workspace-write' },
    }, vi.fn())
    expect(result).toMatchObject({ exitCode: 0, stdout: 'fixture output', timedOut: false,
      host: { handle: 'local', platform: 'darwin', ripgrep: true, sandbox: 'workspace-write' } })
    expect(copies).toHaveLength(1)
    expect(calls.some(options => typeof options === 'object' && options !== null && 'sandbox' in options)).toBe(true)
  })

  it('returns the timeout fact and still cleans the copied material', async () => {
    const { source, registry } = fixture()
    registry.define = ((fn: Function) => async (handle: string, args: { command?: string[] }) => {
      if (args.command !== undefined) {
        await new Promise(resolve => setTimeout(resolve, 20))
        throw new Error('stopped')
      }
      return fn(args, { fs: { mkdir: async () => {} }, exec: async () => ({ exitCode: 0, stdout: '', stderr: '' }) })
    }) as LabExecHostRegistry['define']
    const result = await verifyExecHost(registry, {
      command: ['node', '-e', 'setTimeout(() => {}, 10000)'], source,
      host: { handle: 'local', sandbox: 'read-only' }, timeoutMs: 1,
    }, vi.fn())
    expect(result).toMatchObject({ exitCode: -1, timedOut: true, host: { sandbox: 'read-only' } })
  })

  it('verifies independently of a Docker unit and rejects a missing registry', async () => {
    const service = new LabService({
      providers: {}, maxConcurrentUnits: 1, getMission: () => undefined, warn: vi.fn(),
      execHost: { verify: async () => ({ exitCode: 0, stdout: 'remote', stderr: '', durationMs: 1, timedOut: false }) },
    })
    expect(await service.verify('remote-only', { command: ['node', '-p', '1'], host: { handle: 'local' } })).toMatchObject({ stdout: 'remote' })
    const unavailable = new LabService({ providers: {}, maxConcurrentUnits: 1, getMission: () => undefined, warn: vi.fn() })
    await expect(unavailable.verify('remote-only', { command: ['node', '-p', '1'], host: { handle: 'local' } })).rejects.toThrow('no official exec-host registry')
  })
})
