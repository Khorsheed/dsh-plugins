# Agent Note: Target-owned permissions inside collaboration

Status: implemented

## Problem

The official share policy does not admit native host management endpoints. Giving a collaborator an entry owner's target cookie would remove the collaborator's identity and grant unrestricted authority. The integrated delivery plan needs a target policy with independent conversation, plugin, settings, credential, automation and membership permissions before a broader account transport can use those surfaces.

## Decision

Collaboration contains an internal `access` module. It registers a distinct `collaboration-member` policy through the public RemoteAccess service, leaving official `share-viewer` admission unchanged. The target stores canonical account tuples, stable member IDs, display names, expirations and explicit grants in a private `members.json`. Installation leaves inbound access disabled. A server-side adapter can request a Peer only after verifying an account; no HTTP operation accepts a caller-provided identity as proof. This change does not implement that authentication adapter or expose a new public login route.

The product catalog compiles permissions into reviewed endpoint lists and resource bindings. Conversations and workspaces name IDs; settings mutations name exact namespaces; credential operations name exact references. Viewing plugins, enabling them, installing/updating them and removing them are separate grants. Unknown future endpoints stay denied. Membership delegates cannot grant more operations, resources or lifetime than they hold, alter a more privileged member, or enable host access. The target owner retains the native management path.

Membership mutations use revision checks, an exclusive writer lock, private temporary files and atomic replacement. Every admission and policy decision refreshes changed storage before granting authority; a one-second refresh also closes affected idle connections when another process changes the file. Grant changes and expiry dispose affected Peers. Unrelated members remain connected. Damaged or removed established storage fails closed and is never replaced with an empty membership file. The native pre-step hook rechecks the trusted source of queued participant input; Room/local-agent retain their existing execution-ledger checks.

The current host has two relevant constraints. `settings/describe` returns all redacted namespaces, so settings read is explicitly a host-wide read permission; writes remain namespace-specific. `session/selectModel` also saves the host default, so this endpoint additionally requires write access to `default-model`. No native text-editor opener or arbitrary working-directory creation is granted. Creating a Session requires an authorized workspace and cannot reuse an ungranted Session ID. These restrictions are not a subprocess or filesystem sandbox; target Agent/tool configuration still governs execution.

## Alternatives considered

**Expand the official share policy or reuse owner credentials.** Rejected because the official policy owns a different principal kind and session-sharing contract. Owner credentials would erase the permission boundary.

**Expose arbitrary RPC endpoint checkboxes or grant an entire namespace.** Rejected because new upstream methods would acquire authority without review and because settings and credential methods need argument-level checks.

**Keep grants only in memory or trust a frontend menu gate.** Rejected because restarts, independent connections and queued work must retain and recheck target authority.

## Consequences

This is the first integrated implementation increment, not plugin acceptance. The existing demo instances and official-share route remain unchanged. The account/transport adapter, native-page dependency audit, permission editor, invitations, optional Room roster integration and full browser journey remain under the [integrated delivery plan](../../proposed/architecture/2026-11-15-collaboration-integrated-delivery-plan.md). Production account service, Relay/direct routing and TLS still require their separate deployment acceptance. The new policy grants no access through existing official-share connections.

## Testing

Package tests cover real Gateway enforcement, real PluginManager profile toggles, the real credentials controller, native Session admission and persisted sources, queued-input rejection, active-stream revocation, expiry, cross-instance storage refresh, delegation ceilings and corrupt/stale storage. The account admission in these tests is an explicit in-process fixture. It is not real login evidence, a browser-page acceptance or a paid model/CLI run.
