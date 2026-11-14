# Machine Connections

Save DSH development-machine addresses and switch to their native workspaces and conversations in the same browser tab. Add, rename and remove connections from Plugins → Machine Connections.

Install by pasting `@khorsheed/dsh-collaboration` into Plugins → Add plugin. This package is under development and has not been published.

When signed in as the entry host's administrator, names and addresses are saved on that host and appear across browsers. You can name the entry itself. Other pages retain browser-local bookmarks. Addresses are not access grants; links containing credentials are rejected. Removing an entry does not delete remote files or revoke a login. Without a connection adapter, checks remain unverified.

The single-entry remote workspace experience is still being integrated. Current address navigation opens the destination's own page, which needs its own plugin installation to show the selector. This package does not yet include the experimental multi-host page carrier.

## Compatibility

Requires DSH **0.2.2-rc.3** or later on the 0.2.x line. Browser connection management and full-document navigation. Saved addresses do not authorize access. Authentication stays on the destination host; Relay login, remote membership administration and Desktop remain unverified.
