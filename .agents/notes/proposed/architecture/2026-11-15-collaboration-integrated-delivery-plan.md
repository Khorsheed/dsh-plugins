# Agent Note: Complete collaboration as one integrated plugin

Status: proposed

## Problem

The accepted journey requires a unified entry, authenticated access to other hosts, scoped member permissions, ordinary Sessions and optional Room/local-agent collaboration. Splitting access into another package adds installation and version coordination without a current independent consumer. Packaging a suite before the plugin works end to end would distract from the missing product capabilities.

## Proposal

Develop one `collaboration` package with separate internal modules for the host directory, account connection, transport, target membership and authorization, and management UI. Entry and target functions can run separately or together on the same host. Inbound access is explicitly enabled and authorized; installation alone does not open it. A target must have collaboration installed or preinstalled. One installation does not install software on another machine.

Room remains independently installed and optional. It owns Room creation, agent members and dispatch. Collaboration owns human identity, invitations and access; Room reads those through an optional service contract. Neither package hard-depends on the other. Ordinary Sessions remain useful with collaboration alone. The current delivery includes only necessary Room/local-agent integration changes, not a Room rewrite. Local-agent providers and credentials belong on the execution target and are not implicitly provided by these two packages.

This supersedes the separate access-package topology in the [access and suite proposal](2026-11-15-collaboration-access-and-suite.md). Its nine mechanism tests remain evidence, including the three-member fixture install; they do not describe the new product package count. A two-member family suite is deferred until collaboration is accepted. Users can install collaboration and Room separately in the meantime.

## Delivery sequence

The user has combined checkpoints A and B into one acceptance after product hardening. Stages 1–4 proceed internally; individual implementation commits are not requests for another user test. The [target permission module](../../implemented/architecture/2026-11-15-collaboration-target-permissions.md) is the first integrated increment and does not complete the account/transport or browser journey.

| Stage | Implementation and internal exit condition | User checkpoint |
|---|---|---|
| 1. Consolidate the implementation | Audit the existing participant branch against latest local main in a development worktree; reuse proven switching, native page carrier and UI. Put access modules inside collaboration. Define stable host/account identity, persisted grants, optional Room contracts and old-connection compatibility. Keep the current demonstration instances intact. | None; internal integration. |
| 2. Complete access and ordinary Sessions | Implement and test account verification, connection admission and credential lifecycle through the chosen transport. Use a controlled local identity authority for local acceptance, explicitly distinct from production login. Create ordinary Sessions on the selected host, preserve per-host workspace/draft state, and allow two members to converse with durable attribution. Test replay, reconnect and restart behavior. Do not treat test-supplied identities as production authentication. | None; proceed to a complete journey. |
| 3. Complete permissions and collaboration UI | Invitations, effective grants and member lists share the target's authority. Offer understandable role defaults and explicit resource/action scope. Reuse native workspace and management surfaces where their capabilities suffice; validate every dependent API/event and degrade unsupported actions clearly. Integrate Room human members, optional Room upgrade, local-agent continuation, message attribution and revocation through queued execution and tool/CLI boundaries. | **A: complete local multi-host journey**, only after internal end-to-end tests pass. |
| 4. Product hardening | Validate expired/revoked credentials, offline targets, interrupted streams, no write replay, target isolation, upgrades from saved connections, optional Room absence, disable/reinstall behavior and state preservation. Finish localization, documentation, clean install/package checks and compatibility labels. | **B: plugin acceptance** on a clean installation; no suite required. |
| 5. Real deployment acceptance | Deploy the same plugin to a reachable host and exercise real account login, Relay/direct routing as supported, TLS, proxy/WebSocket behavior and cross-network reconnect. Recheck grants and concurrent use outside loopback. | **C: public deployment acceptance**, requires deployment environment and account-service configuration. |

Stage 1 must establish the account/transport contract instead of assuming that the official session-share Relay accepts host-wide permissions. Prefer reusable official protocol components where compatible; document any required adapter or relay-side service. Confirm that changes remain plugin-owned. A remaining host API gap uses the upstream-change pipeline, not a local harness patch.

## User journey and permission scope

Checkpoint A uses separate local entry instances for Alice and Bob and one shared target. The administrator names the host, enables access and invites accounts; each person joins through their own entry, switches hosts, creates or opens an authorized ordinary Session and sends messages. A Session may become a Room through Room's existing granted tools. Both people can continue the same target local-agent member. The administrator changes or revokes a grant and the affected client's capabilities update while the other person continues working. Switching home restores that person's own workspaces and local plugin/settings state.

First-version permission groups cover Session view/participation, workspace visibility and creation of Sessions, plugin inspection/configuration/installation, automation inspection/management, settings, credential administration, and membership management. Map them to explicit target checks; do not expose a raw RPC checkbox list as the primary UI. Read access must not imply mutation or credential access. Distinguish frontend actions from execution authority: a permitted prompt must not confer unrestricted filesystem/CLI authority by accident.

Use stable identity for attribution, display names for presentation, and the accepted viewer-relative layout: one's own messages on the right, other people and agents on the left, with distinguishable authors. Do not invent personal names for historical owner messages whose stored source is anonymous. Membership does not itself prove online presence.

## Alternatives considered

**Ship a separate collaboration-access package.** Deferred because entry UI and target access currently share one lifecycle and no separate consumer requires independent versioning. Preserve module boundaries so extraction remains possible later.

**Build the suite immediately.** Deferred by the user. It improves installation convenience but is not a runtime prerequisite for collaboration plus Room.

**Restart the product with a custom sidebar and conversation renderer.** Rejected: reuse the existing native journey and implement only missing integration surfaces. Preserve current working instances during development.

**Wait for a public machine before finishing the plugin.** Rejected: the isolated host tests establish a local development path. Public deployment still has its own acceptance gate; fixture success is not production authentication evidence.

## Acceptance criteria

Complete checkpoints A and B without requiring a bundle. Collaboration alone supports host connection and ordinary Sessions; with Room and configured target providers, the same journey supports multi-agent collaboration. The plugin preserves distinct target/local settings, per-host workspace state and current identity. Permission changes are enforced by the target for requests, streams and future execution, including already queued input. No unauthorized operation is enabled by owner credential reuse, UI concealment alone or fallback to a broader identity.

Existing demonstration instances remain available until a replacement is independently validated. Changes are made in an isolated worktree; no production deployment, upstream patch or publishing is implied by this plan. Checkpoint C is required before claiming cross-network production readiness.

## Risks

The complete account/transport integration, full native management page dependencies, tool/CLI confinement and Room/local-agent end-to-end identity flow remain development work. Existing local tests prove primitives rather than those complete flows. Native UI may not express every proposed permission distinction; record unsupported capabilities explicitly. Room tools remain subject to session preset grants. Suite packaging and Desktop acceptance are deferred, and real deployment depends on infrastructure and account-service details supplied later.
