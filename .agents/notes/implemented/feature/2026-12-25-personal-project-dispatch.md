# Agent Note: Route direct personal requests to project agents

Status: implemented

## Problem

The [explicit assignment flow](2026-12-15-personal-workbench-assignments.md) requires a user-picked conversation. A natural language request for a station quiz could produce a text reply without a saved paper.

## Decision

Keep the receipt-only tool. Add a separate task tool to the personal preset only when Room, session references and the host catalog are available. Only projects discovered on this direct owner request are eligible. Forward the owner's request without the desk quote. A provider supplies exact bindings, a preset and optional instructions. Recheck the project and worker before dispatch. Room handles approval, delivery and replies. Only one attempt is allowed per turn. Disable this path with the manual policy.

When several coaches have the same book, a successful lesson write on the selected current station can disambiguate them. The host checks a structured tool argument locally and returns no trace to the model. If this evidence is inconclusive, use explicit assignment. A configured specialist uses a fresh agent with the operator's model. Its selection never changes the user's default.

## Alternatives considered

**Give every tool to Personal Agent.** Project-specific teaching rules and state would follow it into unrelated requests.

**Guess from the most recent chat.** An empty or unrelated discussion can be newer than the coach that wrote the lesson.

## Consequences

A new named and bound conversation can remain after denial. First contact still uses Room consent. A follow-up from a worker cannot dispatch another task. Tests exercise stale bindings, owner checks, ambiguous targets, specialist selection and lesson continuity.
