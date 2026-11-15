import { dshTestConfig } from '../../build/vitest.ts'
import { homedir } from 'node:os'
import { join } from 'node:path'

const config = dshTestConfig()
// The production plugin uses public host services; only this integration-test fixture is source-owned.
Object.assign(config.resolve!.alias!, {
  'collaboration-session-test-controller': join(process.env.DSH_HARNESS ?? join(homedir(), 'code/deepseek-harness'), 'packages/api/session-controller/tests/test-remote.ts'),
})
export default config
