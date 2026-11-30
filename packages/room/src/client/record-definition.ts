import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { roomEventOf } from '../records.ts'

/** Present official plugin records to the established conversation definitions. */
export function roomDefinition<State>(definition: ConversationNodeDefinition<State>): ConversationNodeDefinition<State> {
  return {
    ...definition,
    match: event => definition.match(roomEventOf(event as unknown as SessionEvent)),
    start: (context, match, reader) => definition.start(context, { ...match, event: roomEventOf(match.event as unknown as SessionEvent) }, reader),
    update: (context, match) => definition.update(context, { ...match, event: roomEventOf(match.event as unknown as SessionEvent) }),
  }
}
