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

The loopback-only carrier authenticates generated test credentials and dispatches game/Room RPC through a non-owner Peer and the real Gateway policy. It is not a production authentication service. The host-only discussion adapter derives authors from those credentials and supplies no Agent targets. The game service's existing subscription is bridged by an experimental NDJSON feed. Official Session streaming, reconnect generations and native conversation service composition are not proved by that feed.

`verify.mts` drives the actual game design editor in separate Chromium contexts, checks peer updates and host isolation, a delayed save during pane switching, credential separation, denied management endpoints, and cloud access after the local host exits. It also exercises a direct cloud page at phone width. Results are saved in ignored `lib/results.json`.

No model or external CLI is called. Agent editing/building/testing, simultaneous project-write conflicts, cold restart reconciliation, real network/TLS/OAuth, plugin-version negotiation, native timeline reuse and full multi-host plugin composition remain outside this experiment. Existing game localStorage keys are not host-qualified; the experiment does not claim otherwise.

Verified on 2026-11-14 against the locally built host `0.2.2-rc.3-38a6a5c`: all eight browser acceptance groups passed, including actual UI saving and sending after the local host stops. The repository build and Room's 741 tests also passed. The two independent hosts are a topology test; no actual cloud network was tested. The notification adapter must match its route exactly: treating every URL ending in `/changes` as a stream also intercepts `game/changes` and exhausts browser connections. The acceptance explicitly exercises that unary method.

This evidence supports keeping Room and the game component while building a small host-scoped connection composition. It does not justify shipping the lab authentication/feed, nor establish that the official Liveshare page already supplies a full multiplayer workflow. The next separate acceptance should have two authenticated humans invoke an Agent against the same project, with observable execution, write ownership and recovery.
