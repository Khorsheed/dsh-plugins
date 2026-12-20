# Agent Note: Cache finished strokes on Library papers

Status: implemented

## Problem

Even with memoized outlines, the editor reconciled a growing SVG tree every time the learner lifted the pen. The same SVG also displayed the live stroke.

## Decision

Library opts into a bounded canvas behind the live SVG. Each new stroke adds one fill using the existing pressure-sensitive geometry. Undo, erasing, resizing or replacing the document rebuilds the backing from the remaining vectors. A missing or lost canvas context and documents containing images use the SVG path.

## Alternatives considered

Reducing the number of samples would change the learner's writing. The backing leaves geometry, undo history and export unchanged.

## Consequences

The cache uses up to four million pixels per mounted editor. The editing preview may have lower resolution on very long pages. The shared editor keeps its existing default for other consumers.

## Testing

The editor test covers appending to 302 strokes, undo and context loss. A browser smoke test checked that new ink reached the canvas and the live layer cleared. Physical Pencil latency still requires device testing.
