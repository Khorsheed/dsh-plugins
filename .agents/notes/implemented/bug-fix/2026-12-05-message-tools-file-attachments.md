# Agent Note: Render user file attachments as file cards

Status: implemented

## Problem

The shadow user-message renderer recognized text and images but treated a durable `file` block as an opaque leftover. A pasted webarchive therefore appeared as 「附加内容块」 with collapsible JSON, while the official renderer presented the same block as a file card. Image-only messages hid the discrepancy because they never entered the fallback.

## Decision

User content now splits into joined text, ordered image-or-file attachments and genuinely unknown leftovers. The attachment row preserves source order: images continue through the host gallery with the official compact hint, while files use the official icon, filename, extension and byte-size layout above the bubble. Unknown and malformed blocks retain the collapsible JSON fallback; a file-only message needs no text bubble.

## Alternatives considered

**Special-case only pasteboard webarchives.** The defect applies to every file attachment, not one filename or media type.

**Render every non-image block as JSON.** That is the existing drift and hides useful attachment identity behind a diagnostic view.

**Reuse the official complete user-content factory.** That factory owns the bubble itself, while message-tools needs its own bubble for folding and edit/withdraw actions. Sharing the attachment structure and primitives keeps those features intact.

## Consequences

File attachments look consistent whether the official renderer or message-tools renders the row, and mixed attachments retain their original order. The generic JSON fallback remains available for genuinely unknown future blocks. `tests/user-message-view.client.spec.tsx` covers file-card rendering, mixed attachment order, compact gallery input and the absence of a JSON fallback for valid files.
