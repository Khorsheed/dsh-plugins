# Machine Connections

Switch between your DSH hosts in one browser tab, keeping their native workspaces, conversations, plugins and settings. Name each host from **Plugins → Machine Connections**. The host switcher appears only in the expanded sidebar; collapsing the sidebar hides the switcher without changing native navigation actions.

Install by pasting `@khorsheed/dsh-collaboration` into Plugins → Add plugin. This package is under development and has not been published.

For your own machines, install on the entry and authorize each target with its startup login link. Saved addresses alone do not grant access. Disconnecting forgets the entry's authorization without deleting target files.

Enable member access under **Plugins → Machine Connections → My machines** on the machine you want to share. Choose **Manage** to open the target. Receiving an invitation works with local admission off. Under **Invite others**, select a workspace or conversation and generate a single-use invitation. The recipient pastes the link in **Accept an invitation** on their personal host, enters a display name and joins. Opening a preview keeps the invitation available. Only one recipient can join.

Paired machines connect on demand by default. Choose **Sync task status** in the machine menu to check now. Turn on **Receive remote tasks in the background** to pick up tasks while idle. Execution requires a separate local workspace grant. Turning off pickup allows current tasks and receipts to finish.

Open a joined share from the sidebar. Choose **Leave collaboration** under received invitations to end membership, or withdraw the invitation on the sharing host. Plain conversations and Rooms share the same human roster. Rooms also show their Agents. Members can open optional official Liveshare sharing under More actions. Existing account integrations use a deployment-provided adapter.

- **Workspace members** can browse project files and images, work with the Agent, and collaborate through supported Game and Canvas views. Members see the same project. A separate Git worktree can be registered and shared as its own workspace.
- **Session guests** can read the selected conversation, view shared images and bound canvas text cards, and play the bound game’s published version.
- **Host administration** separately grants access to plugins, settings, credentials, automation, and membership management.

Agent tools follow the target’s execution policy. Revoking an invitation closes access and stops attributed work on providers that support cancellation.

New conversations are ordinary Sessions. Install Room and configure a local-agent provider on the target when you need persistent Agent members; ask the Agent to invite a member using Room's existing tools. Your messages appear on the right, other humans on the left. Use Edit profile on your own row in Members to choose a name and avatar. The host appears as “Administrator” until named. Older host messages keep their original attribution.

## Compatibility

**Requires DSH 0.2.2-rc.3 or later on the 0.2.x line.** Browser acceptance uses loopback HTTP entries and root-mounted native targets. Same-window switching, account-bound membership, scoped conversations, native management grants and Room/local-agent continuation are implemented. Single-use guest invitations have been verified between separate local DSH hosts. Existing account-based integrations require a deployment-provided adapter. Existing official Liveshare invitations remain a separate optional path. Room child access requires the same working directory as the granted parent. Workspace file previews support regular files on local macOS and Linux filesystems. Direct image previews support PNG, JPEG, GIF, WebP and AVIF. The 0.2.2-rc.5 Electron worker path passes real share/reconnect acceptance. Full Desktop shell UI, public/TLS entry routing, path-mounted targets and production Relay remain unverified.
