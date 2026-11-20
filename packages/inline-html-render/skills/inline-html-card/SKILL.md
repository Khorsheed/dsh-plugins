---
name: inline-html-card
description: Make a lightweight, live, interactive inline HTML preview that appears right in the conversation. Use for a sample UI, component mockup, color/spacing/design-token reference, small clickable widget, before/after, compact dashboard, or a design detail being confirmed with the user. If the user says "show me", "preview", "render this", or "compare a few visual options" and the result is lightweight UI, write a ```dsh-card fenced block. Do NOT use this skill for 3D/WebGL scenes, standalone HTML deliverables, GLB or other model/binary assets, large Base64 payloads, or sizable third-party libraries; use 3d-artifact and deliver an HTML file preview instead.
---

# inline-html-card — authoring a live inline HTML card

## When to load

Load this skill only for **lightweight UI** the user wants to see in the chat: a UI sample, mockup, color/typography/spacing reference, small toggle/tabs/chart, before/after, compact dashboard, or a design detail being confirmed. Write the result as a ` ```dsh-card ```` fenced block (see below).

A request to "preview", "show me", or "see the effect" does NOT by itself mean an inline card — a file preview also shows the result. Do NOT load this skill for 3D/WebGL scenes, standalone HTML deliverables, GLB or other model/binary assets, large Base64 payloads, or sizable third-party libraries. Use `3d-artifact` for 3D and the normal file-deliverable flow for other large artifacts.

## Show it inline first — lightweight UI only

After the routing check above, when the user wants to see or confirm how lightweight UI **looks**, your default is an **inline preview** — not writing an HTML file to disk. Follow this order:

1. **Inline preview first (the default for lightweight UI).** Render the thing with a ` ```dsh-card ```` block so the user sees it in the message and can react to it. For a **局部细节** (a changed section, a specific component, a single face of the redesign) render **just that part** — don't build a whole deliverable you're only trying to confirm.
2. **Iterate on the detail inline.** Confirm the visual, adjust, show again — all in the chat. Stay in the preview loop until the user is happy.
3. **Offer a full file only after the details are settled.** Once it's stable, you can ask the user whether they want a **complete HTML file** — or wait for them to ask.
4. **Only write a file when asked.** Generate `*.html` to the workspace **only** if the user explicitly requests a full HTML artifact (to reuse, edit, or ship). Don't default to a file for lightweight UI you can confirm inline.

Reach for the file only when it's genuinely a deliverable, not when the goal is to show/confirm lightweight UI. If the content stops being lightweight, leave this skill and use the file-deliverable route; never sacrifice the requested content or fidelity just to keep it inline.

## The contract

Write exactly one fenced code block whose info string is `dsh-card` — **using three backticks**, never four:

````
```dsh-card
...your HTML here...
```
````

**Use exactly three backticks.** Do NOT use four backticks (````) — that is how this skill demonstrates the fence in a doc so it is not parsed, and writing it that way in your reply makes the parser treat it as an outer code block, so the `dsh-card` info string is never picked up and the card is not rendered. Write a plain top-level ` ```dsh-card …``` ` block, not a nested one.

Inside the fence, put a **fully self-contained HTML document** (fragment is fine; the renderer wraps missing `<html>`/`<head>` automatically). The browser half turns this into a sandboxed iframe and renders it inline where the block sits.

## The content IS the card — don't wrap it in a container

The user should see **the content itself**, not the content sitting inside another box you invented. Render the thing you're showing directly, at the width it needs, and let it sit naturally in the message.

- **Render the content, not a container.** Put your UI/text/visual directly in the body. Don't wrap it in an extra "window" (a title bar, ─ ✕ buttons, or a header row you added just to frame it) unless the user explicitly asked for a card/app window.
- **Width follows the content.** Let it be as wide as it needs to be (`width:100%` or a modest `max-width`, `margin:0`). Don't fix a narrow width and center it with large side margins — that leaves empty boxes around it.
- **Keep the content's own breathing room.** The padding/margins that are part of the content (e.g. a setting panel's `padding: 0 24px 24px`) are the content itself — preserve them. Only remove padding you added just to frame the content. "No fake window" means don't add a border/box around it, not "cram it to the very edge with zero padding."
- **No extra background box.** Don't give the top-level element a big solid background that spans the whole frame just for contrast; if you want contrast, color the content region itself, not a wrapper around it.
- **Height follows content, not a placeholder.** Don't set a large `min-height` just to fill space; let the layout be as tall as its real content.
- **Colors, theme, and fonts are yours to choose** — design them for the content and the user's intent, not for any assumed page background. Pick whatever palette/typography the thing itself calls for.

In short: what the block renders should be **exactly the content** — a mockup, a token reference, a mini dashboard — sized to itself and flush with the message, not a panel floating in a bigger box you added around it.

## The hard rules — violations fail silently (the #1 cause of "looks blank")

1. **Self-contained.** All CSS and JS inline. No external stylesheets, fonts, or scripts. Images as `data:` URIs.
2. **Zero runtime network.** No `fetch` / XHR / WebSocket / EventSource. The sandbox CSP sets `connect-src 'none'` — any network call just fails.
3. **No host access.** The frame is an opaque origin (`sandbox="allow-scripts"`, never `allow-same-origin`), so scripts cannot read parent DOM or cookies. The only way out is a tiny `window.dshBridge` (see below).
4. **No imposed look.** Style, colors, theme, and fonts are entirely up to you — design them for the content and the user's intent. What matters is that you render the content directly and don't add a meaningless container around it (no fixed narrow width centered with big margins, no extra solid-background wrapper). Leave the card's own design to the content, not to the surrounding chat.
5. **Lightweight only.** Keep the HTML small (a few KB). Do not include GLB/model bytes, large Base64/data payloads, third-party runtime libraries, or a full standalone deliverable. Switch to the file-artifact route instead of streaming those through chat.

## Interactions that work

- **Want the card to respond to the user?** Add an **inline `<script>`** inside the card and bind with `addEventListener`. That's the normal, supported way to make buttons, tabs, timers, and state switches actually work — the card runs in a sandboxed iframe with scripts enabled (`allow-scripts`), so inline JS just works.
  - Example:
    ```html
    <button id="go">开始</button>
    <span id="out">未开始</span>
    <script>
      document.getElementById('go').addEventListener('click', function () {
        document.getElementById('out').textContent = '进行中…'
      })
    </script>
    ```
  - If the card should animate or count down (a timer, a breathing ball, progress), drive it from JS too — `setInterval` / `requestAnimationFrame` / updating the DOM are all fine inside the frame.
- Hover, click, toggling, tabs, and charts drawn with inline SVG/canvas also work under `allow-scripts`.
- To open a link, copy text, or download a file, use the bridge:
  - `await window.dshBridge.openLink('https://…')` (https: only)
  - `await window.dshBridge.copy('text')`
  - `await window.dshBridge.download('name.txt', 'data:…')`
  These route through the host's validated bridge; anything else is blocked.

## Recommended: embed this CSP meta in `<head>`

The renderer injects its own CSP if you omit it, but embedding the same one is harmless and keeps the artifact self-describing:

```html
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; worker-src blob:; object-src 'none'; base-uri 'none'; form-action 'none'">
```

## Self-check before finishing

- [ ] No external URL anywhere.
- [ ] No `fetch` / XHR / WebSocket.
- [ ] Fence info string is exactly `dsh-card`.
- [ ] Used **three** backticks ( ``` ), never four ( ```` ) — a four-backtick or nested fence makes the parser read it as an outer block and the card never renders.
- [ ] Kept the task lightweight: no 3D/WebGL, GLB/model bytes, large Base64 payload, third-party runtime library, or standalone deliverable was streamed through `dsh-card`; those use the appropriate file-artifact skill instead.
- [ ] Defaulted to inline preview only for lightweight UI; wrote an HTML file when the user requested a complete artifact or the content stopped being lightweight.
- [ ] For a local detail, rendered just that part, not a whole deliverable.
- [ ] The content IS the card — no fixed narrow width centered in a big panel, no extra solid-background "window" wrapper, no large empty `min-height`. You chose colors/theme/fonts for the content, not for the surrounding chat. Kept the padding/margins that are genuinely part of the content (a panel's own inset is not a fake window).
- [ ] If the card is meant to respond to the user, each interactive element has an inline `<script>` handler (`addEventListener`) wired to it — don't rely on CSS alone for click/state behavior.
- [ ] Without the plugin, the block degrades to a normal code block (never a crash).
