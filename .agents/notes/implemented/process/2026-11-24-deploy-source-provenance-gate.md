# Agent Note: deploy-3080 requires mainline and committed sources by default

Status: implemented

## Problem

The default development path already said `worktree → main → 3080`, but the deployment entry point did not enforce it. `AGENTS.md` invited any agent to run the self-service flow, while `deploy-3080` merely warned when a named package was dirty. An agent could therefore build, install, and restart production from uncommitted files in the shared main checkout. The resulting tarball worked, but its source had no git commit anchor. A dirty-only gate would also miss a clean feature branch whose commits had not been merged into local `main`.

## Decision

`scripts/deploy-3080.mts` now runs a source-provenance gate after request validation and before build, pack, or profile mutation. It compares the `HEAD` and local `main` commit ids and requires them to match, then requires every path named by `--package` to be clean. Comparing commit ids accepts a detached checkout at local `main` but rejects an unmerged feature branch even when that branch is clean. Unrelated packages may remain dirty so one agent's work does not block another's deployment.

The gate covers both restarting deployments and `--no-restart`, because the latter still writes the production profile. Normal self-service deployment needs no additional approval once these conditions hold.

An emergency dirty-source deployment requires explicit human approval and the new `--allow-uncommitted` flag. The flag waives only the dirty-package check, never the local-`main` check. The script prints the affected paths and warns that production will run code without a git commit anchor. After verification, the operator must commit the sources and redeploy from clean local `main`; the emergency state is not an accepted final deployment state. Uncommitted WIP otherwise belongs in lab.

## Alternatives considered

**Keep the warning and clarify the documentation only.** Rejected: the previous warning already made the risk visible but did not stop the exact uncommitted deployment path. The entry rule and the executable gate now say the same thing.

**Forbid dirty-source deployment without an exception.** Rejected: a genuine emergency can need a production verification before the normal commit cycle completes. The explicit flag preserves that path without making it the default or hiding its provenance cost.

**Require the whole repository to be clean.** Rejected: this is a shared multi-agent checkout. The deployment owns only its named package paths; unrelated in-flight work must neither be included in the check nor block an otherwise traceable deployment.

**Check the current branch name instead of commit ids.** Rejected: branch-name equality would reject a detached checkout whose `HEAD` is exactly local `main`, while commit equality expresses the actual source requirement directly.

## Consequences

- The reported dirty-tree deployment path and the clean-but-unmerged feature-branch path now fail before build or packing. Existing build/test, packaging, credential, preflight, restart, and canary gates are unchanged.
- `scripts/deploy-3080.spec.ts` runs the real orchestrator against fake executables and pins the default refusal, the emergency override, and the rule that the override cannot bypass local `main`.
- The gate is a preflight check, not an isolated source snapshot. Package ownership and worktree discipline still must prevent another writer from changing the named sources while a deployment is running.
- Previously deployed tarballs are not audited or rewritten by this change; the rule applies to subsequent deployment requests.
