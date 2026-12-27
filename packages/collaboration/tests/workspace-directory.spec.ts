import { describe, expect, it } from 'vitest'
import { mainWorkspaceDirectory } from '../src/workspace-directory.ts'

describe('workspace directory compatibility', () => {
  it('reads the default environment main directory on host 0.4', () => {
    const registry = { environments: { mainDirectory: (id: string) => id === 'env-1' ? '/work/project' : undefined } }
    expect(mainWorkspaceDirectory(registry, { defaultEnvironmentId: 'env-1' })).toBe('/work/project')
    expect(mainWorkspaceDirectory(registry, { defaultEnvironmentId: 'missing' })).toBeUndefined()
  })

  it('retains the old workspace path fallback', () => {
    expect(mainWorkspaceDirectory(undefined, { path: '/work/legacy', defaultEnvironmentId: 'env-1' })).toBe('/work/legacy')
    expect(mainWorkspaceDirectory({}, {})).toBeUndefined()
  })
})
