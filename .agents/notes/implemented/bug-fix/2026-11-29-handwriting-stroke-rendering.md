# Agent Note: Reuse committed handwriting paths

Status: implemented

## Problem

A pointer update recalculated every SVG path in a handwriting editor. Long answers made each new stroke compete with repeated rendering of the existing ink.

## Decision

The SVG keeps a memoized group of committed strokes and renders the live stroke separately. Each path takes an immutable stroke, so appending a stroke can reuse the previous paths. Pointer samples that add no new point leave the live display unchanged.

The first point and active path update in an editor-managed SVG group. Finished paths remain visible through the handoff to the committed document. This keeps the ink available during a delayed React commit. On pen-up the editor reuses the visible outline when no samples were added, and the committed stroke shares the final outline with the live layer.

Adding a page scrolls the canvas viewport to the new blank area after resizing it. A single finger can drag the canvas vertically while the pen is up. Pen contact discards the active finger drag, and small touch movements before a drag begins leave the canvas in place. The canvas keeps browser panning disabled so a stylus gesture cannot be taken over by the browser. The page menu can remove the last extension and clips ink at the remaining boundary. Undo restores the previous height and all original samples.

## Alternatives considered

**Cache paths by stroke ID.** Erasing and restoring documents can reuse IDs with different geometry. Memoizing immutable stroke objects follows the editor's existing replacement semantics.

**Render each active stroke with React state.** A busy page can defer that commit across multiple pen contacts. Updating the active SVG path directly keeps stroke display off the React render path.

## Consequences

The editor retains pressure sampling, SVG vector output and the existing save format. The component test checks that writing over committed ink recalculates only the active path. Physical Apple Pencil latency remains a device measurement.
