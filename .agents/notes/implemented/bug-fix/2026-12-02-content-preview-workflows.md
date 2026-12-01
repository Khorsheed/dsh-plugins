# Agent Note: make large HTML previews usable end to end

Status: implemented

English | [中文](2026-12-02-content-preview-workflows.zh.md)

## Problem

Oversized files showed a detached load button at the top and a raw byte count at the bottom of a mostly blank pane. The static HTML notice sent users to a separate toolbar instead of offering its own action. Scripted documents with embedded GLB assets stalled because `connect-src 'none'` also blocked the blob URLs created for unpacked textures. Finally, the workspace tree could not yield its width to the preview.

## Decision

Render one centered oversized-file empty state with a file glyph, human-readable binary size, and a primary complete-load action or the size refusal. Move the static-script notice out of the inert iframe into React and offer “Run scripts” there, opening the same explicit confirmation as the existing tab rather than executing scripts directly.

Change the Tier1 CSP to `connect-src blob:`. This admits document-created binary resources such as embedded GLB textures, while HTTP and other external connections remain blocked. Keep opaque origins, no `allow-same-origin`, and the existing capability bridge.

Add `masterHidden` to the shared `AdaptiveSplit`. Hiding the master retains its React subtree and the detail; it does not discard the selected file, read state, or draft. The local-files header uses this to hide and restore the tree, with the divider hidden too.

## Alternatives considered

**Keep the existing empty state and toolbar guidance.** Rejected: the required action is present but visually disconnected, and the GLB failure makes the preview unusable.

**Allow every network scheme or same-origin frames.** Rejected: it would remove the sandbox's network and host boundaries. Only blob resources created by the document are needed.

**Unmount the tree when collapsed.** Rejected: it would lose browsing state and make restore needlessly expensive. The split now retains both subtrees.

## Consequences

Large HTML files up to the explicit complete-read cap can be loaded, edited, and run, including embedded textures. Static previews offer a direct but still confirmed path to scripts. The file list can collapse without losing the current preview. Other preview types and script trust boundaries are unchanged.

## Testing

Unit tests cover the empty state, size formatting, banner confirmation, retained master/detail state, and tree collapse. Real Chromium covers a 12 MiB-level HTML read, edit, save, banner click, confirmation, and actual blob fetch. The user's 12,550,666-byte GLB document was also run through the same sandbox: 1,041 nodes, 36 materials, and 125,435 triangles rendered with zero console errors. Package build and test gates cover all four affected packages.
