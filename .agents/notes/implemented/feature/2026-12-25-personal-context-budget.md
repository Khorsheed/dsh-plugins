# Agent Note: Keep project data on demand in personal conversations

Status: implemented

## Problem

A station request could carry another textbook's chapter list, repeat it after every send and load the target outline even when only the current station mattered. The forwarded task could wait for consent while the user switched the binding.

## Decision

Send a short removable workbench label with the current reading position. Keep old quotes readable in history and strip both formats from forwarded tasks. Resolve project identity against the live catalog. Request the outline or chapter explicitly for books with station inspection. Keep short conversation excerpts with full messages available by sequence. The personal instructions distinguish discussions from deliverables. [First contact](../bug-fix/2026-12-25-room-help-consent.md) rechecks the exact worker, binding and preparation after the wait. Show the active task in the drawer until the result arrives.

## Alternatives considered

**Rewrite earlier messages.** That would alter the owner's history and invalidate cached conversation content.

## Consequences

Project names can be ambiguous and require clarification. A chapter lookup can take another call. No periodic model request or summary job runs. The delivery fixture checks a station task, the first-contact preview and a paper follow-up without an attached outline.
