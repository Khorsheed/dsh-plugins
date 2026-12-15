/**
 * The codex model broker: the family's fixed resolution order (override →
 * delegation → settings → scoped config → the catalog's isDefault slug → CLI
 * built-in), the suggestion vocabulary (settings + cliDefault +
 * config-discovered + the probed account catalog + recent, deduped, never a
 * hardcoded catalog), the in-flight switch refusal, and retire-on-switch of a
 * live runtime bound to a different model.
 */
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import { CodexModelBroker, type CodexModelBrokerDeps } from '../src/model-broker.ts'

/** A broker over a tmp scoped home, with every layer overridable. */
function mount(options: {
  configToml?: string
  settingsModel?: string
  recentModels?: readonly string[]
  modelList?: readonly string[]
  catalog?: readonly string[]
  catalogDefault?: string
  directory?: import('@khorsheed/dsh-local-agent/types').LocalAgentModelDirectory
  live?: boolean
  overrides?: Readonly<Record<string, string>>
  records?: Readonly<Record<string, { model?: string }>>
  active?: readonly string[]
  boundModel?: string | undefined | null
  official?: () => string | undefined
} = {}): {
  broker: CodexModelBroker
  overrides: Map<string, string>
  retireRuntime: ReturnType<typeof vi.fn>
  settingsModel: ReturnType<typeof vi.fn>
} {
  const homeDir = mkdtempSync(join(tmpdir(), 'codex-broker-'))
  if (options.configToml !== undefined) writeFileSync(join(homeDir, 'config.toml'), options.configToml)
  const ctx = new Context()
  ctx.provide('localAgent', {
    activeDelegations: () => options.active ?? [],
    getDelegation: (child: string) => options.records?.[child],
  } as never)
  ctx.provide('logger', { warn: () => {} } as never)
  const overrides = new Map(Object.entries(options.overrides ?? {}))
  const retireRuntime = vi.fn(async () => {})
  const settingsModel = vi.fn(() => options.settingsModel)
  const deps: CodexModelBrokerDeps = {
    ctx,
    settingsModel,
    modelList: () => options.modelList ?? [],
    recentModels: () => options.recentModels ?? [],
    catalog: () => options.catalog ?? [],
    ...options.directory === undefined ? {} : {
      directory: () => options.directory!,
      refreshDirectory: async () => options.directory!,
    },
    catalogDefault: () => options.catalogDefault,
    homeDir: () => homeDir,
    live: () => options.live ?? false,
    overrides,
    liveBoundModel: () => options.boundModel === undefined ? null : options.boundModel,
    ...options.official === undefined ? {} : { official: options.official },
    retireRuntime,
  }
  return { broker: new CodexModelBroker(deps), overrides, retireRuntime, settingsModel }
}

const CHILD = 'child-1'

