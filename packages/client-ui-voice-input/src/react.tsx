/**
 * React bindings and the unstyled-by-convention recording bar. Text is never
 * baked in: every label arrives by prop, localized by the consumer.
 *
 * @module @khorsheed/dsh-client-ui-voice-input/react
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { IDLE_SNAPSHOT, type VoiceInput, type VoiceSnapshot } from './controller.ts'
import css from './VoiceInputBar.module.css'

/** Subscribe to a controller (or a stable idle snapshot when unavailable). */
export function useVoiceSnapshot(voice: VoiceInput | undefined): VoiceSnapshot {
  const subscribe = useCallback((listener: () => void) => voice?.subscribe(listener) ?? (() => undefined), [voice])
  return useSyncExternalStore(subscribe, () => voice?.getSnapshot() ?? IDLE_SNAPSHOT)
}

/** The official outline microphone glyph, inlined (stroke follows currentColor). */
export function IconMicrophone({ size = 18 }: { size?: number }): ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.3} xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <rect x="5.15" y="1.65" width="5.7" height="8.7" rx="2.85" />
      <path d="M2.35 8.675C3.075 11.3 5.2 13.125 8 13.125C10.8 13.125 12.925 11.3 13.65 8.675M8 13.125V15" />
    </svg>
  )
}

export interface VoiceLabels {
  readonly cancel: string
  readonly done: string
  readonly retry: string
  readonly discard: string
  readonly transcribing: string
  readonly failed: string
}

/** The recording / transcribing / failed row; renders null while idle. */
export function VoiceInputBar({ voice, labels, errorText }: {
  voice: VoiceInput
  labels: VoiceLabels
  /** Localized description of the snapshot's error kind (failed phase). */
  errorText?: string | undefined
}): ReactNode {
  const snapshot = useVoiceSnapshot(voice)
  const [elapsed, setElapsed] = useState(0)
  const waveRef = useRef<HTMLDivElement>(null)
  const phase = snapshot.phase

  useEffect(() => {
    if (phase !== 'recording') { setElapsed(0); return }
    const clock = setInterval(() => { setElapsed(Math.max(0, Math.floor((Date.now() - snapshot.since) / 1000))) }, 500)
    const bars = setInterval(() => {
      const wave = waveRef.current
      if (!wave) return
      const level = Math.min(1, voice.amplitude() * 6)
      for (const bar of Array.from(wave.children) as HTMLElement[]) {
        bar.style.height = `${3 + level * (4 + Math.random() * 23)}px`
      }
    }, 120)
    return () => { clearInterval(clock); clearInterval(bars) }
  }, [phase, snapshot.since, voice])

  if (phase === 'idle') return null
  const mm = Math.floor(elapsed / 60)
  const ss = String(elapsed % 60).padStart(2, '0')
  const cap = `${Math.floor(snapshot.maxDurationSeconds / 60)}:${String(snapshot.maxDurationSeconds % 60).padStart(2, '0')}`
  return (
    <div className={css.bar} data-phase={phase}>
      {phase === 'recording' && (
        <>
          <span className={css.dot} aria-hidden="true" />
          <span className={css.timer}>{mm}:{ss} <span className={css.cap}>/ {cap}</span></span>
          <div className={css.wave} ref={waveRef} aria-hidden="true">
            {Array.from({ length: 24 }, (_, at) => <i key={at} />)}
          </div>
          <button type="button" className={css.textButton} onClick={() => { void voice.cancel() }}>{labels.cancel}</button>
          <button type="button" className={css.doneButton} onClick={() => { void voice.finish() }}>{labels.done}</button>
        </>
      )}
      {phase === 'transcribing' && (
        <>
          <span className={css.spinner} aria-hidden="true" />
          <span className={css.text}>{labels.transcribing}</span>
          <button type="button" className={css.textButton} onClick={() => { void voice.cancel() }}>{labels.cancel}</button>
        </>
      )}
      {phase === 'failed' && (
        <>
          <span className={css.text} data-tone="bad" role="alert">{errorText ?? labels.failed}</span>
          <button type="button" className={css.textButton} onClick={() => { voice.discard() }}>{labels.discard}</button>
          <button type="button" className={css.doneButton} onClick={() => { void voice.retry() }}>{labels.retry}</button>
        </>
      )}
    </div>
  )
}
