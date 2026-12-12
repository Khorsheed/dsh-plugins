import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { DeepSeekHarness, DeepSeekHarnessOptions, HarnessSession, RunResult } from '../src/sdk-preset-types.ts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { sdkPresetInternals, startSdkPresetRun } from '../src/sdk-preset.ts'

function fixture(answer = 'first answer') {
  const ctx = new Context()
  ctx.provide('credentials', { resolve: async () => ({ value: 'fixture-key', source: 'env' }) } as never)
  ctx.provide('settings', { describe: () => [] } as never)
  const result: RunResult = { sessionId: 'target', finalResponse: answer, finishReason: 'completed', events: [], notifications: [] }
  const session = {
    setWorkingDirectory: vi.fn(async () => '/tmp'),
    run: vi.fn(async () => result),
  } as HarnessSession
  const harness = {
    start: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
    session: vi.fn(() => session),
    resumeSession: vi.fn(async () => session),
  } as DeepSeekHarness
  return { ctx, session, harness }
}

function request(signal = new AbortController().signal) {
  return { prompt: [{ type: 'text', text: 'task' }], signal } as never
}

afterEach(() => { vi.restoreAllMocks() })

describe('official SDK-preset driver', () => {
  it('creates and resumes a named Session through the official profile without persisting credentials', async () => {
    const { ctx, session, harness } = fixture()
    let options: DeepSeekHarnessOptions | undefined
    vi.spyOn(sdkPresetInternals, 'createHarness').mockImplementation(async value => { options = value; return harness })
    const homeDir = mkdtempSync(join(tmpdir(), 'sdk-preset-driver-'))
    const run = await startSdkPresetRun(request(), {
      ctx, config: { sdkPreset: 'ptc' }, homeDir, cwd: '/tmp', sessionId: 'target',
      model: 'deepseek-official/deepseek-v4-flash', task: 'first task',
    })
    expect((await run.result).stopReason).toBe('completed')
    await run.dispose()
    expect(options?.profile).toBe('sdk-preset')
    expect(options?.provider).toBe('deepseek-official')
    expect(options?.model).toBe('deepseek-v4-flash')
    expect(options?.env?.DEEPSEEK_API_KEY).toBe('fixture-key')
    expect(harness.session).toHaveBeenCalledWith('target')
    expect(session.setWorkingDirectory).toHaveBeenCalledWith('/tmp')
    const patch = readFileSync(options?.patches?.[0] ?? '', 'utf8')
    expect(patch).toContain('default: ptc')
    expect(patch).not.toContain('fixture-key')
    const resumed = await startSdkPresetRun(request(), {
      ctx, config: { sdkPreset: 'ptc' }, homeDir, cwd: '/tmp', sessionId: 'target',
      resume: { cliSessionId: 'target', turn: 2 }, task: 'second task',
    })
    expect((await resumed.result).stopReason).toBe('completed')
    await resumed.dispose()
    expect(harness.resumeSession).toHaveBeenCalledWith('target')
    expect(harness.close).toHaveBeenCalled()
  })

  it('closes the runtime on local cancellation because the SDK has no prompt cancellation', async () => {
    const { ctx, session, harness } = fixture()
    session.run = vi.fn(() => new Promise<RunResult>(() => {}))
    vi.spyOn(sdkPresetInternals, 'createHarness').mockResolvedValue(harness)
    const controller = new AbortController()
    const run = await startSdkPresetRun(request(controller.signal), {
      ctx, config: { sdkPreset: 'standard' }, homeDir: mkdtempSync(join(tmpdir(), 'sdk-preset-cancel-')),
      cwd: '/tmp', sessionId: 'target', task: 'wait',
    })
    controller.abort()
    expect((await run.result).stopReason).toBe('aborted')
    await run.dispose()
    expect(harness.close).toHaveBeenCalled()
  })

  it('keeps unsupported custom transports on the native driver instead of silently ignoring them', async () => {
    const { ctx } = fixture()
    const factory = vi.spyOn(sdkPresetInternals, 'createHarness')
    await expect(startSdkPresetRun(request(), {
      ctx, config: { sdkPreset: 'standard', cliLaunch: ['custom-dsh'] }, homeDir: '/tmp',
      cwd: '/tmp', sessionId: 'target', task: 'task',
    })).rejects.toThrow('not cliLaunch')
    expect(factory).not.toHaveBeenCalled()
  })
})
