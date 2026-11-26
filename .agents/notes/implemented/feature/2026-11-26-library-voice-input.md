# Agent Note: library voice input and the shared voice-input kernel

Status: implemented

English | [中文](2026-11-26-library-voice-input.zh.md)

## Problem

On a phone, typing a long open answer in the library chapter quiz is painful. The host ships an experimental voice-input bundle, but its microphone UI is bound to the conversation composer (`conversation.input.activity`) and inserts only into the conversation draft — no plugin panel can reuse it. Other plugins have their own text surfaces (canvas cards, novel feedback, eval send-back), so a one-off recorder inside library would be copied and diverge.

## Decision

- **Reuse the host recognition pipeline, not its UI.** The only host touchpoint is the experimental `remote.speech` Remote (`catalog()` for readiness and intake limits, `transcribe()` for one complete recording). Recognition runs on the Host machine through whichever provider the user enabled (official SenseVoice or the community transcribe provider); the browser only captures audio. No Session event is written and no Agent is activated: the transcript is draft text, submission stays with the user. The transcribe provider inspects its model cache at registration, so intact models mean ready after every Host restart — no repeated manual preparation (previously a restart reset it to unprepared and blocked recording).
- **One source-plane package owns everything voice.** `@khorsheed/dsh-client-ui-voice-input` (private, `source-plane-library`, no cordis row) carries: browser capture (`Recording` → 16 kHz mono PCM16 WAV base64, mirroring the host audio module without importing it), the headless `VoiceInput` state machine (`idle → recording → transcribing → idle/failed`, audio retained for retry, late results invalidated by an epoch counter), React bindings (`useVoiceSnapshot`, `VoiceInputBar`, `IconMicrophone`), and `probeSpeechRemote(ctx)` reading `ctx.get('remote.speech')`. The wire face is declared structurally — zero host imports — so an upstream API change touches only `speech.ts`.
- **The Remote is dependency-injected by the consumer.** Library watches it in its client entry (`watchSpeechRemote`: a one-time `ctx.get` probe plus `ctx.inject(['remote.speech'], …)` for late installation and withdrawal — Remote namespace services install asynchronously after a plugin applies, so a cached probe permanently hid the microphone) and passes the reactive face down as `LibraryPaneInjected.voice`; cards subscribe with `useSyncExternalStore`, the controller reports `available: false` without it, and no voice affordance renders. This keeps the kernel host-free and unit-testable with fakes.
- **Voice belongs to keyboard mode.** In `QuestionCard`, the transcript is inserted at the textarea cursor into the existing draft (persisted through `onDraft`/`saveQuizDraft`), with an undo chip restoring the pre-insert draft. Recording caps at the catalog's duration limit with auto-finish; switching mode, submitting, answering, or unmounting cancels and releases the microphone. A failed transcription keeps the recording for retry/discard. Readiness is checked before recording: the selected provider when ready, otherwise any ready provider (named explicitly in the request), and a localized not-ready hint only when none is usable — tapping never triggers a model download.

## Alternatives considered

- **The official composer microphone UI.** Rejected: it is hard-bound to the conversation draft and cannot target a plugin textarea.
- **Web Speech API.** Rejected: inconsistent Safari support, audio leaves to vendor servers, and a desktop/mobile behavior split.
- **A self-mounted voice plugin.** Rejected: this is a capability other surfaces consume, not a mountable row; the handwriting source-plane package is the precedent.
- **A DeepSeek cloud ASR provider now.** Deferred, not rejected: the `speechToText` registry already accepts `location: 'cloud'` providers, so a later `speech-deepseek` package plugs in without touching the kernel or library.
- **Copying the recorder into library.** Rejected: capture lifecycle (permission races, track release, interruption) is the easiest code to get wrong; a second consumer would fork it.

## Consequences

- Mobile speed is bounded by upload (32 KB/s of PCM, ≤ 4 MB) plus Host CPU inference (non-autoregressive int8 models, seconds for a typical answer) — no phone-side inference exists. The real first-run cost is the one-time ~1 GB provider model download on the Host, surfaced through the not-ready hint instead of an implicit download.
- Every future consumer adds a `workspace:*` dependency, probes `remote.speech`, and places its own button; the bar's labels arrive by prop so no locale ownership leaks into the kernel.
- Library's compatibility notes now declare the voice degradation (host ≥ 0.2.2-rc.2 with an enabled speech provider, otherwise keyboard/handwriting only). The experimental wire face may change on host upgrades; acceptance must re-probe it, with `speech.ts` as the single adaptation point.
- In the iOS shell, `getUserMedia` inside the WKWebView requires the app's `NSMicrophoneUsageDescription` (added in `apps/ios/DSHMobile.xcodeproj`): without it iOS terminates the app at the first capture call. Devices must run an app build that carries the key; there is no JS-side guard against the crash.

## Testing

- `packages/client-ui-voice-input/tests`: WAV/base64 encoding, nine controller specs (unavailable, happy path, not-ready, permission, failure→retry, discard, empty transcript, cancel during recording/transcription), and speech watch specs (late installation, withdrawal, already-installed).
- Library integration is covered by the workspace build and by device acceptance on the 3080 deployment (record → insert → undo, failure retry, degradation without the speech Remote).
