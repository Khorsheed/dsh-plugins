/**
 * REAL-composition toggle test: a live cordis tree with the real local-agent
 * registry, subagent runtime, and tool runtime, mounting the REAL family tool
 * module through cordis's own `ctx.plugin`. Toggling the namespace OFF must
 * REMOVE the harness, the provider, and the tool from the live registries —
 * not merely call their disposers. The stub-fiber apply spec proves the
 * controller calls dispose; this spec proves dispose detaches.
 */

import * as toolEntry from '../src/tool.ts'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import type { Agent } from '@deepseek-ai/dsh-agent'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import SubagentRuntime from '@deepseek-ai/dsh-subagent'
import { SessionId } from '@deepseek-ai/dsh-session'
import * as localAgentCore from '@khorsheed/dsh-local-agent'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as localAgentDsh from '../src/index.ts'
import { createSession } from '../../../build/session-test.ts'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'


const disposers: Array<() => Promise<void>> = []

afterEach(async () => {
  for (const dispose of disposers.splice(0)) await dispose()
  vi.restoreAllMocks()
})

/** Boot the real composition with the given provider row config. */
async function boot(rowConfig: Record<string, unknown>): Promise<{
  ctx: Context
  parent: Agent
}> {
  const ctx = new Context()
  // Real registries the controller registers into and the real tool module
  // mounts against.
  await ctx.plugin(CommandRuntime)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolRegistry)
  // Host 0.2.1: the runtime's static inject requires workingDirectory (the
  // manager resolves the child directory through it; the probe below relies
  // on its failure), and startActivation's manager exists only with the
  // agents service mounted.
  ctx.provide('workingDirectory', {
    ensure: async () => { throw new Error('no working directory') },
  } as never)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(SubagentRuntime)
  await ctx.plugin(localAgentCore, { homesRoot: mkdtempSync(join(tmpdir(), 'dsh-realcomp-')) })
  // External faces the controller reads; subprocess spawn is never exercised
  // (no delegation is started in this spec).
  ctx.provide('settings', {})
  ctx.provide('credentials', { resolve: async () => undefined })
  ctx.provide('subprocess', { spawn: () => { throw new Error('not spawned in real-composition test') } })
  ctx.provide('logger', { warn: () => {}, info: () => {}, error: () => {} })
  // The controller module carries `inject`; a bare function would mount
  // without the injected service scope and fail on ctx.localAgent.
  await ctx.plugin(localAgentDsh, rowConfig)
  disposers.push(async () => { await ctx.fiber.dispose() })
  // The activation probe's exact live parent (host 0.2.1 startActivation
  // compares identity against the registry); its session carries no cwd, so
  // the workingDirectory stub's rejection stands in for the provider's own
  // 0.2.0-era 'no working directory' start error.
  const id = SessionId('parent-1')
  const parent = { id, session: createSession(id) } as unknown as Agent
  ctx.agents.enter(parent, undefined)
  return { ctx, parent }
}

/** A caller-delivered activation probe: a REGISTERED dsh-cli provider reaches the
 * manager's directory resolution, whose stub rejects with 'no working directory',
 * while an unregistered provider is rejected by name before any of that. */
function startDshCli(ctx: Context, parent: Agent): Promise<unknown> {
  return ctx.subagents.startActivation({
    provider: 'dsh-cli',
    label: 'probe',
    prompt: [],
    parent,
    request: { prompt: [], parent },
    signal: new AbortController().signal,
    delivery: 'caller',
  } as never)
}

describe('local-agent-dsh (real composition)', () => {
  it('registers the harness and provider even when the profile still says enabled: false; ./tool grants the tool; the card store drives live', async () => {
    // A profile row written while the switch existed still carries the key.
    const { ctx, parent } = await boot({ enabled: false, live: false })

    // Always on: harness registered in the real registry, provider
    // dispatchable; the tool is NOT at the root (a preset grants ./tool).
    expect(ctx.localAgent.get('dsh')).toBeDefined()
    expect(ctx.localAgent.roster().map(row => row.name)).toContain('dsh')
    expect(ctx.subagents.getProvider('dsh-cli')).toBeDefined()
    expect(ctx.tools.get('subagent_dsh')).toBeUndefined()

    // The ./tool entry, mounted the way a preset row mounts it, registers the tool.
    await ctx.plugin(toolEntry)
    await vi.waitFor(() => { expect(ctx.tools.get('subagent_dsh')).toBeDefined() }, { timeout: 5000 })
    await expect(startDshCli(ctx, parent)).rejects.toThrow('no working directory')

    // The card's writes go to the harness's own store, not the profile patch,
    // and win over the row config on the next read; clearing falls back to it
    // (this fixture's row says live: false, so exec).
    const harness = ctx.localAgent.get('dsh')!
    const home = ctx.localAgent.homeDir('dsh')
    expect((await harness.effectiveSettings!(home)).drive).toBe('exec')
    ctx.localAgent.setCardSettings('dsh', { live: true })
    expect(ctx.localAgent.cardSettings('dsh')).toEqual({ live: true })
    expect((await harness.effectiveSettings!(home)).drive).toBe('live')
    ctx.localAgent.setCardSettings('dsh', { live: null })
    expect(ctx.localAgent.cardSettings('dsh')).toEqual({})
    expect((await harness.effectiveSettings!(home)).drive).toBe('exec')
  })

  it('keeps Messages search absent through schema parsing and the real composition', async () => {
    expect(localAgentDsh.Config({ live: false }).messagesSearch).toBeUndefined()
    const { ctx } = await boot({ live: false })
    const harness = ctx.localAgent.get('dsh')!
    const home = ctx.localAgent.homeDir('dsh')
    const patch = readFileSync(join(home, 'profiles', 'headless-local-agent-dsh', 'cordis.patch.yml'), 'utf8')
    expect(patch).toContain('searchProvider: deepseek-search-api')
    expect(patch).not.toContain('searchProvider: deepseek-official')
    const settings = await harness.effectiveSettings!(home)
    expect(settings).not.toHaveProperty('searchProvider')
    expect(settings).not.toHaveProperty('messagesSearch')
  })

  it('reports explicit Messages search in the evaluation settings snapshot only when configured', async () => {
    expect(localAgentDsh.Config({ live: false, messagesSearch: {} }).messagesSearch).toEqual({})
    const { ctx } = await boot({
      live: false,
      messagesSearch: {
        baseURL: 'https://search.example/anthropic/v1', apiKeyEnv: 'MESSAGES_KEY',
        model: 'search-model', maxTokens: 2048, maxUses: 3,
      },
    })
    const harness = ctx.localAgent.get('dsh')!
    const settings = await harness.effectiveSettings!(ctx.localAgent.homeDir('dsh'))
    expect(settings).toMatchObject({
      searchProvider: 'deepseek-official',
      messagesSearch: {
        baseURL: 'https://search.example/anthropic/v1', apiKeyEnv: 'MESSAGES_KEY',
        model: 'search-model', maxTokens: 2048, maxUses: 3,
      },
    })
    expect(JSON.stringify(settings)).not.toContain('fixture-search-key')
  })
})
