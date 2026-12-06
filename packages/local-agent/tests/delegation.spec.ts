import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import CommandRuntime from '@deepseek-ai/dsh-commands'

import * as localAgent from '@khorsheed/dsh-local-agent'
import { LOCAL_AGENT_SERVICE } from '@khorsheed/dsh-local-agent'
import SessionStore from '@deepseek-ai/dsh-session-store'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'


/** Mount the registry stack and return the live registry. */
async function mountRegistry(): Promise<localAgent.LocalAgentRegistry> {
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(CommandRuntime)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(localAgent, { homesRoot: mkdtempSync(join(tmpdir(), 'delegation-homes-')) })
  return ctx.get(LOCAL_AGENT_SERVICE) as localAgent.LocalAgentRegistry
}

describe('LocalAgentRegistry delegation registry', () => {
  it('records a delegation and resolves it for the owning parent and provider', async () => {
    const registry = await mountRegistry()
    registry.recordDelegation({
      childSessionId: 'child-1',
      provider: 'kimi-cli',
      parentSessionId: 'parent-1',
      cliSessionId: 'session_42',
    })

    expect(registry.resolveDelegation('child-1', { provider: 'kimi-cli', parentSessionId: 'parent-1' }))
      .toEqual({ cliSessionId: 'session_42' })
    expect(registry.getDelegation('child-1')).toBeDefined()
  })

  it('rejects an unknown child session handle', async () => {
    const registry = await mountRegistry()
    expect(() => registry.resolveDelegation('child-missing', { provider: 'kimi-cli', parentSessionId: 'parent-1' }))
      .toThrow(/no delegation recorded/)
  })

  it('rejects a handle owned by another parent session', async () => {
    const registry = await mountRegistry()
    registry.recordDelegation({
      childSessionId: 'child-1',
      provider: 'kimi-cli',
      parentSessionId: 'parent-1',
      cliSessionId: 'session_42',
    })

    // A forged handle naming a child another parent delegated must not resume
    // that conversation: the caller's parent session must be the recorded one.
    expect(() => registry.resolveDelegation('child-1', { provider: 'kimi-cli', parentSessionId: 'parent-2' }))
      .toThrow(/belongs to another parent/)
  })

  it('rejects a handle claimed through the wrong provider', async () => {
    const registry = await mountRegistry()
    registry.recordDelegation({
      childSessionId: 'child-1',
      provider: 'kimi-cli',
      parentSessionId: 'parent-1',
      cliSessionId: 'session_42',
    })

    expect(() => registry.resolveDelegation('child-1', { provider: 'claude-local', parentSessionId: 'parent-1' }))
      .toThrow(/was delegated through kimi-cli/)
  })

  it('stages and consumes delegation intents in FIFO order per parent and provider', async () => {
    const registry = await mountRegistry()
    registry.stageDelegationIntent('parent-1', 'kimi-cli', { kind: 'fresh' })
    registry.stageDelegationIntent('parent-1', 'kimi-cli', {
      kind: 'resume',
      childSessionId: 'child-1',
      cliSessionId: 'session_42',
    })

    expect(registry.takeDelegationIntent('parent-1', 'kimi-cli')).toEqual({ kind: 'fresh' })
    expect(registry.takeDelegationIntent('parent-1', 'kimi-cli')).toEqual({
      kind: 'resume',
      childSessionId: 'child-1',
      cliSessionId: 'session_42',
    })
    // The queue is empty again: a direct start without the family tool is fresh.
    expect(registry.takeDelegationIntent('parent-1', 'kimi-cli')).toBeUndefined()
  })

  it('keeps delegation intent queues separate per parent and provider', async () => {
    const registry = await mountRegistry()
    registry.stageDelegationIntent('parent-1', 'kimi-cli', { kind: 'fresh' })
    registry.stageDelegationIntent('parent-2', 'kimi-cli', {
      kind: 'resume',
      childSessionId: 'child-2',
      cliSessionId: 'session_7',
    })

    // A different parent's queue does not consume parent-1's intent.
    expect(registry.takeDelegationIntent('parent-2', 'kimi-cli')).toEqual({
      kind: 'resume',
      childSessionId: 'child-2',
      cliSessionId: 'session_7',
    })
    expect(registry.takeDelegationIntent('parent-1', 'kimi-cli')).toEqual({ kind: 'fresh' })
    expect(registry.takeDelegationIntent('parent-1', 'claude-local')).toBeUndefined()
  })

  it('tracks the kimi mirror offset per child session', async () => {
    const registry = await mountRegistry()
    registry.recordDelegation({
      childSessionId: 'child-1',
      provider: 'kimi-cli',
      parentSessionId: 'parent-1',
      cliSessionId: 'session_42',
    })

    expect(registry.kimiMirroredLines('child-1')).toBeUndefined()
    registry.setKimiMirroredLines('child-1', 12)
    expect(registry.kimiMirroredLines('child-1')).toBe(12)
    registry.setKimiMirroredLines('child-1', 20)
    expect(registry.kimiMirroredLines('child-1')).toBe(20)
  })

  it('tracks the kimi mirror offset without a delegation record (double-mirror fix)', async () => {
    // The offset lives independently of the delegation record: a fresh round
    // whose stderr hint did not parse still advances the offset, so the resume
    // round slices only its delta instead of re-mirroring round 1.
    const registry = await mountRegistry()
    expect(registry.kimiMirroredLines('child-1')).toBeUndefined()
    registry.setKimiMirroredLines('child-1', 10)
    expect(registry.kimiMirroredLines('child-1')).toBe(10)
    registry.setKimiMirroredLines('child-1', 29)
    expect(registry.kimiMirroredLines('child-1')).toBe(29)
  })

  it('replaces a duplicate child session record with the newer mapping', async () => {
    const registry = await mountRegistry()
    registry.recordDelegation({
      childSessionId: 'child-1',
      provider: 'kimi-cli',
      parentSessionId: 'parent-1',
      cliSessionId: 'session_42',
    })
    registry.recordDelegation({
      childSessionId: 'child-1',
      provider: 'kimi-cli',
      parentSessionId: 'parent-1',
      cliSessionId: 'session_99',
    })

    expect(registry.resolveDelegation('child-1', { provider: 'kimi-cli', parentSessionId: 'parent-1' }))
      .toEqual({ cliSessionId: 'session_99' })
    expect(registry.getDelegation('child-1')).toBeDefined()
  })

  describe('latestObservedModel', () => {
    const record = (
      childSessionId: string,
      provider: string,
      observedModel?: string,
    ): Parameters<localAgent.LocalAgentRegistry['recordDelegation']>[0] => ({
      childSessionId,
      provider,
      parentSessionId: 'parent-1',
      cliSessionId: `cli-${childSessionId}`,
      ...observedModel === undefined ? {} : { observedModel },
    })

    it('returns undefined when the provider has no observed model', async () => {
      const registry = await mountRegistry()
      expect(registry.latestObservedModel('kimi-cli')).toBeUndefined()
      registry.recordDelegation(record('child-1', 'kimi-cli'))
      // A blank value is no observation either.
      registry.recordDelegation(record('child-2', 'kimi-cli', '   '))
      expect(registry.latestObservedModel('kimi-cli')).toBeUndefined()
    })

    it('filters to the named provider and returns its observed model', async () => {
      const registry = await mountRegistry()
      registry.recordDelegation(record('child-1', 'kimi-cli', 'kimi-k2'))
      registry.recordDelegation(record('child-2', 'claude-local', 'claude-opus-5'))
      expect(registry.latestObservedModel('kimi-cli')).toBe('kimi-k2')
      expect(registry.latestObservedModel('claude-local')).toBe('claude-opus-5')
    })

    it('returns the most recently observed record, not the most recently inserted one', async () => {
      const registry = await mountRegistry()
      registry.recordDelegation(record('child-old', 'kimi-cli', 'kimi-k1'))
      registry.recordDelegation(record('child-new', 'kimi-cli', 'kimi-k2'))
      expect(registry.latestObservedModel('kimi-cli')).toBe('kimi-k2')
      // A fresh round re-observes the OLD delegation: insertion order would
      // still sort child-new last, but observation recency must win.
      registry.recordRoundSettled('child-old', { observedModel: 'kimi-k1.5' })
      expect(registry.latestObservedModel('kimi-cli')).toBe('kimi-k1.5')
    })

    it('skips a newer record that observed nothing in favour of an older observation', async () => {
      const registry = await mountRegistry()
      registry.recordDelegation(record('child-1', 'kimi-cli', 'kimi-k2'))
      registry.recordDelegation(record('child-2', 'kimi-cli'))
      expect(registry.latestObservedModel('kimi-cli')).toBe('kimi-k2')
    })
  })

  describe('recordRoundSettled before the record exists', () => {
    it('stashes the observation and merges it at recordDelegation', async () => {
      // The provider's record point is its own (a live round records at
      // session/new, an exec round at the settle-time output parse): a settle
      // that beats the record must not lose its observation.
      const registry = await mountRegistry()
      registry.recordRoundSettled('child-1', { observedModel: 'kimi-k2', cliVersion: '1.2.3' })
      expect(registry.getDelegation('child-1')).toBeUndefined()

      registry.recordDelegation({
        childSessionId: 'child-1',
        provider: 'kimi-cli',
        parentSessionId: 'parent-1',
        cliSessionId: 'session_42',
      })
      expect(registry.delegationOf('child-1')).toMatchObject({ observedModel: 'kimi-k2', cliVersion: '1.2.3' })
      expect(registry.latestObservedModel('kimi-cli')).toBe('kimi-k2')
    })

    it('keeps the latest stashed observation when several settles precede the record', async () => {
      const registry = await mountRegistry()
      registry.recordRoundSettled('child-1', { observedModel: 'kimi-k1' })
      registry.recordRoundSettled('child-1', { observedModel: 'kimi-k2' })
      registry.recordDelegation({
        childSessionId: 'child-1',
        provider: 'kimi-cli',
        parentSessionId: 'parent-1',
        cliSessionId: 'session_42',
      })
      expect(registry.delegationOf('child-1')).toMatchObject({ observedModel: 'kimi-k2' })
    })

    it('the record\u2019s own observation wins over the stash, and the stash is consumed once', async () => {
      const registry = await mountRegistry()
      registry.recordRoundSettled('child-1', { observedModel: 'kimi-k1' })
      registry.recordDelegation({
        childSessionId: 'child-1',
        provider: 'kimi-cli',
        parentSessionId: 'parent-1',
        cliSessionId: 'session_42',
        observedModel: 'kimi-k2',
      })
      expect(registry.delegationOf('child-1')).toMatchObject({ observedModel: 'kimi-k2' })
      // Consumed: a re-record (replace semantics) does not resurrect the stash.
      registry.recordDelegation({
        childSessionId: 'child-1',
        provider: 'kimi-cli',
        parentSessionId: 'parent-1',
        cliSessionId: 'session_99',
      })
      expect(registry.getDelegation('child-1')).toMatchObject({ cliSessionId: 'session_99' })
      expect(registry.delegationOf('child-1')?.observedModel).toBeUndefined()
    })

    it('a settle after the record merges directly, never touching the stash path', async () => {
      const registry = await mountRegistry()
      registry.recordDelegation({
        childSessionId: 'child-1',
        provider: 'kimi-cli',
        parentSessionId: 'parent-1',
        cliSessionId: 'session_42',
      })
      registry.recordRoundSettled('child-1', { observedModel: 'kimi-k2' })
      expect(registry.delegationOf('child-1')).toMatchObject({ observedModel: 'kimi-k2' })
    })
  })
})
