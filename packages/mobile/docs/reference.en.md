# Mobile reference

English | [中文](reference.md)

## Remote connection

Use a reachable LAN, VPN or private deployment address. Settings → Remote connection in the desktop browser offers a QR code when the host advertises a trusted non-loopback address. Check connectivity separately. Keep login codes private. Alternatively, request pairing on the phone.

For an existing HTTPS reverse proxy pointing to this machine, example host flags are `--public-url https://app.example/ --trusted-host app.example`. They correspond to web-runtime publicUrl and connection trustedHosts. Preserve the external Host and WebSocket upgrades and enforce HTTPS externally. Keep deployment details private. Mobile never configures listeners, forwarding or trust.

## Upgrading from Quick Tunnel

Check the replacement address first. When tasks are idle, disable the entry under Settings → Remote connection → Remote tunnel in the old version. Verify shutdown and review stale temporary host grants. Uninstall alone leaves the old process until its lease expires. You may need to sign in on the new domain. The host manages device logout.

## Layout and interaction

After login use `?mobile=1` or `?mobile=0` for manual layout selection. Group and search conversations while keeping the official editor and drafts. Open panels beside the chat title. On narrow screens use tabs and return to chat. Each plugin owns its panel content. Missing services or incompatible layout anchors leave the host UI in place.

The host supplies folder data, breadcrumbs and permissions. With browsing enabled, workspace flows, imports and member picks share touch controls. Native pickers keep the host flow. Resume refreshes sessions and requests official reconnect when needed.

The [optional iOS shell](../../../apps/ios/README.md) adds scanning, settings, safe areas and Apple Pencil support. Update the shell for official invitations. Home screen launch URLs omit credentials. Offline operation, background connectivity and push delivery are unsupported.

## Compatibility

Minimum host 0.3.0-alpha.1. Mobile runs in the browser. Removal preserves addresses, logins and sessions. Physical keyboard, split view, camera and network transitions require device verification.

## Panel preview

Run `pnpm exec tsx examples/panels/serve.ts` here and open `http://127.0.0.1:8875/` for in-memory examples.
