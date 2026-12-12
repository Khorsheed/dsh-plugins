import { randomUUID } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { dirname, join, posix, relative, resolve, win32 } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import type { VerifyOptions, VerifyResult } from './types.ts'

interface ExecResult {
  readonly exitCode: number | null
  readonly stdout: string
  readonly stderr: string
  readonly stdoutTruncated?: boolean
  readonly stderrTruncated?: boolean
}

interface ExecHost {
  readonly fs: { mkdir(path: string, options: { recursive: boolean }): Promise<unknown> }
  readonly platform: NodeJS.Platform
  readonly cwd: string
  readonly ripgrep?: string
  exec(argv: readonly string[], options?: { cwd?: string; input?: string }): Promise<ExecResult>
}

interface ExecOptions {
  readonly signal?: AbortSignal
  readonly awaitStop?: boolean
  readonly sandbox?: { readonly mode: 'read-only' | 'workspace-write' | 'danger-full-access'; readonly workspaceRoot: string }
}

/** Narrow local declaration of the official registry methods Lab actually uses. */
export interface LabExecHostRegistry {
  handle(value: string): string
  capabilities(handle: string, options: { signal?: AbortSignal }): Promise<{ platform: NodeJS.Platform; cwd: string }>
  define<A, R>(fn: (args: A, host: ExecHost) => Promise<R>, options: { result: z.ZodType<R> }): (
    handle: string, args: A, options?: ExecOptions,
  ) => Promise<R>
  copy(handle: string, request: { direction: 'upload' | 'download'; localPath: string; remotePath: string }, options: { signal?: AbortSignal }): Promise<{ remotePath: string }>
}

function remotePath(platform: NodeJS.Platform, ...parts: string[]): string {
  return (platform === 'win32' ? win32 : posix).join(...parts)
}

function localFiles(root: string): { absolute: string; relative: string }[] {
  const files: { absolute: string; relative: string }[] = []
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name)
      if (entry.isSymbolicLink()) throw new Error(`lab: exec-host source symlinks require an explicit target: ${path}`)
      if (entry.isDirectory()) walk(path)
      else if (entry.isFile()) files.push({ absolute: path, relative: relative(root, path) })
    }
  }
  walk(root)
  return files
}

/** Copy one artifact through the official transfer lifecycle; no function runs on the remote host. */
export async function copyLabFile(
  ctx: Context,
  selection: { handle: string; direction: 'upload' | 'download'; localPath: string; remotePath: string },
  signal?: AbortSignal,
): Promise<string> {
  const registry = ctx.get('execHosts' as never) as LabExecHostRegistry | undefined
  if (registry === undefined) throw new Error('lab: exec-host file copy requires the official exec-host registry')
  const result = await registry.copy(registry.handle(selection.handle), {
    direction: selection.direction, localPath: selection.localPath, remotePath: selection.remotePath,
  }, { signal: signal ?? new AbortController().signal })
  return result.remotePath
}

/** Run one verification command through an explicitly selected official execution host. */
export async function verifyExecHost(
  registry: LabExecHostRegistry,
  options: VerifyOptions,
  warn: (message: string) => void,
): Promise<VerifyResult> {
  const selection = options.host
  if (selection === undefined) throw new Error('lab: exec-host verification requires an explicit host')
  const controller = new AbortController()
  let timedOut = false
  const timer = options.timeoutMs === undefined ? undefined : setTimeout(() => { timedOut = true; controller.abort() }, options.timeoutMs)
  try {
    const handle = registry.handle(selection.handle)
    const capabilities = await registry.capabilities(handle, { signal: controller.signal })
    const root = selection.workdir ?? remotePath(capabilities.platform, capabilities.cwd, '.dsh-lab', randomUUID())
    const material = remotePath(capabilities.platform, root, '.material')
    const prepare = registry.define(async ({ path }: { path: string }, host) => {
      await host.fs.mkdir(path, { recursive: true })
      return true
    }, { result: z.boolean() })
    await prepare(handle, { path: material }, { signal: controller.signal })
    if (options.source !== undefined) {
      const source = resolve(options.source)
      for (const file of localFiles(source)) {
        const target = remotePath(capabilities.platform, material, ...file.relative.split(/[\\/]/u))
        await prepare(handle, { path: remotePath(capabilities.platform, dirname(target)) }, { signal: controller.signal })
        await registry.copy(handle, { direction: 'upload', localPath: file.absolute, remotePath: target }, { signal: controller.signal })
      }
    }
    const cwd = options.source === undefined ? root : material
    const execute = registry.define(async ({ command, cwd }: { command: string[]; cwd: string }, host) => {
      const executable = command[0] ?? ''
      if (executable === '') throw new Error('lab: verify command must be non-empty')
      const result = await host.exec(command, { cwd })
      return {
        exitCode: result.exitCode ?? -1, stdout: result.stdout, stderr: result.stderr,
        stdoutTruncated: result.stdoutTruncated === true, stderrTruncated: result.stderrTruncated === true,
        platform: host.platform, cwd: host.cwd, ripgrep: typeof host.ripgrep === 'string',
      }
    }, { result: z.object({
      exitCode: z.number(), stdout: z.string(), stderr: z.string(), stdoutTruncated: z.boolean(), stderrTruncated: z.boolean(),
      platform: z.string(), cwd: z.string(), ripgrep: z.boolean(),
    }) })
    const started = Date.now()
    const sandbox = { mode: selection.sandbox ?? 'workspace-write', workspaceRoot: root } as const
    const cleanup = registry.define(async ({ path }: { path: string }, host) => {
      await host.exec(['rm', '-rf', path])
      return true
    }, { result: z.boolean() })
    try {
      const result = await execute(handle, { command: options.command, cwd }, { signal: controller.signal, awaitStop: true, sandbox })
      return {
        exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr,
        stdoutTruncated: result.stdoutTruncated, stderrTruncated: result.stderrTruncated,
        durationMs: Date.now() - started, timedOut,
        host: { handle: selection.handle, platform: result.platform, cwd: result.cwd, ripgrep: result.ripgrep, sandbox: sandbox.mode },
      }
    } catch (error) {
      if (!timedOut) throw error
      return {
        exitCode: -1, stdout: '', stderr: '', durationMs: Date.now() - started, timedOut: true,
        host: { handle: selection.handle, platform: capabilities.platform, cwd: capabilities.cwd, ripgrep: false, sandbox: sandbox.mode },
      }
    } finally {
      await cleanup(handle, { path: material }, { signal: AbortSignal.timeout(5_000) }).catch((error: unknown) => {
        warn(`lab: exec-host verification material cleanup failed: ${error instanceof Error ? error.message : String(error)}`)
      })
    }
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}
