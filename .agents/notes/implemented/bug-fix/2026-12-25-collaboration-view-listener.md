# Agent Note: Isolate native machine views from the DSH entry listener

Status: implemented

## Problem

DSH 0.3.0-rc.5 rejects machine subdomains and cross-site navigations before plugin handlers run. A successful target credential probe can therefore be followed by a local 403 on the first handoff.

## Decision

The authenticated entry still checks the saved grant. Opening a target starts a loopback-only listener on a system-assigned port, shared across views for that entry origin. Each machine retains a distinct hostname. A single-use handoff admits the document, then the scoped cookie and origin checks protect HTTP and WebSocket traffic. Returning uses a static document on the entry hostname at the temporary port. It navigates to the fixed entry through its usual authentication. The listener exposes no entry administration APIs.

## Alternatives considered

**Declaring an anonymous WebServer route** still runs the host's authority and site checks. **Sharing the entry origin** would give remote application code access to local browser storage and authenticated routes.

## Consequences

The listener stays local and performs no idle target polling. Disposal closes its sockets. Restarting the entry can change the port, so users reopen the machine from the entry and browser-local drafts may remain on the previous origin. Public entries still require a separate routing design.
