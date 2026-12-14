# Agent Note: Make scanning available before the web client starts

Status: implemented

## Problem

The anonymous login page hid scanning behind connection settings. An unreachable saved address left an empty web view with a generic banner.

## Decision

Show a native scan action on first connection, on the same-origin HTML challenge and QR landing page, and on a failed navigation. Place the scan action above the official login methods only when both host anchors and the bridge exist. Otherwise retain native controls. Use the same neutral colors and card dimensions for offline recovery. Keep the official forms and camera confirmation intact. Classify main-frame failures separately from address input errors. Recovery shows only the clean origin and offers a new scan, a retry or address entry.

## Alternatives considered

**Rely entirely on login markup.** That leaves no way to recover when navigation fails. A permanent native footer also separates the primary action from other sign-in options.

## Consequences

The shell needs a rebuild. The app never retries a one-time invitation. Checking its outcome loads the root. Physical camera permission and focus still need device testing.
