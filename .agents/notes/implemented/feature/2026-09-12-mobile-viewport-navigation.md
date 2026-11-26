# Agent Note: Mobile viewport navigation and owned picker presentation

Status: implemented

English | [中文](2026-09-12-mobile-viewport-navigation.zh.md)

## Problem

The mobile shell could scroll as a whole, exposing blank space below the composer. Its session list replaced the chat entirely, desktop menus occupied awkward positions, and the title editor appeared in a separate plugin row. Native safe-area colors could differ from the webpage. A user also reported that replies started on Web appeared on mobile only after completion.

## Decision

Mobile presentation locks the application frame to the visual viewport and measures the original composer with ResizeObserver. The frame top uses the visual viewport's pageTop minus window scrollY, matching fixed-element DOM coordinates when Safari pans an already scrolled page for the software keyboard; raw offsetTop can apply that displacement twice. Only the transcript scrolls; its bottom clearance follows the composer height. The original editor remains mounted, preserving drafts, queues and plugin seats.

Horizontal touch navigation reveals a session list up to 84% of the screen, capped at 380px, leaving a chat preview. At 960px and above, the list is a fixed 320px column and the chat remains interactive. Controls, text selection, dialogs and horizontally scrolling content keep their own gestures. Other mobile pages share list navigation; this does not introduce a separate history stack or override dialog dismissal.

The title pencil invokes the existing session-title-edit control. Workspace and preset menus retain their original items and selection handlers, while checked hero triggers opt their next menu into a bottom sheet on phones. At viewport widths of at least 768px and heights of at least 600px, the same sheets center horizontally and vertically within the measured visual viewport, use fully rounded corners, and cap their height to the visible area minus 48px or 720px, whichever is smaller. Preset descriptions use the full menu-item content width instead of the desktop 280px cap. Workspace filtering keeps the add-workspace action. Unknown plugin controls stay with their owners. The DSH hero wordmark is removed.

The native shell uses the webpage frame background for its safe areas, disables whole-WebView bounce, and yields horizontal navigation to the mobile presenter. Appearance messages retain the native bridge origin checks. Foreground recovery coalesces native resume, hidden-to-visible and persisted pageshow events into the official connection reconnect, only while mobile presentation is active. It never resends a prompt.

## Alternatives considered

**A second mobile editor or transport.** This would duplicate queue, streaming and plugin behavior. The existing composer, session follow and menus remain authoritative.

**Moving foreign React nodes into mobile containers.** This risks ownership and cleanup errors. The presenter uses verified anchors and CSS, removing its geometry and decorations when disabled.

**Using one sheet position on every mobile viewport.** A bottom sheet remains easier to reach and preserves more visible height on phones, including phone landscape. A centered dialog is more balanced on a roomy tablet. Centering everywhere would harm the phone layout, while bottom-docking everywhere wastes the tablet's vertical space, so the position responds to both viewport dimensions.

**Declaring the reported stream delay fixed.** Independent foreground clients showed incremental assistant text before completion. That disproves an unconditional completion-only path, but does not reproduce every suspension or network scenario; the original report remains an acceptance gap.

## Consequences

The entire narrow-screen chat preview is one return target, including its header and composer area. A tap closes navigation without forwarding the tap to underlying chat actions, preserves the mounted editor and draft, and arms navigation focus suppression. Drawer transitions take 220 ms, track direct dragging without a transition, and honor reduced-motion preferences. Wide-screen split view does not mount this return target.

Navigation, picker layout and scroll geometry improve without host or sibling-plugin source changes. DOM signatures remain compatibility seams and require browser acceptance after host upgrades. Narrow screens show a preview; only wide screens keep two usable columns. Native safe-area and keyboard behavior still require physical-device acceptance.

## Verification

Mobile build and 64 tests pass, including gesture exclusions, picker callback ownership, composer resize cleanup and coalesced resume. The iOS simulator build passes. A browser against the real service, replacing only the mobile client bundle, verifies unchanged toolbar/composer coordinates after 900px transcript scrolling, window scroll at zero, swipe opening, original rename editor placement, a 320px wide-screen list with an interactive chat, and workspace filtering retaining the add action. Both theme palettes were visually inspected; the light palette was applied locally for inspection without writing account preferences.

The adaptive picker update builds with 193 tests passing and two skipped. Browser geometry checks cover both sheets at 1366×1024, phone portrait at 390×844 and phone landscape at 844×390. Tablet sheets have zero measured centering error, phones remain bottom-docked, and preset copy fills its item label. A simulated 500px visual viewport with a 250px offset keeps the workspace sheet centered and its add action visible.

Separate browser contexts show three distinct growing assistant-body samples before completion in an ordinary reply. Public-ingress testing also received incremental wire chunks, but does not supply the same complete body comparison. No root cause is assigned to the user's unreproduced delay, and foreground recovery is not presented as proof that every cross-device delay is resolved.

The keyboard-coordinate regression reproduces the previous 196px double offset before the fix and passes afterward, including a second visual pan relative to an already scrolled page. Mobile now passes 205 tests with three conditional skips. This establishes coordinate conversion only; native keyboard animation and safe-area behavior remain physical-device acceptance items.
