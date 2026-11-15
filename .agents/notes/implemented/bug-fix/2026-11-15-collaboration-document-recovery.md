# Agent Note: Recover a failed development-host document

Status: implemented

## Problem

A failed initial participant page reported revoked access, expired invitations and offline targets together. Retrying its URL could replay the consumed single-use handoff and fail even after the target recovered. Transport errors also left users without a route back to their own entry.

## Decision

The carrier keeps upstream status codes and distinguishes 401 login, 403 denied access, 410 ended invitation and transient failures. Only a failed document receives the recovery page; RPC and stream responses keep their original behavior. The page removes the consumed handoff from its URL and offers an explicit document retry for transient failures. No prompt or other write is automatically resubmitted. Initial document fetches time out after 15 seconds without shortening live streams.

A trusted entry-origin link first opens a same-site return document, then navigates to the entry root so native Strict cookies apply. The page never prints upstream error bodies, invitation addresses or credentials. Current author identity and permissions remain unchanged. Deployment-host membership and granular administration are specified separately in the [permissions proposal](../../proposed/architecture/2026-11-15-development-host-member-permissions.md).

## Alternatives considered

**Retry every failed request automatically.** Rejected because a lost response is not evidence that a write was unaccepted; duplicating a prompt is unsafe.

**Ask every failure to authorize again.** Rejected because network outages do not establish that authentication or permissions expired.

**Reload the original handoff URL.** Rejected because handoffs are one-use. Recovery uses the already issued HttpOnly admission and removes the query before retrying.

## Consequences

Users can distinguish a temporary outage from an authorization refusal without gaining additional access. A 410 does not claim to distinguish expiry from explicit stopping. Public/TLS routing remains unsupported by this loopback entry implementation. Missing or expired entry admissions still require reopening from the original entry. The native viewer continues to own reconnect and status behavior after its page has loaded.

## Testing

Package tests cover status classification and return-origin validation. `dev/verify-recovery.mts` drives the actual carrier routes and Chromium through initial failure, retry and return navigation with fixture target responses; it asserts that all recovery requests are GETs. `dev/verify-navigation-access.mts` checks native local/target management and participant denials against the running official fixture, without changing grants.
