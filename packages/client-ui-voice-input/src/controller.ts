/**
 * The headless voice-input state machine: idle → recording → transcribing →
 * idle (transcript delivered) or failed (audio retained for retry). Consumers
 * subscribe to immutable snapshots and receive recognized text through
 * `onTranscript`; they own where the text goes and every submission decision.
 *
 * @module @khorsheed/dsh-client-ui-voice-input/controller
 */
import { Recording, RecordingError, audioBase64, type VoiceCapture } from './audio.ts'
import type { SpeechRemote } from './speech.ts'

export type VoicePhase = 'idle' | 'recording' | 'transcribing' | 'failed'

/** Machine-readable failure kinds; the consumer localizes them. */
export type VoiceErrorKind = 'unavailable' | 'permission' | 'deviceMissing' | 'not-ready' | 'empty' | 'interrupted' | 'transcription' | 'unknown'

export interface VoiceSnapshot {
  /** The host speech Remote exists; without it consumers hide every voice affordance. */
  readonly available: boolean
  readonly phase: VoicePhase
  /** Recording start, in the `now()` clock; zero outside recording. */
  readonly since: number
  readonly maxDurationSeconds: number
  /** Last failure, cleared by the next start. */
  readonly error: VoiceErrorKind | undefined
}

export const IDLE_SNAPSHOT: VoiceSnapshot = { available: false, phase: 'idle', since: 0, maxDurationSeconds: 120, error: undefined }

export interface VoiceInputOptions {
  /** The probed host Remote; undefined makes every action a no-op. */
  readonly speech: SpeechRemote | undefined
  /** Receives recognized text; never called after cancel/dispose. */
  readonly onTranscript: (text: string) => void
  /** Capture factory (test seam / future native bridge). Defaults to browser Recording. */
  readonly createCapture?: () => VoiceCapture
  readonly now?: () => number
  readonly language?: string
}

/** One voice-input controller per input surface; dispose it with the surface. */
export class VoiceInput {
  private snapshot: VoiceSnapshot
  private readonly listeners = new Set<() => void>()
  private capture: VoiceCapture | undefined
  private audio: string | undefined
  private providerId: string | undefined
  private abort: AbortController | undefined
  private autoStop: ReturnType<typeof setTimeout> | undefined
  private epoch = 0
  private disposed = false

  constructor(private readonly options: VoiceInputOptions) {
    this.snapshot = { ...IDLE_SNAPSHOT, available: options.speech !== undefined }
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  getSnapshot = (): VoiceSnapshot => this.snapshot

  private publish(patch: Partial<VoiceSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch }
    for (const listener of this.listeners) listener()
  }

  /** Live microphone RMS level, or zero outside capture. */
  amplitude(): number { return this.capture?.amplitude() ?? 0 }

  /** Begin recording after a readiness check; failures land in the snapshot's error. */
  async start(): Promise<void> {
    const speech = this.options.speech
    if (speech === undefined || this.disposed || this.snapshot.phase !== 'idle') return
    const epoch = ++this.epoch
    this.publish({ error: undefined })
    try {
      const catalog = await speech.catalog()
      if (epoch !== this.epoch) return
      if (!catalog.ok) { this.publish({ error: 'unknown' }); return }
      const { providers, selection } = catalog.value
      // The selected provider may be unprepared while another is usable
      // (e.g. the official engine was never downloaded but the transcribe
      // engine is ready): record through any ready provider and name it
      // explicitly in the request, rather than mirroring the selection.
      const usable = (phase: string): boolean => ['ready', 'standby'].includes(phase)
      const selected = providers.find(provider => provider.id === selection.providerId)
      const chosen = selected !== undefined && usable(selected.preparation.phase)
        ? selected
        : providers.find(provider => usable(provider.preparation.phase))
      if (providers.length > 0 && chosen === undefined) {
        this.publish({ error: 'not-ready' })
        return
      }
      this.providerId = chosen?.id
      this.publish({ maxDurationSeconds: catalog.value.maxDurationSeconds })
    } catch {
      if (epoch === this.epoch) this.publish({ error: 'unknown' })
      return
    }
    const capture = this.options.createCapture?.() ?? new Recording()
    this.capture = capture
    try {
      await capture.start(error => { this.interrupted(error) })
    } catch (error) {
      this.capture = undefined
      await capture.dispose().catch(() => undefined)
      if (epoch === this.epoch) this.publish({ error: kindOf(error) })
      return
    }
    if (epoch !== this.epoch || this.disposed) { await capture.dispose().catch(() => undefined); return }
    this.abort = new AbortController()
    this.publish({ phase: 'recording', since: (this.options.now ?? Date.now)() })
    this.autoStop = setTimeout(() => { void this.finish() }, this.snapshot.maxDurationSeconds * 1000)
  }

