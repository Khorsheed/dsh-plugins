/**
 * The room composer's voice mode: a one-line hold-to-talk row (keyboard exit,
 * the existing model seat, the hold button) plus the immersive layer — a big
 * waveform card with slide-to-cancel / slide-to-transcribe zones, then an
 * editable transcript bubble with Cancel / Send. Sending is the composer's
 * own bare-message dispatch to the current coordinator; the keyboard
 * composer is untouched. Recognition rides the shared VoiceInput kernel, so
 * provider readiness, the duration cap, retry-with-audio and late-result
 * invalidation are exactly the library quiz's behavior.
 *
 * @module @khorsheed/dsh-room/client/RoomVoice
 */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useVoiceSnapshot, VoiceInput, type VoiceCapture, type VoiceErrorKind, type SpeechRemote } from '@khorsheed/dsh-client-ui-voice-input/src/index.ts'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import css from './RoomVoice.module.css'

interface RoomVoiceProps {
  readonly speech: SpeechRemote
  readonly coordinatorName: string
  readonly modelName: string | undefined
  /** The keyboard row's existing model seat, kept in the voice row. */
  readonly modelPicker: ReactNode
  /** Back to the keyboard composer. */
  readonly onExit: () => void
  /** Bare-message dispatch to the current coordinator; null on success, the failure text otherwise. */
  readonly onSend: (text: string) => Promise<string | null>
  readonly createCapture?: (() => VoiceCapture) | undefined
  readonly t: PropsLocale<'room'>['t']
}

function errorKey(kind: VoiceErrorKind) {
  return ({
    'not-ready': 'voice.error.notReady', permission: 'voice.error.permission', empty: 'voice.error.empty',
    unavailable: 'voice.error.unavailable', deviceMissing: 'voice.error.unavailable', interrupted: 'voice.error.interrupted',
    transcription: 'voice.error.failed', unknown: 'voice.error.failed',
  } as const)[kind]
}

