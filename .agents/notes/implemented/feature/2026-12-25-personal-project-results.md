# Agent Note: Open the exact work returned by a project agent

Status: implemented

## Problem

A [project task](2026-12-25-personal-project-dispatch.md) runs in another conversation. Its sidebar may be off screen. The last open paper can be unrelated to the requested work.

## Decision

The personal drawer watches the Room journal. Resolve the selected help ID and asking session against the target's retained event window. Only consider successful tool results paired to that worker turn. A provider parses the shared navigation line and checks the object. Revalidate the destination on click. Library also checks the paper, book, binding and supersession. Release transient references. Keep the original personal conversation on wide screens. A narrow screen can reopen the same conversation.

A solo personal session keeps the native composer so its removable quote and request ID survive the first help request. Room still handles consent and switches to the group composer when a member joins.

## Alternatives considered

**Navigate to the newest write.** Independent requests can finish out of order. The background worker is off screen and cannot take focus.

**Read the final reply.** A model can mention a different paper or omit a destination.

## Consequences

Replays restore doors only. An unavailable worker, old event outside the loaded window, changed binding, remote target or unsupported provider leaves the execution chat as fallback. Verify with the delivery tests and the isolated workbench fixture.
