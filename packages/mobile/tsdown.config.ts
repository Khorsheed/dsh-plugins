import { clientBundle } from '../../build/tsdown.client.ts'

export default clientBundle('@khorsheed/dsh-mobile', ['lib/types/index.js', 'lib/types/tunnel-sidecar.js'], { splitChunks: true })
