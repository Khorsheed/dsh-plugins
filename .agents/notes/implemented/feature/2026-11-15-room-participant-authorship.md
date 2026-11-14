# Agent Note: Preserve the authenticated author of ordinary Room input

Status: implemented

## Problem

Native Session input preserves the Gateway peer in `source.principal`. Ordinary Room input instead wrote only `kind: user`, losing attribution and the information the host uses to recognize viewer-originated input. Its retry fingerprint also allowed another participant to reuse a known request ID, and overlapping retries could both pass the journal lookup before the first dispatch was appended.

## Decision

`room/postMessage` captures `principalOf(ctx.invocation)` before awaiting acceptance. It retains that principal in the native user message and includes it in the existing request fingerprint. Browser request fields cannot supply or replace it. Owner and in-process input keep their previous source and fingerprint; non-owner requests cannot match legacy dispatches without author evidence. A changed principal payload, including changed attribution metadata, conservatively conflicts with an existing request ID.

A per-Room acceptance queue serializes journal lookup and append across connections. It waits only for durable acceptance, not Agent completion. Failed acceptance releases the queue, and a caller cancelled while waiting does not start acceptance. Coordinator selection, mentions and normal Room dispatch remain unchanged; the discussion-only path is not used for collaboration.

## Alternatives considered

**A browser author field or the discussion-only API.** The browser cannot establish identity, and switching to discussion routing would change how ordinary Rooms address their coordinator and members.

**Only checking the retry signature.** This does not close overlapping acceptance before either request appends its dispatch. Serialization makes that check effective across connections.

## Consequences

The host's native message attribution can read ordinary Room authors. Existing owner request IDs remain compatible. New tests exercise concurrent retries, different authenticated authors, spoofed request fields, and the real Gateway's Room resource and revocation checks. The Room suite passes 746 tests; the package builds.

This is not the complete participant release. The tests use fixture identities and an explicit test policy, not Relay login. CLI dispatch provenance and queued admission checks are now implemented in the [execution ledger](2026-11-15-participant-execution-ledger.md). Real authentication and project-specific authorization still require integrated acceptance; the participant scope uses the target’s existing Agent configuration. Preserving a principal does not itself authorize an external Agent or confine its process.
