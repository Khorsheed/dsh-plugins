# Machine Connections

Save DSH development-machine addresses and switch to their native workspaces and conversations in the same browser tab. Add, rename and remove connections from Plugins → Machine Connections.

Install by pasting `@khorsheed/dsh-collaboration` into Plugins → Add plugin. This package is under development and has not been published.

When signed in as the entry host's administrator, names and addresses are saved on that host and appear across browsers. You can name the entry itself. To authorize your own target host, use Authorize connection and supply its startup login link separately. The entry stores the resulting authorization in its credential service. Disconnecting or removing a target forgets that authorization without deleting remote files or logging out other browsers. Other pages retain browser-local bookmarks.

Install only on the entry. Authorized targets open their original workspace, conversation and settings in the same tab, with the entry selector retained. New conversations are ordinary Sessions; existing Room tools can invite Agents when requested. The local browser acceptance build uses an HTTP loopback entry.

When the selected host has official Liveshare enabled, an existing conversation’s **Collaboration** action manages a separate participation invitation for each account. Supply the recipient’s full identity key, synchronize existing Room member access, or stop an invitation. Relay setup and login stay in the native Share dialog. On your own instance, use **Accept collaboration invitation**, name the connection and paste the invitation link. Saved shared conversations appear in the same selector; returning to your instance preserves its native local Sessions. Shared access uses your participant account, not the target administrator login. An account connector is required; the current acceptance environment supplies test identities. Production Relay account login is not yet integrated.

In a Room, **Members → Collaborators** shows the accounts currently authorized for that conversation alongside the original Agent roster. Owners can open the same invitation manager there. Human messages carry author labels; your messages stay on the right and other participants appear on the left. Existing host messages without a personal identity are labeled “Host user”. Authorization is not an online indicator.

## Compatibility

**Requires DSH 0.2.2-rc.3 or later on the 0.2.x line.** Browser owner management through a loopback HTTP entry and root-mounted native targets, with isolated same-window workspaces and native conversations. Saved addresses do not authorize access. Invitation controls require the target’s optional official Liveshare service. Room member invitations currently require a common registered workspace. Participant switching is verified with a loopback account connector; production Relay account handoff remains unavailable. Public/TLS entry routing, path-mounted targets, real Relay login and participant admission, project-scoped access and Desktop remain unverified. Granular participant administration of plugins, automation, settings and credentials is not available through the current official share catalog.
