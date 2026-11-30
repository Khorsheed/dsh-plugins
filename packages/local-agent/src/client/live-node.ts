/** Public Conversation definition: transient presentation yields to the native final message. */
import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ChatConversationViewNode } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { LocalAgentStreamCheckpoint } from '../types.ts'

export interface MemberLiveNodeData extends LocalAgentStreamCheckpoint {
  readonly seq: number
  readonly settled: boolean
}

declare module '@deepseek-ai/dsh-client-ui-chat/client' {
  interface ChatNodeDataMap {
    'local-agent-stream': MemberLiveNodeData
  }
}

function eventType(type: string): string {
  return type.startsWith('plugin:local-agent/') ? type.slice('plugin:'.length) : type
}

export const memberLiveDefinition: ConversationNodeDefinition<MemberLiveNodeData> = {
  kind: 'local-agent-stream',
  target: 'chat',
  match(event) {
    const type = eventType(event.type)
    if (type === 'local-agent/stream') {
      const data = event.data as LocalAgentStreamCheckpoint
      return { id: data.id, role: data.opening ? 'start' : 'update' }
    }
    if (type === 'assistant/message') return { id: `${(event.data as { turn: number }).turn}:${(event.data as { step: number }).step}`, role: 'update' }
    return null
  },
  start(_context, match) {
    if (eventType(match.event.type) !== 'local-agent/stream') throw new Error('stream anchor required')
    const checkpoint = match.event.data as LocalAgentStreamCheckpoint
    return { ...checkpoint, seq: match.event.seq, settled: checkpoint.closed === true }
  },
  update(context, match) {
    const type = eventType(match.event.type)
    if (type === 'assistant/message') return { ...context.state, settled: true }
    if (type !== 'local-agent/stream') return context.state
    const checkpoint = match.event.data as LocalAgentStreamCheckpoint
    return { ...context.state, ...checkpoint, settled: context.state.settled || checkpoint.closed === true, text: checkpoint.append ? context.state.text + checkpoint.text : checkpoint.text }
  },
  buildViewNode(context) {
    if (context.state === undefined) return null
    const node: ChatConversationViewNode = {
      key: context.key, kind: 'local-agent-stream', id: context.id, target: 'chat',
      anchorSeq: context.state.seq, location: context.start?.location ?? { kind: 'unresolved' },
      visibility: context.state.settled ? 'hidden' : 'visible', data: context.state,
    }
    return node
  },
}