export function RoomVoice({ speech, coordinatorName, modelName, modelPicker, onExit, onSend, createCapture, t }: RoomVoiceProps): ReactNode {
  const [voice] = useState(() => new VoiceInput({ speech, onTranscript: text => { setPreview(text) }, ...(createCapture === undefined ? {} : { createCapture }) }))
  const snapshot = useVoiceSnapshot(voice)
  const [preview, setPreview] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  const [elapsed, setElapsed] = useState(0)
  const [gesture, setGesture] = useState<'default' | 'cancel' | 'text'>('default')
  const gestureRef = useRef<'default' | 'cancel' | 'text'>('default')
  const hold = useRef({ startX: 0, downAt: 0, tapMode: false })
  const waveRef = useRef<HTMLDivElement>(null)
  const phase = snapshot.phase

  useEffect(() => () => { void voice.dispose() }, [voice])
  useEffect(() => {
    if (phase === 'idle') { setElapsed(0); return }
    if (phase !== 'recording') return
    const clock = setInterval(() => { setElapsed(Math.max(0, Math.floor((Date.now() - snapshot.since) / 1000))) }, 500)
    const bars = setInterval(() => {
      const wave = waveRef.current
      if (!wave) return
      const level = Math.min(1, voice.amplitude() * 6)
      for (const bar of Array.from(wave.children) as HTMLElement[]) bar.style.height = `${4 + level * (6 + Math.random() * 70)}px`
    }, 110)
    return () => { clearInterval(clock); clearInterval(bars) }
  }, [phase, snapshot.since, voice])

  const onHoldDown = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    event.preventDefault()
    if (phase !== 'idle') return
    hold.current = { startX: event.clientX, downAt: performance.now(), tapMode: false }
    event.currentTarget.setPointerCapture?.(event.pointerId)
    setGesture('default')
    gestureRef.current = 'default'
    void voice.start()
  }
  const onHoldMove = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    if (phase !== 'recording' || hold.current.tapMode) return
    const dx = event.clientX - hold.current.startX
    const next = dx < -60 ? 'cancel' : dx > 60 ? 'text' : 'default'
    if (next !== gestureRef.current) { gestureRef.current = next; setGesture(next) }
  }
  const onHoldUp = (): void => {
    if (phase !== 'recording') return
    const quick = (performance.now() - hold.current.downAt) < 280
    if (quick && !hold.current.tapMode) { hold.current.tapMode = true; return }
    if (gestureRef.current === 'cancel') void voice.cancel()
    else void voice.finish()
  }

  const mm = Math.floor(elapsed / 60)
  const ss = String(elapsed % 60).padStart(2, '0')
  const cap = `${Math.floor(snapshot.maxDurationSeconds / 60)}:${String(snapshot.maxDurationSeconds % 60).padStart(2, '0')}`

  return (
    <>
      <button type="button" className={css.exitbtn} aria-label={t('voice.keyboard')} title={t('voice.keyboard')} onClick={() => { void voice.cancel(); onExit() }}>
        <svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.3} strokeLinecap="round" aria-hidden="true">
          <rect x="1.75" y="3.75" width="12.5" height="8.5" rx="1.5" />
          <path d="M4 6.5h.01M6.5 6.5h.01M9 6.5h.01M11.5 6.5h.01M4 9h.01M6.5 9h.01M9 9h.01M11.5 9h.01M5.5 10.8h5" />
        </svg>
      </button>
      {modelPicker}
      <button
        type="button"
        className={css.holdbtn}
        aria-label={t('voice.hold')}
        onPointerDown={onHoldDown}
        onPointerMove={onHoldMove}
        onPointerUp={onHoldUp}
        onPointerCancel={() => { void voice.cancel() }}
      >{phase === 'recording' ? t('voice.recording') : t('voice.hold')}</button>
      {phase === 'idle' && snapshot.error !== undefined && <div className={css.voiceError} role="alert">{t(errorKey(snapshot.error))}</div>}

      {phase !== 'idle' && createPortal(
        <div className={css.overlay}>
          <div className={css.voicecard} data-tone={phase === 'transcribing' ? 'busy' : phase === 'failed' ? 'fail' : undefined}>
            <div className={css.bigtime}>{mm}:{ss} <span style={{ fontSize: 14, opacity: 0.6 }}>/ {cap}</span></div>
            <div className={css.bigwave} ref={waveRef} aria-hidden="true">
              {Array.from({ length: 32 }, (_, at) => <i key={at} />)}
            </div>
            <div className={css.busyline}>
              {phase === 'recording' && (hold.current.tapMode ? t('voice.tapHint') : gesture === 'cancel' ? t('voice.releaseCancel') : t('voice.listening'))}
              {phase === 'transcribing' && t('voice.transcribing')}
              {phase === 'failed' && t('voice.failed')}
            </div>
          </div>
          <div className={css.zones}>
            {phase === 'recording' && (
              <>
                <button type="button" className={css.zone} data-active={gesture === 'cancel' ? 'cancel' : undefined} onClick={() => { void voice.cancel() }}>✕<span>{t('voice.cancel')}</span><small>{t('voice.slideHere')}</small></button>
                <button type="button" className={css.zone} data-active={gesture === 'text' ? 'text' : undefined} onClick={() => { void voice.finish() }}>文<span>{t('voice.toText')}</span><small>{t('voice.slideHere')}</small></button>
              </>
            )}
            {phase === 'failed' && (
              <>
                <button type="button" className={css.zone} onClick={() => { voice.discard() }}>{t('voice.discard')}</button>
                <button type="button" className={css.zone} data-active="text" onClick={() => { void voice.retry() }}>{t('voice.retry')}</button>
              </>
            )}
          </div>
        </div>,
        document.body,
      )}

      {preview !== null && createPortal(
        <div className={css.preview}>
          <textarea className={css.previewbubble} value={preview} onChange={event => { setPreview(event.target.value) }} aria-label={t('voice.preview')} />
          <div className={css.previewhint}>{t('voice.previewHint', { name: coordinatorName, model: modelName === undefined ? '' : ` · ${modelName}` })}</div>
          {sendError !== null && <div className={css.previewerror} role="alert">{sendError}</div>}
          <div className={css.previewactions}>
            <button type="button" className={css.pcancel} disabled={sending} onClick={() => { setPreview(null); setSendError(null) }}>{t('voice.cancel')}</button>
            <button
              type="button"
              className={css.psend}
              disabled={sending || preview.trim() === ''}
              onClick={() => {
                const text = preview.trim()
                if (text === '' || sending) return
                setSending(true)
                setSendError(null)
                void onSend(text).then(failure => {
                  if (failure === null) { setPreview(null); return }
                  setSendError(failure)
                }).finally(() => { setSending(false) })
              }}
            >{sending ? t('voice.sending') : t('voice.send')}</button>
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
