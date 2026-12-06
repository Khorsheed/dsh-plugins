# @khorsheed/dsh-client-ui-agent-nav

English | [中文](README.md)

Lets every mode plugin take you to what the model just wrote, the same way. You don't install it yourself: canvas, the novel genre and other plugins already have it built in.

## What it is

A build-time shared source library (not published, `private: true`). It registers nothing; plugins depend on it with `workspace:*`, import its source directly, and inline it into their own `lib/client.js`.

It provides:

- **The destination line**: a write tool ends its answer with one `⟦dsh-nav⟧{…}` line naming the panel and place its result lives in (say "canvas · chapters · chapter 3 · on its plan"). `readDestinations` reads it; `stripDestinations` hides it on cards.
- **The one follow rule** `decideFollow`: only an explicit open / delivery (`follow: 'always'`) or something awaiting your action (`card.awaiting`) can open automatically; informational writes leave a card. The session and call must be live on screen, no task hold may be active, the window must be wide enough, and the turn must not already have moved the sidebar.
- **The follower** `startNavFollower`: watches the on-screen session's live events and opens or marks by that rule, logging one `[nav] dest=… decision=… reason=…` line per decision.
- **`interactionHandlers` and `holdInteraction()`**: recognize individual panel actions and keep your place during play, quizzes, editing, playback or review.

```ts
import { followerHostOf, startNavFollower, interactionHandlers } from '@khorsheed/dsh-client-ui-agent-nav/src/client/index.ts'
```

## Compatibility

Needs DSH 0.2.3-alpha.3 or later; verified on 0.2.3-alpha.3. On a host without the right sidebar's `mounted` or the session event window, the follower does not start and plugins keep only their conversation cards.

## For developers

The contract lives in [docs/agent-nav.md](https://github.com/Khorsheed/dsh-plugins/blob/main/docs/agent-nav.md).
