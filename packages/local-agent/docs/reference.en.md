# @khorsheed/dsh-local-agent full reference

> The full write-up for developers and operators: configuration, auth and endpoints, internals. Until 2026-10-26 this was the package README; the user-facing introduction is the [README](../README.en.md).

English | [中文](reference.md)

Drive the coding-agent CLIs installed on this machine — Kimi Code, Codex, Claude Code, even another dsh — from the dsh web UI.

This is the local-agent family core: each CLI registers as one harness and gets an isolated scoped home under the shared homes root (created 0700 — your native CLI installation is never touched), a `/<harness> login|sessions|status|logout` slash-command family, and an auth card in Settings; the family's delegation ability — handing session work to a local CLI and resuming it later, even across host restarts — hangs off the same registry. The harnesses themselves ship as separate packages (`@khorsheed/dsh-local-agent-kimi` and friends); this package contains none.

<img src="https://raw.githubusercontent.com/Khorsheed/dsh-basic/main/docs/screenshots/08-local-agent.png" width="640" alt="the Local Agent cards under Settings → Plugins, header dots showing each provider's auth state">

## Features

- **Scoped homes per CLI** — isolated credential/session home under a shared root, created 0700; your native CLI installation is never touched.
- **Slash-command families** — `/<harness> login|sessions|status|logout`, with the device-code login URL in the reply; plus the family commands `/local-agent list` (the registered-harness roster) and `/local-agent stop <childSessionId>` (cancel an in-flight delegation).
- **One「Local Agent Delegation」family settings card** — on the Plugins page (a single `plugins.item` entry owned by the core, mounted with the core's client bundle — no namespace gate: the core's Config has no volatile field, so its namespace never appears in the settings describe answer and the companions' `whileServed` convention cannot apply): each provider's card body renders as one collapsible section (auth status, endpoint credential, available models, the hot-swappable resident-mode toggle), its header carrying the credential dot and a grey「CLI not detected」tag; providers register their sections through the core client's `localAgentUi.registerHarnessCard` (on an older core each provider falls back to its own `plugins.item` card). Bodies compose this package's shared `ProviderAuthBlock` and `ModelListSection` (the「Available models」section: an ordered shortlist whose first entry is the default model, edited through the gateway's `modelList`/`configureModelList` Remotes; the host-side `models.json` read/write helpers ride this package's root export, and the list's first entry outranks the `model` config key in each harness's resolution chain).
- **Subagent delegation with resume** — hand work to a local CLI and resume it later, even across host restarts; delegation records persist per harness in the scoped home's `delegations.jsonl`.
- **Member sessions stay writable** — a delegated child session is not a read-only replay: the MemberComposer keeps it open for input (sending resumes it), live output streams in, and the model and reasoning effort switch from the member composer; a selection made while busy takes effect on the next complete turn, and frozen evaluation members refuse changes.
- **Member sessions continue in the sidebar (host 0.1.6+)** — the official subagent directory gained an "Open in sidebar" row action: member sessions are one-shot subagents, so opened aside, this family's MemberComposer is elected as the writable composer — a zero-change benefit of this package; 0.1.5 hosts have no such entry and behave as before.
- **Several logins per harness (named scopes)** — `/<harness> login --scope <name>` opens a second scoped home at `<homesRoot>/<harness>@<name>`: its own login, its own session records, its own `delegations.jsonl`, and nothing copied from the default one. An evaluation can therefore compare two accounts of one harness in a single run.

<img src="https://raw.githubusercontent.com/Khorsheed/dsh-basic/main/docs/screenshots/local-agent-member.png" width="640" alt="a member session delegated to a local CLI: live output streaming in, with the writable member composer and its model picker at the bottom">

## Install

The core must be installed alongside at least one harness package — `dsh plugin add` activates only *direct* dependencies, so a harness package's transitive dependency alone never mounts this core:

```sh
dsh plugin --profile web add @khorsheed/dsh-local-agent
dsh plugin --profile web add @khorsheed/dsh-local-agent-kimi   # or -codex / -claude-code / -dsh
```

To install the whole family at once (core + the four delegation providers), add the meta-package `@khorsheed/dsh-bundle-local-agent` instead.

Restart the web instance to activate. Uninstall:

```sh
dsh plugin --profile web remove @khorsheed/dsh-local-agent
```

## Config

A custom composition mounts the core once:

```yaml
- id: local-agent
  name: '@khorsheed/dsh-local-agent'
  config:
    homesRoot: !!js dshHomePath('local-agent')
```

## Compatibility

- npm release line (`@deepseek-ai/dsh@0.1.5-rc.1`): ✅ full — adapted to 0.1.5-rc.1 (format v2/v3; handle-based sessionPersistence), full build+test green; minHost moves up to 0.1.5-rc.1 — older hosts stay on the previous release line. The「Local Agent Delegation」family settings card mounts with the core's client bundle onto the Plugins page's `plugins.item` seat on host 0.1.7-alpha.1+ (no `configForms.whileServed` gate — the core's Config has no volatile field, so its namespace never enters the settings describe answer); older hosts lack that seat and render no family card, and the companion cards are unaffected.
- source line (deepseek-harness master): ✅ (verifiedHost: 0.2.2-rc.2) — activation carries both the new flat `prompt` / `parent` and the legacy nested `request`, preserving caller delivery, resume, and cancellation; single and batch Session append work; 597 tests pass, including real SubagentRuntime success and cancellation.

## Known Limitations

- **Login is not an interactive terminal** — the web GUI has no interactive terminal surface, so each harness with a login flow takes an adapted lane: kimi's device-code URL lands in the command reply while the CLI polls in the background; codex's and claude's (≥2.1) auth runs only on a TTY, so the login command is spawned under a pseudo-terminal wrapper — the CLI opens the user's browser itself, an OAuth URL is scraped from its output as a fallback, and a code prompt is answered with `/<harness> code <value>` — while the registry watches the scoped home for the credential. The contract also carries a manual-handoff variant (the reply names the exact command for the user's own terminal); no family harness needs it today. The dsh harness has no login flow at all (it inherits the host instance's credential), and `/dsh login` says so.
- **Homes root placement** — defaults to `$DSH_HOME/local-agent`, pending a standardized `var/state` layout.
- **Delegation log growth** — each scoped home's `delegations.jsonl` is append-only with no rotation.
- **The harness contract is not frozen** — the four existing providers (kimi / codex / claude-code / dsh) each induced their share of it, and the registration interface may still move before a new harness joins.
- **A member's mode-tool list is never silently empty.** "The member has no mode" (the host answered with an empty list) and "could not ask" (the socket failed, the host refused or timed out, or the host's own listing threw) are told apart: on a failure the bridge retries briefly (about 3 s), and if it still fails `tools/list` carries one placeholder, `mode_tools_unavailable` (its description tells the model the mode tools are absent from this process and will not work until its next round reloads it, so it should tell the user instead of retrying or substituting another tool; calling it reports the problem to the host and shows in the room as a tool error), the reason goes to the bridge's stderr, and a `modeTools.report` tells the host. The bridge declares `tools.listChanged` and keeps probing with backoff, sending `notifications/tools/list_changed` once the host answers — but Kimi and Codex ignore that notification (only Claude Code registers a handler), so the real recovery is the **round-start self-heal**: the host records, per bridge token (that is, per member process), whether it was last served a complete list or the placeholder, and each live driver asks `registry.memberToolsStale(token)` before a round starts (after the previous round settled, never mid-round); on a reason it retires that process, the round resumes the same CLI session on a fresh one that lists again, and the host log carries a warn. Replaced: a process served the placeholder, one served an empty list while the member's mode has tools now, one whose token is gone. A process that never listed (a bridge from before this, or a CLI that lists at its first prompt) is kept.
- **A member's mode-tool status and reload.** Besides whether each process (per token) was served a complete list or the placeholder, the host records the tool names it got. `localAgentGateway.memberTools(childSessionId)` reports on the member's **current process** (the most recently registered token still valid): the mode, the tools the mode has now (`PresetToolHost`'s list, writing no diagnostics line), `full` / `placeholder` / `empty` / `unreported` / `none`, the names it received and when, a reload in progress, the last reload's outcome, and the time of the last automatic round-start reload (kept until the next normal load after it). A member without a mode answers null. `reloadMemberTools(childSessionId)` goes through the harness's optional `reloadMember`: the Kimi, Claude Code and Codex live drivers chain it on the member's round queue, now when idle (`now`) and right after the running round otherwise (`after-round`), never interrupting it. It retires the resident process and calls `prepare` with the member's last spawn spec plus the old process's CLI session id (Kimi `session/load`, Codex `thread/resume`, Claude `--resume`): no prompt, no model call. The reload is done once the new process lists its tools; one that has not listed within 20 s (its CLI lists at the next message) reads `pending`. Measured: kimi 2.4.1 lists the bridge's tools at `session/new` and `session/load`, codex 0.163 at `thread/start`; whether `claude -p` lists before its first input is unverified. After a round-start self-heal the driver calls `registry.noteMemberToolsRespawn`, and the host writes one room line through the room gate's optional `noteMemberTools`: the process was reloaded automatically at round start (`reloaded`), or a reloaded process was still served the placeholder (`unavailable`).
- **Retryable start failures.** When a member round's native start (the start a provider hands `withMemberConfigurationRound`, before it returns the run) or `prepareMember` fails, the member's configuration control reads `failed`, and by default waits for the user's **Reconcile and retry** (`retryMemberConfiguration`). When the provider knows **no prompt has left yet** and the cause clears on its own (a session lock a killed process left, a resume racing a shutdown), it throws `LocalAgentRetryableStartError` (from `@khorsheed/dsh-local-agent` or `/types`), or sets `localAgentRetryableStart: true` on the error or anywhere in its `cause` chain (constant `RETRYABLE_START_FAILURE`); `beforePrompt: true` is accepted too (constant `BEFORE_PROMPT_FAILURE`, which Kimi's `KimiSessionOccupiedError` carries: the failure happened before any prompt went out, so a retry cannot repeat paid work). `isRetryableStartFailure(error)` tests both marks: the core treats it like a refused admission, so the member's **next** admission (its next message, a room dispatch, Load now) reconciles and retries the start once without waiting for the user. The failed round itself never re-runs; a failure after the run was returned (`run.result`) and a cancelled start are never retried. The message is shown after "The last start did not succeed:", so word it plainly. Separately, `reloadMemberTools` (Load now / Reload) on a member whose start failed (`failed` with no selection waiting) retries it first, then loads; when that retry fails again it answers `{ ok: false, reason: 'start-failed', error }`, and why Load now's own start did not come up is `memberTools`' `lastReload.error`. A model selection that did not apply still waits for the user.
- **The member channel authenticates on the per-run token alone** — the token is delivered through the CLI's scoped MCP config (the 0700 scoped home keeps other users out) and invalidated the moment the run settles; host 0.1.5 removed the child pid, so there is no second factor. **Residual exposure**: a same-host, same-user sibling member CLI (its model-driven bash) can read another member's token and replay it — the old pid check was a self-reported field and never stopped a deliberate forgery, so dropping it loses little; but a deliberately crafted cross-member call is now possible. Hardening (kernel-level socket peer credentials, or a spawn-time injected capability token) is tracked in `proposals/active/2026-09-10-member-channel-auth-hardening.md`.

## How it works

<details>
<summary>Internals (click to expand)</summary>

Each harness registers into `ctx.localAgent`: a scoped home, an optional login declaration (a device-code command, a pty-wrapped TTY login, or the manual-handoff variant), a session-records adapter, and optional auth-status and sign-out probes. The glue provisions each home and registers the `/<harness> login|sessions|status|logout` command family; per-harness differences are just `homeEnvVar`, the login invocation, the records adapter, and the auth/sign-out probes.

**Delegation stays out of this seam.** Each harness bundle mounts its own subagent-provider row into the existing `subagent` capability (subagent-acp for ACP-over-stdio harnesses, an app-server provider for Codex), reading the scoped home through `localAgent.homeDir(name)`.

**Program queries ride a read-only Remote channel.** A `LocalAgentGateway` (service key `localAgentGateway`, generated `./remote`) exposes roster, per-harness status, and scoped sessions to the browser. It emits no session events, so UI polls leave no command nodes in the session log; login and logout stay on the slash-command channel, where a visible command node is the expected feedback.

**The member live-output pipeline.** A member's (delegated child session's) live output rides a streaming Remote and public Conversation nodes: the provider hands the round's increments to a `LiveStreamPublisher`, browser-side updates coalesce within at most 50ms (`LIVE_FLUSH_INTERVAL_MS`), and incremental recovery checkpoints append `local-agent/stream` events on an independent one-second cadence (`LIVE_CHECKPOINT_INTERVAL_MS`); once the native final message lands it replaces the transient presentation, keeping usage, tools, and session navigation. A reconnect reads a fresh baseline; a host crash can lose the uncheckpointed tail, and the recovered content is explicitly marked partial. Model/effort configuration, model directories, and the visible members' live output share one member subscription per page (`MemberFeeds`), so many members and member-session entries never saturate the HTTP/1 connection pool. Browser P95 acceptance remains part of the room coordinator proposal.

