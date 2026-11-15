# Agent Note: Manage participation with independent official shares

Status: implemented

## Problem

The [participant execution ledger](2026-11-15-participant-execution-ledger.md) retains identity and rechecks queued admission, but an owner still needs to grant and stop access. Official Liveshare exposes selected-identity creation, adding source Sessions, capability selection, listing and stopping a share. It does not expose editing a share's selected identities through the owner Remote. Treating a multi-person share as individually revocable would misrepresent that API.

## Decision

The collaboration browser extension contributes a small owner-only Session-header action when the optional official `remote.liveshareShares` service exists. On standalone official viewer pages the collaboration management extension stays absent. A participant view composed by their own entry retains only that entry’s selector and return path; owner invitation management stays absent. Native sharing still owns Relay configuration, login, publication, identity and revocation. This UI has no companion tool or preset-owned capability; it is administration available across ordinary Sessions and Rooms, so it does not add a preset visibility probe. Missing Liveshare leaves the existing connection UI running unchanged. The target needs official sharing enabled, but does not need the collaboration package installed there when opened through the entry carrier.

Each invite creates a separate `selected` share for one canonical provider/tenant/subject key, at the native write tier, with forks disabled and an explicit lifetime of at most seven days. The form currently requires that full identity key; there is no contact search or identity-provider onboarding implementation. Lists come from the official service rather than a second browser-owned membership database. Stopping a share does not imply removal of other authorizations held by that person.

Official source selection also requires a common registered workspace. The [member workspace registration fix](../bug-fix/2026-11-15-member-workspace-registration.md) covers same-cwd members; cross-directory members remain refused. Existing Room child Sessions are included only when the Room roster names them and the local-agent registry independently confirms their parent. Ordinary Sessions are not promoted. New Room members can be synchronized explicitly; unknown ownership, removed/extra sources and custom broad capability policies require owner review instead of silent extension. There is no source-removal API, so stale sources require stopping and recreating that invitation.

Only a fixed list of Session-scoped Room and member conversation endpoints is selected from the host's current offers. No whole-plugin selection, credentials, settings, global pending-card query, global project catalog, future endpoint or game project-ID-only method is granted. Creation failures after publication trigger stopping the partial share; uncertain cleanup names the share for manual recovery. Stop does not depend on a successful identity refresh, and a Relay cleanup debt remains visible.

## Alternatives considered

**One shared link with a remove-person button.** The current owner Remote cannot edit that ACL; stopping it would revoke everyone using it.

**A private invitation identity service or owner credential forwarding.** Both replace the official trust boundary and increase baseline maintenance. The existing owner-management carrier remains separate from participant access.

**All plugin endpoints or automatic inclusion of every child.** These would expose unrelated global resources and silently authorize future methods or unverified children. Capability choices and source membership remain explicit.

## Consequences

The collaboration package builds and passes 45 tests. The original five Chromium UI groups use intercepted publication replies for deterministic failure/layout checks. The additional `dev/verify-official-participation.mts` journey creates actual official shares, connects the upstream gateway worker over WebSocket, and serves the upstream native viewer/carrier. A loopback protocol fixture supplies explicit Alice/Bob test identities; this is not production Relay login or an alternative shipped authentication service.

The official-tunnel journey verifies independent invitations, native parent and child conversation, two real Kimi requests changing one game, trusted author provenance, reload/retry, ungranted Session/project API rejection, owner-UI revocation before queued CLI admission, and a further real Kimi reply to Bob after revocation. It uses actual official ACL refresh and source/capability records, not intercepted success responses. Generated project checks run in Node and Chromium. The fixture uses separate local hostnames for browser identity isolation and keeps private links/results under `dev/lib`, outside publish payloads.

At host 0.2.2-rc.3, create merges deployment-wide subjects before returning its ACL. The extension refuses a broadened result and stops the share before exposing a successful invitation, but that rollback cannot erase the publication window before the response. Production acceptance requires verifying the target's deployment-wide ACL and real Relay behavior; the UI must not be advertised as an atomic ACL restriction. Likewise, multi-call source/capability updates are not atomic host transactions.

Project-scoped plugin UI access, automatic authenticated identity discovery, real public Relay authentication/renewal and cross-directory source sharing remain integration gates in the [native journey plan](../../proposed/architecture/2026-11-14-shared-project-native-journey.md). Spectator completion is not a prerequisite. Owner UI development uses isolated 4596; manual official-tunnel acceptance uses 4697/4698. Accepted 4296/4297 and production 3080 remain untouched. The CLI keeps its existing target permissions; cwd is not an OS sandbox, and revocation does not promise to terminate an already-admitted CLI run.
