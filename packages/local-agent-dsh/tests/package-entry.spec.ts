import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

describe('published provider entry', () => {
  it('loads the built provider through native Node without a TypeScript loader or token-meter resolution', () => {
    const entry = new URL('../lib/index.js', import.meta.url)
    const source = readFileSync(fileURLToPath(entry), 'utf8')
    expect(source).not.toContain('from "@deepseek-ai/dsh-token-meter/src/usage-projection.ts"')
    expect(execFileSync(process.execPath, ['-e', `import(${JSON.stringify(entry.href)}).then(() => process.stdout.write('OK'))`], { encoding: 'utf8' })).toBe('OK')
  })
})
