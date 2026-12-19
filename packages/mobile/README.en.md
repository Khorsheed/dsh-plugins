# @khorsheed/dsh-mobile

English | [中文](README.md)

Continue DSH conversations on iPhone, iPad and other touch screens. Find chats by workspace or date, swipe back and switch panels. On tablets, keep the conversation list next to your chat. The layout follows the on-screen keyboard.

<img src="https://raw.githubusercontent.com/Khorsheed/dsh-basic/main/docs/screenshots/mobile-library.png" width="260" alt="Conversations by workspace with search">
<img src="https://raw.githubusercontent.com/Khorsheed/dsh-basic/main/docs/screenshots/mobile-conversation.png" width="260" alt="Phone chat and input tools">

## Install

Enter `@khorsheed/dsh-mobile` in Plugins → Add plugin. Basic already includes Mobile.

## Open on your phone

1. Open a reachable DSH address in your browser, request pairing and approve the matching code on your computer. You can also scan a one-time QR code generated in Settings → Remote connection in your computer browser.
2. If the QR button is missing, ask your administrator to set a reachable address. The computer's `127.0.0.1` works only on that computer. Mobile does not enable public access.
3. Optionally add the page to your home screen. Layout preferences stay on this device.

On a signed-in device, open Mobile settings → View pairing requests. This requires host support and approval access. Check the code on both devices before approving.

Before upgrading, disable the temporary public entry in the previous Remote connection settings and confirm another address works. See [connection and upgrade notes](docs/reference.en.md).

## Compatibility

Requires DSH 0.3.0-alpha.1 or later within the supported range. The host handles login and devices. Mobile folder browsing requires in-app browsing on the host. The iOS shell is optional. Physical device acceptance is still in progress.