describe('codex model broker resolution order', () => {
  it('cli-builtin when nothing names a model, with an empty vocabulary', async () => {
    const { broker } = mount()
    const info = await broker.modelInfo()
    expect(info.source).toBe('cli-builtin')
    expect(info.effective).toBeUndefined()
    expect(info.choices).toEqual([])
  })

  it('cli-config from the scoped config.toml top-level model', async () => {
    const { broker } = mount({ configToml: 'model = "gpt-5.2"\n' })
    const info = await broker.modelInfo()
    expect(info).toMatchObject({ source: 'cli-config', effective: 'gpt-5.2', cliDefault: 'gpt-5.2' })
  })

  it('settings outrank the scoped config', async () => {
    const { broker } = mount({ configToml: 'model = "gpt-5.2"\n', settingsModel: 'config-model' })
    const info = await broker.modelInfo()
    expect(info).toMatchObject({ source: 'settings', effective: 'config-model', settings: 'config-model' })
  })

  it('the delegation model outranks settings; the override outranks the delegation', async () => {
    const { broker } = mount({ settingsModel: 'config-model', overrides: { [CHILD]: 'override-model' } })
    const delegated = await broker.modelInfo(CHILD, 'delegation-model')
    expect(delegated).toMatchObject({ source: 'override', effective: 'override-model', override: 'override-model', delegation: 'delegation-model' })
    const withoutOverride = await broker.modelInfo('child-2', 'delegation-model')
    expect(withoutOverride).toMatchObject({ source: 'delegation', effective: 'delegation-model' })
  })

  it('the catalog default names the built-in: source cli-builtin WITH an effective model', async () => {
    const { broker } = mount({ catalogDefault: 'gpt-5.6-sol' })
    const info = await broker.modelInfo()
    expect(info).toMatchObject({ source: 'cli-builtin', effective: 'gpt-5.6-sol' })
    // The catalog layer is NOT the scoped-config layer: cliDefault stays absent.
    expect(info.cliDefault).toBeUndefined()
  })

  it('the scoped config outranks the catalog default; settings outrank both', async () => {
    const scoped = mount({ configToml: 'model = "gpt-5.2"\n', catalogDefault: 'gpt-5.6-sol' })
    await expect(scoped.broker.modelInfo()).resolves.toMatchObject({ source: 'cli-config', effective: 'gpt-5.2', cliDefault: 'gpt-5.2' })
    const settings = mount({ settingsModel: 'config-model', catalogDefault: 'gpt-5.6-sol' })
    await expect(settings.broker.modelInfo()).resolves.toMatchObject({ source: 'settings', effective: 'config-model' })
  })

  it('a blank catalog default is no layer at all', async () => {
    const { broker } = mount({ catalogDefault: '   ' })
    const info = await broker.modelInfo()
    expect(info.source).toBe('cli-builtin')
    expect(info.effective).toBeUndefined()
  })

  it('choices dedupe settings + cliDefault + config-discovered + recent, in that order', async () => {
    const { broker } = mount({
      configToml: [
        'model = "gpt-5.2"',
        '',
        '[profiles.fast]',
        'model = "gpt-5.1"',
        '',
        '[profiles.deep]',
        'model = "gpt-5.2"',
        '',
        '[model_providers.router]',
        'base_url = "https://proxy.example.com/v1"',
        '',
      ].join('\n'),
      settingsModel: 'config-model',
      recentModels: ['recent-model', 'gpt-5.1'],
    })
    const info = await broker.modelInfo()
    // The provider table names an endpoint, not a model — never a choice.
    expect(info.choices).toEqual(['config-model', 'gpt-5.2', 'gpt-5.1', 'recent-model'])
  })

  it('a non-empty curated list is the COMPLETE choice vocabulary — settings, discoveries and history stay out', async () => {
    const { broker, settingsModel } = mount({
      configToml: 'model = "gpt-5.2"\n',
      settingsModel: 'config-model',
      recentModels: ['recent-model'],
      catalog: ['catalog-model'],
      modelList: ['gpt-5.3-codex', 'gpt-5.2-codex'],
    })
    const info = await broker.modelInfo()
    expect(info.choices).toEqual(['gpt-5.3-codex', 'gpt-5.2-codex'])
    // The settings layer itself is unaffected (the list fold lives in the
    // wiring's settingsModel answer, not the broker), and the broker passes
    // the scope's home to it.
    expect(info.settings).toBe('config-model')
    expect(settingsModel).toHaveBeenCalledWith(expect.stringContaining('codex-broker-'))
  })

  it('an empty curated list leaves the pre-list vocabulary untouched', async () => {
    const { broker } = mount({ settingsModel: 'config-model', recentModels: ['recent-model'], modelList: [] })
    const info = await broker.modelInfo()
    expect(info.choices).toEqual(['config-model', 'recent-model'])
  })

  it('choices rank the probed account catalog ahead of recent models, deduped', async () => {
    const { broker } = mount({
      configToml: 'model = "gpt-5.2"\n',
      catalog: ['gpt-5.6-sol', 'gpt-5.2'],
      recentModels: ['recent-model', 'gpt-5.6-sol'],
    })
    const info = await broker.modelInfo()
    expect(info.choices).toEqual(['gpt-5.2', 'gpt-5.6-sol', 'recent-model'])
  })
})

