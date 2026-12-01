# Agent Note: prefer the native turn rail over a duplicate Timeline

Status: implemented

English | [中文](2026-12-01-native-turn-rail-preference.zh.md)

## Problem

Host 0.2.3-alpha.3 renders its own turn navigator in the same left gutter as Message Timeline. The community panel's narrow fallback did not address the duplication: both rails could occupy the same position, and the wider text overlay competed with native navigation.

## Decision

Add `deferToNative`, defaulting to `true`. When the public `turnOutline` projection is present, Message Timeline does not render its parallel rail; the official navigator owns that surface. Setting `deferToNative: false` explicitly retains the expanded per-message text list. Without the projection, the existing loaded-window and paging fallback remains available. `enabled: false` still disables the entire contribution.

This is a community-side composition decision, not an upstream override. The official trajectory View can be unpinned through the conversation View menu; this change does not claim a separate switch for the native navigator.

## Alternatives considered

**Only narrow the community panel further.** Rejected because it leaves two controls with the same purpose in the same gutter.

**Disable the official navigator or delete Message Timeline.** Rejected: the host is not locally patched, and the expanded message previews remain useful as an explicit alternative. Context Lens is unaffected.

## Consequences

The default composition has one left-side navigator. Users who prefer sentence-level previews can opt into the former community display through configuration. The fallback code and its tests remain for compositions without the projection.

## Testing

The component suite covers suppression when `turnOutline` is present and preservation of the former outline behavior when native deference is off. Configuration and apply tests pin the default and its injection into the rail. The real Web composition test also adds a second turn through the actual Session service: the native navigator appears, the community duplicate is absent, and native navigation lands on the first message with its preview.
