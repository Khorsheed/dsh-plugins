/** Keyless protocol fixture. The result comes from the actual tool read on the target host. */
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
const roomRequire = createRequire(new URL('../../room/package.json', import.meta.url))
const { LlmAdapter, ToolCallId } = await import(pathToFileURL(roomRequire.resolve('@deepseek-ai/dsh-llm')).href)
class WorkspaceFixture extends LlmAdapter {
  async *stream({ messages }) {
    const index = messages.findLastIndex((m) => m.role === 'user' && m.source?.kind === 'user')
    const tool = messages.slice(index + 1).findLast((m) => m.role === 'tool')
    if (!tool && messages[index]?.content.some((b) => b.type === 'text' && b.text.includes('package.json'))) {
      const args = JSON.stringify({ path: 'packages/room/package.json' }),
        id = ToolCallId('read-' + index)
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: 0, id, name: 'read_workspace_text', argumentsDelta: args }
      yield {
        type: 'block-end',
        index: 0,
        block: { type: 'tool-call', id, name: 'read_workspace_text', arguments: args },
      }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    const text = tool
      ? tool.content
          .filter((b) => b.type === 'text')
          .map((b) => b.text)
          .join('')
      : 'Fixture ready'
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}
export const inject = ['llm']
export function apply(ctx) {
  ctx.llm.registerAdapter(['task-lab'], new WorkspaceFixture())
}
