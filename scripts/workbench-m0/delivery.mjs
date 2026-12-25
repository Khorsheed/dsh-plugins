// Deterministic decisions only. Both sessions run the real agent loop, Room and Library tools.
import { join } from 'node:path'
const { LlmAdapter } = await import(join(process.env.DSH_HARNESS, 'packages/llm/llm/lib/index.js'))

export const name = 'workbench-delivery-mock'
export const inject = ['llm']

function next(messages, tools) {
  const input = JSON.stringify(messages.filter(m => m.role === 'user').map(m => m.content))
  const outputs = messages.filter(m => m.role === 'tool').map(m => m.content[0].text)
  if (input.includes('告诉我当前试卷')) {
    const latest = messages.findLast(msg => msg.role === 'user' && JSON.stringify(msg.content).includes('告诉我当前试卷'))
    const text = latest.content.map(b => b.text).join('')
    if (!text.includes('【工作台 · 学习') || !text.includes('试卷 q_') || text.includes('Solving Linear Equations')) throw Error('missing exact quiz')
    return '已识别当前试卷'
  }
  if (input.includes('Help reply from')) return '测验已交付'
  if (input.includes('Help request from')) {
    if (input.includes('数学乙') || input.includes('【工作台')) throw Error('unrelated reference reached worker')
    if (!tools.some(tool => tool.name === 'library_quiz') || !input.includes('bridge-vector-numpy')) throw Error('missing station')
    if (outputs.length) {
      if (!outputs.at(-1).includes('⟦dsh-nav⟧')) throw Error(outputs.at(-1))
      return '已保存衔接站测验'
    }
    return ['library_quiz', { node: 'bridge-vector-numpy', questions: [
      { kind: 'choice', prompt: '向量 (3, 4, 0) 的模长是多少？', options: ['5', '7'], answer: '5' },
    ] }]
  }
  if (!input.includes('衔接站出题')) return '本地固定回复'
  if (!input.includes('【工作台 · 学习 · 数学乙') || input.includes('Solving Linear Equations')) throw Error('unexpected desk reference')
  if (!tools.some(tool => tool.name === 'personal_task')) throw Error('task tool unavailable')
  if (!outputs.length) return ['personal_projects', { mode: 'learning' }]
  const book = JSON.parse(outputs[0]).items.find(row => row.detail.includes('Linear Algebra'))
  if (!book?.canDelegate) throw Error('book unavailable')
  if (outputs.length === 1) return ['personal_projects', { mode: 'learning', id: book.id }]
  if (outputs.length === 2) {
    const details = JSON.parse(outputs[1]).items[0]
    if (details.outline || details.context.station.lesson) throw Error('unrequested chapter list or lesson')
    const station = details.context.station
    if (station.id !== 'bridge-vector-numpy') throw Error('wrong station')
    return ['personal_task', { mode: 'learning', id: book.id, station: station.id }]
  }
  return outputs.at(-1)
}

export function apply(ctx) {
  ctx.llm.registerAdapter(['mock'], new class extends LlmAdapter {
    async listModels(provider) { return [{ provider, id: 'mock', name: 'Mock', inputModalities: ['text'] }] }
    async *stream({ messages, tools }) {
      const result = next(messages, tools)
      if (typeof result === 'string') {
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text: result }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: result } }
        yield { type: 'finish', reason: { kind: 'stop' } }
        return
      }
      const [name, args] = result
      const block = { type: 'tool-call', id: crypto.randomUUID(), name, arguments: JSON.stringify(args) }
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: 0, id: block.id, name, argumentsDelta: block.arguments }
      yield { type: 'block-end', index: 0, block }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
    }
  }())
}
