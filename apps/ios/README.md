# DSH Mobile for iOS

English | [中文](README.zh.md)

SwiftUI connection screen plus WKWebView, iOS 17+. The [mobile plugin](../../packages/mobile/README.md) owns the mobile Web presentation. This project contains no Host runtime, model key or npm installer.

## Build

Open `DSHMobile.xcodeproj` in Xcode, select the DSHMobile scheme and an iPhone simulator. Command-line build from the repository root:

```sh
xcodebuild -project apps/ios/DSHMobile.xcodeproj -scheme DSHMobile -configuration Debug -sdk iphonesimulator -derivedDataPath apps/ios/.build CODE_SIGNING_ALLOWED=NO build
mkdir -p apps/ios/.build
xcrun swiftc apps/ios/DSHMobile/HostAddress.swift apps/ios/Tests/main.swift -o apps/ios/.build/host-address-tests
apps/ios/.build/host-address-tests
```

A physical phone needs your Apple development team/signing configuration. Release accepts HTTPS only; Debug permits localhost HTTP for simulator testing. `DSH_MOBILE_TEST_URL` is a Debug-only launch environment variable for an isolated test host; do not commit authenticated URLs or launch settings. The simulator can reach the Mac loopback; a physical phone cannot use the Mac's `127.0.0.1` address.

## Physical-device development

Select your own development team in Xcode, or pass `DEVELOPMENT_TEAM=YOUR_TEAM_ID` to a device build. Keep personal team/device identifiers out of the project. Use `apps/ios/.build-device` for ignored signed development products. Install with `xcrun devicectl device install app --device DEVICE_ID PATH_TO_APP`.

If iOS reports that the free development-profile app limit has been reached, the device owner must choose which existing test app to remove, preserving its data first. Never uninstall an unrelated app automatically. If installation succeeds but launch is refused, check the signing profile and device inclusion, then check developer trust under Settings → General → VPN & Device Management on the iPhone. The current test profile expires seven days after issue; this is a development install, not a distribution build.

Debug connection settings display the mobile plugin's layout status and non-content DOM anchor counts to diagnose a loaded plugin that retains desktop layout. Diagnostic output contains no login token or conversation content. Release does not display these diagnostics.

## App icon

The bundled `DSHMobile/Assets.xcassets/AppIcon.appiconset` supplies an opaque 1024px blue-and-white D/chat-bubble icon in Debug and Release. Xcode generates device sizes and iOS applies the outer mask. This is static glass-style artwork; it does not require a network connection or change with the Host theme. The production PNG is deliberately tracked as an app build input.

## Connect

Enter a reachable HTTPS root or scan the official sign-in QR code. The host handles browser authentication, pairing and logout. WebKit manages cookies. UserDefaults stores only the clean origin.

The connection sheet can change hosts, disconnect or clear this App's cookies/cache. Clearing does not delete Host sessions or revoke another device. External user-activated links open outside the configured WebView. The native message handler checks main frame, matching origin and bridge version; it handles `ready`, `unloaded`, mounted `chrome` status, and capability-gated `settings`/`scan` requests. The fallback connection strip hides only when mobile navigation mounts and returns when it is removed. Returning foreground signals the mobile plugin to use official reconnect without repeating write commands.

For cellular access, provision HTTPS/WSS forwarding separately and retain upstream Host/Origin checks. The Mac must stay awake and online. Network provisioning, cookie Secure hardening at ingress, device signing and cellular acceptance are not performed by this project.

On iOS 17.5 and later, an Apple Pencil (2nd generation or Pro) double-tap on the pencil body is forwarded through `UIPencilInteraction` only when the current page is same-origin and the system action is Switch Eraser or Switch to Previous Tool. The active handwriting editor toggles between eraser and the previous non-eraser tool. Other system actions, older systems, older App versions and desktop browsers keep the toolbar controls. Native simulator build and Web event tests are verified; physical Pencil delivery and gesture recognition remain device-acceptance items.

During a Host restart or transient outage, the foreground connection screen retries after 2, 4, 8, 15 and then every 30 seconds. Once the page starts rendering, slow downloads continue uninterrupted. After 30 seconds a loading notice offers manual reload. Reconnect opens a fresh view of the Host root with the existing website data. Authentication rejection and certificate errors stop recovery. Invitations are never replayed. A token link retains one initial retry on transient failure before commit.

## QR login and native settings

Enter the reachable HTTPS root and request pairing. On a signed-in device, compare the codes before approving under Settings → Remote connection or Connection settings → View pairing requests. While waiting, return to your code from connection settings. Reconnecting for pairing reuses a valid session. Both methods require a reachable host.

Generate a one-time QR code in Settings → Remote connection after configuring a reachable HTTPS root and trusted host. Rebuild the app to scan invitations with fragments. Alternatively, open the root, request pairing and confirm the matching code on the computer.

Tap the scan button on first launch or on the sign-in page. If the connection fails, check the displayed host and follow the recovery instructions. You can scan a new code, retry, or change the address. After an invitation, checking sign-in status opens the host root without reusing the code.

VisionKit previews only the origin before confirmation. Scanning requires camera permission and stops on dismissal or backgrounding. Credentials stay in memory. The same-origin root can show a 401 HTML sign-in page. Other 401 responses still show an authentication error. Physical camera acceptance is pending.

## Current limits

Simulator build/install/launch and signed installation/launch on iPhone Air (iOS 26.5.2) are verified; physical navigation and read-only screenshots are also verified through device developer services; full touch automation remains unverified. Real-device keyboard/safe-area, attachments, background/network recovery, file export/share and community plugin combinations remain pending. There is no APNs or guaranteed background socket. The Xcode project has an App icon but no distribution signing; it is a development build, not App Store-ready.

The [physical-device record](../../docs/acceptance/mobile-device-2026-09-11.md) and [initial acceptance record](../../docs/acceptance/mobile-rc1-2026-09-11.md) distinguish browser evidence, native build evidence and unverified flows.

The settings Form includes a layout picker (automatic/mobile/desktop). It sends the known mode through `dsh-mobile-display`; the browser plugin owns persistence and reports the mode back through the existing versioned ready bridge. SwiftUI owns native safe areas, while the plugin removes its duplicate bottom inset inside this shell. Debug render diagnostics include numeric composer/frame/context bounds for physical-device layout checks.

Voice input (the library quiz and other web surfaces) records through `getUserMedia` inside the WKWebView: the project declares `NSMicrophoneUsageDescription`, so the first recording shows the system microphone prompt. Without the usage-description key iOS would terminate the app at the first capture call.
