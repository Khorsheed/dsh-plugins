import { clientBundle } from '../../build/tsdown.client.ts'

export default clientBundle('@khorsheed/dsh-local-agent-dsh', [
  'lib/types/index.js',
  'lib/types/provision.js',
  'lib/types/tool.js',
], {
  lib: {
    deps: { alwaysBundle: [/@deepseek-ai\/dsh-token-meter/] },
  },
})