**Evaluation snapshot (`effectiveSettings`).** Every harness may declare a snapshot of the fairness-relevant settings currently in force: drive (exec/live), the sandbox or permission boundary (in each harness's own vocabulary — codex reports its sandbox policy, claude-code its permission mode, kimi its auto-approve state; a harness with no such knob omits the field, and the absence is itself the honest condition-hash input), the reasoning effort, the configured model (each harness reads its own configuration surface — kimi's `default_model`, codex's `model`, claude-code's scoped `settings.json`, dsh's inherited host selection; unreadable means the field drops out, never a guessed default), whether a non-default endpoint is pinned (hostname only, never the full URL), and the CLI version (asked of the CLI itself: `probeCliVersion` runs one `<cli> --version`, cached against the executable's resolved path + mtime + size, so an upgrade re-probes by itself while a missing CLI, a timeout, a non-zero exit, or output with no version-shaped token all just leave the field out). The snapshot is a live read — a person-edited scoped config reports the edited values — pure JSON, never credentials. `registry.effectiveSettings(name)` serves the evaluator's condition hash, and the same snapshot rides `/<harness> status` and the `LocalAgentStatus` Remote (additive fields; existing clients are unaffected).

**The credential status says only what is known (`credentialState`).** Beside the `authenticated` boolean, `LocalAgentStatus` carries a grade: `absent` (no credential record in the scoped home), `present-unverified` (a record exists, but nothing in this host process has exercised it — an expired, unrefreshable grant looks exactly like a working one, and saying so is the whole point of this grade), `verified` (a delegation round reached the endpoint and completed since the last login/logout), and `rejected` (a round's endpoint rejected the credential and no fresh login has rewritten the credential marker since). `authenticated` is unchanged and exactly equals `verified || present-unverified`, so the settings card and every existing client keep reading the boolean they always read. The grade is per host process: after a restart a present credential reports `present-unverified`, because that is what is actually known — an eager pre-run liveness probe is not this field's job. Providers call `reportAuthSuccess` when a round settles completed, the symmetric counterpart of the existing `reportAuthFailure`.

**Browser half ships in this package.** The `./client` export mounts automatically via the `dsh.client` manifest: the member composer (delegated child sessions stay writable), the shared settings-card building blocks (`ProviderAuthBlock`, `ModelListSection`, the auth-status bus, `AuthStatusDot`), and the「Local Agent Delegation」family card — the single Plugins-page entry rendering every provider-registered card body as a section, keeping the UI provider-neutral (it consumes only the `/<harness>` command family and the read-only gateway).

### Adding a harness

A harness bundle registers into the core and mounts its own delegation row:

```ts
import type { Context } from '@deepseek-ai/cordis'
import type { LocalAgentSessionRecord } from '@khorsheed/dsh-local-agent'

const listCodexSessions = async (homeDir: string): Promise<readonly LocalAgentSessionRecord[]> => []

/** Register the Codex harness into the local-agent registry. */
export function registerCodex(ctx: Context): void {
  ctx.localAgent.register({
    name: 'codex',                 // command prefix + scoped-home dir
    displayName: 'Codex',
    homeEnvVar: 'CODEX_HOME',
    delegationProvider: 'codex',  // subagent provider name; cross-checked at load
    login: { command: 'codex', args: ['login'] },
    records: { listSessions: listCodexSessions },
    // Optional: report auth from the scoped home and sign out of it, so
    // /codex status|logout work and the settings tab can switch accounts.
    isAuthenticated: async () => false,
    logout: async () => {},
  })
}
```

`login` is optional: a harness without a device-code flow (e.g. dsh itself, which authenticates through the host instance's `DEEPSEEK_API_KEY`) omits it, and `/dsh login` answers that the harness has no login flow instead of spawning a CLI. Such harnesses still report `status` through `isAuthenticated` and list sessions normally; the status snapshot carries explicit `loginable`/`logoutable` capability flags so surfaces never offer an action the harness would reject.

### Delegation execution entry (`run`)

`registry.run(request)` is the only execution entry for the host tool, member composer, Room, eval and other plugins; `start`/`resume` have been removed without compatibility wrappers. The core queues, admits and records every execution in the member's ledger, returning `{ executionId, started, settled }`. `started` yields the `SubagentRun` after the provider accepts and starts it; `settled` yields the terminal execution result and never rejects on a failed execution.

```ts
const execution = await registry.run({
  parentSessionId: parent.id,
  provider: 'kimi-cli',
  member: { childSessionId, create: {} },
  input: [{ type: 'text', text: 'Continue this task' }],
})
const run = await execution.started
const settlement = await execution.settled
```

Creating a member requires `member.create` (`{}` applies defaults); continuing that child ID omits it. An unknown continuation is refused rather than accidentally starting paid work. The internal family tool still uses its intent FIFO to deliver fresh/resume intent to the owning provider; other callers never touch that carrier. Provider, CLI session, first-round cwd/scope/container target and model configuration persist per harness in append-only `delegations.jsonl` (last line per child wins), so the child ID alone continues the member after a host restart.

| Field | What it does |
|---|---|
| `member.childSessionId` | Stable dsh child session ID; the first round also creates under this ID |
| `member.create` | First-round `cwd`, `scope`, `exec`, `model`, `effort`, `configurationLock` and `label`; continuations restore these from the record instead of repeating them |
| `input` | The input, or an async function evaluated only when the execution reaches the member's queue head |
| `operation` | `prompt` (default) or `compact` |
| `key` | Caller idempotency key; an execution already in the ledger never runs twice |
| `caller` / `cause` / `task` / `callerRef` | Caller and task attribution, recorded verbatim |
| `label` / `preview` | Display label and input preview for this execution |
| `signal` | Cancellation while queued and running |
| `reattach` | Continuation only: restore a non-live child from persistence (default true); `false` fails loud |
| `on` | `admitted`, `progress` and `settled` callbacks; progress uses the `localAgent/run-progress` payload |

**Coordinated upgrade.** Room and eval using `run` must upgrade alongside the core that provides it. Older Room/eval probe the removed `start`/`resume`, while newer Room/eval also require the new capability queries; mixing old and new versions is unsupported in either direction. Install the compatible packages together before restarting, never the core alone. Existing member identities, durable logs and execution ledgers remain readable without migration scaffolding.

**One settled observation per round.** A provider calls `recordRoundSettled` once its round's output stream is fully parsed, and the family turns it into one `settled` progress event: the round's `observedModel`, `cliVersion`, `usage`, and its `toolCalls` (`{ count, byName }`). Every field stays absent when the round did not yield it — never guessed, never zero-filled.

**Usage is written in one place; `readExecution` reads it back (batch 5 S6).** A call's usage lives only on the member log's `assistant/message.usage`; the CLI's self-reported round total lives only on the execution's `local-agent/execution` end record as `providerReportedUsage` (claude-code and codex report one, kimi and dsh do not); a compaction call's spend and the context sizes before/after live only on `local-agent/compaction` (the sizes are context sizes, never usage). `registry.readExecution(childSessionId, executionId)` is read-only: it returns the sum of the per-call usage in the execution's `turns` (`callUsage`/`calls`), the `providerReportedUsage` verbatim, the end record's `unrecorded` declarations, and the compaction facts in the execution's range (`compactions`, never added into `callUsage`). While the execution is open its range runs from its start record to the next execution record. A live log is re-read when it moved, a cold one is read once from storage; nothing is persisted. When the two figures differ, the reader shows the gap; the core does not reconcile them.

**Queueing and restart recovery live in the core only (batch 5 S7).** A member's execution ledger is its only queue: the host tool, the members-page composer and room dispatches all wait there, and room keeps no queue of its own for CLI members. After a restart a ledger row still `running` is closed as 「interrupted by a restart」 (`cancelled` + `interrupted: 'restart'`, error 被重启打断); it blocks no later admission and there is no boot pause (restart-recovery consolidation, 2026-11-09). An older core's `uncertain` rows and `pausedBy: 'restart'` are rewritten the same way on load. A members-page round cut off this way continues on its own: the core inserts a continuation row (preview 「重启后继续」) at the head of the queue, the input queued behind it follows; host-tool and plugin rounds are only closed. An interrupted execution's end record is `{ outcome: 'uncertain', reconciled: false }`. `reconcileExecution` and the gateway's `reconcile` stay one release and only answer with the old refusal; rows reconciled earlier keep `reconciledAt` and read as their outcome.

`toolCalls` is counted only from the transcript events the provider ALREADY parses — no new parse path and no second pass over the stream. `byName` keys are each CLI's own tool vocabulary (codex's `command_execution`, claude's `Bash`/`Read`, the tool names kimi's and dsh's own events carry), kept verbatim and **never normalized across harnesses**: cross-harness comparison is therefore `count` only, and `byName` is for a reader. Normalizing would invent an equivalence the CLIs never agreed to.

`observedModel` and `cliVersion` merge into the delegation record (which states the delegation's latest state); `toolCalls` rides the EVENT only — it belongs to one round, and merging it would silently overwrite the previous round's count with the newest one. A settle that lands before the record exists (the record point is each provider's own: a live round records at session/new, an exec round at the post-settle output parse) does not lose its observation either — the family stashes it and `recordDelegation` merges it when the record lands; both the exec and the live drive report.

**The model's five layers.** Which model a round starts its CLI with is the first of these that names one:

1. **the session-level override** (chosen in the member composer; configuration intent and pending state are durable and reconciled with native configuration after restart)
2. **the first round's `member.create.model`** (continuations read it from the delegation record; absent initially stays absent)
3. **the harness's `model` plugin-config key** (T30a, harness-wide)
4. **the harness's scoped configuration file** (codex's `model`, claude's `settings.json`, kimi's `default_model`; dsh inherits the host instance's default model selection)
5. **the CLI's own default**

All five absent means no model flag on the argv at all — byte for byte the behavior before any of these keys existed. Blank counts as absent. Continuation has no separate model parameter: the first-round record determines the default route, and a later switch goes through the member configuration controller with durable intent and native-state reconciliation. A provider switch cannot be overwritten by the session's last-used route.

**Member model and reasoning configuration.** The member composer and Room coordinator share the core panel, showing current applied values, pending selections and preparation errors. The compact menu shows model and effort, and selections submit immediately. Editing an existing member without an explicit model preserves inheritance: changing only its role never pins the first catalog entry, while an explicit selection still saves. Providers declaring custom input accept model IDs outside the catalog. Settings still require Save; catalogs update in the background. Settings and member menus dismiss on outside interaction or Escape and adapt their placement to available space. Missing native effort options show an unavailable explanation rather than guessed choices. Busy selections prepare after the current complete turn and tool continuations settle. Intent, revisions and pending state are durable and reconciled against native state after restart; users can cancel pending selections or retry failed preparation. Frozen evaluation members reject changes. Legacy `setMemberModel` uses the same controller instead of a separate busy-refusal path.

`effectiveSettings.model` still reports the answer from **the settings layer down** — "what would a round with no model of its own run", which is the harness-wide setting the condition snapshot is asking about; delegation records and session overrides never enter the snapshot.

**Container delegation (the `exec` target).** Given one, the provider spawns `docker exec -w <workdir> [-e NAME…] <container> <the same argv>`; stdio stays piped, and the stream parse, settle, readback and `delegations.jsonl` record are byte-for-byte the host path's. The family owns exactly one docker verb, `exec` — acquiring, mounting and destroying a container belong to the caller (lab).

- **Values never ride the argv.** Each forwarded variable appears only as `-e NAME`, and the docker CLI resolves it from its own environment — so a credential the provider resolved stays out of the host process table. What is forwarded: the defined entries of the provider's explicit env layer, overridden per key by `target.env`; the ambient allowlist (`PATH`, `HOME`, the proxy variables) is **not** forwarded — inside the container those belong to the image and the `docker run` that created it.
- **The caller must name the scoped home.** `target.env` must carry the in-container scoped-home variable (`CODEX_HOME` / `CLAUDE_CONFIG_DIR` / `KIMI_CODE_HOME` / `DSH_HOME`), or the round fails loud before spawning: the host path means nothing inside the unit, and forwarding it would start the CLI from an empty directory — no credentials, no rollout to read back, and nothing in the output naming the cause.
- **The scoped home is a HOST directory, bind-mounted read-write.** Readback (codex's rollout, kimi's wire log, the sub-dsh session log) reads it straight off the host filesystem, and credential refreshes land back on the host. **The caller stages what it mounts**: mount a live scoped home and its host-only settings ride along (measured: the `https_proxy` in claude's scoped `settings.json`, meant for the host daemon, points at nothing inside the unit and the round dies with `Connection refused`).
- **A container round is exec-only and carries no member channel.** The live drivers run resident processes on the HOST — the transport the target exists to replace; the member bridge is a host unix socket whose MCP declaration names a host node path. Both are given up on purpose, not missing by accident.
- **Continuations restore the recorded target.** The first round's container target persists in the delegation record, so a continuation needs only the child ID to run in the same container. Historical host records stay on the host. When a member requires a container but its target cannot be restored, admission fails before spawning rather than silently falling back to the host.

### Named scopes: several scoped homes per harness

The default scoped home is `<homesRoot>/<harness>` — byte for byte the directory it always was. Give a NAME (`[a-z0-9-]` only; a scope is a name, never a path) and you get a SIBLING of it: `<homesRoot>/<harness>@<name>`. Not a child, because that directory belongs to the harness's own CLI, and a second state tree inside it is something that CLI will eventually prune or misread.

- **Materialized lazily.** The directory is created the first time anything names the scope (`/<harness> login|status|sessions|logout --scope <name>`, a delegation carrying `scope`, the evaluation's mount source): `mkdir` 0700, then the harness's own provisioning (codex's `config.toml`, kimi's provider/model config and permission rules, claude's scoped home, dsh's sub-profile). The default scope's provisioning is unmoved — each harness bundle's `apply` still owns it.
- **Provisioning one scope deliberately: `provisionScope(name, scope, options)`.** The materialization above is a side effect of naming a directory: once per (harness, scope) per host process, no options, a failure that is only a log line. This verb is the deliberate one — it **waits** (including on a materialization it may have just started, since both writers write the same files), it **throws** (a question asked must have an answer, and a failure must not read as a success), and it hands back the harness's **read-back**. Its only option today is `preset`, because a preset is a property of the SUBJECT rather than of the deployment: when an evaluation condition says "this scope composes this preset", the condition document is what knows, and plugin config has one answer per instance. Only dsh reads it; the other three take the parameter and ignore it, which keeps their provisioning byte-identical.
- **Credentials are never copied.** A new scope is empty: `status` reports `credentialState: absent` and a delegation fails exactly as it does today, so using one starts with `/<harness> login --scope <name>`. claude's keychain item is keyed by the config directory's path, so a named scope gets its own item for free — the one part of this that is path-safe by nature.
- **Everything follows the directory.** That scope's session records, its `delegations.jsonl`, its effective-settings snapshot (the harness's `effectiveSettings(homeDir)` takes the directory as a parameter), its CLI-version probe, its credential grade and its delegation read-back all live in its own directory. The delegation record carries the `scope`, and a resume round is anchored to it: another scope — or none, when the first round had one — is refused before any process spawns. Continuing one CLI session under another account's credentials is not a mistake that can be repaired afterwards.
- **Boundaries (named absences, not gaps).** A scoped delegation is **exec-only**: the resident drivers (codex's app-server, claude's and kimi's ACP, the sub-dsh `serve`) are bound per member to the DEFAULT scoped home, so a scoped round meeting an active live driver is refused rather than quietly downgraded. kimi's member-bridge declaration is written INTO a scoped home's `mcp.json` and `member-bridge.sock` is a single homes-root socket, so a scoped kimi round carries no member channel. dsh's sub-profile follows the directory and needs nothing special.

### Active-delegation registry and `/local-agent stop`

The registry also owns the **active-delegation registry**: an in-flight run table keyed by dsh child session id. Facade-started runs (`start`/`resume` — the member composer, room, and other programmatic entry points) and runs the family tool starts directly through `ctx.subagents.startActivation()` (registered via `trackDelegationRun`) all land in the same table, and an entry clears itself when the run's result settles. `/local-agent stop <childSessionId>` cancels the in-flight delegation by this table — semantics aligned with the official `subagents.interrupt(targetSessionId)`: fire-and-return (the cancel signal goes out before the reply), and an absent target (unknown child or no in-flight run) is an explicitly-named accepted no-op, not an error. This gives surfaces like taskpilot a landing point for their stop buttons: for a one-shot subagent row with no live agent, the button dispatches `/local-agent stop <childSessionId>` instead, degrading to an explicit "cannot stop" error when the local-agent core is absent.

### Model Experience

**What the model sees** — nothing from the registry itself: `/<harness>` command replies and the `/local-agent list` roster text are user-visible command text, never model prompts. Model-visible effects start only when a harness bundle mounts a subagent provider; the parent then sees the child's final answer through the subagent tool result.

**Token effect** — command discovery, execution, and reply text add no model tokens. Delegation tokens belong to the harness bundle's provider, which pays for an independent child context.

**KV Cache effect** — registry metadata and command replies never enter a model request and do not affect its cache; a delegated child owns its cache independently.

</details>

## Development

Part of the [dsh-plugins](https://github.com/Khorsheed/dsh-plugins) monorepo (`packages/local-agent`). Issues and contributions welcome there.
