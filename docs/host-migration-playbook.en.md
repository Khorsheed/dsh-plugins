# Host Major-Version Migration Playbook

> A field record of the 2026-09-10/11 migration from 0.1.2 to 0.1.5-rc.1, distilled into a reusable checklist. Follow it on every host line switch; append new traps when the next migration ends.

## Phase 0: Recon (no code)

1. **Pin a read-only checkout**: clone the target host tag to `~/code/deepseek-harness-<version>` (pinned tag, deps installed, libs built). The main `~/code/deepseek-harness` checkout is prod 3080's and stays untouched during the migration — it is watchdog-guarded and its credential binds to HEAD.
2. **Read the delta, build the disposition matrix**: the host's changelog → per package four outcomes — **integrate** (adopt new host capabilities), **unblock** (features the host finally supports), **re-seat** (move self-drawn UI onto official slots/APIs), **retire** (the host covers it natively). UI placement decisions (what moves to the right sidebar, what stays conversation-scoped) are made here, not during implementation.
3. **Keep the seam ledger**: `docs/upstream-seam-registry.md` records every "we want it, the host has no seam" point; re-audit at the end of the migration for retirements.

## Phase 1: Baseline and per-package adaptation

1. **Baseline commit first**: peer/devDeps onto the new host line and the cordis override, in one isolated commit (see bb04c84). Advance `verifiedHost`; keep `minHost` unchanged unless implementation use and runtime tests on the declared floor prove a higher minimum. Every package adapts on top of the baseline.
2. **Adapt package by package**, one commit per break, `!` marks breaking.
3. **Host face before client face**: gen-typert → tsc → tsdown, never reorder (the client tsc consumes the generated remote types).
4. `DSH_HARNESS` points at the pinned checkout for the whole wave, never the main one.

### Adaptation traps (all hit for real this wave, by likelihood)

| Trap | Symptom | Fix |
|---|---|---|
| cordis inject ancestor chain | `sub.slots` in a nested plugin throws "without inject"; cordis rolls back the whole fiber, taking a completed registration with it (bfd6a87) | A nested plugin reaches only its own inject ∪ its ancestors' inject; declare it on the parent or register linearly |
| `ctx.get` vs property access | `ctx.remote.xxx` is inject-guarded; probing fails silently (fd1059d) | Probe optional services via `ctx.get('remote.xxx')`, or a nested plugin with inject |
| notify wakes only inject declarers | An optional service arriving late never activates the consumer | Probe-then-register must use the nested `ctx.plugin({inject: [...]})` form |
| Adding an optional parameter to a Typert Remote is breaking | The client validates arity against the declared count; a one-arg call throws on the spot (195982e — four provider auth cards all read "logged out") | Update every caller when a Remote signature grows; pin the arity in a regression test |
| Session records are a released format | Extension members a plugin wrote into `source` are refused by the next strict migrator (34e88d4) | Never write out-of-spec members; repair polluted history with `scripts/repair-session-source-op.ts` |
| New official transitive dependencies are not pinned | Existing pins covered only the old dependency graph; release-age resolution selects an older RC and creates a mixed type surface | Add every such package to both `minimumReleaseAgeExclude` and `overrides`, regenerate the lockfile, and grep for every old line instead of reusing the previous pin list |
| Desktop/browser binaries are missing | Electron worker or Playwright reports a missing executable although product code is unchanged | Run Electron's `install.js` separately (the official `ELECTRON_MIRROR` is allowed with SHA-256 checks kept), then install the CI-matching Playwright Chromium; missing binaries never count as a skip or a pass |
| The client build record is missing | Separate `build:lib` / `build:web` runs produce working code but no Current version row in Settings | Run the host root `pnpm run build` exactly as CI does so `writeClientBuildRecord` emits the complete record; never hide the gap by skipping the version assertion |

### Checklist for the 0.2.3 alpha series

