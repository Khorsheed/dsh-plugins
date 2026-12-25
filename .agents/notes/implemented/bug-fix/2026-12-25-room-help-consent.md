# Agent Note: First contact above the conversation input

Status: implemented

## Problem

The [member card repair](2026-10-29-room-card-out-of-folded-turn.md) moves a running member's card. A coordinator asking another conversation has no such run. Its consent card could stay inside a collapsed tool call for ten minutes. The old session title and an internal instruction often hid the intended work.

## Decision

The session list already reads pending cards. Share their IDs with the native input dock and Room composer. Each mounted session resolves its own pending help consent through Room state. A button answers the original question ID. An expired card cannot send a late answer. Keep the timeline and its answer history.

For [project dispatch](../feature/2026-12-25-personal-project-dispatch.md), the server receives the project label, the owner's request and a validation callback from the caller. Keep worker instructions in the delivery. Show the actual recipient and task before contact and check the binding again after permission. Distinguish expiry from refusal.

## Alternatives considered

**Expand the tool call.** There is no public control for the host fold. Replaying an old approval could also make it look actionable.

## Consequences

Visibility follows the existing four-second poll. Later contact in the same Room keeps the existing policy. Tests cover rejection, expiry, stale targets and answering the right question on the composer.
