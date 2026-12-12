# Agent Note: Lab official exec-host verification

Status: implemented

English | [中文](2026-12-13-lab-exec-host-verification.zh.md)

## Problem

Lab's Docker provider owns isolated experiment units and their fingerprints. The official execution-host registry supplies managed Node processes, ripgrep, remote file transfer, sandbox enforcement, and cancellation, but no Docker image or experiment fingerprint. Replacing Docker would erase evidence or silently change the environment. A remote verification path also must not require a Docker unit just to satisfy the existing method signature.

## Decision

`VerifyOptions.host` is an explicit, optional selection of an official execution host. `LabService.verify` keeps the existing in-unit path by default. With `host`, it can run without an acquired Docker unit and records actual handle, platform, cwd, sandbox, and ripgrep availability; mission annotations include the same evidence. No Docker image or new isolation fingerprint is invented.

The registry executes a self-contained function through its public `define` API. Material files are uploaded one at a time, using unique per-run directories and the host platform's path syntax. `copyLabFile` uses the official upload/download lifecycle for results. Timeout passes cancellation with `awaitStop: true`; cleanup removes only the per-run material directory and reports cleanup failures without hiding the command outcome. Symlink material is rejected rather than silently lost.

The narrow local registry declaration keeps compilation bounded while the real official implementation supplies all runtime behavior. `zod` is included in `dsh.runtimeDependencies`, so the schema validation needed by `define` is available in a packed installation.

## Alternatives considered

- **Add another isolation provider and call it Docker-compatible.** Rejected: the official host does not create the declared image or its fingerprint.
- **Require a Docker unit for remote verification.** Rejected: remote-only checks would still require Docker even when no container semantics are needed.
- **Fall back to unconfined execution on macOS.** Rejected: the official host has no supported runner here and returns `SANDBOX_UNAVAILABLE`. The acceptance run keeps that failure as evidence and uses explicit `danger-full-access` only inside the isolated fixture directory.

## Consequences

Docker remains the isolation provider. Official SSH can supply a registered host in a deployment, but no external host, credentials, or SSH bootstrap was exercised in this wave. No baseline upgrade, deployment, or publication is implied.

## Testing

All 150 Lab tests pass, including material copy, sandbox evidence, timeout cleanup, and remote-only verification without Docker. The real local daemon reports managed Node and ripgrep, returns material content, cancels a long command, and completes upload/download. A confined command on macOS is refused rather than silently allowed. Official IM shows zero bots and no external connection; Inspector opens; the Office skill is in the catalog. DevTools emits unsupported-domain and `file://` source-map errors, so complete Chrome protocol/source-map compatibility is not claimed.
