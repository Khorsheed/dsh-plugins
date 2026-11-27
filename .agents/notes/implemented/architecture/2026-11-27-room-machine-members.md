# Agent Note: Room members on paired development machines

Status: implemented

## Problem

An owner can already open another development machine from the entry. A Room coordinator also needs to invite a member on that machine and receive its reply after the browser closes or the receiving host restarts.

## Decision

Collaboration handles pairing, the outgoing HTTPS exchange, per-peer workspace grants, durable requests and receipts. The existing owned-machine authorization enrolls a separate credential for the pair. The entry polls the destination while the host runs. Both directions share that connection. Each receiver selects its own workspace independently. Room discovers the optional service at runtime and accepts an optional machine ID through its existing invitation dialog and tool.

Selecting a local workspace enables native members for that pair. Older inventory-only selections require a fresh selection. The receiving host publishes its own provider and mode catalog. The editable working directory resolves inside the selected workspace. The provider supplies its model and effort choices.

## Alternatives considered

One receiver Room per member would divide a single source team across several conversations. The source session gives all its invited members a shared local Room.

## Consequences

The source machine and source session identify one Room on the receiver. Two members invited from that session have separate local-agent child sessions in that Room. The original Room journals each member’s reply. The mailbox deduplicates repeated requests after reconnect.

Run `pnpm exec tsx packages/collaboration/dev/verify-machine-tasks.mts` after building Room, collaboration and local-agent and its Kimi provider. The lab uses two local hosts and the configured Kimi model endpoint. Set `PROBE_AGENT_PROVIDER=codex` to use the Codex provider. It checks member identity, two replies and redelivery.
