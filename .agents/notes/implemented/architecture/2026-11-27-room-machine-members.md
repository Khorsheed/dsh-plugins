# Agent Note: Room members on paired development machines

Status: implemented

## Problem

An owner can already open another development machine from the entry. A Room coordinator also needs to invite a member on that machine and receive its reply after the browser closes or the receiving host restarts.

## Decision

Collaboration handles pairing, the outgoing HTTPS exchange, per-peer workspace grants, durable requests and receipts. The existing owned-machine authorization enrolls a separate credential for the pair. The entry polls the destination while the host runs. Both directions share that connection. Each receiver selects its own workspace independently. Room discovers the optional service at runtime and accepts an optional machine ID through its existing invitation dialog and tool.

The receiving host now shares the providers, authentication states and modes from its ordinary Room catalog. Local invitations use the existing local-agent member flow and preset tools. The prototype file reader and its custom provider have been removed. A workspace choice records a directory. Existing records carry no general CLI execution grant.

The invitation uses the receiving machine’s configured workspace path as an editable default. The provider owns model and effort choices. Pending requests stay pending until a receipt reports an outcome. Only a recorded error counts as an issue.

## Alternatives considered

The browser relay requires an open page and a callback needs a reachable receiver. The existing outgoing exchange works behind NAT.

## Consequences

Both machines retain the existing per-session request history and receipts. The original prototype could create an isolated test session and return text. There is currently no receiver binding for normal local-agent invitations over the paired-host channel. The remote inventory is visible with an explicit explanation and the user can invite on the receiving machine. Existing test members cannot silently become ordinary CLI members.

After building both packages, run `pnpm exec tsx packages/collaboration/dev/verify-machine-tasks.mts` to compare both inventories with their receiving Room and check reconnection after restart. Set `MACHINE_TASK_BROWSER=1` to include desktop and phone history controls.
