import type { ClientRemote } from '@deepseek-ai/dsh-api-gateway/client'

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
  const abort = (): void => { void stream.dispose() }
  signal.addEventListener('abort', abort, { once: true })
  try {
    if (signal.aborted) return
    for await (const item of stream) {
      if (item.value.baseline) item.accept()
      yield item.value
    }
  } finally {
    signal.removeEventListener('abort', abort)
    await stream.dispose()
  }
}
