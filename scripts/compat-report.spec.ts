import { execFileSync } from 'node:child_process'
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
})
