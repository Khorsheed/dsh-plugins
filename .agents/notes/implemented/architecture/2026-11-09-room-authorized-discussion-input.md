# Agent Note: Host-authorized discussion input for shared Rooms

Status: implemented

## Problem

A cloud Room needs multiple authenticated human authors without pretending that they all own the host Session or adding another Agent scheduler. The existing local Room already owns durable journals, member identity, dispatch queues, stopping and recovery; its public human input assumes the host owner and does not carry an external authenticated author.

## Decision

Room accepts an optional `discussion` routing marker when `ensureRoom` creates a Room. The marker replays into `RoomState` without changing existing local Rooms.

`postDiscussionMessage` is a host-only service method, not a Remote or model tool. Its trusted caller supplies an authenticated author, request identity, text and explicit Agent member IDs. Room persists only the author's public source/id/display-name provenance, a request signature, and the exact native user-message reference. A message with no Agent IDs is discussion only and never falls back to a coordinator. Explicit native DSH and CLI members use the existing DispatchEngine, preserving per-member serialization and cross-member concurrency.

Identical retries return the original receipt and recover through the existing engine; changed request identity/content is rejected. A partial native-message write is matched by its durable request identity, not inferred from text or event order. The service does not authenticate the author: the collaboration authority must verify membership and target permission before calling it. No provider or message-editing plugin is adapted by this seam, and no generic RPC or arbitrary Session read is exposed.

## Alternatives considered

**Mirror the complete native client and every provider.** Rejected: it combines transport, resource authorization and execution adaptation in one large surface. This change keeps the one execution core and adds only the discussion input it lacks.

**Make discussion a public Remote or accept display names as targets.** Rejected: the browser cannot authenticate authorship, and equal human/Agent names are not stable identities. The caller supplies server-verified member IDs instead.

**Add a collaboration-owned queue.** Rejected: duplicate queues would weaken stop, withdrawal and restart reconciliation instead of reusing the existing semantics.

## Consequences

The host caller is part of the authorization boundary. Room trusts its author and target IDs only after the caller has checked them; the method is never a direct browser capability. Cloud membership, invitations and the independent collaboration panel remain separate from local Room state.

## Testing

`pnpm --filter @khorsheed/dsh-room build` and `pnpm --filter @khorsheed/dsh-room test` passed: 62 test files, 720 tests. The added cases cover two human authors, discussion without execution, explicit native and CLI dispatch, same-name human/Agent identity, retry/conflict handling and rejection on ordinary Rooms. These are service-level tests with Agent test doubles, not real-model, cloud deployment or browser acceptance evidence.
