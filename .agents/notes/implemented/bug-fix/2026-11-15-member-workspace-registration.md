# Agent Note: Register persisted CLI members in their existing workspace

Status: implemented

## Problem

A local-agent member transcript can have a valid cwd and parent but no workspace membership. Official Liveshare `addSessions` requires every source Session to belong to the primary source's workspace. Consequently, including an existing Room member in an invitation fails even when both use the same directory.

## Decision

After persisting a child transcript, local-agent probes the optional public workspace service, resolves an existing workspace by the child's own cwd, and calls its validated `attachSession` method when the child is absent. It does not create workspaces, change cwd, or infer membership from the parent. Missing capability is a no-op; registration failures are logged without invalidating a successfully persisted conversation, and later syncs retry.

The collaboration invitation UI explains the official unknown/mismatched-workspace refusal and withdraws a partially created invitation. Cross-directory Room members remain unsupported by this official multi-source share API. Matching cwd is a workspace catalog fact, not a filesystem sandbox for the CLI.

## Alternatives considered

**Attach every child to the parent's workspace.** The host validates canonical cwd, and a member may deliberately work in another directory. Bypassing validation would misrepresent both execution location and share scope.

**Create a workspace on every CLI execution.** This changes the user's workspace organization and still cannot make different directories one official share scope.

**Patch the host's sharing rules.** This repository tracks upstream without maintaining a host fork. Cross-directory sharing needs an explicit upstream capability.

## Consequences

Same-directory members can participate in official source selection without a collaboration installation on the target. Unregistered or different-directory members still fail closed at publication. Member registration has focused coverage for optional absence, exact cwd lookup, idempotence and host rejection; the local-agent suite passes 613 tests. The loopback official-tunnel acceptance fixture exercises actual workspace validation separately from production Relay authentication.
