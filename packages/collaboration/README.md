# Machine Connections

Save DSH development-machine addresses and switch to their native workspaces and conversations in the same browser tab. Add, rename and remove connections from Plugins → Machine Connections.

Install by pasting `@khorsheed/dsh-collaboration` into Plugins → Add plugin. This package is under development and has not been published.

When signed in as the entry host's administrator, names and addresses are saved on that host and appear across browsers. You can name the entry itself. To authorize your own target host, use Authorize connection and supply its startup login link separately. The entry stores the resulting authorization in its credential service. Disconnecting or removing a target forgets that authorization without deleting remote files or logging out other browsers. Other pages retain browser-local bookmarks.

The single-entry remote workspace experience is still being integrated. Current address navigation opens the destination's own page, which needs its own plugin installation to show the selector. This package does not yet include the experimental multi-host page carrier.

## Compatibility

Requires DSH **0.2.2-rc.3** or later on the 0.2.x line. Browser connection management, native owner authentication for root-mounted targets, and full-document navigation. Saved addresses do not authorize access. Integrated remote workspaces, path-mounted targets, Relay login, remote membership administration and Desktop remain unverified.