- **Pin the whole foundation per tag**: alpha.1 = Cordis 4.1.0 + Loader/Include/Group 1.1.0; alpha.2 = Cordis 4.2.0-alpha.1 + trio 1.2.0-alpha.1; alpha.3 = Cordis 4.2.0-alpha.2 + trio 1.2.0-alpha.2; alpha.4 = Cordis 4.2.0-alpha.3 + trio 1.2.0-alpha.3 + Cosmokit 1.10.0-alpha.3 + Schemastery 3.20.0-alpha.3. Audit these vendor packages and new transitive dependencies as well as dsh packages. An old Loader makes the registry root fail on the missing `EntryValidationError` export; do not misdiagnose that as upstream deleting the class.
- **Split Session types from runtime on alpha.4**: `dsh-session` retains interfaces, events, and surface predicates; the `Session`/`SessionStore` implementations, plugin-record helpers, `foldSurface`, and `validateSessionLog` move to `dsh-session-store`. Mount `dsh-session-data-persisted` in Agent compositions. Direct embedders create/open data through `ctx.sessionData`, then call `ctx.sessions.prepare(data, …)` or `Session.fromData`. Public parameters use the Session interface; alias the concrete construction class locally to avoid private-member nominal-type conflicts. Mirrored Sessions that already own their persistence write handle may use `ArraySessionData` with the new constructor so they do not open a second writer. Tests may use the thin `build/session-test.ts` fixture, but production code must not import it; mount `PersistedSessionDataService` beside real Stores.
- **Migrate alpha.4 Remote calls and authorization together**: `session.modelCatalog`/`initializeDefaultModel` becomes `models.catalog`/`initializeDefaultModel` (the Host service is `modelController`), and `canOpenWorkspacePath`/`openWorkspacePath`/`workspacePathApplications` becomes `desktopFiles.canOpen/open/applications`. Update `models/*` and `desktopFiles/*` access-policy strings and error codes in the same batch, not only client calls.
- **Review alpha.4 product capabilities in independent batches**: session activities, chat selection/user actions, ordinary-session auto-resume, IM, remote execution environments, Office, SessionData/SessionQuery, and `workspace-changes` each need separate acceptance. One-shot official subagents, live-only change summaries, and single-root file trees do not replace whole community packages. See the [alpha.4 capability review](../.agents/notes/proposed/architecture/2026-12-06-host-023-alpha4-capability-review.md).
- **Use a runnable public entry**: prefer the preset projection from the registry root. Although exports expose `src/session.ts`, Node does not strip TypeScript under `node_modules`, and older typert rejects a non-relative `.ts` import. That source subpath is not a runtime shortcut. When alpha.1's root dependency graph is broken, fall back only to the package's compiled `lib/types/session.js` so the real preset survives; delete this internal-path fallback once upstream publishes the `./session` entry requested in the seam registry.
- **Build browser artifacts per line**: alpha.1/2 use React 18, tool-executor, and an inlined structural store; alpha.3/4 use React 19, tool-registry, and the shared store platform module. All four use `meta.stylesheets`; it is not exclusive to alpha.3. Clean `tsbuildinfo`, install, build, test, and pack independently on every tag. Never extrapolate one tag's result to another.
- **Turn extension events into plugin records**: append through `appendPluginRecord()` with a `plugin:` prefix and `ignorable: true`. Normalize to old in-memory names only at the business-read boundary; do not extend `KNOWN_SESSION_EVENT_TYPES`. `snapshotEvents()` is not a synonym for plugin business history: validate the durable log there, and use the owning package's record normalizer for business assertions. A fixture mounting SystemPrompt registers the real projection registry first and supplies `projectionsBySession` and `binding`; PTC results carry `output`, and branded tool IDs use `brandString`.
- **Decode Zstandard by real frame ranges**: Node 24.22 decompresses concatenated frames, so slicing at every magic value and joining the results duplicates history. Scan headers, block sizes, and checksum tails, then decompress each complete frame once. The JSONL root does not publicly export those helpers; S26 requests a standalone `./zstd` entry rather than TypeScript source imports or a private compiled path.
- **Migrate history only offline**: stop the writer and copy the store, then run `DSH_HARNESS=<matching checkout> pnpm exec tsx scripts/migrate-plugin-session-records.ts <offline-copy> <new-output-directory>`. Only known v4 log-only extension events convert; sequences, payloads, and Zstandard frames survive. The tool refuses in-place use, an existing output, and torn frames, then reopens every output through the real host reader. Do not run it on real data without an explicit user choice, and never add an automatic startup rewrite.
- **Do not bundle product removal into host migration**: Context Lens retains all existing analysis, reads the new record envelope, and waits for a real Trajectory comparison. The unpublished SideChat package was removed independently and will be planned afresh. An MCP server with per-tool disablement stays on the legacy connector rather than losing that policy to the official manager.
- **Integrate later, independently**: the official IM core with Room notification policy, low-privilege SSH execution and evidence collection, Office/document tools, opt-in cloud transcription with a visible privacy choice, and Schedule observation delivery for eval/lab. SSH is not a sandbox or remote supervisor, and the SDK does not add wire-level cancellation. Do not trade those guarantees away under an "official now supports it" label. The full decision is in the [0.2.3 migration note](../.agents/notes/implemented/architecture/2026-11-30-host-023-alpha-adaptation.md).

## Phase 2: Integration instance (link: full mount)

