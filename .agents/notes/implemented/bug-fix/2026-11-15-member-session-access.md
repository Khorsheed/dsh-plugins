# Agent Note: Declare member Session resources at the Remote boundary

Status: implemented

## Problem

Member endpoints used `childSessionId`, while the host's default Session resource reader recognizes `sessionId`. Their calls therefore appeared global. Selecting a member endpoint in an official share could authorize the same method against unrelated children. The old lab policy concealed this gap with argument-checking conditions that the official share policy does not supply.

## Decision

Member endpoints explicitly declare the child Session as their Remote resource. The multiplexed member feed declares every requested member, so a mixed authorized/unauthorized batch is refused before any subscription begins. Optional member model-directory calls declare a child when present; deployment directory calls retain global semantics. Native owner behavior and wire argument shapes remain unchanged.

The member composer prefers the host's `useSessionAccess` for its current child. The previous global hook is a compatibility fallback only. The earlier lab's grants now bind actual child Sessions rather than compensating for global endpoints with custom conditions.

## Alternatives considered

**Keep global methods and validate only in the collaboration fixture.** That protects one experiment rather than the released methods; the official share policy cannot infer missing resource identities.

**Rename every wire argument to `sessionId`.** This would change callers and older clients unnecessarily. Public Remote resource readers express the relationship without a wire migration.

## Consequences

Official share capability selection can no longer make an unrelated child's member endpoints available. Owners must explicitly share the required children; parent sharing does not imply their histories or controls. Old custom policies granting only global member methods must migrate to Session bindings.

Tests use the real Gateway, the upstream share policy and fixture authority. They cover unrelated children, readers versus writers, revocation, parent-only grants and mixed member feeds. Client tests cover a denied child despite a global grant and an allowed child without a global grant. These do not verify OAuth/Relay authentication or confinement of external CLI execution.
