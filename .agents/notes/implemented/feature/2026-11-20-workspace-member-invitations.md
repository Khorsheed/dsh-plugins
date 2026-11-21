# Agent Note: Invite people to a workspace or a conversation

Status: implemented

## Problem

A host could let someone prompt its Agent while that person's Files tab failed to read the working directory. Every new plugin brought another checkbox into the invitation form.

## Decision

New invitations grant one membership to a self-named guest. Redemption and withdrawal use the target store lock. The personal host derives a separate private credential for each destination and invitation so it can retry an interrupted join. The registry stores only the membership address and title. A successful leave revokes the remote grant before deleting the local entry. Plain conversations and Rooms share the human roster.

New invitations always use a one-use link. Owners can withdraw a share or revoke an existing direct grant for the selected resource. Previously admitted members retain their saved scopes.

Guest invitations use the local DSH host identity and a display name. Account-based admission requires an adapter supplied by the deployment.

Received invitations and outgoing invitations have separate tabs. A claimed single-use invitation adds the shared resource to the personal host sidebar. Legacy bookmarks keep their original URL and open the target’s page. Account-bound access on this version requires a deployment-provided adapter. Existing authenticated machine connections and Liveshare entries keep their own transport.

The sharing picker intersects registered workspace sessions with the host’s live session list. Blank New Session placeholders and internal subagents are excluded. A conversation without a title remains selectable once it has content. Existing shares remain available for revocation if the host no longer lists their target.

Sharing from a conversation fixes the target to that session. The same invitation list serves Room, ordinary conversations and the management panel. Active invitations stay actionable and closed invitations are grouped in an expandable history.

## Alternatives considered

Implicitly converting old grants would give read-only invitees new powers. A version selector in every plugin would duplicate workspace navigation and would need separate semantics for external stores.

## Consequences

Owners can register another Git worktree as a separate workspace. Git only versions files in its repository. Members using the same workspace edit the same resources. Local file previews check the current grant and open ordinary files without following symbolic links. Session image previews use stored message attachments. Agent operations still follow the host's tool execution policy.

Members can open official Liveshare under More actions. Existing bookmarks can be opened or removed. The separate feedback UI and its read/write APIs have been retired. Stored session logs are preserved.

A personal loopback DSH host redeemed a workspace invitation on a root-mounted public HTTPS target, then left. The consumed link returned 410 and the cloud grant was revoked. This checks a public target with a local entry.

The invitation panel uses the native session list for titles. Opening one conversation scopes the request to that session. Refreshes avoid folding stored conversation logs. The host roster remains visible when admission is off and explains how to enable it.

The host admission switch controls invitation buttons in both the conversation toolbar and the member list. The native plus button opens a session-bound single-use invitation. Closing admission hides these actions while retaining the host roster and the separate Liveshare controls.

Room and standalone conversations use the same self-profile editor. Profile changes are bound to the authenticated caller, independent of workspace permissions. Room owns the agent section and the first invite action. Host chat labels use the message time and host profile effective at that time.

Admission belongs to each machine in My machines. Remote cards read a single flag with the saved target authorization. Opening settings navigates to that target, where the existing owner check governs changes. Receiving invitations is independent of local admission.

My machines uses a single list with the target address and admission controls grouped on each card. Opening a machine stays visible. The native overflow menu holds connection maintenance, and adding a machine opens an inline form.
