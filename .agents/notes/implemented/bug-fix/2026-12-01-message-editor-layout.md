# Agent Note: decouple message editing from the user-bubble layout

Status: implemented

English | [中文](2026-12-01-message-editor-layout.zh.md)

## Problem

The inline editor inherited the user bubble's width cap instead of using the available editing column. Its outer card and textarea each drew a border, producing two outlines. The model menu was absolutely positioned inside the conversation's clipped layout, with no viewport bounds or selected-item placement, so long catalogs could hide the current route.

## Decision

Give the editing stack its own full-width, border-box layout. Keep one border on the textarea and remove the enclosing card border. Render the model menu through a body portal with viewport-bounded width, height, left/top/bottom placement, and an above/below choice based on available space. Scroll the current model into view when the menu opens or its catalog arrives. Close on outside pointers, Escape, and outside scrolling, but not while scrolling inside the menu.

The shared model directory, historical route resolution, effort metadata, and save-time model selection are unchanged. `createPortal` adds a direct React DOM type dependency at the existing React 19.3 level; no runtime dependency changes.

## Alternatives considered

**Only increase the width or z-index.** Rejected because they do not solve the duplicated border, clipping, or current-item placement.

**Treat the menu as a model-catalog failure.** Rejected by the actual directory and rendering evidence: the dark menu is opaque, while its custom geometry is the defect.

**Leave menu geometry entirely to the trigger.** Rejected because a trigger inside a narrow, clipped conversation column cannot guarantee a readable popup.

## Consequences

Editing uses the available column rather than the bubble cap, with one input outline. The current model opens within a viewport-bounded, opaque menu and is brought into view. Read-mode bubbles, model selection, effort choices, and edit submission retain their existing behavior.

## Testing

Unit tests pin portal mounting, selected-item scrolling, above/below geometry, viewport clamps, and inside/outside scrolling. A real Web/Chromium test verifies full-width editing, one input border, an opaque dark menu, viewport bounds, and the visible current model. The full package suite and composition gate cover the unchanged editing and model-selection contracts.
