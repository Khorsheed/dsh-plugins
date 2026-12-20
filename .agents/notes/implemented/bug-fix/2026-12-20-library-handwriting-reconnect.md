# Agent Note: Reconcile late handwriting receipts on an open paper

Status: implemented

## Problem

A large handwritten answer could reach the host while its receipt was lost. The immediate confirmation also depended on transferring every answer within four seconds. A disconnected tablet could keep showing one unanswered question after the write succeeded.

## Decision

The host can return just a document hash, revision, save time and review for one question. The client compares it with a digest of the exact normalized payload it sent. A client without Web Crypto keeps the full document comparison. Once the original check fails, the open paper retries reads at increasing intervals and checks again on focus, network recovery or an assessment baseline. Matching receipts use the existing saved-answer path. New edits invalidate old checks.

## Alternatives considered

A longer upload timeout alone cannot settle a lost reply. Replaying writes automatically could create another revision. An image reference alone cannot attest to every pen sample.

## Consequences

Only the learner can initiate another write. A manual retry checks the outstanding save first. An unreachable host leaves the answer editable. Checks stop when the answer changes or the paper closes. The existing draft and sitting formats remain intact.

## Testing

Tests cover late matching receipts, mismatches, offline retries, new connection baselines, foreground changes, continued edits and read cancellation.
