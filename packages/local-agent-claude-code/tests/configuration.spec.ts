import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readModelDefaultEffortSync } from '@khorsheed/dsh-local-agent'
import type { LocalAgentMemberBinding, LocalAgentMemberConfiguration, LocalAgentModelDirectory } from '@khorsheed/dsh-local-agent/types'
import { describe, expect, it } from 'vitest'
import { ClaudeModelBroker } from '../src/model-broker.ts'

describe('Claude configuration admission adapter', () => {
  it('uses the card default ahead of the native effort while preserving member inheritance', async () => {
    const home = mkdtempSync(join(tmpdir(), 'claude-admission-'))
    writeFileSync(join(home, 'settings.json'), JSON.stringify({ model: 'config-model', effortLevel: 'low' }))
    writeFileSync(join(home, 'models.json'), JSON.stringify({
      models: ['setting-model'], defaultEfforts: { 'setting-model': 'max' },
    }))
    const directory: LocalAgentModelDirectory = {
      entries: ['created-model', 'setting-model'].map(value => ({
        value, label: value, source: 'native', reasoning: {
          default: 'high', options: ['low', 'high', 'max'].map(effort => ({ value: effort, label: effort })),
        },
      })),
      complete: true, customInput: true, status: 'ready', refreshing: false, revision: 1,
    }
    const broker = new ClaudeModelBroker({
      localAgent: { isDelegationActive: () => false, getDelegation: () => undefined },
      configurationContext: () => ({ home, directory: () => directory }),
      settingsModel: () => 'setting-model',
      settingsEffort: readModelDefaultEffortSync,
      cliDefault: async () => 'config-model',
      recentModels: () => [],
      live: () => true,
      overrides: new Map(),
      liveSwitch: { hostingDriver: () => undefined },
      transcriptModel: async () => undefined,
    })
    const binding: LocalAgentMemberBinding = {
      childSessionId: 'member', provider: 'claude-local', parentSessionId: 'parent', cwd: '/home/user/work',
      model: 'created-model', effort: 'high',
    }
    const adapter = broker.configurationAdapter(binding)
    const inherit: LocalAgentMemberConfiguration = { model: { mode: 'inherit' }, effort: { mode: 'inherit' } }
    const defaults: LocalAgentMemberConfiguration = { model: { mode: 'default' }, effort: { mode: 'default' } }
    await expect(adapter.prepare!(inherit)).resolves.toEqual({ model: 'created-model', effort: 'high' })
    await expect(adapter.prepare!(defaults)).resolves.toEqual({ model: 'setting-model', effort: 'max' })
    await expect(adapter.prepare!({ ...defaults, effort: { mode: 'value', value: 'low' } })).resolves.toEqual({ model: 'setting-model', effort: 'low' })
  })
})
