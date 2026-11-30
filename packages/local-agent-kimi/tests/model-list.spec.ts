import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { writeKimiModelList } from '../src/model-list.ts'

function home(): string { return mkdtempSync(join(tmpdir(), 'kimi-model-list-')) }
function models(homeDir: string): unknown { return JSON.parse(readFileSync(join(homeDir, 'models.json'), 'utf8')) }

describe('writeKimiModelList', () => {
  it('stores the existing runnable alias without duplicating its table', async () => {
    const homeDir = home()
    const config = [
      'default_model = "vendor/model-a"',
      '[models."vendor/model-a"]',
      'provider = "managed:kimi-code"',
      'model = "model-a"',
      '',
    ].join('\n')
    writeFileSync(join(homeDir, 'config.toml'), config)
    await expect(writeKimiModelList(homeDir, ['model-a'])).resolves.toEqual(['vendor/model-a'])
    expect(models(homeDir)).toEqual({ models: ['vendor/model-a'] })
    expect(readFileSync(join(homeDir, 'config.toml'), 'utf8')).toBe(config)
  })

  it('provisions an unknown upstream id before storing it, idempotently', async () => {
    const homeDir = home()
    writeFileSync(join(homeDir, 'config.toml'), 'default_model = "vendor/model-a"\n[models."vendor/model-a"]\nprovider = "managed:kimi-code"\nmodel = "model-a"\n')
    await writeKimiModelList(homeDir, ['model-b'], () => ({ label: 'Model B', efforts: ['low'], defaultEffort: 'low' }))
    expect(models(homeDir)).toEqual({ models: ['model-b'] })
    const once = readFileSync(join(homeDir, 'config.toml'), 'utf8')
    expect(once).toContain('[models."model-b"]')
    expect(once).toContain('display_name = "Model B"')
    await writeKimiModelList(homeDir, ['model-b'])
    expect(readFileSync(join(homeDir, 'config.toml'), 'utf8')).toBe(once)
  })

  it('leaves the previous list untouched when no runnable table can be provided', async () => {
    const homeDir = home()
    writeFileSync(join(homeDir, 'models.json'), '{"models":["old-model"]}\n')
    await expect(writeKimiModelList(homeDir, ['model-a'])).rejects.toThrow('the model list was not changed')
    expect(models(homeDir)).toEqual({ models: ['old-model'] })
  })

  it('rejects an ambiguous upstream id before changing either file', async () => {
    const homeDir = home()
    const config = [
      '[models."vendor/model-a"]',
      'provider = "managed:kimi-code"',
      'model = "model-a"',
      '[models."other/model-a"]',
      'provider = "managed:kimi-code"',
      'model = "model-a"',
      '',
    ].join('\n')
    writeFileSync(join(homeDir, 'config.toml'), config)
    writeFileSync(join(homeDir, 'models.json'), '{"models":["old-model"]}\n')
    await expect(writeKimiModelList(homeDir, ['model-a'])).rejects.toThrow('multiple configuration aliases')
    expect(models(homeDir)).toEqual({ models: ['old-model'] })
    expect(readFileSync(join(homeDir, 'config.toml'), 'utf8')).toBe(config)
  })
})
