import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** The conversation service slice used by plugin-owned photo messages. */
export interface PhotoConversation {
  createDrafts?(sessionId: SessionId, files: readonly File[]): readonly { id: unknown }[]
  releaseDraftAttachments?(drafts: readonly { id: unknown }[]): void
  sendSession?(
    session: unknown,
    text: string,
    attachmentIds: readonly unknown[],
    mode: 'queue',
  ): Promise<{ readonly kind: string }>
}

/**
 * Send only a plugin-created photo, leaving the composer's existing text and attachments untouched.
 * @param conversation - conversation service, probed structurally.
 * @param session - live session accepting the prompt.
 * @param sessionId - session that owns the new draft attachment.
 * @param file - photo to send.
 * @param text - accompanying prompt.
 * @returns whether the host accepted the prompt; unaccepted drafts are released.
 */
export async function sendConversationPhoto(
  conversation: PhotoConversation | undefined,
  session: unknown,
  sessionId: SessionId,
  file: File,
  text: string,
): Promise<boolean> {
  if (session === undefined || conversation?.createDrafts === undefined || conversation.sendSession === undefined) return false
  let drafts: readonly { id: unknown }[]
  try {
    drafts = conversation.createDrafts(sessionId, [file])
  } catch {
    return false
  }
  let accepted = false
  try {
    const outcome = await conversation.sendSession(session, text, drafts.map(draft => draft.id), 'queue')
    accepted = outcome.kind === 'success'
    return accepted
  } catch {
    return false
  } finally {
    if (!accepted) conversation.releaseDraftAttachments?.(drafts)
  }
}
