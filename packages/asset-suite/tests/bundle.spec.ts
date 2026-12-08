import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import manifest from '../package.json' with { type: 'json' }

const patch = readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8')

describe('asset-management mode bundle', () => {
  it('declares one mode and its member', () => {
    expect(manifest.dsh.bundle.kind).toBe('mode')
    expect(manifest.dsh.bundle.mode).toBe('dsh-assets')
    expect(manifest.dsh.bundle.members).toEqual(['@khorsheed/dsh-asset-manager'])
    expect(manifest.dependencies['@khorsheed/dsh-asset-manager']).toBe('workspace:*')
  })

  it('mounts the core once and grants finance tools only through the preset', () => {
    expect(patch.match(/id: asset-manager$/gm)).toHaveLength(1)
    expect(patch.match(/id: preset-dsh-assets$/gm)).toHaveLength(1)
    expect(patch.match(/id: asset-manager-tool$/gm)).toHaveLength(1)
    expect(patch).toContain("name: '@khorsheed/dsh-asset-manager/tool'")
    expect(patch).toContain("name: '@deepseek-ai/dsh-tool-web'")
    expect(patch).toContain("id: dsh-assets")
    expect(patch).toContain("name: '资产管理'")
  })

  it('keeps the preset persona concise without dropping its safety behavior', () => {
    const persona = patch.split('prefix: |-')[1]?.split('- id: tool-web')[0] ?? ''
    expect(persona.length).toBeLessThan(1100)
    expect(persona).toContain('Never invent goals')
    expect(persona).toContain('Preselect a concrete class on any reasonable basis')
    expect(persona).toContain('reserve unknown for no reasonable basis')
    expect(persona).toContain('one next question')
    expect(persona).toContain('asset_profile')
    expect(persona).toContain('Never execute trades')
  })
})
