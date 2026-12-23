// Local model for --discovery. Exercise the actual tool loop with deterministic decisions.
import { join } from 'node:path'
const { LlmAdapter } = await import(join(process.env.DSH_HARNESS, 'packages/llm/llm/lib/index.js'))

export const name = 'workbench-discovery-mock'
export const inject = ['llm']

export function apply(ctx) {
  ctx.llm.registerAdapter(['mock'], new class extends LlmAdapter {
    async listModels(provider) { return [{ provider, id: 'mock', name: 'Mock', inputModalities: ['text'] }] }
    async *stream({ messages, tools }) {
      const probe = messages.some(row => row.role === 'user' && JSON.stringify(row.content).includes('线性代数第二章'))
      const personal = tools?.some(tool => tool.name === 'personal_projects')
      if (probe !== Boolean(personal)) throw Error('Discovery tools missing or exposed to another preset')
      if (probe) {
        const results = messages.filter(row => row.role === 'tool').map(row => {
          const text = row.content[0].text
          try { return JSON.parse(text) } catch { throw Error('Unexpected result ' + text.slice(0, 200)) }
        })
        const [catalog, outline, search, recent, exact] = results
        const book = catalog?.items.find(item => item.detail?.includes('Introduction to Linear Algebra'))
        const hit = search?.messages?.find(item => item.session.id === book?.sessionIds[0])
        if (catalog && (!book || catalog.unavailable.length || catalog.modes.length !== 7 ||
            !['writing', 'dev', 'assets', 'video', 'gamedev'].every(mode => catalog.items.some(row => row.mode === mode)))) {
          throw Error('Unexpected catalog ' + JSON.stringify(catalog))
        }
        if (outline && outline.items[0]?.outline.items[0]?.title !== 'Solving Linear Equations') throw Error('Wrong chapter')
        if (search && !hit) throw Error('No cross-workspace hit ' + JSON.stringify(search))
        if (recent && !recent.items.some(item => item.seq === hit.seq)) throw Error('Missing message')
        if (exact && !exact.text.includes('消元法')) throw Error('Unexpected message')
        const call = [
          ['personal_projects', {}],
          ['personal_projects', { mode: 'learning', id: book?.id, chapter: 2 }],
          ['personal_sessions', { query: '消元法' }],
          ['personal_sessions', { sessionId: hit?.session.id }],
          ['personal_sessions', { sessionId: hit?.session.id, seq: hit?.seq }],
        ][results.length]
        if (call) {
          const block = { type: 'tool-call', id: 'test-' + results.length, name: call[0], arguments: JSON.stringify(call[1]) }
          yield { type: 'block-start', index: 0, blockType: 'tool-call' }
          yield { type: 'tool-call-delta', index: 0, id: block.id, name: block.name, argumentsDelta: block.arguments }
          yield { type: 'block-end', index: 0, block }
          yield { type: 'finish', reason: { kind: 'tool-calls' } }
          return
        }
      }
      const text = probe ? 'discovery-verified' : '本地固定回复'
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  })
}
