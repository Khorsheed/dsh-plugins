import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = fileURLToPath(new URL('..', import.meta.url))
const cli = fileURLToPath(new URL('../node_modules/tsx/dist/cli.mjs', import.meta.url))

function report(host: string, ...args: string[]): string {
  return execFileSync(process.execPath, [cli, 'scripts/compat-report.ts', '--host', host, '--offline', ...args], { cwd: root, encoding: 'utf8' })
}

describe('compat-report alpha versions', () => {
  it('compares alpha versions instead of marking them unknown', () => {
    const output = report('0.2.3-alpha.4')
    expect(output).toContain('host line: 0.2.3-alpha.4')
    expect(output).not.toMatch(/\?\s*$/m)
  })

  it('fails behind when the requested alpha exceeds verified hosts', () => {
    let failure: { status: number; stdout: string } | undefined
    try {
      report('0.2.3-alpha.5', '--fail-behind')
    } catch (error) {
      failure = error as { status: number; stdout: string }
    }
    expect(failure?.status).toBe(1)
    expect(failure?.stdout).toContain('re-audit')
    expect(failure?.stdout).not.toMatch(/\?\s*$/m)
  })

  it('marks an alpha floor behind a later rc', () => {
    const fixture = mkdtempSync(join(tmpdir(), 'dsh-compat-report-'))
    try {
      mkdirSync(join(fixture, 'packages', 'mobile'), { recursive: true })
      writeFileSync(join(fixture, 'packages', 'mobile', 'package.json'), JSON.stringify({
        name: '@khorsheed/dsh-mobile',
        version: '0.2.2',
        dsh: { compat: { minHost: '0.3.0-alpha.1' } },
      }))
      const script = fileURLToPath(new URL('../scripts/compat-report.ts', import.meta.url))
      const output = execFileSync(process.execPath, [cli, script, '--host', '0.3.0-rc.2', '--offline'], { cwd: fixture, encoding: 'utf8' })
      expect(output).toMatch(/0\.3\.0-alpha\.1\s+-\s+behind/)
      expect(output).not.toContain('ahead')
    } finally {
      rmSync(fixture, { recursive: true, force: true })
    }
  })
})
