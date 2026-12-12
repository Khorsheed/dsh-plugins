import type { Context } from '@deepseek-ai/cordis'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { QuoteMenuInjected, QuoteMenuProps } from './contract.ts'
import { excerptOf } from '../types.ts'
import { IconCopyOutlineMedium, IconRightUpOutlineMedium } from './icons.tsx'
import css from './ChatActions.module.css'

interface SelectionActionOwnerProps {
  readonly readText: () => string | null
  readonly clearSelection: () => void
  readonly dismiss: () => void
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    'conversation.chat.selection-actions': {
      kind: 'list'
      scope: 'session'
      owner: SelectionActionOwnerProps
    }
  }
}

export type QuoteChatActionsProps = PropsRuntime<'conversation.chat.selection-actions'> & SelectionActionOwnerProps
  & Pick<QuoteMenuProps, 't' | 'useSessions'>
  & Pick<QuoteMenuInjected, 'sideChatAvailable' | 'addSideChatRef' | 'openSideChat' | 'copyText'>

/** Supplement the official conversation Quote action without duplicating its insert behavior. */
export function QuoteChatActions(props: QuoteChatActionsProps) {
  const { useSession, useSessions, readText, clearSelection, dismiss, t, sideChatAvailable, addSideChatRef, openSideChat, copyText } = props
  const sessionId = useSession(session => session.sessionId)
  const title = useSessions(sessions => sessions.byId[sessionId]?.displayTitle)
  const copy = (): void => {
    const text = readText()
    if (text === null) { dismiss(); return }
    clearSelection()
    dismiss()
    void copyText(text)
  }
  const sideChat = (): void => {
    const text = readText()
    if (text === null) { dismiss(); return }
    clearSelection()
    dismiss()
    void addSideChatRef(sessionId, { label: title ?? excerptOf(text), text }, title).then(ok => { if (ok) openSideChat(sessionId) })
  }
  return <>
    {sideChatAvailable() && <button type="button" className={css.action} onPointerDown={event => { event.preventDefault() }} onClick={sideChat}>
      <IconRightUpOutlineMedium />{t('menu.quoteToSideChat')}
    </button>}
    <button type="button" className={css.action} onPointerDown={event => { event.preventDefault() }} onClick={copy}>
      <IconCopyOutlineMedium />{t('menu.copy')}
    </button>
  </>
}

/** Register secondary actions into the official selection surface when it exists. */
export function registerQuoteChatInteraction(
  ctx: Context,
  face: () => Pick<QuoteMenuInjected, 'sideChatAvailable' | 'addSideChatRef' | 'openSideChat' | 'copyText'> = () => ({
    sideChatAvailable: () => false, addSideChatRef: async () => false, openSideChat: () => {}, copyText: async () => false,
  }),
): void {
  ctx.effect(() => ctx.slots.inject('conversation.chat.selection-actions', () => ctx.slots.register({
    name: 'conversation.chat.selection-actions',
    id: 'quote-selection-actions',
    locale: 'quote',
    inject: face,
  }, QuoteChatActions)), 'quote: Chat selection actions')
}
