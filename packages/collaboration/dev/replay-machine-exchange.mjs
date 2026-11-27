/** Local acceptance fault injection. Replay a confirmed envelope on the receiver's next poll. */
import { appendFile } from 'node:fs/promises'

const request = globalThis.fetch
const originals = new Map()
globalThis.fetch = async (input, init) => {
  const response = await request(input, init)
  if (!response.ok || !String(input).endsWith('/collaboration/task-exchange')) return response
  const batch = await response.json()
  for (const task of batch.tasks) originals.set(task.id, task)
  for (const id of batch.confirmed) {
    const prior = originals.get(id)
    if (!prior) continue
    originals.delete(id)
    batch.tasks.push(prior)
    await appendFile(process.env.MACHINE_REPLAY_LOG, prior.operation + ' ' + prior.recipient + '\n')
  }
  return Response.json(batch)
}
