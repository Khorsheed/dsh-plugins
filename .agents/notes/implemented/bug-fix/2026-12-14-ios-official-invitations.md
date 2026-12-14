# Agent Note: Open official QR invitations and pairing pages in WebKit

Status: implemented

## Problem

The scanner rejected the host invitation fragment and cancelled the anonymous HTML page that offers pairing.

## Decision

Accept a single login=qr query with a 32-byte base64url invitation on the HTTPS root. Use the original URL only for the confirmed navigation. Keep the preview, preferences and manual reload free of the invitation. Render the same-origin root HTML challenge.

## Alternatives considered

**Retry the initial link.** An uncertain exchange can already have consumed the invitation.

## Consequences

Legacy token links retain their retry. The native shell requires a rebuild. Parser tests and a simulator build do not cover physical camera delivery.
