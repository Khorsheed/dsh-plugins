import type { Context } from '@deepseek-ai/cordis'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { QuoteMenuInjected, QuoteMenuProps } from './contract.ts'
import { IconCopyOutlineMedium } from './icons.tsx'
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
  & Pick<QuoteMenuProps, 't'>
  & Pick<QuoteMenuInjected, 'copyText'>

/** Add Copy without replacing the official Quote or Side conversation actions. */
export function QuoteChatActions(props: QuoteChatActionsProps) {
  const { readText, clearSelection, dismiss, t, copyText } = props
  const copy = (): void => {
    const text = readText()
    if (text === null) { dismiss(); return }
    clearSelection()
    dismiss()
    void copyText(text)
  }
  return <button type="button" className={css.action} onPointerDown={event => { event.preventDefault() }} onClick={copy}>
    <IconCopyOutlineMedium />{t('menu.copy')}
  </button>
}

/** Register secondary actions into the official selection surface when it exists. */
export function registerQuoteChatInteraction(
  ctx: Context,
  face: () => Pick<QuoteMenuInjected, 'copyText'> = () => ({ copyText: async () => false }),
): void {
  ctx.effect(() => ctx.slots.inject('conversation.chat.selection-actions', () => ctx.slots.register({
    name: 'conversation.chat.selection-actions',
    id: 'quote-selection-actions',
    locale: 'quote',
    inject: face,
  }, QuoteChatActions)), 'quote: Chat selection actions')
}
