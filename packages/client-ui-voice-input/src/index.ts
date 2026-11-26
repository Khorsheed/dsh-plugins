/**
 * Shared voice input for community clients: microphone capture, a headless
 * state machine over the host's speech Remote, and unstyled React pieces.
 * Source-plane library — consumers inline it into their own bundles.
 *
 * @module @khorsheed/dsh-client-ui-voice-input
 */
export { Recording, RecordingError, encodeWave, audioBase64, type VoiceCapture } from './audio.ts'
export { probeSpeechRemote, watchSpeechRemote, type SpeechWatch, type SpeechWatchContext, type SpeechWatchScope, type SpeechRemote, type SpeechCatalog, type SpeechProviderView, type Transcript, type VoiceResult } from './speech.ts'
export { VoiceInput, IDLE_SNAPSHOT, type VoiceInputOptions, type VoiceSnapshot, type VoicePhase, type VoiceErrorKind } from './controller.ts'
export { useVoiceSnapshot, VoiceInputBar, IconMicrophone, type VoiceLabels } from './react.tsx'
