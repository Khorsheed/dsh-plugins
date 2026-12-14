# Agent Note: Gate the canvas Quote action on the session's canvas grant

Status: implemented

English | [中文](2026-12-14-canvas-quote-preset-visibility.zh.md)

## Problem

The canvas package registered 「存为画布卡片」 whenever a session existed. The writing suite correctly grants canvas tools only to canvas-enabled presets, but a standard-mode selection menu still offered a canvas destination whose workbench was hidden. The right-Sidebar visibility check did not cover this third-party Quote action.

## Decision

The action's existing `available(target)` gate requires both a session and `CanvasTabVisibility.show(sessionId)`. It therefore uses exactly the tab's profile-root, preset, and room-member grants and the same fail-open behavior for unreadable capability data. The registration remains probed through the public `ctx.quoteActions` registry; no second visibility registry or mode-name list is introduced.

The no-session check remains explicit because the visibility criterion intentionally fails open on the home screen, while an action that writes through a session still requires one.

## Alternatives considered

- **Keep the action global.** Rejected: a standard-mode user sees a destination that is unavailable in that session, contrary to the suite's mode boundary.
- **Hardcode the writing preset.** Rejected: standalone canvas installation can grant tools at the profile root, and rooms can receive the capability through a member. Only the shared grant check covers all supported paths.
- **Register and unregister the action on every session switch.** Rejected: the public Quote registry already evaluates each contributed action's availability for the selection's target session. A second lifecycle would duplicate that decision without changing the result.

## Consequences

Standard and other sessions without canvas tools no longer show 「存为画布卡片」. Canvas-enabled sessions retain the existing action and card-writing behavior. Standalone root-mounted canvas installations keep the action in every session. Other Quote actions and all saved canvases are unchanged.

## Testing

The client activation test mounts the real Canvas `apply`, supplies the official inventory shape, and asserts that the registered action hides for standard, shows for writing, and refuses a missing session. Canvas's 36 test files and 586 tests pass after the change. In the real alpha browser composition, the standard menu contains only quote, side chat, and copy; the writing menu retains the canvas action, which opens the canvas. The acceptance installer is loaded from the selected source root and checks that the unpacked Canvas client matches its input build byte for byte, so a worktree's stale transitive dependency cannot masquerade as the current artifact.
