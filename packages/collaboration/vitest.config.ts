import { dshTestConfig } from '../../build/vitest.ts'
import { configDefaults } from 'vitest/config'
import { homedir } from 'node:os'
import { join } from 'node:path'

const config = dshTestConfig()
// Game fixtures contain browser checks written for the game's test runner.
config.test = { ...config.test, exclude: [...(config.test?.exclude ?? configDefaults.exclude), 'dev/lib/**'] }
// The production plugin uses public host services; only this integration-test fixture is source-owned.
Object.assign(config.resolve!.alias!, {
  'collaboration-session-test-controller': join(process.env.DSH_HARNESS ?? join(homedir(), 'code/deepseek-harness'), 'packages/api/session-controller/tests/test-remote.ts'),
})
export default config
