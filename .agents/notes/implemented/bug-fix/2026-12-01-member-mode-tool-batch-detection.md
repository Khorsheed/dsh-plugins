# Agent Note: Member mode tools detect the scoped batch registry

Status: implemented

## Problem

A Codex room member could list the game tools on host 0.2.3-alpha.3, but opening, reading, and publishing all returned `ToolBatchExecutionError`. Alpha.3 replaced the registry's `schemas` with `getAll` and removed `executable`, while execution still requires a batch. The member bridge adapted its listing only. It passed a legacy single-call object without `calls`, so the scheduler threw at `toolCalls.map` before any game tool ran.

## Decision

`PresetToolHost` selects the batch request when the tools service exposes the scoped registry's `getAll` or the 0.2.2-rc.1 registry's `executable`. When neither method exists, it keeps the legacy single-call request. The same scoped member, authorization check, cancellation signal, and result conversion apply to all variants.

## Alternatives considered

**Retry with a different request on a batch error.** Rejected: a batch failure does not in general prove that no body ran. Retrying can repeat a mutating call such as publish. Choose the request shape before dispatch instead.

## Consequences

The room member can reach the actual game tool result again. The fix requires no changes to game projects, version state, or the host.

## Testing

`packages/local-agent/tests/mode-tools.spec.ts` mounts the real scoped host registry with three in-memory game-mode tools. Before the fix, listing succeeds and execution fails with `ToolBatchExecutionError`, caused by `Cannot read properties of undefined (reading 'map')`. After the fix, all three return their fixture results. Existing fake registries continue to cover the legacy request and the rc.1 batch request.
