# Agent Note: Community Quote UI composes official SideChat

Status: implemented

English | [中文](2026-12-14-community-quote-official-sidechat.zh.md)

## Problem

The [first official-Sidechat integration](../simplification/2026-12-13-quote-official-sidechat.md) removed the dead Remote correctly but misread the user's preference for the community Quote experience. Main-conversation selections showed the official horizontal Quote pill, while the community vertical menu appeared only outside Chat. Functional checks proved that actions worked but did not assert visual ownership. The user immediately identified the mismatch in the acceptance instance.

The official plugin provides the Sidechat fork Remote, Session history and right-Sidebar resource. Its selection controller is private, so calling the Remote alone does not insert a quote. Reintroducing the retired community SideChat, or merely recoloring the official pill, would recreate maintenance and contract problems rather than solve them.

## Decision

One community vertical overlay owns Chat messages and arbitrary non-editable selections. The official keyed `conversation.chat.text-interaction` Quote is shadowed through its public `priority: -1` in either load order and restored on uninstall. Delete the short-lived official-pill Copy component, its CSS and the official-source exclusion path. Chat and other selections keep the same attribution, formula projection, reference chip, Copy and third-party actions.

`src/client/sidechat.ts` is a thin client composition over public official capabilities. It requires the official Remote, Sessions, right Sidebar and registered Sidechat tab type, excludes subagent/side sources, calls `sidechat.fork`, waits for the child in the Session list, retains it with `connection: false` and the `conversation` facet, inserts the same community chip or plain-text fallback through the official input machine, and opens the official resource. The temporary reference is released after the Sidebar takes ownership, and disposal aborts pending waits.

There is still no Quote Host Remote, `ctx.sideChat.openWith`, pending-ref store or community Session implementation. The [dead bridge removal](../simplification/2026-12-13-quote-official-sidechat.md) stands. Official SideChat is an optional official peer, is installed separately, and the community row hides when any required capability is absent. File and article selections can use this route with their declared attribution; the retired generic prompt, tool and canvas contracts are not restored.

The official `/side` command and official return-to-main action keep their own behavior. This package owns the selection menu and the initial quotation it inserts into the child, not every quotation produced by the official plugin.

## Alternatives considered

- **Keep the official pill and contribute only Copy.** Rejected by the user: it does not deliver the community visual and quotation experience, even though the actions work.
- **Restyle the official pill as a vertical card.** Rejected: CSS alone would not restore community attribution, reference chips, formula handling and third-party actions, and would anchor behavior to official presentation details.
- **Import the official Sidechat selection controller.** Rejected: it is private package implementation, not a supported public service. The composition uses the public Remote, Session, input and Sidebar contracts instead.
- **Revive the old community SideChat provider or `quote.addRef`.** Rejected: the official plugin already owns durable Sessions and Sidebar history. No second store or Host bridge is needed.

## Consequences

Users see the same community vertical Quote menu in Chat and elsewhere. Installing official SideChat adds a working side-conversation row without changing that presentation. Uninstalling community Quote restores the official Quote interaction. The side row does not appear merely because a Remote namespace exists, so the earlier visible-but-unusable failure cannot recur through that probe.

The package remains independently installable and has no Host Remote. Existing official Sidechat Sessions are reused without data migration or deletion. No baseline upgrade, production deployment, npm publication or push is implied by this change.

## Testing

All 112 Quote tests pass, covering the keyed-surface priority in both load orders, full-capability probing, official fork/list/retain/open sequencing, community attribution in the child request, refusal paths, reference release and abort handling. A clean Node 24 build against host 0.3.0-alpha.1 passes.

The real browser composition uses the community vertical menu for message selections with zero official horizontal pills. Quote to current chat creates the community labeled chip. Quote to side conversation opens the official Sidebar with the same chip; clicking it shows the complete selected text. Follow-up typing preserves the chip, a fixed side reply can be quoted back into the main composer, and arbitrary selections show the same community menu with verbatim Copy. The current page reports no console errors or warnings. Fixture replies are written directly and do not call a real model.
