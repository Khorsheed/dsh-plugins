# Agent Note: Human members alongside Room Agents

Status: implemented

## Problem

Shared conversations distinguish Agents but do not show the humans authorized to participate. Invitation management and a separate copied member list could disagree after revocation. Native user bubbles also align every human to the right, making another participant look like the reader.

## Decision

Room declares the optional session-scoped `room.members.people` slot above its native Agent roster. Collaboration fills it with the current Session's selected-account grants and opens its existing invitation manager from the same surface. Neither package requires the other. The native roster, Agent invitation tools and ordinary Session creation remain unchanged.

Room's `getParticipants` projects its optional official Liveshare service's owner records into account identity keys and view/write modes for the requested Session. It excludes expired grants, merges duplicate accounts, and never returns invitation URLs, share IDs or unrelated Session records. Gateway Session policy protects the method. Invitation capability synchronization grants this method for the shared Session and its eligible children. Existing invitations need synchronization once. The viewer's complete authenticated identity tuple is returned separately; browser display names never select the current user.

Members refresh on entry, focus, every 15 seconds while visible, and after invitation mutations. Broad or deployment-level access is marked as additional access, not represented as a complete person roster. Authorization does not imply that a person has joined or is online. A failed refresh clears the cached roster rather than presenting stale grants as current.

The public `conversation.chat.user.before` chain supplies each recorded human's name and avatar. Self remains right, with a separate avatar column at the far right and the name, bubble and actions right-aligned beside it. Other humans use a left avatar column with left-aligned names and bubbles. The avatar size and gap match the Room Agent gutter. Agent rendering stays native. This baseline exposes no public row-layout wrapper. A CSS `:has` anchor on the public before-seat wrapper and the plugin's own label adjusts the native row and its content alignment; it does not use hashed classes or replace message content, attachments, references or actions. Without that supported structure or selector, the native layout remains with author labels. Retire this compatibility anchor when upstream exposes user-row presentation through a public slot. No host source is modified.

Owner input has no authenticated personal actor in existing records. It is explicitly labeled “Host user”; the implementation does not assign historical owner messages to an invented person. Personal owner attribution and production account discovery remain open. Local Agent's previous failed inbox inputs are retained in a collapsed disclosure, so historical revocation checks do not cover the live composer.

## Alternatives considered

**A second persisted human roster.** Rejected because grants can be revoked outside this plugin, and membership must not silently diverge from access.

**Replace the native user renderer.** Rejected because the host does not export a wrapper/fallback for it; copying attachment, reference and action behavior would recreate the maintenance burden this project is reducing.

**Use display names or subject IDs alone to recognize self.** Rejected because names repeat and subjects can repeat across tenants or providers. Only the full gateway-authenticated tuple determines alignment.

**Rewrite old owner messages with a configured name.** Rejected because those messages do not carry a personal identity. A name assigned now is not evidence of their author.

## Consequences

Human membership and invitation revocation use the same authority while preserving native Agents and message behavior. Narrow and dark layouts use the existing panel tokens. The layout anchor remains a compatibility cost and needs browser verification when updating the host. Roster permission is read-only and Session-scoped; it does not grant invitation administration. Spectator creation, online presence, personal owner identity, public Relay login and cross-directory child sharing are not completed by this change.

## Testing

Unit tests cover scoped projection, duplicate grants, expiry, revocation, identity collisions and cache failures. The real Gateway test checks unrelated-Session and revoked access denial. `packages/collaboration/dev/verify-people.mts` exercises the built native owner and participant views with the existing loopback fixture accounts; it does not stand in for production login acceptance. `packages/collaboration/dev/verify-human-layout.mts` checks native Room and child-conversation avatar separation and name/bubble alignment at desktop and narrow widths without sending messages.
