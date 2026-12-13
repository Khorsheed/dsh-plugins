/**
 * Quote Chat messages and arbitrary non-editable text through one community
 * vertical menu. The official keyed Chat quotation surface is shadowed by its
 * public priority so it cannot duplicate this menu. Official Sidechat supplies
 * fork, Session history and the right-Sidebar resource; this package supplies
 * its own attribution, formula projection and reference chip to that child.
 * Every optional capability is probed through deferred slot/service injection.
 * The DOM reader disappears silently on older hosts or a changed page structure.
 * @module @khorsheed/dsh-quote/client
 */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
// Type-only: pulls the ctx.slots service merge.
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: pulls the ctx.locale service merge.
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: pulls the ctx.sessions service merge (ISessions).
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
// Type-only: pulls the conversation service merge (ctx.conversation / the input machine).
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
// Type-only: pulls the ui-layout frame's SlotMap merge ('shell.overlay').
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import { writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives'
import { mergedQuoteDraft } from '../types.ts'
import { registerQuoteChatInteraction } from './chat-interaction.tsx'
import type { QuoteMenuInjected } from './contract.ts'
import { en, NS, zh } from './locales.ts'
import {
  createQuotePreviewStore, createQuoteTriggerSource, insertQuoteChip, removeQuoteChip,
  type QuoteBailScope, type QuoteDeleteScope, type QuoteInputSnapshot, type QuoteInputTriggersMirror,
} from './reference.ts'
import { arrivedBlocks, restoreQuoteChips } from './restore.ts'
import { QuoteActionRegistryRuntime } from './registry.ts'
import { createSelectionSource } from './selection.ts'
import { officialSideChatAvailable, openOfficialSideChat } from './sidechat.ts'
import { mainSessionId, SelectionQuoteMenu } from './SelectionMenu.tsx'
import { QuotePreview } from './QuotePreview.tsx'
import { QuoteTextNode } from './QuoteTextNode.tsx'
import { quoteTextRule } from './usertext.ts'

export { SelectionQuoteMenu } from './SelectionMenu.tsx'
export { QuoteActionRegistryRuntime } from './registry.ts'
export type {
  QuoteActionContribution, QuoteActionFeed, QuoteActionRegistry, QuoteActionTarget, ResolvedQuoteAction,
} from './registry.ts'
export { classifySelection, createSelectionSource, QUOTE_REF_ATTR, QUOTE_SOURCE_ATTR } from './selection.ts'
export type { RootedSelectionSource, SelectionRect, SelectionSnapshot, SelectionSource } from './selection.ts'
export type { QuoteMenuInjected, QuoteMenuProps } from './contract.ts'
export type { OfficialSideChatQuote } from './sidechat.ts'

/** Required services: slots and the locale. */
export const inject = ['slots', 'locale']

/**
 * Client plugin body: register the dictionaries, then the overlay entry and
 * its injected business face.
 * @param ctx - client root context.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  const disposers: Array<() => Promise<void>> = []
  // The contribution registry leads the apply: provided before any other
  // step, a consumer plugin applying right after this one already probes it
  // successfully. The cordis fiber owns the provide's lifetime (the
  // ui-shortcuts `ctx.shortcuts` precedent) — no manual disposal.
  const registry = new QuoteActionRegistryRuntime(error => ctx.logger.error(error))
  ctx.provide('quoteActions', registry)
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'quote: dictionaries')

  // The quote chip codec rides a headless trigger source on the input-trigger
  // service: the submit-time serializer resolves codecs by source name, so the
  // source must exist for any chip we insert to send at all. The registration
  // rides a deferred inject arm — mount order between client plugins is
  // unconstrained, so a one-shot ctx.get probe misreads a not-yet-applied
  // service as absent (the room uiConversation precedent); a composition
  // without the service never fires the arm, and every insert falls back to
  // plain text. codecMounted flips with the arm's effect, so a click never
  // inserts a chip whose codec is gone; a duplicate-name throw is a
  // composition error and degrades the same way. The source also carries the
  // chip-click preview: openReference decodes the ref and shows the full
  // quote on the overlay card below, anchored to the recorded pointer
  // position (openReference carries no coordinates, so the card floats beside
  // the click via this capture-phase record).
  const previewStore = createQuotePreviewStore()
  const removeQuote = (sessionId: SessionId, ref: string): boolean => {
    const scope = ctx.get('sessions')?.scope(sessionId)
    if (scope === undefined) return false
    const input = scope.get('conversation')?.input.for(scope)
    if (input === undefined) return false
    const removed = removeQuoteChip(scope as unknown as QuoteDeleteScope, input, ref)
    if (removed) input.focus()
    return removed
  }
  let lastPointer: { readonly x: number; readonly y: number } | undefined
  const onPointerDown = (event: PointerEvent): void => {
    lastPointer = { x: event.clientX, y: event.clientY }
  }
  window.addEventListener('pointerdown', onPointerDown, { capture: true })
  disposers.push(async () => { window.removeEventListener('pointerdown', onPointerDown, { capture: true }) })
  let codecMounted = false
  ctx.inject(['inputTriggers'], (lctx) => {
    lctx.effect(() => {
      try {
        const service = lctx.get('inputTriggers') as QuoteInputTriggersMirror | undefined
        if (service === undefined) return () => {}
        const disposeSource = service.registerSource(createQuoteTriggerSource((data, session, reference) => {
          previewStore.show(data, lastPointer, () => removeQuote(session.sessionId, reference.ref))
        }))
        codecMounted = true
        return () => {
          codecMounted = false
          disposeSource()
        }
      } catch (error) {
        ctx.logger.error(error)
        return () => {}
      }
    }, 'quote: trigger source')
  })

  // The chip-click preview card: a second entry on the same frame-wide
  // overlay seat as the selection menu (a host without the seat mounts
  // neither; a host without the chip seam never opens it).
  ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay',
    id: 'quote-preview',
    order: 170,
    locale: NS,
    inject: () => ({ preview: previewStore }),
  }, QuotePreview)), 'quote: preview card')

  // The transcript half: sent user messages keep the block's wire form, and
  // this rule + keyed renderer pair turns it into the styled card. The rule
  // registration rides the same deferred-arm pattern (mount order is
  // unconstrained); a composition without the userText registry keeps the raw
  // wire text, as does a declined duplicate registration.
  ctx.inject(['uiConversation'], (lctx) => {
    lctx.effect(() => {
      try {
        const disposeRule = lctx.uiConversation.userText.register(quoteTextRule)
        return () => { disposeRule() }
      } catch (error) {
        ctx.logger.error(error)
        return () => {}
      }
    }, 'quote: user-text rule')
  })
  ctx.slots.inject('conversation.user.text.node', () => ctx.slots.register({
    name: 'conversation.user.text.node',
    key: 'quote-block',
    locale: NS,
  }, QuoteTextNode))

  // Both current-chat and official-sidechat insertion use the same community
  // chip and attribution. The caller supplies the real Session scope; no draft
  // is addressed through an inferred context key.
  const insertQuoteIntoScope = (scope: Context, block: string, chipLabel: string): boolean => {
    const input = scope.get('conversation')?.input.for(scope)
    if (input === undefined) return false
    if (codecMounted && insertQuoteChip(scope as unknown as QuoteBailScope, input, block, chipLabel)) return true
    input.setDraft(mergedQuoteDraft(input.state.getSnapshot().draft, block))
    return true
  }
  const insertQuote = (sessionId: SessionId, block: string, chipLabel: string): void => {
    const scope = ctx.get('sessions')?.scope(sessionId)
    if (scope !== undefined) insertQuoteIntoScope(scope, block, chipLabel)
  }

  // Quote blocks that arrive whole in the current session's draft (a
  // withdrawal's refill, an edit, a paste) turn back into chips (restore.ts).
  // The watcher follows the main-view session; every write it makes rides
  // the same insert seam as 引用到当前会话, so it only runs while the codec
  // is mounted, and a re-entrant notification from its own insert is ignored.
  // It rides a deferred inject arm on `sessions` — this plugin does not
  // inject it, so an apply-time probe can run before the service exists —
  // and retries briefly while a fresh session's input is not wired yet.
  const chipLabel = ctx.locale.bind(NS)
  ctx.inject(['sessions'], (lctx) => {
    const sessions = lctx.get('sessions')
    if (sessions === undefined) return
    let watched: { readonly id: SessionId; readonly stop: () => void } | undefined
    let retry: ReturnType<typeof setTimeout> | undefined
    let attempts = 0
    const watchCurrent = (): void => {
      const current = mainSessionId(sessions.list.getSnapshot())
      if (watched !== undefined && watched.id === current) return
      watched?.stop()
      watched = undefined
      if (retry !== undefined) clearTimeout(retry)
      retry = undefined
      if (current === undefined) return
      const scope = sessions.scope(current)
      const input = scope?.get('conversation')?.input.for(scope)
      if (scope === undefined || input === undefined) {
        if (attempts < 20) {
          attempts += 1
          retry = setTimeout(watchCurrent, 250)
        }
        return
      }
      attempts = 0
      let previous = input.state.getSnapshot().draft
      let restoring = false
      const stop = input.state.subscribe(() => {
        if (restoring) return
        const snapshot = input.state.getSnapshot() as QuoteInputSnapshot
        const blocks = codecMounted ? arrivedBlocks(previous, snapshot.draft, snapshot.occurrences) : []
        previous = snapshot.draft
        if (blocks.length === 0) return
        // Out of the store's own notification: the insert publishes again.
        queueMicrotask(() => {
          restoring = true
          try {
            restoreQuoteChips(scope as unknown as QuoteBailScope, () => input.state.getSnapshot() as QuoteInputSnapshot, blocks,
              label => chipLabel('chip.label', { label }))
          } catch (error) {
            ctx.logger.error(error)
          } finally {
            restoring = false
            previous = input.state.getSnapshot().draft
          }
        })
      })
      watched = { id: current, stop }
    }
    lctx.effect(() => {
      const stopList = sessions.list.subscribe(() => { attempts = 0; watchCurrent() })
      watchCurrent()
      return () => {
        stopList()
        if (retry !== undefined) clearTimeout(retry)
        watched?.stop()
        watched = undefined
      }
    }, 'quote: draft chip restore')
  })

  const sideChatController = new AbortController()
  disposers.push(async () => { sideChatController.abort() })
  const face = (): QuoteMenuInjected => ({
    selection: createSelectionSource(window),
    sideChatAvailable: sessionId => officialSideChatAvailable(ctx, sessionId),
    insertQuote,
    openSideChat: request => openOfficialSideChat(ctx, request, insertQuoteIntoScope, sideChatController.signal,
      message => ctx.logger.warn(message)),
    copyText: writeClipboard,
    actions: registry,
  })

  registerQuoteChatInteraction(ctx)

  // The selection quote menu on the frame-wide overlay layer (root scope;
  // degrades silently on a host without the seat — the plugin then adds no
  // surface at all).
  ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay',
    id: 'quote-selection',
    order: 160,
    locale: NS,
    inject: face,
  }, SelectionQuoteMenu)), 'quote: selection menu')

  return async () => {
    await Promise.all(disposers.map(dispose => dispose()))
  }
}
