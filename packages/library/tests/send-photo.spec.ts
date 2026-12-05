// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { sendConversationPhoto } from '../src/client/send-photo.ts'

const sessionId = 'session-1' as SessionId
const session = { prompt: vi.fn() }
const file = new File(['photo'], 'answer.png', { type: 'image/png' })

function bench(kind = 'success') {
  const draft = { id: 'new-photo' }
  const createDrafts = vi.fn(() => [draft])
  const releaseDraftAttachments = vi.fn()
  const sendSession = vi.fn(async () => ({ kind }))
  return { createDrafts, releaseDraftAttachments, sendSession }
}

describe('sendConversationPhoto', () => {
  it('sends only the new photo draft and releases nothing after host acceptance', async () => {
    const conversation = bench()
    await expect(sendConversationPhoto(conversation, session, sessionId, file, 'review this')).resolves.toBe(true)
    expect(conversation.createDrafts).toHaveBeenCalledWith(sessionId, [file])
    expect(conversation.sendSession).toHaveBeenCalledWith(session, 'review this', ['new-photo'], 'queue')
    expect(conversation.releaseDraftAttachments).not.toHaveBeenCalled()
  })

  it('releases the new draft when the host refuses the prompt', async () => {
    const conversation = bench('error')
    await expect(sendConversationPhoto(conversation, session, sessionId, file, 'review this')).resolves.toBe(false)
    expect(conversation.releaseDraftAttachments).toHaveBeenCalledWith([{ id: 'new-photo' }])
  })

  it('releases the new draft when sending fails', async () => {
    const conversation = bench()
    conversation.sendSession.mockRejectedValue(new Error('offline'))
    await expect(sendConversationPhoto(conversation, session, sessionId, file, 'review this')).resolves.toBe(false)
    expect(conversation.releaseDraftAttachments).toHaveBeenCalledWith([{ id: 'new-photo' }])
  })

  it('degrades without a live session or the send capability', async () => {
    const conversation = bench()
    await expect(sendConversationPhoto(conversation, undefined, sessionId, file, 'review this')).resolves.toBe(false)
    await expect(sendConversationPhoto({ createDrafts: conversation.createDrafts }, session, sessionId, file, 'review this')).resolves.toBe(false)
    expect(conversation.createDrafts).not.toHaveBeenCalled()
    expect(conversation.sendSession).not.toHaveBeenCalled()
  })
})
