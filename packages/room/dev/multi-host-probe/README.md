# Multi-host Room experiment

An isolated, unpublished experiment for one browser rendering a local Room and a cloud Room with separate typed clients. The cloud is a second loopback DSH process, not a public deployment.

Run with Node 24 and the repository's pnpm:

```sh
pnpm install
pnpm run build
cd packages/room/dev/multi-host-probe
pnpm run build
pnpm start
# In another terminal in the same directory:
pnpm test
```

`DSH_HARNESS` selects the already-built upstream checkout. The runner uses ports 3196 and 3197 and creates isolated profiles, credentials, projects and session storage under ignored `lib/runs/`. It saves experiment-only browser login URLs in `lib/runtime.json` with mode 0600. Neither production HOME nor port 3080 is used. Stop the runner with Ctrl+C. The verification deliberately stops its own local host process; restart the runner to repeat it.

The experiment mounts the existing Room and game packages, public Connection/Registry/Gateway client exports, and generated Room/game Remote descriptors. Three separate Cordis roots serve local Alice, cloud Alice, and cloud Bob. Both hosts deliberately use the same SessionId. No page-global transport is replaced and no remote page is embedded.

The game design pane is the existing `GameTab`, imported from this repository's source because it is not a public component export. Its API object is deliberately bound to one connection. Only read operations and design-document writes needed for the experiment are enabled; other actions return explicit failures. The tiny discussion view is a probe of real Room journal writes, not a replacement for the native conversation timeline.

The loopback-only carrier authenticates generated test credentials and dispatches game/Room RPC through a non-owner Peer and the real Gateway policy. It is not a production authentication service. The host-only discussion adapter derives authors from those credentials. Ordinary discussions supply no Agent targets; the opt-in execution probe admits only its one configured member. The game service's existing subscription is bridged by an experimental NDJSON feed. Official Session streaming, reconnect generations and native conversation service composition are not proved by that feed.

`verify.mts` drives the actual game design editor in separate Chromium contexts, checks peer updates and host isolation, a delayed save during pane switching, credential separation, denied management endpoints, and cloud access after the local host exits. It also exercises a direct cloud page at phone width. Results are saved in ignored `lib/results.json`.

The default run calls no model or external CLI. Simultaneous writes by different Agents, cold restart reconciliation, real network/TLS/OAuth, plugin-version negotiation, native timeline reuse and full multi-host plugin composition remain outside this experiment. Existing game localStorage keys are not host-qualified; the experiment does not claim otherwise.

Verified on 2026-11-14 against the locally built host `0.2.2-rc.3-38a6a5c`: all eight browser acceptance groups passed, including actual UI saving and sending after the local host stops. The repository build and Room's 741 tests also passed. The two independent hosts are a topology test; no actual cloud network was tested. The notification adapter must match its route exactly: treating every URL ending in `/changes` as a stream also intercepts `game/changes` and exhausts browser connections. The acceptance explicitly exercises that unary method.

This evidence supports keeping Room and the game component while building a small host-scoped connection composition. It does not justify shipping the lab authentication/feed, nor establish that the official Liveshare page already supplies a full multiplayer workflow.

## Real-Agent acceptance

Explicitly opt in to model usage:

```sh
pnpm start:agent
# Or use the existing Kimi integration:
PROBE_AGENT_PROVIDER=kimi pnpm start:agent
# In another terminal:
pnpm test:agent
```

This uses the selected provider's existing `endpoint-auth.json` and `models.json` under `$HOME/.dsh/local-agent/<provider>` (override the source directory with `PROBE_AGENT_HOME`). The runner copies them into its isolated scoped home, follows the existing model order, and deletes the copied credential when stopped. It does not change the source configuration or use the desktop app's subscription login. Stop a previous runner before starting another; each acceptance needs a fresh fixture.

Alice asks Builder to change the canvas player's color; Bob submits scoring behavior while Alice's request is running. The requests enter the real Room dispatch engine and existing local-agent provider. The probe adds no execution queue. Both browser contexts display live state, actual tool-event metadata, and final replies from the Room/child journals. A Viewer credential and a foreign Agent target must be denied before admission. The test checks two serialized executions in one child session, authorship and retry deduplication, an unchanged local project and check script, and the final game behavior in both Node and Chromium.

Results go to ignored `lib/agent-results.json`; failures retain `lib/agent-failure.json`. The execution monitor is deliberately small and uses the lab notification adapter; it is not the full native conversation timeline. A default Codex run reached the real provider but its configured endpoint returned `usage_limit_exceeded` with zero model calls. That is a provider-availability failure, not evidence of successful Codex editing.

The real-Agent acceptance passed on 2026-11-14 with the existing Kimi provider (`kimi-code/k3-256k`): two completed turns in one child session, 18 actual tool call/result events visible to both humans while running, and successful independent game checks. The durable core ledger was `start → end → start → end`, with both starts linked to their human dispatches. Room display start times and elapsed durations use different projection/admission boundaries; adding those fields can falsely suggest overlap, so acceptance uses the explicit ledger edges. Replay did not add a third execution. No production host, provider configuration or upstream code was changed.
