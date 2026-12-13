/**
 * Composed props contract for the arbitrary-selection overlay on `shell.overlay`.
 * Official Chat interaction sources use the native Quote action, the optional
 * official Side conversation action, and this package's Copy action instead of
 * this menu.
 *
 * Spelled structurally: `PropsRuntime` brings the seat's global standard kit
 * (`useSessions` — the menu is ROOT-scoped while quotation binds the currently
 * selected main session), and the business face is injected per registration,
 * so no seat-owner share leaks into the contract. The selection source rides
 * the injected face too: the real one listens at app level, and tests drive a
 * manual one — component tests never touch the real `window.getSelection()`.
 *
 * @module @khorsheed/dsh-quote/client
 */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
// Type-only: pulls ui-session's GlobalStandardProps merge (useSessions).
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
// Type-only: pulls the ui-layout frame's SlotMap merge ('shell.overlay').
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from './locales.ts'
import type { QuoteActionFeed } from './registry.ts'
import type { SelectionSource } from './selection.ts'

/** Business face injected into the selection quote menu. */
export interface QuoteMenuInjected {
  /** The app-level selection source the menu subscribes to. */
  readonly selection: SelectionSource
  /**
   * Insert the quote into one session's composer draft (never sends): a
   * structured reference chip on hosts with the insert-reference seam (the
   * codec serializes it back to `block` at submit), the merged plain-text
   * blockquote otherwise. `chipLabel` is the chip's inline label (localized).
   */
  insertQuote: (sessionId: SessionId, block: string, chipLabel: string) => void
  /** Copy text to the host clipboard (the official writeClipboard helper). */
  copyText: (text: string) => Promise<boolean>
  /**
   * Contributed actions (the `ctx.quoteActions` registry's read face): the
   * menu subscribes and renders these rows after the built-ins, each gated
   * by its own `available`. An empty registry costs nothing.
   */
  readonly actions: QuoteActionFeed
}

/** Full props of the selection quote menu. */
export type QuoteMenuProps =
  PropsRuntime<'shell.overlay'>
  & InjectFace<QuoteMenuInjected>
  & PropsLocale<'quote'>
