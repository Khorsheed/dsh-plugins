# Agent Note: Room members on paired development machines

Status: implemented

## Problem

An owner can already open another development machine from the entry. A Room coordinator also needs to invite a member on that machine and receive its reply after the browser closes or the receiving host restarts.

## Decision

Collaboration handles pairing, the outgoing HTTPS exchange, per-peer workspace grants, durable requests and receipts. The existing owned-machine authorization enrolls a separate credential for the pair. The entry polls the destination while the host runs. Both directions share that connection. Each receiver selects its own workspace independently. Room discovers the optional service at runtime and accepts an optional machine ID through its existing invitation dialog and tool.

The first provider creates a native DSH session and reads UTF-8 files in the selected workspace on macOS and Linux. A follow-up resumes the same execution session. The originating Room owns membership, dispatch and the returned speech. The receiving host owns the execution session and its tool events. Both endpoints record each request and its receipt. The development-machine history groups them by originating session and host direction, with the original question and reply in the detail.

## Alternatives considered

A browser relay needs an open browser. A public callback to a local machine requires a reachable address. The outgoing exchange uses the existing destination address and works while the entry is behind NAT.

## Consequences

The two plugins can still run independently. Local invitations retain their existing provider path. A receiver restart during execution records an interruption instead of replaying an uncertain operation. A reply arriving after the sender's two-minute wait is available in the task history. Remote CLI providers, editing files and mirroring the full execution log into the originating Room are outside this increment.

Run the two-host fixture with `pnpm exec tsx packages/collaboration/dev/verify-machine-tasks.mts` after building both packages. Set `MACHINE_TASK_BROWSER=1` to include the browser history checks. The host, sessions and filesystem reads are real. A deterministic model adapter supplies tool calls for the fixture.
