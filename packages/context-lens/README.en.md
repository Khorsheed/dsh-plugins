# @khorsheed/dsh-context-lens

English | [中文](README.md)

Click any turn in the conversation and see exactly what the model received, where the tokens went, and where the time went.

When you're tuning a prompt or building a plugin, the questions are always the same: what actually went into this request? Why did the cache miss? Why was this turn so slow? Until now that meant digging through logs and piecing it together yourself. With the context lens, click the icon next to a turn and the right sidebar lays out every model request in it: where each part of the system prompt came from, how many tools came along, what's history and what's new this time, plus a breakdown of the timing. You can tell at a glance whether too much is being injected, at which character the cache broke, and which step ate the time.

<img src="https://raw.githubusercontent.com/Khorsheed/dsh-basic/main/docs/screenshots/context-lens-1.png" width="560" alt="Click the request-details icon under a reply and Context Lens opens that turn on the right: one tab for the main conversation and one per member, the requests listed on the left, the cache hit and breakpoint comparison of the selected request on the right">

## What it does

- **Open it from the conversation**: every answer gets an extra icon underneath that jumps to that turn, and "Jump to the latest turn" always brings you back to the end.
- **See live context in the session panel**: check the next request's occupancy and its system prompt, tool definition and message composition beside the conversation. Compact the context there, or choose "View details" to open the existing lens at its latest request.
- **Trace a member's work.** When a member runs several times in a turn, step between runs or search the dropdown by sender, message or run number. Enter `#14` to open request 14. Follow a linked sender to the source run when recorded.
- **See what's in the request**: each request is split into system prompt, tool definitions, history and what's new this time; every part of the system prompt is labeled with where it came from, and you can expand the full text.
- **Find out why the cache broke**: it shows how much really hit the cache, and pinpoints, down to the character, what changed since the previous request.
- **Catch duplicated content**: press "Duplicates only" to pick out the same text sent more than once, counting only the extra copies.
- **See where the time went**: switch to "Timing" and the total splits into model, tool execution and the gaps in between, with a sortable list of how long each tool took.

<img src="https://raw.githubusercontent.com/Khorsheed/dsh-basic/main/docs/screenshots/context-lens-2.png" width="560" alt=""This exchange": the new input on the left (an assistant message and a few tool results), the model's output and each tool call's arguments on the right">

<img src="https://raw.githubusercontent.com/Khorsheed/dsh-basic/main/docs/screenshots/context-lens-3.png" width="560" alt=""Context composition": a colored proportion bar, then groups for system, tools, history and new with their character counts, the new entries listed one by one">

<img src="https://raw.githubusercontent.com/Khorsheed/dsh-basic/main/docs/screenshots/context-lens-4.png" width="560" alt=""Time breakdown": the turn's total split into model calls, tool calls and other, a color-coded timeline of thinking, tool execution and idle, and a tool-time table sorted by total">

- **Subagents add up correctly**: each delegated subagent gets its own entry, and its time isn't counted twice in the main conversation.
- **Turns from before you installed it**: when you open it, it fills in earlier turns from the session's record.
- **Whole-log totals too**: when the host provides official statistics, the trend shows native turns, steps, input/output tokens and model/tool wall time, independent of the loaded window.
- **Messages search evidence too**: the host's rc.5 search events show the endpoint, model, limits and secret-free request body, including mirrored sub-dsh events; they do not appear as extra ordinary model requests.
- **Read-only request capture**: it never changes what's sent to the model, and captured data stays in memory. The session changes only when you explicitly choose "Compact context", which runs the host's official `/compact` command.

## Install

In DSH, open Plugins → Add plugin, enter this package name, and press Install:

```
@khorsheed/dsh-dev-suite
```

The context lens comes with the Dev Suite, and with 「多Agent协作」 (multi-agent, `@khorsheed/dsh-bundle-local-agent`) too. Then open any session, have one exchange, and click the icon under that answer.

## Known limitations

- The session-panel card appears after the first provider usage report and model capacity are both recorded. Its three composition figures are estimates and do not add up to the provider-reported occupancy.
- A turn that's still running doesn't update live; open it again once it's done.
- For older turns filled in from the session record, the system prompt shows as one block, without where each part came from.
- Model blocks, request bounds and tool execution for external CLI members are filled in from their original CLI records. Each CLI preserves a different level of detail; unknown intervals remain in “other” rather than inventing Deepseek's token-level precision.
- In a room, a round splits its requests by member only when it recorded which member requests belong to it. Rounds left by older plugins or by members that record nothing show "No room-level request view"; use "View in member session" to read them in the member's own lens. When no round in the room has records, this is said once at the top. Decisions and compactions with no recorded round go under "Unattributed" instead of being guessed by time. Numbers a member does not report (sizes before and after a compaction, per-call usage) are marked "not recorded".
- What you see is the content as assembled before sending, not the raw bytes that finally go to the model provider.
- A Messages search event contains only the request, not its response or usage; the panel states that boundary instead of estimating token cost.

## Compatibility

Needs DSH 0.2.0-rc.1 or later; verified on 0.4.0-rc.1. Official whole-log totals appear when their projections are available. The session-panel context card requires 0.3.0-rc.2; older hosts omit the card while the other entries remain available. Messages search facts require 0.2.2-rc.5; older hosts without the event do not show this section.

## For developers

- Entry points: `src/index.ts` (capture and service), `src/client/index.ts` (the sidebar panel); `examples/workbench/` previews the panel on made-up data (`pnpm exec tsx packages/context-lens/examples/workbench/serve.mts`).
- You can install it alone (`dsh plugin --profile web add @khorsheed/dsh-context-lens`); it was renamed from the old request-inspector, so when migrating, replace the old package rather than installing both.
- Part of [dsh-plugins](https://github.com/Khorsheed/dsh-plugins); open issues and contributions there. Changes: [CHANGELOG.md](CHANGELOG.md).
