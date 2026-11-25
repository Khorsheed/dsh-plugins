import type { ClientRemote } from '@deepseek-ai/dsh-api-gateway/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SharedBoardSync } from '../types.ts'
import type { CanvasRemote } from './contract.ts'

export type SharedBoardRemote = Omit<CanvasRemote, 'followSharedBoard'> & {
  readonly followSharedBoard: (sessionId: SessionId, signal: AbortSignal) => AsyncIterable<SharedBoardSync>
}

/** Add the supervised follow as an own property, never through the Remote proxy's set trap. */
export function withSharedBoardFollow(remote: CanvasRemote, follow: SharedBoardRemote['followSharedBoard']): SharedBoardRemote {
  const composed = Object.create(remote) as SharedBoardRemote
  Object.defineProperty(composed, 'followSharedBoard', {
    value: follow,
    configurable: true,
    enumerable: true,
    writable: true,
  })
  return composed
}

/** Supervise one baseline-first Remote stream, falling back to its raw iterable on older hosts. */
export async function* followRemote<Frame extends { readonly baseline: boolean }>(
  remote: ClientRemote,
  name: string,
  open: (signal: AbortSignal) => AsyncIterable<Frame>,
  signal: AbortSignal,
): AsyncIterable<Frame> {
  if (typeof remote.$stream !== 'function') {
    yield* open(signal)
    return
  }
  const stream = remote.$stream<Frame>({
    name,
    open,
    ended: accepted => accepted
      ? new Error(`${name} ended; polling resumes`)
      : new Error(`${name} ended before its baseline`),
  })
  try {
    for await (const item of stream) {
      if (item.value.baseline) item.accept()
      yield item.value
    }
  } finally {
    await stream.dispose()
  }
}