describe('codex model broker member switching', () => {
  it('reports the member not switchable while a round is in flight', async () => {
    const { broker } = mount({ active: [CHILD] })
    const info = await broker.modelInfo(CHILD)
    expect(info.switchable).toBe(false)
    expect(info.reason).toBeTruthy()
    const idle = await broker.modelInfo('child-2')
    expect(idle.switchable).toBe(true)
  })

  it('setMemberModel refuses while a round is in flight', async () => {
    const { broker, overrides } = mount({ active: [CHILD] })
    await expect(broker.setMemberModel(CHILD, 'model-b')).rejects.toThrow(/进行中/)
    expect(overrides.has(CHILD)).toBe(false)
  })

  it('stores and clears the override; a same-model set is a no-op', async () => {
    const { broker, overrides, retireRuntime } = mount({ boundModel: 'model-b' })
    await broker.setMemberModel(CHILD, 'model-b')
    expect(overrides.get(CHILD)).toBe('model-b')
    const calls = retireRuntime.mock.calls.length
    await broker.setMemberModel(CHILD, 'model-b')
    expect(retireRuntime.mock.calls.length).toBe(calls)
    await broker.setMemberModel(CHILD, undefined)
    expect(overrides.has(CHILD)).toBe(false)
  })

  it('retires the live runtime when the new effective model differs from the bound one', async () => {
    const { broker, retireRuntime } = mount({ boundModel: 'model-a' })
    await broker.setMemberModel(CHILD, 'model-b')
    expect(retireRuntime).toHaveBeenCalledWith(CHILD)
  })

  it('keeps the runtime when the override names the bound model', async () => {
    const { broker, retireRuntime } = mount({ boundModel: 'model-a' })
    await broker.setMemberModel(CHILD, 'model-a')
    expect(retireRuntime).not.toHaveBeenCalled()
  })

  it('clearing the override falls back to the delegation record before settings', async () => {
    const { broker, retireRuntime } = mount({
      overrides: { [CHILD]: 'override-model' },
      records: { [CHILD]: { model: 'delegation-model' } },
      settingsModel: 'config-model',
      boundModel: 'delegation-model',
    })
    // Clearing returns the member to its recorded delegation model — which the
    // runtime is already bound to, so nothing retires.
    await broker.setMemberModel(CHILD, undefined)
    expect(retireRuntime).not.toHaveBeenCalled()
  })

  it('does not touch a member that has no live runtime', async () => {
    const { broker, retireRuntime } = mount({ boundModel: undefined })
    await broker.setMemberModel(CHILD, 'model-b')
    expect(retireRuntime).not.toHaveBeenCalled()
  })
})

describe('codex model broker directory scoping (the member dialog vs the card add dialog)', () => {
  const SERVED = {
    entries: [
      { value: 'gpt-6.1-sol', label: 'GPT-6.1 Sol', source: 'native' as const },
      { value: 'gpt-6-astra', label: 'GPT-6 Astra', source: 'native' as const },
      { value: 'gpt-5.1-codex', label: 'GPT-5.1 Codex', source: 'native' as const },
    ],
    complete: true, customInput: true, status: 'ready' as const, refreshing: false, revision: 1,
  }

  it('memberless reads are the endpoint-served catalog only — configuration extras never become add candidates', async () => {
    const { broker } = mount({ settingsModel: 'gpt-6.1-sol', directory: SERVED, modelList: ['gpt-6.1-sol', 'gpt-6-astra'] })
    const directory = await broker.modelDirectory()
    expect(directory.entries.map(entry => entry.value)).toEqual(['gpt-6.1-sol', 'gpt-6-astra', 'gpt-5.1-codex'])
  })

  it('a member with a curated list sees exactly the list in list order — an out-of-list current model stays visible', async () => {
    const { broker } = mount({ settingsModel: 'gpt-6.1-sol', directory: SERVED, modelList: ['gpt-6-astra', 'gpt-6.1-sol'] })
    const directory = await broker.modelDirectory(CHILD)
    expect(directory.entries.map(entry => entry.value)).toEqual(['gpt-6-astra', 'gpt-6.1-sol'])
  })

  it('official enrichment also covers a configured model absent from the native directory', async () => {
    const officialHome = mkdtempSync(join(tmpdir(), 'codex-broker-official-'))
    writeFileSync(join(officialHome, 'models_cache.json'), JSON.stringify({
      fetched_at: '2026-12-14T16:11:20.000Z', client_version: '0.177.3',
      models: [{
        slug: 'gpt-6.3-astra', display_name: 'GPT-6.3-Astra', default_reasoning_level: 'medium',
        supported_reasoning_levels: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'].map(effort => ({ effort })),
      }],
    }))
    const { broker } = mount({
      settingsModel: 'gpt-6.3-astra', modelList: ['gpt-6.3-astra'],
      directory: { ...SERVED, entries: [] }, official: () => officialHome,
    })
    const directory = await broker.modelDirectory(CHILD)
    expect(directory.entries).toHaveLength(1)
    expect(directory.entries[0]).toMatchObject({
      value: 'gpt-6.3-astra', source: 'configuration',
      reasoning: { default: 'medium', source: 'official-cache', options: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'].map(value => ({ value, label: value })) },
    })
  })

  it('a member without a curated list keeps the legacy extended vocabulary (settings extended in)', async () => {
    const { broker } = mount({ settingsModel: 'config-model', directory: SERVED })
    const directory = await broker.modelDirectory(CHILD)
    expect(directory.entries.map(entry => entry.value)).toContain('config-model')
  })
})