1. mktemp HOME + the official npm toolchain (a throwaway global-style dir) + a hand-written profile skeleton (empty-deps package.json with the bundles list, cordis.patch.yml, pnpm-workspace.yaml carrying every `@khorsheed/*` → link: override).
2. Credential injection: copy `.credentials.yaml` and the llm sections of settings.yaml from the real HOME so nobody re-logs-in.
3. Drive it live with Playwright MCP — screenshots land in `.playwright-mcp/` (gitignored) and get deleted when the session ends.
4. **Acceptance is the fix loop**: user feedback lands here; only green changes may proceed to 3080.

## Phase 3: 3080 (tarballs + the gate)

1. **Baseline switch**: `git reset --hard dsh-v<new version>` on the main checkout + pnpm install + build. From this moment 3080 runs an old in-memory process over a new on-disk profile — pages break. That is the flow's inherent window, not a failure; the watchdog supervises process health and rightly sees none.
2. **New packages get `plugin add` first** (into bundles); dep-only family members (e.g. dsh-headless) get added to deps deliberately — the deploy script's guard refuses non-dependencies by design.
3. `pnpm deploy:3080 --package …(everything)`. Known traps:
   - **GEN_TYPERT_ONLY without the family core TS2307s** — the deploy list must include the family core (e.g. local-agent).
   - Packages whose source layout changed need `rm -rf lib` first, or pack-dist's stale-types gate stops you.
   - **A host-version jump changes the bound dsh install anchor** (the sha256 of `apps/cli/package.json`): `deploy:3080` detects this drift and automatically selects the transactional `reconfigure --on-failure restore-previous` path, reusing every field in the live launch spec and refreshing the green credential. Do not substitute an ungated restart or a manual `configure-launch`; missing required launch-spec fields stop the flow for the documented manual runbook. The credential has a 10-minute freshness window.
   - **0.2.0 added an official peer-compat gate** (2026-09-29 field note): when the host crosses a line (0.1.x→0.2.0), installed plugins whose peer ranges don't cover the new line are disabled one by one (`disabling profile plugin row` in the boot log), and the degraded composition never lets the canary go green. Two sanctioned exits: redeploy everything (preferred — the peers were already moved on main), or grant exact-version exemptions with `dsh plugin --profile web allow-version <pkg>@<ver> --dsh-version <new> --accept-risk`. **Take the FULL disabled-row list from the whole boot log** — reading only the tail missed 11 of 28 this wave and cost an hour. Exemptions pin an exact version; redeploying a newer version later leaves the exemption behind naturally.
   - **`deploy:check-links` reports stale links after every host checkout upgrade**: profile node_modules symlinks into the checkout's internal layout die with the layout change (ENOENT). Back up the path mapping as the checker says, delete them (this wave's sample is `$DSH_HOME/scratch/stale-links-*.txt`), re-check, proceed.
   - **The browser handoff needs an open tab**: the cutover canary includes a page ACK; with no tab open on the instance the system-open fallback gets ~9 s, and a missed ACK rolls the cutover back even when the target passed readiness and canary. Have someone keep 3080 open in a tab before deploying.
4. Post-gate acceptance: check-env, canary, `dsh plugin add` smoke, and one live pass by the user.

## Phase 4: Release and teardown

1. **CI moves with prod** (this wave's lesson: a gate pinned to the old line proves yesterday's world; the forward lane tracks `dist-tags.next`, not the `alpha` tag that rots).
2. npm publish per [publishing.md](publishing.md): only lines already on npm (unpublished packages ride the meta-pack wave), `tar -tzf` every pack, and **family/pair peer edges are rewritten by pack-dist from the member's version — the lines must move together** (the file-preview/ui-file-preview ^0.3.0 lesson).
3. git tag `<short>-v<version>` + GitHub Releases + `pnpm release:status` regen + push (coordinated by the human).
4. Teardown: throwaway HOMEs/toolchain instances, worktrees whose missions are done, scratch screenshots; after an ankh-guard release, run the mirror sync.
5. Re-audit the seam ledger and upstream proposals (docs/upstream-proposals/): which seams the host shipped, which defect reports should go out.

## Data-safety red lines

- Sessions and credentials live in `DSH_HOME`; tarball deploys never touch them — but **any direct data repair backs up first and writes atomically** (write tmp + rename).
- Session logs are concatenated-Zstandard containers whose FIRST frame must be exactly the header line; a whole-file single-frame rewrite is structurally corrupt. Follow `scripts/repair-session-source-op.ts`'s shape (frame scan + the host's own validators + backups).
- The watchdog can roll a checkout back to its last proven boot — never leave uncommitted work in a guarded checkout.
