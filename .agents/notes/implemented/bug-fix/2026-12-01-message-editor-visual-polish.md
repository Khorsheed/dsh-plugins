# Agent Note: align the message editor with the host composer

Status: implemented

English | [中文](2026-12-01-message-editor-visual-polish.zh.md)

## Problem

The previous editor repair removed the bubble's narrow cap by letting the edit surface fill the whole transcript row. On a wide conversation that traded one extreme for another. The textarea also inherited a larger font and an excessive single-line height, while its actions floated outside the input, making the result visually rough.

## Decision

Use the host's current metrics rather than inventing another width or card style. Reading bubbles follow the host's content-width ratio. The edit stack follows `--dsh-composer-card-max-width`; its input and actions share the composer's elevated card background, panel radius, and soft elevation. The textarea has no second border, follows the Settings font axis, and starts at a 36px single-line floor while retaining the 240px auto-grow cap.

The model selector sits on the left and the buttons on the right inside the same card. The row wraps when narrow, long model names ellipsize, and the button group stays together. The existing model catalog, route recovery, reasoning efforts, save behavior, and current-item scrolling remain unchanged.

The model menu reuses the host's public `MenuSurface` and `MenuGroup` primitives instead of imitating their material and headings. Its compact width is 280px when the viewport allows, its left edge aligns with the trigger, and an 8px trigger gap plus a 12px viewport margin keeps it visually attached to the editor. The host's 34px option rows, trailing checks, sticky group headings, elevation, and chevron rotation replace the local approximations.

The earlier [editor layout repair](2026-12-01-message-editor-layout.md) remains the decision record for the portal and overflow repair. This note supersedes only its full-width and bordered-textarea presentation.

## Alternatives considered

**Return to the bubble's narrow cap.** Rejected: it restores the original cramped editing experience.

**Keep the full-row editor.** Rejected: wide conversations make long single-line messages needlessly span the screen and disconnect the controls from the text.

**Invent fixed pixel dimensions.** Rejected: the host already publishes the composer width, font axis, surface, radius, and elevation; fixed values would drift with the column and user preferences.

**Keep the 360px right-aligned custom menu.** Rejected: right alignment throws the card away from the editor when the trigger sits at the editor's left edge, while the custom material and headings duplicate the host primitives with visibly rougher results.

## Consequences

The editor is bounded by the host composer rather than the bubble or the full row. A one-line draft uses a compact 36px input instead of the former oversized box, with the same font size as the user message. One elevated surface replaces the separate bordered input and detached buttons. Ordinary reading, editing, model selection, and submission semantics do not change.

## Testing

The real Web/Chromium acceptance compares the editor's computed background, radius, and font size with the host composer, compares the input's font size with the user message, and checks the 36–40px single-line range. It also resizes to a narrow viewport and asserts that the final action stays inside the card. Browser assertions pin the menu's 280px width, trigger-left alignment, shared nontransparent material, scrolling viewport, and current-model visibility; unit tests pin both horizontal clamps and the vertical gap. The complete package suite and repository gate cover regressions.
