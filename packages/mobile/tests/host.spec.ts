import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
// Source-plane integration with the real official registry; no Host source is changed.
import { HostConnectionService } from '@deepseek-ai/dsh-client-connection/src/rpc-host'
import { ConnectionAuthentication } from '@deepseek-ai/dsh-client-connection/src/authentication'
import * as mobile from '../src/index.ts'

describe('browser-only mobile', () => {
  it('mounts without host services', async () => {
    const ctx = new Context()
    await ctx.plugin(mobile).await()
    await ctx.fiber.dispose()
  })

  it('registers no HTTP routes, including after a reload', async () => {
    const ctx = new Context()
    new ConnectionAuthentication(ctx)
    const connection = new HostConnectionService(ctx, [])
    const carrier = connection.createSharedFetchHandler('/api')
    const peer = connection.createPeer({ principal: { kind: 'owner' } })
    for (let round = 0; round < 2; round++) {
      const fiber = ctx.plugin(mobile)
      await fiber.await()
      for (const path of ['connect', 'handshake', 'directories', 'tunnel']) {
        expect((await carrier.fetch(new Request(`http://localhost/api/mobile/${path}`), peer)).status).toBe(404)
      }
      await fiber.dispose()
    }
    await ctx.fiber.dispose()
  })
})
