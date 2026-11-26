# Agent Note: Keep mobile hero pickers on the composer width axis

Status: implemented

## Problem

On wide mobile viewports such as iPad landscape, the new-session workspace and agent-preset controls stayed at the screen's left edge while the input card remained centered. Mobile stretches the composer stack to give the welcome hero vertical space and dock the editor, but that stretch also made the picker row full-width.

## Decision

The picker row uses the official hero stack's width formula: the composer card maximum plus both side clearances, capped at 100% of the available width. It is centered and uses border-box sizing. Its existing padding, gap and wrapping remain unchanged. No device detection or breakpoint is involved: narrow phones take the 100% branch, while wide viewports take the centered, capped branch.

## Alternatives considered

**Add an iPad-only fixed inset or breakpoint.** This would duplicate the Host's adaptive width calculation and drift when the conversation column or user-selected content width changes.

**Constrain the entire mobile composer stack again.** This would change the welcome and editor geometry alongside the pickers. Restricting the correction to the picker row preserves the mobile hero layout and limits the change to the misplaced controls.

## Consequences

iPad-width layouts keep the workspace and preset controls on the same axis as the input card. Phone-width layouts retain their previous full-width row and editor clearance.

The mobile package builds successfully, with 191 tests passing and two skipped. A regression test pins the shared width rule. Browser geometry checks at 1366×1024 and 390×844 compare the old and new rules: the iPad viewport moves the picker row from the screen edge to the composer axis, while every measured iPhone coordinate remains unchanged.
