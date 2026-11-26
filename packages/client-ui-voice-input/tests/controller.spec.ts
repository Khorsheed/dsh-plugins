import { describe, expect, it } from 'vitest'
import { RecordingError, type VoiceCapture } from '../src/audio.ts'
import { VoiceInput } from '../src/controller.ts'
import type { SpeechCatalog, SpeechRemote, Transcript, VoiceResult } from '../src/speech.ts'

class FakeCapture implements VoiceCapture {
  started = false
  disposed = false
  failStart: RecordingError | undefined
  async start(): Promise<void> {
    if (this.failStart !== undefined) throw this.failStart
    this.started = true
  }
  async stop(): Promise<Uint8Array<ArrayBuffer>> { return new Uint8Array([1, 2, 3]) }
  amplitude(): number { return 0.5 }
  async dispose(): Promise<void> { this.disposed = true }
}

const READY: SpeechCatalog = {
  providers: [{ id: 'p', name: 'Local', location: 'host-local', languages: ['zh'], preparation: { phase: 'ready' } }],
  selection: { providerId: 'p', language: 'zh' },
  maxAudioBytes: 4 * 1024 * 1024,
  maxDurationSeconds: 120,
}

function speechOf(overrides: {
  catalog?: SpeechCatalog
  results?: VoiceResult<Transcript>[]
} = {}): SpeechRemote & { calls: number } {
  const results = [...(overrides.results ?? [{ ok: true as const, value: { text: ' 视网膜到 V1 ', audioSeconds: 2, inferenceSeconds: 1 } }])]
  return {
    calls: 0,
    async catalog() { return { ok: true, value: overrides.catalog ?? READY } },
    async transcribe() {
      this.calls += 1
      return results.length > 1 ? results.shift()! : results[0]!
    },
  }
}

function setup(speech: SpeechRemote | undefined) {
  const capture = new FakeCapture()
  const transcripts: string[] = []
  const voice = new VoiceInput({ speech, onTranscript: text => { transcripts.push(text) }, createCapture: () => capture })
  return { capture, transcripts, voice }
}

describe('VoiceInput', () => {
  it('reports unavailable without the speech remote and never starts', async () => {
    const { voice, capture } = setup(undefined)
    expect(voice.getSnapshot().available).toBe(false)
    await voice.start()
    expect(capture.started).toBe(false)
    expect(voice.getSnapshot().phase).toBe('idle')
  })

  it('records, transcribes and delivers trimmed text', async () => {
    const { voice, capture, transcripts } = setup(speechOf())
    await voice.start()
    expect(voice.getSnapshot().phase).toBe('recording')
    expect(voice.amplitude()).toBe(0.5)
    await voice.finish()
    expect(transcripts).toEqual(['视网膜到 V1'])
    expect(voice.getSnapshot().phase).toBe('idle')
    expect(voice.getSnapshot().error).toBeUndefined()
    expect(capture.disposed).toBe(true)
  })

  it('refuses to record while the selected provider is not ready', async () => {
    const catalog: SpeechCatalog = { ...READY, providers: [{ ...READY.providers[0]!, preparation: { phase: 'unprepared' } }] }
    const { voice, capture } = setup(speechOf({ catalog }))
    await voice.start()
    expect(capture.started).toBe(false)
    expect(voice.getSnapshot().error).toBe('not-ready')
    expect(voice.getSnapshot().phase).toBe('idle')
  })

  it('falls back to a ready provider when the selection is unprepared, and names it in the request', async () => {
    const catalog: SpeechCatalog = {
      ...READY,
      providers: [
        { ...READY.providers[0]!, id: 'official', preparation: { phase: 'unprepared' } },
        { ...READY.providers[0]!, id: 'transcribe-local', preparation: { phase: 'ready' } },
      ],
      selection: { providerId: 'official', language: 'auto' },
    }
    const requests: Array<{ providerId?: string }> = []
    const remote = speechOf({ catalog })
    const original = remote.transcribe.bind(remote)
    remote.transcribe = async (request, signal) => { requests.push(request); return original(request, signal) }
    const { voice, capture, transcripts } = setup(remote)
    await voice.start()
    expect(capture.started).toBe(true)
    await voice.finish()
    expect(transcripts).toHaveLength(1)
    expect(requests[0]?.providerId).toBe('transcribe-local')
  })

  it('maps capture permission failures', async () => {
    const { voice, capture } = setup(speechOf())
    capture.failStart = new RecordingError('permission')
    await voice.start()
    expect(voice.getSnapshot().error).toBe('permission')
    expect(capture.disposed).toBe(true)
  })

  it('keeps the recording after a transcription failure so retry succeeds', async () => {
    const remote = speechOf({ results: [{ ok: false, error: { message: 'busy' } }, { ok: true, value: { text: '重试成功', audioSeconds: 2, inferenceSeconds: 1 } }] })
    const { voice, transcripts } = setup(remote)
    await voice.start()
    await voice.finish()
    expect(voice.getSnapshot().phase).toBe('failed')
    expect(transcripts).toEqual([])
    await voice.retry()
    expect(transcripts).toEqual(['重试成功'])
    expect(voice.getSnapshot().phase).toBe('idle')
  })

  it('discard drops the retained recording', async () => {
    const remote = speechOf({ results: [{ ok: false, error: { message: 'busy' } }] })
    const { voice } = setup(remote)
    await voice.start()
    await voice.finish()
    voice.discard()
    expect(voice.getSnapshot().phase).toBe('idle')
    await voice.retry()
    expect(voice.getSnapshot().phase).toBe('idle')
  })

  it('treats an empty transcript as no speech', async () => {
    const remote = speechOf({ results: [{ ok: true, value: { text: '  ', audioSeconds: 2, inferenceSeconds: 1 } }] })
    const { voice, transcripts } = setup(remote)
    await voice.start()
    await voice.finish()
    expect(transcripts).toEqual([])
    expect(voice.getSnapshot().error).toBe('empty')
  })

  it('cancel during recording releases capture and blocks late results', async () => {
    const { voice, capture, transcripts } = setup(speechOf())
    await voice.start()
    await voice.cancel()
    expect(capture.disposed).toBe(true)
    expect(voice.getSnapshot().phase).toBe('idle')
    await voice.finish()
    expect(transcripts).toEqual([])
  })

  it('cancel during transcription discards the late transcript', async () => {
    let resolve!: (result: VoiceResult<Transcript>) => void
    const remote: SpeechRemote = {
      async catalog() { return { ok: true, value: READY } },
      transcribe: () => new Promise<VoiceResult<Transcript>>(done => { resolve = done }),
    }
    const { voice, transcripts } = setup(remote)
    await voice.start()
    const finishing = voice.finish()
    await new Promise(done => { setTimeout(done, 0) })
    await voice.cancel()
    resolve({ ok: true, value: { text: '迟到', audioSeconds: 1, inferenceSeconds: 1 } })
    await finishing
    expect(transcripts).toEqual([])
    expect(voice.getSnapshot().phase).toBe('idle')
  })
})
