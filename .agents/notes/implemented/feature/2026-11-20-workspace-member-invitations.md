# Agent Note: Invite people to a workspace or a conversation

Status: implemented

## Problem

A host could let someone prompt its Agent while that person's Files tab failed to read the working directory. Every new plugin brought another checkbox into the invitation form.

## Decision

New invitations grant one membership to a self-named guest. Redemption and withdrawal use the target store lock. The personal host derives a separate private credential for each destination and invitation so it can retry an interrupted join. The registry stores only the membership address and title. A successful leave revokes the remote grant before deleting the local entry. The same human roster and feedback projection serve plain conversations and Rooms.

The host compiles workspace membership, individual session invitations and administrative permissions directly. Owners may issue one-person invitations without an account directory. A verified account applies, the owner approves one applicant, and known recipients accept only their own invitations. Each accepted invitation has its own scope, expiry and revocation. Its effective grant is combined at admission with the account's other current grants. The store commits approvals and membership under one lock, and checks them again on reads and stream admission. The version-one storage reader imports identities, administrative grants and explicit roles. Old operation flags never confer membership. The next save writes version two. A workspace membership enables supported collaborative actions and scoped file previews. A session invitation grants conversation access, persistent human feedback and previews tied to that conversation. Game verifies the session binding when serving a published build.

Guest invitations use the local DSH host identity and a display name. Account-based admission requires an adapter supplied by the deployment.

Received invitations and outgoing invitations have separate tabs. A claimed single-use invitation adds the shared resource to the personal host sidebar. Legacy bookmarks keep their original URL and open the target’s page. Account-bound access on this version requires a deployment-provided adapter. Existing authenticated machine connections and Liveshare entries keep their own transport.

The sharing picker intersects registered workspace sessions with the host’s live session list. Blank New Session placeholders and internal subagents are excluded. A conversation without a title remains selectable once it has content. Existing shares remain available for revocation if the host no longer lists their target.

Sharing from a conversation fixes the target to that session. The same invitation list serves Room, ordinary conversations and the management panel. Active invitations stay actionable and closed invitations are grouped in an expandable history.

## Alternatives considered

Implicitly converting old grants would give read-only invitees new powers. A version selector in every plugin would duplicate workspace navigation and would need separate semantics for external stores.

## Consequences

Owners can register another Git worktree as a separate workspace. Git only versions files in its repository. Members using the same workspace edit the same resources. Local file previews check the current grant and open ordinary files without following symbolic links. Session image previews use stored message attachments. Agent operations still follow the host's tool execution policy.
