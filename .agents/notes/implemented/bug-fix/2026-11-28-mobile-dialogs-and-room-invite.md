# Agent Note: Share mobile dialog geometry and open the Room invitation directly

Status: implemented

## Problem

Mobile dialogs set width, position and radius in multiple places. The coordinator menu was detached from its trigger. The mobile invitation could show in a plain session whose mode hid the Room header button, leaving a dead shortcut.

## Decision

Mobile dialogs share a viewport-relative shell. Wide, tall viewports center it. Compact viewports dock it along the bottom. The coordinator menu uses its composer anchor. The public-origin notice uses the mobile type scale and does not reserve a row in the conversation. The Worktrees capsule keeps the web component's border and colors.

The optional Room UI opens its existing invitation form with the current session and uses the Room preset criterion for availability. Older Room versions fall back to the existing rendered action. Room marks its portaled forms so Mobile can style them while preserving the owner’s controls and mask.

## Alternatives considered

**Render the invitation in Mobile.** A second form would duplicate provider and model fields, validation and error handling.

**Change the eligibility of every mode.** The current failure comes from mismatched entry points. Mobile and Web retain the same eligibility policy.

## Consequences

Supported ordinary sessions open the same invitation as the Room header. Mobile retains one geometry rule for its modal layers, with separate anchored menus and notices. Tests cover the tabless invitation, the portaled form, and the wide and narrow layout rules. A real host browser test checks the coordinator menu against the button’s inset and gap, through viewport changes and a return to desktop mode.
