import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { dump } from 'js-yaml'
import type { Context } from '@deepseek-ai/cordis'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type { DeepSeekHarness, DeepSeekHarnessOptions, HarnessSession } from './sdk-preset-types.ts'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { SubagentResult, SubagentRun, SubagentStartRequest, SubagentStopReason } from '@deepseek-ai/dsh-subagent'
import { settleRunResult, subprocessRunHandle } from '@deepseek-ai/dsh-subagent'
import { randomUUID } from 'node:crypto'
import { persistChildSession, recordContextOccupancy } from '@khorsheed/dsh-local-agent'
import { delegationEnv } from '@khorsheed/dsh-local-agent'
import { localModelLaunch, MODEL_CONFIG_ENV } from './model-launch.ts'
import { ACCOUNT_ORIGIN_ENV } from '@khorsheed/dsh-local-agent-dsh-headless/account-env'
import { closeMirroredOpenStep, mirrorDshSession } from './session-mirror.ts'
import { openMirrorTurn } from '@khorsheed/dsh-local-agent'
import type { DshCliRunSpec } from './dsh-cli-provider.ts'
import type { LocalAgentDshConfig } from './index.ts'

type SdkSpec = DshCliRunSpec & { config: LocalAgentDshConfig; ctx: Context; task: string }

