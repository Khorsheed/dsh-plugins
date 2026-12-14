# Agent Note: Keep chat visible beside tablet navigation

Status: implemented

## Problem

The width and coarse-pointer check skipped desktop-mode iPads. A panel always covered chat, even when the host provided a docked layout. The rc.2 frame also wraps its main slot in a panel container.

## Decision

Recognize iOS touch devices including MacIntel with multiple touch points. Respect the explicit desktop override. Pin the library at 768×600 or at widths of 960 and above. On wider screens the official sidebar stays beside chat. One touch strip replaces desktop controls, with fullscreen and restore actions when supported. Only an overlay makes chat inert. At 1180 pixels the library can remain visible too. Support both observed center-column structures.

## Alternatives considered

**Force the compact dock on every tablet.** Flattening a pushed dock obscures chat and disables useful split controls.

## Consequences

The mobile strip switches between tab bodies without rewriting saved desktop splits. A resize reuses the mounted editor. The browser test checks the real frame after QR exchange at three tablet widths and returns to a phone drawer. Physical keyboard, gestures and safe areas still need real-device testing.
