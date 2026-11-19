# Machine Connections

Switch between your DSH hosts in one browser tab, keeping their native workspaces, conversations, plugins and settings. Name each host from **Plugins → Machine Connections**. The host switcher appears only in the expanded sidebar; collapsing the sidebar hides the switcher without changing native navigation actions.

Install by pasting `@khorsheed/dsh-collaboration` into Plugins → Add plugin. This package is under development and has not been published.

For your own machines, install on the entry and authorize each target with its startup login link. Saved addresses alone do not grant access. Disconnecting forgets the entry's authorization without deleting target files.

For shared machines, the target also needs collaboration and an account integration. Its administrator enables **Sharing and permissions**, selects a verified account, grants workspaces and operations, and sends the resulting invitation. Each person accepts it from their own entry. Invitations contain no credential and work only for their authorized account. The current local acceptance environment supplies test accounts; production account login is not included.

Conversation participation, plugin inspection/toggling/installation/removal, automation, settings, credentials and member administration have separate permissions. Settings writes are restricted to selected namespaces; credential writes to selected references. Settings inspection exposes the host's redacted configuration. Agent tools run under the target's execution policy: a workspace grant is not a filesystem sandbox. Revocation closes access and cancels attributed work where the running provider supports cancellation; it cannot undo completed effects.

New conversations are ordinary Sessions. Install Room and configure a local-agent provider on the target when you need persistent Agent members; ask the Agent to invite a member using Room's existing tools. The human roster uses the same account grants. Your messages appear on the right, other humans on the left. Historical owner messages without personal identity remain labeled “Host user”.

When the target has a version of Game that supports workspace play, members can play the granted workspace’s published games. Grant “Tune workspace games” to let a member change the live sliders for everyone playing the same project.

## Compatibility

**Requires DSH 0.2.2-rc.3 or later on the 0.2.x line.** Browser acceptance uses loopback HTTP entries and root-mounted native targets. Same-window switching, account-bound membership, scoped conversations, native management grants and Room/local-agent continuation are implemented. Shared target access requires collaboration plus a deployment account adapter; the bundled dev identities are not production authentication. Existing official Liveshare invitations remain a separate optional path. Room child access requires the same working directory as the granted parent. Native dynamic Cordis inspection and arbitrary workspace-file browsing remain denied. Public/TLS entry routing, path-mounted targets, production Relay/account login and Desktop remain unverified.
