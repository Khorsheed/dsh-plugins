import { randomUUID } from 'node:crypto'
import type { DelegationRun, EvalDelegationOptions, LocalAgentFace } from '../src/faces.ts'

type Start = (parentSessionId: string, provider: string, prompt: Array<{ type: 'text'; text: string }>, options?: EvalDelegationOptions) => Promise<DelegationRun>

export function runEntry(start: Start, resume?: Start): LocalAgentFace['run'] {
  return async request => {
    const options = {
      ...request.member.create,
      label: request.label,
      signal: request.signal,
      onProgress: request.on?.progress,
    }
    const input = typeof request.input === 'function' ? await request.input() : request.input
    const run = request.member.create === undefined && resume !== undefined
      ? await resume(request.parentSessionId, request.provider, request.member.childSessionId, input, options)
      : await start(request.parentSessionId, request.provider, input, options)
    return { executionId: randomUUID(), started: Promise.resolve(run), settled: Promise.resolve({}) }
  }
}
