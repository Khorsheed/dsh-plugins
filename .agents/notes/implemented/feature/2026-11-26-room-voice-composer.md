# Agent Note: room composer voice mode

Status: implemented

English | [中文](2026-11-26-room-voice-composer.zh.md)

## Problem

Room's composer is a custom takeover of `conversation.composer` (textarea + send + coordinator chip + model seat). On phones, long dispatches to the coordinator are painful to type, and a taller input box is the wrong answer: voice should be an immersive gesture, not more chrome. The official host voice UI only targets the conversation draft, so room needs its own voice surface, with the coordinator and model selection preserved — not a WeChat voice-message clone, since the addressee is an agent that reads text.

## Decision

- **Keyboard composer untouched.** The existing textarea, @ menu, chips, attachments, coordinator chip, model seat and send/stop behavior stay exactly as they were. Voice is an opt-in mode entered from a microphone button in the bottom row, visible only while the watched `remote.speech` exists.
- **Voice mode is one row.** Keyboard-icon exit, the same `RoomModelPicker`, and a wide 按住 说话 button. The coordinator chip stays at the card top, so addressing and the model seat are never lost.
- **Immersive hold-to-talk layer.** Pointer-down starts the shared `VoiceInput` kernel; a full-screen overlay shows a large waveform card and two plain buttons, 取消 / 转文字 — after the gesture review there is deliberately NO slide-to-choose and NO release-to-act: the user taps one of the two buttons when done. The palette uses design tokens (bg-base card, info-fill waveform/primary buttons), not the mockup's WeChat green, so text stays readable in both themes. Preview is a chat-style bubble (bg-base with border and a bottom-right tail, small Cancel / Send buttons) rather than a modal card, with a 发给 {coordinator} · {model} hint — the model follows who answers: the main agent's seat for the internal coordinator, the member's provider for an external CLI coordinator (never the main agent's seat) — no 存草稿 action (users can copy), no original-audio message (agents read text). The voice row is one flex row (exit icon, model seat, hold button), not stacked lines.
- **Preview send is the composer's bare dispatch.** `submit(sessionId, text)` — the same postMessage path to the current coordinator, never the input machine's submit, no attachments, tags or @ picks. A failure keeps the preview open with the error inline.
- **One kernel, two skins.** `RoomVoice` is only gestures and presentation over `@khorsheed/dsh-client-ui-voice-input`: provider readiness with any-ready fallback, the 120 s cap, retry-with-retained-audio, cancellation on unmount/mode exit, and the watched Remote subscription are shared with the library quiz. Degradation is identical: no Remote → no microphone; not-ready/permission/empty/interrupted errors are localized in place.

## Alternatives considered

- **A taller or second composer.** Rejected: the user's explicit requirement is less chrome, and the keyboard experience must not change.
- **WeChat-style send-original-audio.** Rejected: the addressee is an agent; only transcribed text is meaningful. Original audio may return later as an attachment capability.
- **Release-to-send without preview.** Rejected: mis-recognition would go straight to the agent; the preview bubble is the one review step, editable in place.
- **A room-specific recorder.** Rejected: capture lifecycle and Remote readiness are exactly what the shared kernel already owns.

## Consequences

- Voice messages are bare coordinator dispatches: they do not carry draft attachments, task tags or @ picks, and they bypass `/compact` handling. This is deliberate scope, not an oversight.
- The overlay is viewport-fixed (z-index 1000/1001) and holds pointer capture from the hold button, so gestures continue outside the button. Mode exit and unmount release the microphone. Overlay and preview render through `createPortal` to `document.body`: a transformed/filtered ancestor would otherwise trap `position: fixed` inside the composer card and produce the broken half-screen layout. Capture explicitly resumes the `AudioContext` (iOS leaves it suspended when creation follows the async readiness check), and the elapsed timer keeps its last value through transcribing instead of resetting to 0:00.
- The coordinator chip is not duplicated into the voice row in the real implementation (it lives at the card top); the mockup's in-row chip was simplified.
- Speech availability is per-host, not per-room: any composition with `remote.speech` and a ready provider gets the microphone, otherwise the composer is byte-identical to before.

## Testing

- `packages/room/tests/room-voice.client.spec.tsx`: hold → preview → edit → send with the exact text, slide-left cancel, not-ready degradation, failure → retry → preview.
- Existing composer suites (65 files) cover the unchanged keyboard path; room build + tests and `check:plugins` gate the new sanctioned edge `room → client-ui-voice-input`.
