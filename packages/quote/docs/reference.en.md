# @khorsheed/dsh-quote reference

> The full developer write-up: the selection overlay, the delivery targets, the menu-action contribution contract, compatibility details and internals. Until 2026-10-26 this was the package README; the user-facing introduction is the [README](../README.en.md).

English | [中文](reference.md)

## Overview

Assistant replies, file previews and articles share one community vertical selection menu: **Quote to current chat**, **Copy**, and **Quote to side conversation** when the complete official Sidechat capability is present. Quotations retain our attribution, formula projection and structured chip; Sidechat supplies only the official fork, history and right Sidebar. Other plugins add rows through `ctx.quoteActions` (see [Contributing menu actions](#contributing-menu-actions-other-plugins)). Neither the retired community SideChat nor its old `quote.addRef` bridge returns.

## Features

- **One menu for Chat and arbitrary text** — assistant replies and arbitrary non-editable text use the same vertical toolbar; selections inside inputs or the menu itself never trigger, and scroll or resize hides it. The official keyed `conversation.chat.text-interaction` Quote surface is shadowed through the public `priority: -1`, so no second horizontal pill appears in either load order. Uninstalling this package restores the official entry.
- **Quote to current chat** — on host lines with the reference-chip seam the selection becomes a structured inline chip in the composer draft (the label carries the source; at submit this plugin's own codec serializes it back to the annotated `> quote` block; hosts without the seam, or a declined insert, fall back to the plain-text block): a blank draft is filled directly, a typed draft gets the quote appended after one blank line — never overwritten, never sent. **Clicking the chip floats a full-text preview card beside the click** (close via ×, Esc, or an outside click), so you can always re-check what you quoted. **Delete quote** removes only that draft chip, preserving all other text and chips; sent cards are unaffected. Room sessions work the same way (the room composer's draft IS the official input machine's draft).
- **Quote to side conversation** — fork through official `sidechat.fork`, insert our attribution and reference chip through the official input machine, then open the official right Sidebar. The official plugin owns the Session and history; nothing is auto-sent. Files and articles use the same route with their declared attribution.
- **Styled card after send** — in sent messages the quote block is matched by this plugin's `quote-block` user-text rule and rendered through the keyed slot as a card with a source row (both locales' attributions match; the card's source row follows the current locale). A host without the user-text seam keeps the raw text.
- **Copy** — the selected text via the official `writeClipboard` helper, with annotated formulas preserved as `$…$` / `$$…$$` TeX.
- **Extensible menu rows** — other plugins register their own action rows through the `ctx.quoteActions` registry (the canvas package, say, registering "Save as canvas card"), receiving the same opaque `{ text, label, sessionId }` payload; the menu never learns where an action delivers to.
- **Probe-and-degrade everywhere** — the overlay seat, current session, and official Sidechat Remote, Session and Sidebar capabilities are probed: absent capabilities hide their feature (or the whole menu), and every composition boots.

## The selection overlay

- A root-level component on the frame-wide `shell.overlay` seat (registered through `ctx.slots.inject`), listening for app-level selections.
- It reads `window.getSelection()`'s selected text, bounding rect, and standard KaTeX/MathML TeX annotations, without recognizing plugin-specific DOM structure. An endpoint inside a formula expands to the whole formula; content without an annotation keeps its native plain text. A selection inside an input / textarea / contenteditable (editing, not a quote source) or inside the menu itself never triggers it.
- Empty selection → no menu; scroll / resize → the menu hides (the cached viewport rect is stale).
- **Fallback semantics**: when a host redesign defeats the read, the overlay silently never appears — a missing feature with zero breakage (the AGENTS.md last-resort clause), re-verified by hand on every host adaptation.
- Tables and code blocks are quoted as plain text with no structure restoration; math is the only structured content whose semantics are retained.

## Built-in delivery actions

| Target | Mechanism | Form |
| --- | --- | --- |
| Quote to current chat | the official input machine: the `slash/input-insert-reference` scoped event inserts a structured reference chip (this plugin's codec serializes it back to the quote block at submit; a missing seam or a declined insert falls back to a `setDraft` plain-text merge) — never overwritten, never sent | a reference chip (or the fallback `> quote` block) with a source annotation, sitting in the composer |
| Quote to side conversation | official `sidechat.fork` + child reference + the same community chip insertion + official `sidebarRight.openResourceIn` | our reference chip (or plain-text fallback) with attribution in the official child composer, never auto-sent |
| Copy | the official `writeClipboard` helper | the selected text, with formulas as delimited TeX |

**Official Sidechat boundary**: the official `fork` Remote only branches at the latest event; the official selection controller is private. `src/client/sidechat.ts` composes public client services: wait for the child in the Session list, temporarily retain it with the `conversation` facet, insert our chip or plain-text fallback through the official input machine, release the temporary reference, and open `dsh-resource://sidechat/session/<id>`. The row appears only when `remote.sidechat`, `sessions`, `sidebarRight`, and a registered Sidechat tab type are all present — never from the Remote namespace alone. No Host Remote or community conversation store is added.

**Source label**: the same rules cover Chat messages and arbitrary selections. The content's own declared source wins — when an element around the selection carries `data-quote-source` (a file preview sets the file name, the reader the article title), that names the quote; when the same element also carries `data-quote-ref` (an absolute path, a URL), the model-facing attribution adds that location (`— quoted from “README.md” (/abs/path/README.md)`) while the chip keeps the short name, and the chip-click preview lists the location at its foot. A selection with no declared source (the conversation itself) falls back to the current session's display title in the chip, preview title and model attribution. Only when that title is also unavailable does the chip show a quote excerpt, the model get a bare quote (`— quoted`), and the sent card show the body alone. Sidechat receives the identical block and chip label.

**Degrade matrix**: no current session → both quote rows hide and Copy stays. If the official Remote, Session service, right Sidebar or Sidechat tab type is absent, Quote to side conversation hides. It also hides for subagent or side-conversation sources, matching the official restriction.

## Contributing menu actions (other plugins)

The menu is extensible: the browser half `ctx.provide`s an action registry, **`ctx.quoteActions`**, at the very top of its apply (the ui-shortcuts `ctx.shortcuts` precedent). Any plugin can register its own row into the selection menu — the canvas package, say, registering "Save as canvas card":

```ts
// In-repo consumers: ctx.get probe + structural mirror + declare
// '@khorsheed/dsh-quote' in the manifest's dsh.references (a data reference,
// not a dependency). External npm consumers may import the types directly —
// '@khorsheed/dsh-quote/client' exports QuoteActionContribution & friends.
const registry = ctx.get('quoteActions')
if (registry !== undefined) {
  ctx.effect(() => registry.registerAction({
    id: 'my-plugin.save',                                // '<plugin>.<action>' convention; a duplicate id throws at registration
    label: () => t('menu.save'),                         // re-evaluated at every menu open — close over your own locale face
    // icon: <MyIcon />,                                 // optional; the menu stands a generic icon in
    available: target => target.sessionId !== undefined, // optional visibility gate; re-evaluated per open
    run: (target) => { void save(target.text) },          // the menu closes before this runs
  }), 'my-plugin: quote action')
}
```

- **The target is an opaque payload**: `{ text, label, sessionId, ref? }` — the selected text (with formulas as delimited TeX), the best-effort source label (the content's declared source, else the current session's display title, else a quote excerpt), the location (only when the content declared `data-quote-ref`), and the current session id (`undefined` when none; gate the row yourself via `available`). The registry never learns where an action delivers to, just as this plugin never learns a quote source's types.
- **Order**: built-ins are current chat / side conversation / copy (the side row hides when unavailable); contributed rows follow in registration order.
- **Degrade**: quote absent → the probe misses and the action never appears (silent — never `inject` this service); your plugin absent → its rows are absent. Neither side breaks.
- **Timing**: registration is boot-time; a probe that misses at apply means quote is not installed or loaded after your plugin — treat it as the degrade.
- **Robustness**: a contribution's `label` / `available` / `run` throwing is only logged — the label degrades to the id, the gate degrades to hidden, the run is swallowed; the menu never goes down.
- The full contract lives in `src/client/registry.ts`.

## Compatibility

- npm release line (`@deepseek-ai/dsh@0.1.5-rc.1`): ✅ community quotation complete — the `shell.overlay` seat (ui-layout's frame) and the conversation input machine (`conversation.input.for`) both exist on this line, so `minHost` pins 0.1.5-rc.1. Official Sidechat is irrelevant to these capabilities.
- Current adaptation line: ✅ (verifiedHost: 0.3.0-alpha.1) — the community vertical Quote UI with the official Sidechat backend is verified on this line.
- **Seat-probe degrade**: visible surfaces register through `ctx.slots.inject` — a host without the overlay seat mounts nothing, and boot is unaffected. A headless profile has no browser consumer. The Host entry is an empty UI plugin for installation and client discovery, with no Remote.
- **Chat uses the community vertical quotation entry**: the official keyed `conversation.chat.text-interaction` Quote is shadowed with `priority: -1`, leaving one community overlay in either load order and restoring the official entry on unload. Official `data-text-interaction-source` regions are not excluded, and this package adds no second action set to `conversation.chat.selection-actions`. Older hosts without the keyed seat keep the same overlay.
- **The selection read is a last-resort DOM anchor**: it reads `window.getSelection()`'s text, rect, and standard formula annotations; if the read itself throws, the fallback is silent disappearance, never a boot failure.
- **Side conversations are independently official**: the unpublished community `@khorsheed/dsh-sidechat` and the old `quote.addRef` / `openWith` bridge are retired, with no dual conversation implementations. The official experimental Sidechat is installed separately; this package composes only public Remote, Session, input and Sidebar services, without mounting or requiring it. The community side-chat row hides when any required capability is absent. Files and articles enter official Sidechat with their declared attribution, but the retired generic prompt, tool and canvas contracts are not restored.
- **The chip is a probed degrade**: with `ctx.inputTriggers` absent (no codec carrier) or the insert declined (an old host without the listener, a draft-revision race, a locked phase), the route falls back to the plain-text `> quote` block — same behavior as before; `minHost` is unmoved.
- **The after-send card**: the `uiConversation.userText` registry and the keyed `conversation.user.text.node` seat live on the 0.2.x line; on older hosts a sent message simply keeps its raw wire text (a plain `> ` block) — sending is unaffected.
- **Room sessions**: the room plugin's composer draft IS the official input machine's draft (since 2026-10), so quotes land in the room composer — a chip projects to its text form in the room's plain textarea and flattens on edit (a deliberate degrade). Under an older room plugin the quote writes the invisible official draft instead (it looks like a no-op); upgrading the room plugin fixes it.

## Known Limitations

- **DOM-anchor fragility**: a host redesign can defeat the overlay's judgment — the fallback is silent disappearance. The honest fix is the upstream selection-actions seam, drafted at `docs/upstream-proposals/2026-09-16-selection-actions.md`; this path retires area by area as the seam lands.
- **Quotes are text snapshots**: formulas are retained as TeX and rendered in cards, while other structure is not preserved. Quotes do not link back to the origin position (v1 has no anchor seam); source granularity comes from the content's declaration and falls back to the current chat when none exists.
- **Selections inside inputs never trigger** (editing must not fight quoting); code-block/table selections quote as plain text; the menu hides on scroll/resize rather than following (kept simple in v1).
- **No keyboard navigation in the menu**: the overlay is a focus-free toolbar (`role="toolbar"`); keyboard flow is re-evaluated in M2 alongside the upstream seam.
- **Chips are atomic**: the quoted text is not editable character-by-character in the composer (the plain-text fallback path is); “Delete quote” in the preview or Backspace removes a chip whole. The host's `openReference` carries no occurrenceId, so preview deletion refuses a duplicated ref rather than risking the wrong chip; Backspace remains available. A chip left in a draft after uninstalling this plugin blocks the send by host design (delete the chip to recover — text is never silently downgraded).
- **Chips flatten in rooms**: the room composer is a plain textarea — a chip projects to its clipboard text there and flattens to plain text on the first edit.

## How it works

**The injectable selection seam**: `src/client/selection.ts` folds "app-level selection → snapshot" into a small `SelectionSource` interface — the real implementation listens to `selectionchange` (suspended mid-drag, evaluated immediately on mouseup, 120ms-debounced for keyboard selection) and to scroll/resize (hide). Component tests drive a manual source and never touch the real `window.getSelection()`. The formula projection clones the range, expands formula endpoints, replaces KaTeX/MathML nodes with their TeX annotations, then uses an off-screen container's `innerText` to retain the browser's line-break serialization. The live selection and source DOM stay unchanged; content without annotations falls back to `selection.toString()`.

**Consumed semantics**: actions run on the captured snapshot, never racing the live selection. The menu closes after an action; the click's own mouseup makes the source re-report the same selection, and that one echo is ignored via a consumed marker — the next distinct selection re-arms the menu.

**Route: current chat**: `formatQuoteBlock` (every line `> `-prefixed, the attribution closing the blockquote) is the canonical text form. On hosts with the reference seam the insert rides the `slash/input-insert-reference` scoped bail event: the chip's `ref` encodes the full clipboard text (blank-line prefix included), and the codec's `serialize`/`clipboardText` decode that same payload, so the model receives exactly what the composer showed; span coordinates speak the detect projection (existing chips fold to one char), and a declined revision CAS re-reads the snapshot and retries once. Without the seam — or after two declines — the route falls back to the `mergedQuoteDraft` plain-text merge: a blank draft is filled directly, a typed draft is appended after one blank line and never overwritten (the message-tools backfill precedent).

**The after-send card**: the `quote-block` user-text rule (`src/client/usertext.ts`) anchors a `> ` line run plus the (either-locale) attribution line at line starts; the node payload is plain JSON `{ label, text }`, and the keyed renderer (`QuoteTextNode`) strips the wire prefixes and re-renders the source row in the current locale. `QuoteMathText` recognizes only math delimiters and renders them through KaTeX MathML, preserving every other character and line break while keeping the card valid inline content. The rule's order 20 follows the official built-ins; no official rule competes at a `>` start.

**The chip-click preview**: a chip's single click rides the host's `openReference` gesture (`reference-activation` routes only a collapsed-selection, left, non-double click); this plugin's trigger source decodes the ref and pushes the full text to the preview card on `shell.overlay`. The card anchors to the click (`openReference` carries no coordinates, so a capture-phase pointerdown record in apply supplies the anchor) and falls back to centered-over-composer without one. The preview and sent card share `QuoteMathText`. The ref payload is self-contained `{ text, label }`; pre-label payloads still decode.

**Draft-chip deletion**: the preview's delete callback carries the sessionId and ref from `openReference` and finds one unique quote occurrence in that input's snapshot. It converts the target and earlier chips from clipboard to detect coordinates, then sends `slash/input-insert-text` with empty text over the target's one-character span, re-reading and retrying once if the draft-revision CAS declines. It never calls `setDraft`, so every other character and chip survives. A missing target, duplicated ref, old host without occurrence metadata, or host refusal leaves the draft unchanged; only success closes the preview and refocuses the composer.

**Route: official Sidechat**: `officialSideChatAvailable` checks the official Remote, Session service, right Sidebar and registered Sidechat tab type, excluding subagent/side sources. `openOfficialSideChat` calls `sidechat.fork`, waits for the child in the Session list, temporarily retains it with `connection: false` and the `conversation` facet, passes the same block and chip label as current-chat quotation to `insertQuoteIntoScope`, and opens the official resource through `sidebarRight.openResourceIn`. The temporary reference is released after the official tab takes ownership; an AbortController stops waiting on unload. This composition has no Host Remote and owns no Sessions or pending refs.

**The action registry**: `ctx.quoteActions` (`src/client/registry.ts`) is provided at the very top of the client apply; registration appends, disposal removes, and the menu subscribes through `useSyncExternalStore`, so hot adds/removals land in the same frame. `list()`'s reference stays stable between mutations, serving directly as the getSnapshot.

**Main-session detection (across host shapes)**: host 0.1.6-alpha.2 retired `SessionListState.current` in favor of the `retainedBy.mainView` count on each summary; the menu probes the count first and falls back to the legacy field, so the npm line and the source line share one code path.

**Identity**: the cordis row id `quote` and `clientBundle('@khorsheed/dsh-quote')` move together.

**Exports**: `/client` exports the plugin body (`apply`/`inject`), `SelectionQuoteMenu`, `QuoteActionRegistryRuntime`, and the registry/selection-seam types; the Host entry is a pure UI plugin's empty `apply`, and `/types` carries quote-text and chip helper types, with no Remote export.
