# Agent Note: Independent collaboration access and a family suite

Status: proposed

## Problem

The desired product is one named host with member-scoped actions, native workspaces and ordinary Sessions, with optional Room collaboration. The official Liveshare share catalog excludes core management namespaces. That exclusion is a policy of the optional official plugin, not proof that the host cannot support a different authorization plugin. Users also need a single installation instead of assembling the entry, target access and Room packages manually.

## Proposal

The package split and immediate suite direction below are superseded by the [integrated collaboration delivery plan](2026-11-15-collaboration-integrated-delivery-plan.md). Access moves inside collaboration, Room stays separate, and suite packaging is deferred. The mechanism evidence in this note remains valid.

Keep `collaboration` responsible for the unified entry and configuration UI, introduce an independently installable target access component (working name `collaboration-access`), and retain Room's conversation and agent responsibilities. Use an independent non-owner principal kind and public RemoteAccess/Gateway contracts. Do not replace the official `share-viewer` policy, forward owner credentials, patch the harness, or fork all Liveshare code by default. Integration services must be optional and have no circular package dependencies.

Offer a thin `family` bundle, working name `collaboration-suite`, Chinese title “多人协作套件”. Declare the three members as dependencies and references, and reuse their canonical loader rows. The bundle registers no service or client half and introduces no mandatory conversation preset. Its activation must not enable inbound access or grant permissions automatically. Package construction and release follow the existing mainline-owned bundle process.

The target must run the access component; a managed machine image can preinstall it. One entry can then manage connections without duplicating daily setup on both ends. Installing a bundle on one host does not install it remotely. Room's companion tools remain session-preset grants rather than profile-global rows. Local-agent providers and their credentials remain target capabilities supplied separately or by existing suites.

## Verified seam

An isolated local prototype against host `38a6a5c965a` (0.2.2-rc.3) registers `development-member` via `remoteAccess.registerPolicy` and creates authenticated-identity fixture Peers. Through the actual Gateway it reads the actual PluginManager catalog for one member and refuses another; a condition permits the actual profile enablement mutation for one named bundle and refuses another. Native ClientAccessState/whenAllowed responds to the target snapshot without modifying native UI code.

The actual Session Controller accepts two members' queued input and records separate principals in Session events. A registered `agent/pre-step` hook rechecks those principals through the actual host waterfall: revoked input is rejected. Target grants persist across restart; revocation disposes existing Peers and their streams without disposing another member's Peer. These are mechanism tests, not production login, model inference or complete Room/local-agent acceptance.

A real cold pnpm install of one local fixture suite tarball brings three transitive member tarballs. Official profile reconciliation selects only the direct suite, official runtime resolution locates its transitive members, and the actual Loader activates all three. With an identical standalone member row also selected, raw composition contains duplicates but the Loader activates that canonical ID once. Full overlapping-suite upgrade/removal behavior remains to be tested.

The retained local experiment is `proposals/collaboration-access-spike/` (design workspace excluded from publication by repository policy): four test files and nine passing cases. No production package or live instance was changed.

## Alternatives considered

**Wait exclusively for official Liveshare management grants.** This remains the route when targets must remain unmodified official deployments. It is not required for the tested independent plugin primitives when target-side installation is allowed.

**Copy the whole official Liveshare implementation immediately.** Deferred: its admission, transport, execution confinement and frontend assumptions would all become maintenance obligations. First validate a narrow component; reuse published contracts where practical and retain attribution if code is later derived.

**Only broaden the share catalog or hide unauthorized buttons.** Rejected: authenticated peer identity, resource authorization, streams, queued execution and tool confinement need target-side enforcement. The prototype does not claim those are all solved by catalog access.

**Make the suite a mandatory new mode.** Rejected: ordinary Sessions and current presets remain valid. Room activation stays optional and its tool grants remain explicit.

## Acceptance criteria

Two people join one host through their own entries, have different effective permissions and use native navigation. Ordinary Session input and Room/local-agent work preserve the same identity. Revoke prevents reconnect and unauthorized future execution; transport loss never resubmits writes implicitly. Target plugin/settings state stays separate from entry state. Real login and TLS/Relay acceptance pass before public deployment.

One real suite installation loads all members, preserves ordinary Sessions and existing configuration, coexists with previously installed members and other suites, and supports disable, upgrade and removal without losing unrelated members. Its package manifest, canonical rows, locales and compatibility satisfy existing bundle gates.

## Risks

The prototype uses fixture account admission and isolated profile packages. It has no production authentication, complete native management page, public carrier, tool confinement or Room/local-agent integration. Native action granularity and full page dependencies need endpoint-by-endpoint validation. Forwarded UI events, in-flight execution and queued work must share the target policy. Arbitrary terminal/CLI execution can exceed an RPC resource boundary unless separately confined. A three-member suite does not itself supply local-agent providers or grant Room tools to every preset. Public deployment still requires account infrastructure, a reachable machine and TLS configuration.
