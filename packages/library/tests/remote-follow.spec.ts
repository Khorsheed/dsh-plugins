import { describe, expect, it } from 'vitest'
import { RemoteStream, RemoteStreamCarrierError, type ClientRemote, type RemoteStreamOptions } from '@deepseek-ai/dsh-api-gateway/client'
import { followRemote } from '../src/client/remote-follow.ts'

function gateway(): ClientRemote {
  const connection = {
    generation: {
      getSnapshot: () => ({}),
      subscribe: () => () => {},
    },
  }
  return {
    $stream: <Frame,>(options: RemoteStreamOptions<Frame>) => new RemoteStream(connection as never, options),
  } as ClientRemote
}

describe('followRemote', () => {
  it('reopens after a physical carrier failure and accepts the new baseline', async () => {
    let opens = 0
    const controller = new AbortController()
    const stream = followRemote(gateway(), 'test', async function *(): AsyncIterable<{ baseline: boolean }> {
      opens += 1
      if (opens === 1) throw new RemoteStreamCarrierError('dropped')
      yield { baseline: true }
    }, controller.signal)
    for await (const frame of stream) {
      expect(frame.baseline).toBe(true)
      break
    }
    expect(opens).toBe(2)
  })

  it('uses the raw iterable when the host has no stream supervisor', async () => {
    const controller = new AbortController()
    const stream = followRemote({} as ClientRemote, 'test', async function *(): AsyncIterable<{ baseline: boolean }> {
      yield { baseline: true }
    }, controller.signal)
    for await (const frame of stream) expect(frame.baseline).toBe(true)
  })

  it('releases a supervised stream waiting for frames when the view closes', async () => {
    const controller = new AbortController()
    const stream = followRemote(gateway(), 'test', async function *(signal): AsyncIterable<{ baseline: boolean }> {
      yield { baseline: true }
      await new Promise<void>(resolve => {
        if (signal.aborted) resolve()
        else signal.addEventListener('abort', () => { resolve() }, { once: true })
      })
    }, controller.signal)[Symbol.asyncIterator]()
    expect(await stream.next()).toMatchObject({ value: { baseline: true }, done: false })
    const next = stream.next()
    controller.abort()
    expect(await Promise.race([next, new Promise(resolve => { setTimeout(resolve, 100, 'stream still open') })])).toMatchObject({ done: true })
  })
})
