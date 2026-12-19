# Agent Note: Use host device pairing from mobile connection settings

Status: implemented

## Problem

Scanning requires a camera and a live invitation. The host already accepts pairing requests, but the mobile login page placed them last and connection settings offered no direct way to review requests. A broken route prevents both methods.

## Decision

On explicit request, load the clean origin in the app's existing website data store. On the anonymous page, use the host's own request control and keep its pairing element mounted. A pending request stays intact. The host handles expiration, cancellation, comparison and login.

When the current peer has access and the remote connection section exists, render it through the settings factory. The native bridge reports availability and opens the section. Codes and approval actions stay with the host. Browsers and older shells can open the section from mobile settings.

## Alternatives considered

**Implement the pairing protocol in Swift.** It would duplicate polling and credentials and could separate the approved browser session from the app.

**Retry an invitation after a timeout.** The exchange may already have succeeded. A clean navigation can recover that session.

## Consequences

Pairing needs a reachable origin. A missing host feature leaves the existing login controls available. The deployment operator owns network forwarding. A browser integration test pairs isolated clients through the official approval surface.
