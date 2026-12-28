# Agent Note: Cache finished strokes on Library papers

Status: implemented

## Problem

Even with memoized outlines, the editor reconciled a growing SVG tree every time the learner lifted the pen. The same SVG also displayed the live stroke. Caching finished strokes alone left per-frame path reconstruction, shell-wide scans and draft serialization competing with pen input.

## Decision

Library opts into two bounded canvases under the SVG input surface. Each new stroke adds one fill using the existing pressure-sensitive geometry. Undo, erasing, resizing or replacing the document rebuilds the backing from the remaining vectors. A missing or lost canvas context and documents containing images use the SVG path.

Direct pen input appends only newly sampled geometry to the live layer and passes the accumulated path to the backing on release. Smoothed markers recompute their shape once per frame. The mobile layout, panel and queue observers skip mutations inside the editor while handling its removal and other mutations in the same batch. New pen contact cancels deferred draft work. A pause allows a bounded idle save with a timer fallback, followed by background sync. Hiding or leaving the page still flushes completed strokes immediately.

The optional iOS pencilPreview bridge mirrors Pencil contact inside visible, editable pen surfaces in the UI process. The bridge carries clipped bounds, brush metadata and a paint acknowledgement. Only WebKit edits the answer. Temporary traces expire after ten seconds or 48 queued strokes and disappear on navigation or surface change. Preview width approximates pressure. The foreground diagnostic resets when visibility changes to exclude suspended animation callbacks.

## Alternatives considered

Reducing the number of samples would change the learner's writing. The backing leaves geometry, undo history and export unchanged.

## Consequences

The cache uses up to four million backing pixels and 1.2 million live pixels per mounted editor. The diagnostic snapshot reports input age, time to the next animation callback and, where supported, page long tasks. It retains no coordinates. None of these measures display scanout. The editing preview may have lower resolution on very long pages. The shared editor keeps its existing default for other consumers.

## Testing

The editor test covers appending to 302 strokes, undo and context loss. Tests also cover incremental geometry, mid-contact fallback, mixed observer batches and offline exit during a pending save. A macOS WKWebView smoke test added 40 strokes to 302 and checked live pixels before release, backing pixels after release and zero extra shell scans. Physical Pencil latency still requires device testing.

Tests cover surface clipping, delayed acknowledgement, a single document edit, tool changes and a visibility gap.

Delayed foreground input still occurred with the preview on the web view's own layer. The shell now observes Pencil touches on the parent and clips temporary ink to each trace's painted bounds in a noninteractive sibling view. The diagnostic button requests page-local counts of available surfaces, Pencil contacts, previews and web acknowledgements, plus peak native input age. It sends no samples or answers. A simulator bridge smoke test verified register and remove round trips with fractional coordinates. This does not measure physical Pencil input.

Eraser input refreshes the paper bounds once per dispatched event. A moved or resized sheet starts a new erase segment in the same undo step. The cursor uses the final sample and clears on Pencil lift and inner scroll. Tests move a scaled paper mid-gesture and check that intervening ink survives.

On a physical iPad a released Pencil still occupied the editor pointer slot. Later previews expired without reaching the document. The editor commits queued samples when capture disappears, a new primary Pencil arrives, or the page hides. A held pen never ends on time alone. Normal release and cancellation share the same cleanup.

On iPad, white strokes appeared black after the native preview disappeared. The undo records retained white ink. A newly opened question also showed white paper despite a dark paper preference. Quiz creates a sheet from the current preference when entering handwriting and owns its paper choice even after erasing every stroke. Each new stroke takes the displayed color. Foreground recovery replaces the two canvases and replays the stored colors while keeping the editor and undo stack. After a pause the backing checks one pixel of a direct white pen stroke on dark paper, at most once per surface. An opaque dark result selects the existing SVG fallback. An unreadable canvas skips the check. This catches raster mismatches, though a compositor-only issue may leave readback correct.

The editor tests simulate a lost surface and silent black output. Quiz tests cover a fresh dark sheet next to an empty saved white sheet. Physical Pencil and WebKit suspension still need a device check.
