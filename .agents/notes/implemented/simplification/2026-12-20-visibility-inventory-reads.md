# Agent Note: Share simultaneous inventory reads for panel visibility

Status: implemented

## Problem

Eleven independently bundled visibility checks requested the same inventory at startup. On a slow link their responses delayed the first session list.

## Decision

The reader is keyed by the Cordis root and connection generation. Eight existing panel kit consumers inline its source at build time. Datasets, Eval and Room keep the same small reader in their visibility files to preserve independent installation. A realm-wide weak map joins concurrent calls across bundles. The promise is released on either outcome, with an identity check so an older completion cannot clear a newer read. Each plugin keeps its own optional service probe, grant rules and failure behavior.

## Alternatives considered

**Persisting the inventory** would require invalidation for changes in permissions and installed plugins. **Wrapping fetch** would also affect unrelated host traffic and cancellation.

## Consequences

Independent consumers such as the host plugin manager keep their own reads. Tests cover separate bundle instances, application and generation boundaries, rejection and retry.
