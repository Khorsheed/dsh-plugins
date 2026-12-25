# Agent Note: Room members on paired development machines

Status: implemented

## Problem

An owner can already open another development machine from the entry. A Room coordinator also needs to invite a member on that machine and receive its reply after the browser closes or the receiving host restarts.

## Decision

Collaboration handles pairing, the outgoing HTTPS exchange, per-peer workspace grants, durable requests and receipts. The existing owned-machine authorization enrolls a separate credential for the pair. The entry exchanges on demand while the host runs. Background pickup is optional per destination. Both directions share that connection. Each receiver selects its own workspace independently. Room discovers the optional service at runtime and accepts an optional machine ID through its existing invitation dialog and tool.

Selecting a local workspace enables native members for that pair. Older inventory-only selections require a fresh selection. The receiving host publishes its own provider and mode catalog. The editable working directory resolves inside the selected workspace. The provider supplies its model and effort choices.

## Alternatives considered

One receiver Room per member would divide a single source team across several conversations. The source session gives all its invited members a shared local Room.

## Consequences

The source machine and source session identify one Room on the receiver. Remote invitations create its native members and return that Room’s session ID. The source saves a linked session. Its coordinator uses the existing `room_help` thread to send the original question to the receiving coordinator. The receiver records the inbound help and its member discussions. When the addressed coordinator delegates, the turn that has received the task’s member reports supplies the help reply. The paired mailbox returns it to the asking member and deduplicates repeated exchanges.

A follow-up can address a different member of the same receiving Room for that message. Omitting the member preserves the original thread address. The receiver returns the actual member name with its answer and reports a missing recipient to the asker.

Each peer decides which local workspace accepts tasks. A pending request grants no access. The two directions exchange decisions over the existing mailbox connection, with sequence numbers to ignore replays. A release refers to the grant it observed. The pairing survives removing a saved Web entry and its browser credential. Device cards and Room tools read the same host-local device name.

Editable device names share one inline editor and the host edit icon. The address line shows the known host and port. Connection status follows peer contact independently of agent grants and Web login. The host menu offers opening a known Web entry, synchronizing task status and removing the local entry. Removal turns off background pickup.

Paired invitations return the target Room ID; follow-ups use Room help. Legacy proxy roster entries stay in the transcript and are skipped on replay. Workspace grants use the paired grant actions; existing native workspace assignments remain readable.

Build Room, collaboration, local-agent and its Kimi provider and run `pnpm exec tsx packages/collaboration/dev/verify-machine-tasks.mts`. The fixture configures a CLI coordinator on each host. It checks two real file reads, their combined reply, and replay. Set `PROBE_KEEP=1` to leave both instances open after acceptance. `PROBE_A_PORT` and `PROBE_B_PORT` select the loopback ports.
