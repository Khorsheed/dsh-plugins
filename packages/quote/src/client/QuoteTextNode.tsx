/**
 * The quote-block transcript card (`conversation.user.text.node`, key
 * 'quote-block'): the styled rendering of a quote-anything block in a sent
 * user message. The UserText pipeline renders nodes inside an inline span,
 * so the card is a span with block presentation — valid inline content.
 *
 * @module @khorsheed/dsh-quote/client
 */
import type { ReactNode } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
// Type-only: pulls this plugin's UserTextDataMap merge ('quote-block').
import { unquoteLine } from './usertext.ts'
import type {} from './locales.ts'
import { QuoteMathText } from './math.tsx'
import css from './QuoteTextNode.module.css'

/** Full props of the 'quote-block' keyed user-text node renderer. */
export type QuoteTextNodeProps =
  PropsRuntime<'conversation.user.text.node', 'quote-block'>
  & PropsLocale<'quote'>

/** The quote-block transcript card. */
export function QuoteTextNode({ node, t }: QuoteTextNodeProps): ReactNode {
  const lines = node.data.text.split('\n')
  // The attribution line closes the wire block; the card renders the source
  // row itself, localized to the CURRENT locale (the wire line keeps the
  // insertion-time locale). A bare quote (no declared source or session
  // title) has no source to name, so the card is the body alone; a located
  // one keeps its locator on hover.
  const body = lines.slice(0, -1).map(unquoteLine).join('\n')
  const { label, ref } = node.data
  return (
    <span className={css.quote}>
      <span className={css.body}><QuoteMathText text={body} /></span>
      {label !== undefined && <span className={css.source} title={ref}>{t('card.source', { label })}</span>}
    </span>
  )
}
