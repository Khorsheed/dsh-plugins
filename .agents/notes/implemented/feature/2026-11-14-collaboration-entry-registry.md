# Agent Note: Persist development-machine configuration on the authenticated entry

Status: implemented

## Problem

Browser-only preferences cannot provide one durable management entry across clients. The composition demo uses synthetic participants and denies `credentials/set`; it must not become the real credential-management environment by broadly granting that fixture identity more authority.

## Decision

The collaboration package now stores its native owner's entry identity/name and credential-free destination identities/names/addresses in `$DSH_HOME/state/collaboration/registry.json`. A configured `stateRoot` overrides that directory; without DSH_HOME the fallback is the working directory's `.dsh-collaboration`. Identities survive renames. Writes require the revision last read, serialize within a process, acquire an exclusive writer file, and atomically replace a mode-0600 document. Invalid existing storage fails closed instead of being reset. A remaining lock after an interrupted writer requires operator inspection; the plugin does not guess that a lock is safe to remove.

Register `/api/collaboration.registry` through the public Connection exact Fetch-route API, which rejects every non-owner Peer before calling the route. The normal Host/Origin and browser-cookie checks remain the host's responsibility. No synthetic owner Peer, new credential format, Room grant or target-administration grant is introduced. Owner pages receive a small capability marker through the public index-injection event. Their existing Plugins manager reads and edits entry state; saves await persistence, failures retain input, and conflicts refresh without replaying a stale write. The entry cannot be removed or added again as another target. Other pages retain the earlier browser-bookmark and adapter paths. Existing browser bookmarks are not silently imported or deleted.

The independent `packages/collaboration/dev/start.mts` instance uses port 4296, native login and isolated persistent DSH_HOME, including its default workspace directory. Restart preserves the profile's package and settings files. It loads no Room/game probe or synthetic Alice policy. Its disposable credential acceptance uses a unique non-provider reference, removes it afterward and never reads/replaces an existing model credential. The retained composition demos and production 3080 are not restarted or reconfigured.

## Alternatives considered

**Grant the demonstration participant credential administration.** This would conceal the identity problem and still leave configuration tied to the fixture. The development instance instead uses actual native owner authentication.

**Use the public dedicated RPC-channel helper.** On the audited host, mounting that helper from a plugin fails with `cannot get property "webServer" without inject`, including when the consuming injection declares webServer. The generic Connection helper accesses a service across a definition-context boundary. The exact Fetch route works in the mounted host and has the required owner-only boundary; no host checkout patch is made. A typed delegated Remote can replace this small owner configuration route when that scope is needed.

**Keep authoritative preferences in localStorage.** This cannot provide cross-browser consistency. It remains only the legacy bookmark fallback, not the native owner's registry.

## Verification

Nineteen package tests cover persistence/restart, private file permissions, revision conflicts, malformed storage preservation, credential URL rejection, identity protection, cancelled requests and managed UI-store delegation. Five real-browser development groups verify native login versus unauthenticated rejection, original Plugins management with persistence into a fresh browser context, stale-write rejection, real `credentials/set`/`unset` acceptance for a disposable reference, and the untouched native New Session button opening an ordinary conversation. These tests do not validate a real provider key or model response.

## Consequences

This is the first implementation slice of the [formal development plan](../../proposed/architecture/2026-11-14-shared-project-native-journey.md#formal-development-boundary), not the promised complete user acceptance build. [Native target authentication](2026-11-14-collaboration-target-authentication.md) is now implemented separately. Locally retained extension composition on remote pages, ordinary-session real-model conversation, participant settings presentation and Room integration remain outstanding. The installable package still opens saved destinations by normal document navigation; the separate composition experiment has not been promoted into it. Relay login/revocation and Desktop remain unverified. No production rollout or publication occurs.
