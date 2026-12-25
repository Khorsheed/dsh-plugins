# Agent Note: On-demand machine exchange

Status: implemented

## Problem

Every paired host received an exchange every 3.5 seconds, including when the user worked exclusively on this machine. Room also reads provider lists for local features. Connecting those reads to remote discovery would reintroduce idle traffic.

## Decision

Collaboration reads the persisted queue locally. A direct machine exchanges on explicit sync, enrollment, grant changes, remote selection, and task delivery. An admitted request stays pending until a final receipt arrives. Confirmation drives a final exchange. Concurrent operations share one request per machine. Failed automatic exchanges back off to two minutes.

Room lists locally known names and loads a missing catalog only for a selected machine. Reverse peers reply through the existing outbound connection. Background pickup is an independent opt-in per direct entry, checked roughly every 21 seconds when idle. Removing the entry disables pickup. The execution workspace must still be authorized.

## Alternatives considered

**Poll every machine less often.** This still contacts unused machines indefinitely.

**Only exchange while a page is open.** Closing a page could strand a running task and its reply.

## Consequences

With pickup off, a task queued on the reverse peer waits for an exchange. Recent contact expires to unknown. A manual sync can check for work without starting a subscription. Web login lifetime is unchanged.
