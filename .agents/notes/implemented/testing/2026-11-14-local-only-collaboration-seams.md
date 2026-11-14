# Agent Note: Single local installation and native host switching audit

Status: implemented

## Problem

The user requires one local collaboration-plugin installation, one connection configuration, and local/cloud switching within one native interface. The preceding address-navigation slice requires the plugin on each destination to retain its picker and has origin-local preferences. That does not meet this requirement.

## Decision

Audit the current host at `38a6a5c965a` (`0.2.2-rc.3`) and run a separate `start:local-only` / `test:local-only` fixture. Ports 3896/3897, runtime file and admission cookie are separate from the retained 3196/3197 and 3796/3797 instances. The cloud profile has Room, game and the lab transport, but no collaboration package. No upstream code or production profile changes are made. Fixture admission is not real Relay authentication.

Five browser groups pass. The local page imports public `installConnection`, installs a second Context-owned connection, and calls the cloud's real Gateway with its scoped fixture Peer. A cloud game edit persists; the local game's pitch remains unchanged. Creating that connection and reconnecting the original connection leave the original native interface bound to local history. Navigating to the cloud's original page gives real cloud history but no collaboration entry or local preferences. Browser back restores the local saved preferences. There are no browser exceptions. No model call is performed.

## Source findings

Paths below are relative to the read-only upstream checkout.

- `packages/client/connection/src/client/index.ts`: `installConnection` accepts an instance-local carrier; `ConnectionHandle` has reconnect but no target-switch operation. Its installed RPC and socket closures retain the original carrier. This supports a local extension connecting to a cloud host without installing that extension there; it does not bind existing native services to the second Context.
- `packages/client/web/src/boot.ts` and `mount.ts`: public `AppWebEntry` owns a fresh client tree and disposal. The standard boot uses page globals for its transport, boot graph and module-loader facade. `packages/client/modules/src/index.ts` permits the standard facade's `create` only once. These are shell-composition building blocks, not a ready-made active-host extension point.
- `packages/client/ui-conversation/src/client/stores.ts`: draft persistence uses `dsh.conversation.<sessionId>` with no host/principal namespace. The existing same-origin collision evidence in the [native journey proposal](../../proposed/architecture/2026-11-14-shared-project-native-journey.md) therefore still applies; transport replacement alone cannot isolate native drafts.
- `packages/client/modules/src/client/release-change.ts`: a client booted from one host release refuses a different release's live graph until reload. A local controller must handle remote plugin/version composition rather than inheriting the local graph blindly.

## Alternatives considered

**Keep requiring installation and configuration on both hosts.** Rejected as the final design because the user explicitly requires a single local installation and configuration.

**Change the current transport and call reconnect.** There is no public target-switch method; it also fails to address native state, drafts, access snapshots, pending writes and plugin graph lifetime. The probe intentionally does not monkey-patch those objects.

**Serve a remote page through a local proxy and inject local controls.** This may be a plugin-owned implementation route, but the experiment does not validate it. Owning bootstrap composition, centralized preferences, isolated browser state, resource routing and compatibility has material maintenance cost. It must not be described as an already supported native host-switch feature.

## Consequences

The required network direction is supported and actually exercised: local client to cloud services with no cloud collaboration installation. The full native same-interface product is not yet supported by a complete public extension contract and is not proven by these five groups. Keep one local controller/configuration as the product target. A separate composition experiment or a minimal upstream contract is required for active destination lifecycle, host/principal storage scope and locally retained extension registrations. Do not expand the two-installation navigation slice as though it were the final architecture. Real Relay login, revocation and cross-version native UI composition remain open.
