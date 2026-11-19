# Agent Note: Native plugin settings for development-machine connections

Status: implemented

## Problem

The browser collaboration experiments can switch hosts, but their destination menu and identities belong to a disposable fixture. Users need to manage their own addresses without rebuilding the native workspace list or confusing a saved address with authorization. The user requested configuration on the existing Plugins page, like local Agent delegation.

## Decision

The [entry registry](2026-11-14-collaboration-entry-registry.md) now owns persistence on native owner pages. The browser preference behavior below remains the fallback on other pages; entry-owned state is not copied into those preferences.

The independent, unpublished `@khorsheed/dsh-collaboration` package owns browser connection preferences. Its `plugins.item` registration renders a summary in the native list and a form on the native detail page. The native page owns the artwork, title, back navigation and surrounding shell. The form adds, renames, removes, checks and opens development-machine entries. The expanded sidebar decorates the original new-session area with a destination picker; it does not replace workspaces or sessions. The collapsed sidebar hides the picker and returns native session actions unchanged, without a plugin layout wrapper that could displace adjacent controls. The configuration shortcut opens the public Plugins list. When that service is unavailable, a dialog provides access to browser preferences without granting host administration. Read-only peers without the new-session area get the picker through the footer slot only while the sidebar is expanded.

Only credential-free HTTPS addresses, or HTTP loopback addresses, are stored in per-origin browser storage. Username/password, query parameters and unsupported fragments are rejected. One saved entry per origin prevents presenting path-only separation as host/principal isolation. Persistence failures report an error before changing memory. Status is never persisted. Removing an entry removes a bookmark, not source data or authorization.

Default opening is native full-document navigation. It does not establish authenticated transport. An optional adapter owns authenticated checking and opening; without one, checking explicitly reports unsupported verification. Checks ignore stale results after removal, supersession or adapter disposal. Pending attachments and submission phases block switching; original native text-draft persistence remains responsible for text.

Adapters may also provide asynchronous rename for entry-owned destinations, including the entry itself. The manager waits for persistence, reports failure without changing the name, and does not copy adapter names into browser preferences. This is exercised by the separate [entry composition experiment](../../implemented/testing/2026-11-14-unified-entry-composition.md); that experiment's carrier is not part of the installable package.

The `start:connections` probe installs this package into isolated hosts on ports 3796/3797. Its ephemeral adapter owns the disposable identities and checks the real admitted catalog; credentials never enter the package or preference storage. Its runtime and admission cookie names are separate from the retained 3196/3197 probe. The panel-kit dependency is declared in the package-independence allowlist; no production dependency on Room or local-agent is added.

The connection directory appears first and identifies the entry, personal machines, shared hosts and shared sessions. The status shown beside each comes from its connection check. Adding a machine and accepting an invitation share a separate form alongside the directory on wide panels and below it on narrow panels. Target membership remains on its own tab.

## Alternatives considered

**Rebuild the workspace browser.** Rejected after the native host-switching experiment preserved the original grouping, row operations and collapse behavior with much less adaptation.

**Add a permanent sidebar management button.** The user preferred the native Plugins configuration journey. The picker remains for frequent switching; configuration uses the existing list and detail-page contract.

**Treat a saved URL or reachable endpoint as an authenticated connection.** Rejected because neither proves principal identity or authorization. Real Relay authentication stays outside this slice; fixture credentials are not a production fallback.

## Verification

Twelve connection-store tests cover URL validation, storage failure, stale checks, adapter disposal, truthful unverified states and entry-owned rename success/failure/unload. Seven Chromium groups cover the native plugin-card journey, add/rename/remove persistence, rejected credential links, authenticated fixture catalog checks and network retry, native attachment protection, isolated same-ID text drafts, and responsive configuration width. The development verifier honors `COLLABORATION_DEV_PORT` for its runtime, unauthenticated probe and result files. Its fresh browser context uses the same desktop viewport as the main page and reports its own page errors, preventing macOS narrow-window auto-collapse from hiding the sidebar and causing an opaque timeout. The Room build and 743 tests pass; script tests pass 393 cases with 18 skipped. The package builds with the shared client loader and is packed locally, without publishing.

## Consequences

This implements the configuration and navigation slice of [the native journey proposal](../../proposed/architecture/2026-11-14-shared-project-native-journey.md), not completed Stage 1 authentication. Fallback bookmarks remain private to this browser and origin; native owner configuration is now entry-owned. Normal navigation still requires a plugin installation on destinations that need the picker. Same-origin multi-host Relay routing, principal transitions, credential renewal, revocation and trusted human authorship remain unverified. Real Relay infrastructure is unavailable and Desktop remains deferred. The existing fresh Room/blank-parent incompatibility is unchanged. No upstream or production profile was modified.

The later [single-installation audit](../../implemented/testing/2026-11-14-local-only-collaboration-seams.md) records the user’s final requirement: only the local instance installs and configures the extension. This address-navigation slice remains usable as an experiment but does not yet satisfy that product requirement.
