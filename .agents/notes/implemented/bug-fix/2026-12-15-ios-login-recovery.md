# Agent Note: Make scanning available before the web client starts

Status: implemented

## Problem

The anonymous login page hid scanning behind connection settings. An unreachable saved address left an empty web view with a generic banner.

## Decision

Show a native scan action on first connection, on the same-origin HTML challenge and QR landing page, and on a failed navigation. Keep the official page and camera confirmation intact. Classify main-frame failures separately from address input errors. Recovery shows only the clean origin and offers a new scan, a retry or address entry.

## Alternatives considered

**Inject an extra button into the host form.** That couples the app to the login markup and cannot help when navigation fails.

## Consequences

The shell needs a rebuild. The app never retries a one-time invitation. Checking its outcome loads the root. Physical camera permission and focus still need device testing.