  /** Stop recording and transcribe; recognized text is delivered through onTranscript. */
  async finish(): Promise<void> {
    if (this.snapshot.phase !== 'recording' || this.capture === undefined) return
    const epoch = this.epoch
    const capture = this.capture
    this.capture = undefined
    clearTimeout(this.autoStop)
    this.publish({ phase: 'transcribing', since: 0 })
    try {
      const wav = await capture.stop(this.snapshot.maxDurationSeconds)
      if (epoch !== this.epoch) return
      this.audio = audioBase64(wav)
      await this.transcribe(epoch)
    } catch (error) {
      if (epoch === this.epoch) this.publish({ phase: 'idle', error: kindOf(error) })
    } finally {
      await capture.dispose().catch(() => undefined)
    }
  }

  private async transcribe(epoch: number): Promise<void> {
    const speech = this.options.speech
    const audio = this.audio
    if (speech === undefined || audio === undefined) return
    this.publish({ phase: 'transcribing' })
    try {
      const result = await speech.transcribe({ audioBase64: audio, ...(this.providerId === undefined ? {} : { providerId: this.providerId }), ...(this.options.language === undefined ? {} : { language: this.options.language }) },
        this.abort?.signal ?? new AbortController().signal)
      if (epoch !== this.epoch || this.disposed) return
      if (!result.ok) { this.publish({ phase: 'failed', error: 'transcription' }); return }
      const text = result.value.text.trim()
      this.audio = undefined
      if (text === '') { this.publish({ phase: 'idle', error: 'empty' }); return }
      this.publish({ phase: 'idle', error: undefined })
      this.options.onTranscript(text)
    } catch {
      if (epoch === this.epoch && !this.disposed) this.publish({ phase: 'failed', error: 'transcription' })
    }
  }

  /** Re-run recognition on the retained recording after a failure. */
  async retry(): Promise<void> {
    if (this.snapshot.phase !== 'failed' || this.audio === undefined) return
    await this.transcribe(this.epoch)
  }

  /** Drop the retained recording after a failure. */
  discard(): void {
    if (this.snapshot.phase !== 'failed') return
    this.audio = undefined
    this.publish({ phase: 'idle', error: undefined })
  }

  /** Abort capture or recognition and return to idle; late results are discarded. */
  async cancel(): Promise<void> {
    this.epoch += 1
    clearTimeout(this.autoStop)
    this.abort?.abort()
    this.audio = undefined
    const capture = this.capture
    this.capture = undefined
    if (capture !== undefined) await capture.dispose().catch(() => undefined)
    if (!this.disposed) this.publish({ phase: 'idle', since: 0, error: undefined })
  }

  private interrupted(error: RecordingError): void {
    if (this.snapshot.phase === 'idle') return
    this.epoch += 1
    clearTimeout(this.autoStop)
    this.capture = undefined
    this.publish({ phase: 'idle', since: 0, error: kindOf(error) })
  }

  /** Release every resource; the controller must not be used afterwards. */
  async dispose(): Promise<void> {
    this.disposed = true
    await this.cancel()
    this.listeners.clear()
  }
}

function kindOf(error: unknown): VoiceErrorKind {
  if (error instanceof RecordingError) {
    if (error.kind === 'cancelled') return 'unknown'
    return error.kind
  }
  return 'unknown'
}
