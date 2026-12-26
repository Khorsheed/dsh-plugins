# Agent Note: Mobile owns presentation only

Status: implemented

## Problem

The [official login migration](2026-12-14-mobile-official-only-connection.md) left a [tunnel supervisor](../feature/2026-10-22-mobile-quick-tunnel-supervisor.md) and its [detached process](../architecture/2026-10-24-mobile-tunnel-detached-sidecar.md). A changing trusted host could reload active work while leaving the official QR address on loopback. Mobile also exposed a second directory service.

## Decision

The original browser-only Loader entry was inert. Web owns addresses, login, pairing, presence and logout. Mobile removes the settings extension, network interception, sidecar, legacy deployment switches and all four historical HTTP paths. With an advertised browse picker, the touch flow consumes official listings including home, breadcrumbs and cancellation. Unknown or native backends retain the official flow.

## Alternatives considered

**Ship a separate tunnel.** Temporary domains still require coordinated changes to the advertised URL and trust. The deployment owner can supply a stable endpoint.

**Keep the directory endpoint.** It duplicates host access decisions and bypasses the host's backend selection.

## Consequences

Disable the old entry with idle agents before upgrading. Audit lingering temporary grants. Public ingress lives outside the package. A reachable non-loopback address and matching trust enable the official QR card. The updated [iOS shell](../bug-fix/2026-12-14-ios-official-invitations.md) understands these invitations. A native-only host cannot browse remote directories through Mobile.

## iOS startup caching

Reinstalling changes file times. Only two of 63 scripts changed across two releases, yet the batch needed another download. The iOS shell advertises DSHMobileCache/1 in its user agent. The optional Host entry uses the public index injection and module services for authenticated read-only static scripts. The former connection, authentication, directory and tunnel endpoints stay retired.

Preserve the application batch order, script isolation, fallback URLs and each peer's configuration. Strip the timestamped debug map trailer and name executable bytes by SHA-256. Group adjacent official modules around 768 KiB and cache independently deployed community modules individually. Keep only the current plan on the Host, capped at 48 MiB. The device keeps verified scripts in an origin-specific Cache Storage bucket. Unrecognized formats use the normal boot path. Debug maps remain available via the original entry URLs.

Tests cover content reuse, one changed plugin, fallback, authentication and real browser boot on the official Host.

Foreground tests distinguish a measured suspension from time spent continuously visible between two scene notifications. A reconnect in progress keeps its own handshake. In full-screen panels the retry control stays inside the tab strip, preserving the editor's viewport and its native Pencil coordinates when session status changes.

## Mobile startup on slow links

A missing parser registration stops the entire page before the Mobile UI can retry. For an opted-in shell, replace only the recognized single client-modules script at its existing position with its exact executable bytes from the Host batch. Allow at most 128 KiB of valid UTF-8 within the plan budget. Unexpected formats and HTML-sensitive bytes retain the external script. The trade-off is a larger HTML document on warm visits.

Start one owner-authorized recent titles request before startup scripts. The client takes it once, retries a failed read through the regular path and aborts on disposal. An unused request expires after 30 seconds or on page exit. Keep titles out of the HTML and persistent storage. Match the official catalog's title-only fallback for older cached rows, skip unreadable rows and let the full catalog replace the preview. Tests cover parser registration, fallback, request ownership and the signed-in browser.

## Persistent mobile scripts

WebKit reloads sometimes requested fresh copies of already cached scripts. Replace speculative preload links with the Host's Main Realm transport in opted-in shells. The authenticated document selects the current digests. Only those exact paths and recognized package-local imports are eligible. Match literal asynchronous chunk names against the registry, strip their revisioned map trailers, and keep them lazy. Scripts in isolated realms stay with their Host transport.

Check SHA-256 before executing a cache hit or a network response. Use a short-lived blob URL, preserve the ordinary script route if blob loading is unavailable, and limit misses to three concurrent transfers. A storage failure costs a fresh download. Eviction discards obsolete keys and the system can reclaim the rest. Never reuse a different revision to mask a network failure. Authentication, titles, answers and settings remain outside the script cache. A fresh online document is still needed to authorize startup.
