import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { readModelDefaultEffortSync } from '@khorsheed/dsh-local-agent'
import { describe, expect, it, vi } from 'vitest'
import { KimiModelBroker } from '../src/model-broker.ts'
import { readKimiModelConfiguration, resolveKimiModelAlias, type KimiModelTable } from '../src/model-configuration.ts'
import type { LiveDriverSwitch } from '../src/live-switch.ts'

const TABLES: readonly KimiModelTable[] = [
  { key: 'vendor/model-a', provider: 'managed:kimi-code', model: 'model-a' },
  { key: 'vendor/model-b', provider: 'managed:kimi-code', model: 'model-b' },
  { key: 'foreign/model-c', provider: 'someone-else', model: 'model-c' },
]

describe('Kimi model aliases', () => {
  it('keeps an exact configuration key ahead of every upstream match', () => {
    expect(resolveKimiModelAlias('model-a', [...TABLES, { key: 'model-a', provider: 'managed:kimi-code', model: 'model-a' }])).toBe('model-a')
    expect(resolveKimiModelAlias('vendor/model-a', TABLES)).toBe('vendor/model-a')
  })

  it('maps any unique managed upstream id to its configured alias', () => {
    expect(resolveKimiModelAlias('model-a', TABLES)).toBe('vendor/model-a')
    expect(resolveKimiModelAlias('model-b', TABLES)).toBe('vendor/model-b')
  })

  it('never borrows another provider\'s alias and names an ambiguous choice', () => {
    expect(resolveKimiModelAlias('model-c', TABLES)).toBe('model-c')
    expect(() => resolveKimiModelAlias('model-a', [...TABLES, { key: 'other/model-a', provider: 'managed:kimi-code', model: 'model-a' }]))
      .toThrow('multiple configuration aliases: vendor/model-a, other/model-a')
  })

  it('reads the selected alias, upstream metadata, protocol and effort from the same table', async () => {
    const home = mkdtempSync(join(tmpdir(), 'kimi-model-configuration-'))
    writeFileSync(join(home, 'config.toml'), [
      'default_model = "vendor/model-a"',
      '',
      '[models."vendor/model-a"]',
      'provider = "managed:kimi-code"',
      'model = "model-a"',
      'support_efforts = [ "low", "high" ]',
      'default_effort = "high"',
      '',
      '[providers."managed:kimi-code"]',
      'type = "kimi"',
      '',
    ].join('\n'))
    const configuration = await readKimiModelConfiguration(home, 'model-a')
    expect(configuration.selectedModel).toBe('vendor/model-a')
    expect(configuration.entries[0]).toMatchObject({ value: 'vendor/model-a', resolvedModel: 'model-a' })
    expect(configuration).toMatchObject({ effort: 'high', protocol: 'kimi' })
  })

  it('admits the resolved alias and its effort through the member configuration path', async () => {
    const home = mkdtempSync(join(tmpdir(), 'kimi-model-admission-'))
    writeFileSync(join(home, 'config.toml'), [
      'default_model = "vendor/model-a"',
      '[models."vendor/model-a"]',
      'provider = "managed:kimi-code"',
      'model = "model-a"',
      'support_efforts = [ "low", "high" ]',
      'default_effort = "high"',
      '[providers."managed:kimi-code"]',
      'type = "kimi"',
    ].join('\n'))
    writeFileSync(join(home, 'models.json'), JSON.stringify({
      models: ['vendor/model-a'], defaultEfforts: { 'vendor/model-a': 'low' },
    }))
    const ctx = new Context()
    ctx.provide('localAgent', { homeDir: () => home, activeDelegations: () => [], isDelegationActive: () => false } as never)
    const liveSwitch = { memberRuntimeConfiguration: vi.fn(() => undefined), retireMemberRuntime: vi.fn(async () => {}) }
    const broker = new KimiModelBroker(ctx, {
      homeDir: () => home,
      settingsModel: () => 'model-a',
      settingsEffort: readModelDefaultEffortSync,
      modelList: () => ['model-a'],
      recentModels: () => [],
      isLive: () => true,
      liveSwitch: liveSwitch as unknown as LiveDriverSwitch,
    })
    const adapter = broker.configurationAdapter({ childSessionId: 'child-a', scope: undefined } as never)
    await expect(adapter.prepare({ model: { mode: 'default' }, effort: { mode: 'default' } }))
      .resolves.toEqual({ model: 'vendor/model-a', effort: 'low' })
    await expect(adapter.prepare({ model: { mode: 'inherit' }, effort: { mode: 'value', value: 'high' } }))
      .resolves.toEqual({ model: 'vendor/model-a', effort: 'high' })
  })
})
