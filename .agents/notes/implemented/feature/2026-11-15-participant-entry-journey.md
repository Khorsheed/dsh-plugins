# Agent Note: Enter shared conversations from each participant's own instance

Status: implemented

## Problem

Opening an official share directly verifies participation but leaves the user outside their own instance's saved connections and local workspace journey. The existing machine carrier holds target-owner credentials, so using it for invited participants would silently grant the wrong authority.

## Decision

An entry stores an explicitly typed shared-conversation destination beside its own machines. The invitation accepts only a root-mounted HTTPS (or loopback HTTP) URL with one `shareId`, never owner tokens, credentials or arbitrary query parameters. Several invitations can coexist on one Relay. Accepting checks the current participant's Relay context before saving; opening keeps the original official viewer document and fetch/stream transport on an isolated entry origin. The entry supplies its selector and return path, while native conversations, member composers and authorization continue to belong to the target.

`collaborationParticipantConnector` is an optional host capability. It authenticates as the entry user's account and supplies a request function for a pinned invitation. The participant carrier permits only viewer RPC/context and native assets, pins the share identity, strips browser authentication headers, refuses redirects and never reads the target-owner credential. Account configuration must trust an explicitly selected Relay rather than forwarding a credential to an arbitrary pasted URL. Missing account capability fails closed with an account-connection message. Removing the saved entry revokes its local view admissions without deleting the shared conversation.

The development account connector lives only under `dev/`. Alice and Bob each have a separate native host with only collaboration installed. That connector binds each host to its configured loopback test identity; the Relay still applies the actual official selected-share policy at the target. It is not a shipped OAuth implementation. No supported production Relay account handoff is available yet, and it remains an explicit release gate.

The published file list includes only top-level JavaScript bundles and generated types from `lib`, excluding nested development instance homes. The official viewer's public brand-name slot holds the entry selector; the footer remains a fallback when that slot is absent. Native entry responses advertise invitation support so older servers do not display an unsupported action.

## Alternatives considered

**Keep a bookmark that opens the standalone Relay page.** It omits the participant's own selector and return journey, which is the user's acceptance requirement.

**Reuse the administrator machine carrier.** The resulting owner identity would bypass participant grants and break selective revocation.

**Reimplement conversation rendering or embed a webview.** The official viewer document already provides the native conversation and streaming contract. Only entry routing and its selector need composition.

## Consequences

The browser acceptance now covers each participant naming their entry, creating an ordinary local Session, accepting an invitation through the plugin UI, switching in the same tab, refreshing, returning to a preserved local draft, collaborating with a real Kimi member, revocation, and accepting a replacement invitation. Owner Session creation stays refused in participant views. Native member continuation and fresh-cookie entry clicks are checked separately.

The local journey is usable without copying any owner or model credential to participant instances. Public Relay account authorization, public/TLS entry routing, cross-directory member sharing, project-panel resource scoping and Desktop remain outside this acceptance. A capability-based account adapter is a boundary for future integration, not evidence that production login works.
