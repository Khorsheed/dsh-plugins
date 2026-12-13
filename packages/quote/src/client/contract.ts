/**
 * Composed props contract for the community selection overlay on `shell.overlay`.
 * The same vertical menu covers Chat messages and arbitrary non-editable text.
 * Official Sidechat supplies the child Session and Sidebar, never the visual
 * selection surface or a second conversation store.
 *
 * `PropsRuntime` brings the seat's global standard kit (`useSessions` — the
 * menu is ROOT-scoped while quotation binds the currently selected main
 * session), and the business face is injected per registration. The selection
 * source is injected too: the real one listens at app level, and tests drive
 * a manual one without touching the real `window.getSelection()`.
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
import type { OfficialSideChatQuote } from './sidechat.ts'

/** Business face injected into the selection quote menu. */
export interface QuoteMenuInjected {
  /** The app-level selection source the menu subscribes to. */
  readonly selection: SelectionSource
  /** Whether the official Remote, Session and Sidebar faces can serve this source. */
  sideChatAvailable: (sessionId: SessionId) => boolean
  /**
   * Insert the quote into one session's composer draft (never sends): a
   * structured reference chip on hosts with the insert-reference seam (the
   * codec serializes it back to `block` at submit), the merged plain-text
   * blockquote otherwise. `chipLabel` is the chip's inline label (localized).
   */
  insertQuote: (sessionId: SessionId, block: string, chipLabel: string) => void
  /** Fork and seed an official side conversation, then open its official Sidebar tab. */
  openSideChat: (request: OfficialSideChatQuote) => Promise<boolean>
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