function object(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

/** Translate the family's inherited public route configuration, never its credentials, into an SDK launch patch. */
async function launchOptions(ctx: Context, config: LocalAgentDshConfig, spec: DshCliRunSpec): Promise<DeepSeekHarnessOptions> {
  if (config.messagesSearch !== undefined) throw new Error('subagent-dsh: sdkPreset does not support messagesSearch; use the native headless driver')
  if (config.cliLaunch !== undefined || config.headlessBundleDir !== undefined || config.unitHeadlessBundleDir !== undefined) {
    throw new Error('subagent-dsh: sdkPreset uses the official SDK runtime, not cliLaunch or a custom headless bundle')
  }
  const current = ctx.get('agentDefaultModel')?.currentSelection()
  const requested = spec.model
  const provider = requested?.includes('/') === true ? requested.slice(0, requested.indexOf('/')) : current?.provider ?? 'deepseek-official'
  const model = requested?.includes('/') === true ? requested.slice(requested.indexOf('/') + 1) : requested ?? current?.model ?? 'deepseek-v4-flash'
  const inherited = await localModelLaunch(ctx, config, `${provider}/${model}`)
  if (inherited.env[ACCOUNT_ORIGIN_ENV] !== undefined) {
    throw new Error('subagent-dsh: sdkPreset currently supports API-key routes; use the native headless driver for DeepSeek account sign-in')
  }
  const privateConfig = JSON.parse(inherited.env[MODEL_CONFIG_ENV] ?? '{}') as unknown
  const route = object(privateConfig)
  const deepseek = object(route?.deepseek)
  const piAi = object(route?.piAi)
  const rows: Record<string, unknown>[] = []
  const env: Record<string, string> = {}
  if (deepseek !== undefined) {
    const key = inherited.env.DEEPSEEK_API_KEY
    if (key === undefined) throw new Error('subagent-dsh: sdkPreset could not resolve the selected API-key route')
    rows.push({ id: 'llm-deepseek', config: deepseek })
    env.DEEPSEEK_API_KEY = key
  } else if (piAi !== undefined) {
    const key = inherited.env.DSH_LOCAL_AGENT_MODEL_API_KEY
    if (key === undefined) throw new Error('subagent-dsh: sdkPreset could not resolve the selected API-key route')
    rows.push({ id: 'llm-pi-ai', config: piAi })
    env.DSH_LOCAL_AGENT_MODEL_API_KEY = key
  } else {
    throw new Error('subagent-dsh: sdkPreset could not translate the selected model route')
  }
  rows.push({ id: 'agent-preset-registry', config: { default: config.sdkPreset } })
  if (config.permissions !== undefined) {
    rows.push({ id: 'sandbox-policy', name: '@deepseek-ai/dsh-sandbox-policy', config: { mode: config.permissions } })
    rows.push({ id: 'user-approval', name: '@deepseek-ai/dsh-user-approval', config: { policy: config.permissions === 'danger-full-access' ? 'never' : 'ask' } })
  }
  const patch = join(spec.homeDir, 'sdk-preset-launch.yml')
  mkdirSync(dirname(patch), { recursive: true })
  writeFileSync(patch, `# Official SDK preset launch. API keys stay in the private environment.\n${dump(rows)}`)
  return {
    profile: 'sdk-preset', patches: [patch], dshHome: spec.homeDir, processCwd: spec.cwd, cwd: spec.cwd,
    provider, model, env: delegationEnv(env),
    ...spec.effort === undefined ? {} : { reasoningEffort: spec.effort as NonNullable<DeepSeekHarnessOptions['reasoningEffort']> },
  }
}

/** Factory indirection keeps the optional official package unloaded on older Hosts. */
export const sdkPresetInternals: { createHarness(options: DeepSeekHarnessOptions): Promise<DeepSeekHarness> } = {
  createHarness: async (options) => {
    try {
      const { DeepSeekHarness } = await import('@deepseek-ai/dsh-sdk-client')
      return new DeepSeekHarness(options)
    } catch (error) {
      throw new Error('subagent-dsh: sdkPreset requires the official SDK client and sdk-preset runtime on this Host', { cause: error })
    }
  },
}

function stopReason(reason: string | null): SubagentStopReason {
  switch (reason) {
    case 'completed': return 'completed'
    case 'max-tokens': return 'max-tokens'
    case 'blocked': return 'refusal'
    case 'aborted': return 'aborted'
    default: return 'error'
  }
}

async function sessionRun(session: HarnessSession, task: string): Promise<{ text: string; reason: string | null }> {
  const result = await session.run(task)
  return { text: result.finalResponse, reason: result.finishReason }
}

/** Run one fresh or restored Session through the official SDK, retaining the family's disk mirror and cancellation boundary. */
export async function startSdkPresetRun(request: SubagentStartRequest, spec: SdkSpec): Promise<SubagentRun> {
  const options = await launchOptions(spec.ctx, spec.config, spec)
  const harness = await sdkPresetInternals.createHarness(options)
  const runAbort = new AbortController()
  const requestCancel = (): void => { if (!runAbort.signal.aborted) runAbort.abort(new Error('subagent-dsh: SDK preset run cancelled locally')) }
  const onAbort = (): void => { requestCancel() }
  request.signal.addEventListener('abort', onAbort, { once: true })
  const cancelled = new Promise<never>((_resolve, reject) => {
    runAbort.signal.addEventListener('abort', () => reject(new Error('subagent-dsh: SDK preset run cancelled locally')), { once: true })
  })
  try {
    await Promise.race([harness.start(), cancelled])
  } catch (error) {
    await harness.close().catch(() => {})
    throw error
  }
  const turn = spec.resume?.turn ?? 1
  if (spec.childSession !== undefined) openMirrorTurn(spec.childSession, turn, 'exec')
  let output = ''
  const collectOutput = (): ContentBlock[] => output.trim() === '' ? [] : [{ type: 'text', text: output.trim() }]
  const attempt = (async (): Promise<{ output: ContentBlock[]; stopReason: SubagentStopReason }> => {
    try {
      const session = spec.resume === undefined ? harness.session(spec.sessionId) : await harness.resumeSession(spec.resume.cliSessionId)
      await session.setWorkingDirectory(spec.cwd)
      const result = await sessionRun(session, spec.task)
      output = result.text
      if (output.trim() === '' && result.reason === 'completed') throw new Error('subagent-dsh: the SDK preset completed without an answer')
      return { output: collectOutput(), stopReason: stopReason(result.reason) }
    } finally {
      await harness.close()
    }
  })()
  const result: Promise<SubagentResult> = settleRunResult({
    attempt: () => Promise.race([attempt, cancelled]), collectOutput, cancelled: () => runAbort.signal.aborted,
    onError: (error, reason) => {
      spec.ctx.logger.warn(`subagent-dsh: SDK preset run failed (${reason}): ${error.message}`)
    },
    signal: request.signal, onAbort,
  }).then(settled => {
    if (settled.stopReason === 'completed' && typeof spec.ctx.get('localAgent')?.reportAuthSuccess === 'function') {
      spec.ctx.localAgent.reportAuthSuccess('dsh', spec.scope)
    }
    return settled
  })
  const mirror = async (always: boolean): Promise<void> => {
    const child = spec.childSession
    if (child === undefined) return
    const delta = await mirrorDshSession(spec.ctx, child, spec.homeDir, spec.sessionId)
    const localAgent = spec.ctx.get('localAgent')
    if (localAgent === undefined) return
    for (const text of delta.texts) localAgent.reportRunProgress(child.id, { kind: 'delta', text })
    if (delta.texts.length > 0 || always) localAgent.reportRunProgress(child.id, { kind: 'mirror', mirroredLines: delta.total })
    if (!always) return
    if (delta.context !== undefined) recordContextOccupancy(child, { provider: 'dsh-cli', ...delta.context })
    localAgent.recordRoundSettled(child.id, {
      ...delta.observedModel === undefined ? {} : { observedModel: delta.observedModel },
      ...delta.usage === undefined ? {} : { usage: delta.usage },
      ...delta.toolCalls === undefined ? {} : { toolCalls: delta.toolCalls },
    })
  }
  let mirrorQueue: Promise<unknown> = Promise.resolve()
  const enqueue = (task: () => Promise<unknown>): void => { mirrorQueue = mirrorQueue.then(task) }
  const interval = setInterval(() => { enqueue(() => mirror(false).catch(() => {})) }, spec.liveMirrorIntervalMs ?? 2_000)
  interval.unref()
  void result.then(() => attempt).catch(() => {}).then(async () => {
    clearInterval(interval)
    const settled = await result
    await enqueue(() => mirror(true).catch((error: unknown) => {
      spec.ctx.logger.warn(`subagent-dsh: SDK preset mirror failed: ${error instanceof Error ? error.message : String(error)}`)
    }))
    const child = spec.childSession
    if (child === undefined) return
    closeMirroredOpenStep(child)
    child.append('turn/end', settled.stopReason === 'completed'
      ? { turn, reason: { kind: 'completed' } }
      : settled.stopReason === 'aborted'
        ? { turn, reason: { kind: 'aborted', reason: { kind: 'parent' } } }
        : { turn, reason: { kind: 'error', error: { message: 'SDK preset run did not complete', code: settled.stopReason === 'refusal' ? 'CONTENT_REFUSED' : 'UNKNOWN' } } })
    await persistChildSession(spec.ctx, child).catch(() => {})
  })
  return subprocessRunHandle({
    id: `session-${randomUUID()}` as SessionId, result, signal: request.signal, onAbort, requestCancel,
    teardown: async () => { clearInterval(interval); await harness.close() },
  })
}
