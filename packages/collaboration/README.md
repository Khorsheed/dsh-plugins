# Machine Connections

Switch between your DSH hosts in one browser tab, keeping their native workspaces, conversations, plugins and settings. Name each host from **Plugins → Machine Connections**. The host switcher appears only in the expanded sidebar; collapsing the sidebar hides the switcher without changing native navigation actions.

Install by pasting `@khorsheed/dsh-collaboration` into Plugins → Add plugin. This package is under development and has not been published.

For your own machines, install on the entry and authorize each target with its startup login link. Saved addresses alone do not grant access. Disconnecting forgets the entry's authorization without deleting target files.

Connect the target to an account service and enable member connections under host administration in **Plugins → Machine Connections → Members and sharing**. Choose a scope and an account, save, and send the invitation link. Each person accepts it from their own entry.

- **Workspace members** can browse project files and images, work with the Agent, and collaborate through supported Game and Canvas views. Members see the same project. A separate Git worktree can be registered and shared as its own workspace.
- **Session guests** can read the selected conversation, view shared images and bound canvas text cards, play the bound game’s published version, and leave feedback. Feedback stays in the session without starting an Agent turn.
- **Host administration** separately grants access to plugins, settings, credentials, automation, and membership management. Existing invitations retain their original grants until an administrator explicitly upgrades a member.

Agent tools follow the target’s execution policy. Revoking an invitation closes access and stops attributed work on providers that support cancellation.

New conversations are ordinary Sessions. Install Room and configure a local-agent provider on the target when you need persistent Agent members; ask the Agent to invite a member using Room's existing tools. The human roster uses the same account grants. Your messages appear on the right, other humans on the left. Historical owner messages without personal identity remain labeled “Host user”.

## Compatibility

**Requires DSH 0.2.2-rc.3 or later on the 0.2.x line.** Browser acceptance uses loopback HTTP entries and root-mounted native targets. Same-window switching, account-bound membership, scoped conversations, native management grants and Room/local-agent continuation are implemented. Shared target access requires collaboration plus a deployment account adapter; the bundled dev identities are not production authentication. Existing official Liveshare invitations remain a separate optional path. Room child access requires the same working directory as the granted parent. Workspace file previews support regular files on local macOS and Linux filesystems. Direct image previews support PNG, JPEG, GIF, WebP and AVIF. Public/TLS entry routing, path-mounted targets, production Relay/account login and Desktop remain unverified.
