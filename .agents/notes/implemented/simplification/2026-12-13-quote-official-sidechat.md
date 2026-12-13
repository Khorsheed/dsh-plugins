# Agent Note: Quote adopts official SideChat and removes its legacy bridge

Status: implemented

English | [中文](2026-12-13-quote-official-sidechat.zh.md)

## Problem

The [unpublished community SideChat package was retired](2026-11-30-retire-sidechat.md), but Quote retained its optional `quote.addRef` Remote and a host probe for `ctx.sideChat.openWith`. Official SideChat mounts a `remote.sidechat` namespace, so Quote could show its old action after the official plugin was installed even though the retired provider could not fulfill it. Host 0.3.0-alpha.1 now also provides the complete main-conversation flow: select message text, fork a side conversation, pre-fill its composer with the quote, and open the official right Sidebar.

Keeping the old branch therefore produces a duplicate, nonfunctional gesture rather than compatibility. Replacing all of Quote would instead discard attributed arbitrary selections, formula projection, reference chips, sent quote cards, Copy, and third-party selection actions.

## Decision

The [follow-up community-UI integration](../feature/2026-12-14-community-quote-official-sidechat.md) keeps the Remote removal and official Sidechat backend but restores the community vertical Quote menu in Chat. The only-Copy presentation below was an intermediate acceptance result, not the final ownership decision.

Quote is a pure UI plugin with an empty Host entry for installation and client discovery. Remove its Remote service, `/remote` and `/typert` exports, generation entry, wire-only types and dependencies, side-chat menu actions, and their tests. The `/types` export retains composer and reference-chip helpers.

Official Quote owns message quotation. Separately installed official experimental `@deepseek-ai/dsh-client-ui-sidechat` owns side-conversation creation, initial quotation, child Sessions, Sidebar tabs, and history. Community Quote contributes only Copy to the official selection-action seat and leaves both official entries mounted in either load order.

Outside official Chat interaction sources, the community overlay keeps Quote to current chat, Copy, and contributed actions. It does not claim a direct side-chat route for file or article selections; that broader cross-context contract needs its own requirements and official-API review. The official plugin is neither mounted nor required by Quote. Older hosts keep the existing community quotation fallbacks, but there is no legacy SideChat implementation to retain.

This follow-up narrows the [earlier selection-ownership decision](../feature/2026-12-13-official-sdk-preset-selection.md): official SideChat replaces the old optional bridge inside Chat rather than receiving another community session store.

## Alternatives considered

- **Adapt `quote.addRef` to official `sidechat.fork`.** Rejected for message selections: the official plugin already implements creation, draft insertion, tab placement, persistence, and return-to-main quotation. A parallel adapter would duplicate lifecycle behavior and still leave two side-chat actions.
- **Keep both old and new SideChat integrations.** Rejected: no supported old provider exists, and the old probe can expose a gesture that only refuses the click. Ordinary Quote keeps its old-host fallbacks; retired SideChat does not.
- **Restore every arbitrary-context SideChat feature now.** Rejected: official message selection does not establish the retired package's generic context, prompt, tool, and canvas contracts. This change deliberately does not promise file or article to SideChat delivery.

## Consequences

Users install official SideChat separately to obtain the native message-to-side-conversation flow. Quote remains independently installable and loses no current-chat quotation, arbitrary-selection, formula, attribution, Copy, or extension capability.

The obsolete public `quote` Remote namespace and its wire types are removed rather than kept as a dead compatibility surface. Quote never owned SideChat journals, so this source cleanup deletes no conversation data. Official SideChat remains experimental and is absent from the default profile unless explicitly installed. No baseline upgrade, production deployment, npm publication, or push is implied.

## Testing

A clean Node 24 build against host 0.3.0-alpha.1 passes after deleting previous Quote build outputs; the resulting `lib/` has no typert artifacts or legacy Remote references. All 105 Quote tests pass, including both official/community registration orders, preservation of official Quote and SideChat actions, community-only disposal, invalid-selection Copy behavior, and the unchanged arbitrary-selection routes. The lockfile removes only the dependencies used by the deleted bridge.

The real browser composition installs official SideChat through its own package patch. Acceptance verifies exactly official Quote text, official Side conversation, and community Copy in the message-selection pill; the selected text in the child draft without auto-send; follow-up typing; a fixed side reply quoted back into the main composer; one official Session-panel SideChat record; and an arbitrary-selection menu with only current-chat Quote and Copy. Arbitrary-text clipboard content matches the selection verbatim and the menu is positioned inside the viewport. The fixture creates assistant replies directly and does not call a real model. Results are recorded in `docs/acceptance/sdk-preset-selection-2026-12-13.md`.
