import { clientBundle } from '../../../../build/tsdown.client.ts'

export default clientBundle('@khorsheed/dsh-room-multi-host-probe', ['src/index.ts'], {
  lib: { deps: { neverBundle: [/^@deepseek-ai\//, /^@khorsheed\//] } },
})
