// @vitest-environment jsdom
/** RoomVoice: hold-to-talk gestures, transcript preview edit + send, slide-to-cancel, and provider readiness degradation. */
import { describe, expect, it, vi, afterEach } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { RoomVoice } from '../src/client/RoomVoice.tsx'
import { zh } from '../src/client/locales.ts'
import type { VoiceCapture } from '@khorsheed/dsh-client-ui-voice-input/src/audio.ts'
import type { SpeechCatalog, SpeechRemote } from '@khorsheed/dsh-client-ui-voice-input/src/speech.ts'

afterEach(() => { cleanup() })

const t = makeTranslate(zh)

function fakeCapture(): VoiceCapture {
  return {
    async start() {},
    async stop() { return new Uint8Array([1, 2, 3]) },
    amplitude() { return 0.5 },
    async dispose() {},
  }
}

const READY: SpeechCatalog = {
  providers: [{ id: 'local', name: 'Local', location: 'host-local', languages: ['zh'], preparation: { phase: 'ready' } }],
  selection: { providerId: 'local', language: 'zh' },
  maxAudioBytes: 4 * 1024 * 1024,
  maxDurationSeconds: 120,
}

function speechOf(text = '语音转出的答案', catalog = READY): SpeechRemote {
  return {
    async catalog() { return { ok: true, value: catalog } },
    async transcribe() { return { ok: true, value: { text, audioSeconds: 2, inferenceSeconds: 0.5 } } },
  }
}

function mount(remote: SpeechRemote, onSend = vi.fn(async () => null)) {
  const utils = render(
    <RoomVoice
      speech={remote}
      coordinatorName="main"
      modelName="deepseek-v3.2"
      modelPicker={null}
      onExit={() => undefined}
      onSend={onSend}
      createCapture={fakeCapture}
      t={t}
    />,
  )
  return { onSend, ...utils }
}

describe('RoomVoice', () => {
  it('records on hold, previews the transcript on release, and sends it to the coordinator', async () => {
    const onSend = vi.fn(async () => null)
    const { getByRole, getByText, queryByText } = mount(speechOf(), onSend)
    const hold = getByRole('button', { name: '按住 说话' })
    fireEvent.pointerDown(hold, { clientX: 100 })
    await waitFor(() => { expect(getByText('正在听，松手转文字')).toBeTruthy() })
    await new Promise(resolve => { setTimeout(resolve, 350) })
    fireEvent.pointerUp(hold)
    const bubble = await screen.findByDisplayValue('语音转出的答案')
    expect(getByText(/发给 main · deepseek-v3.2/)).toBeTruthy()
    fireEvent.change(bubble, { target: { value: '编辑后的答案' } })
    fireEvent.click(getByText('发送'))
    await waitFor(() => { expect(onSend).toHaveBeenCalledWith('编辑后的答案') })
    expect(queryByText('发送')).toBeNull()
  })

  it('cancels when sliding left before release', async () => {
    const onSend = vi.fn(async () => null)
    const { getByRole, queryByText } = mount(speechOf(), onSend)
    const hold = getByRole('button', { name: '按住 说话' })
    fireEvent.pointerDown(hold, { clientX: 100 })
    await waitFor(() => { expect(queryByText('正在听，松手转文字')).toBeTruthy() })
    fireEvent.pointerMove(hold, { clientX: 0 })
    await waitFor(() => { expect(queryByText('松手取消')).toBeTruthy() })
    fireEvent.pointerUp(hold)
    await waitFor(() => { expect(queryByText('松手取消')).toBeNull() })
    expect(onSend).not.toHaveBeenCalled()
  })

  it('shows a readiness error instead of recording when no provider is ready', async () => {
    const catalog: SpeechCatalog = { ...READY, providers: [{ ...READY.providers[0]!, preparation: { phase: 'unprepared' } }] }
    const { getByRole, getByText, queryByText } = mount(speechOf('x', catalog))
    fireEvent.pointerDown(getByRole('button', { name: '按住 说话' }))
    await waitFor(() => { expect(getByText(/语音引擎未就绪/)).toBeTruthy() })
    expect(queryByText('正在听，松手转文字')).toBeNull()
  })

  it('keeps the recording on failure and retries into the preview', async () => {
    let failures = 1
    const remote: SpeechRemote = {
      async catalog() { return { ok: true, value: READY } },
      async transcribe() {
        if (failures-- > 0) return { ok: false, error: { message: 'busy' } }
        return { ok: true, value: { text: '重试成功', audioSeconds: 1, inferenceSeconds: 1 } }
      },
    }
    const { getByRole, getByText } = mount(remote)
    const hold = getByRole('button', { name: '按住 说话' })
    fireEvent.pointerDown(hold, { clientX: 100 })
    await waitFor(() => { expect(getByText('正在听，松手转文字')).toBeTruthy() })
    await new Promise(resolve => { setTimeout(resolve, 350) })
    fireEvent.pointerUp(hold)
    await waitFor(() => { expect(getByText('识别失败，本次录音已保留')).toBeTruthy() })
    fireEvent.click(getByText('重试'))
    await screen.findByDisplayValue('重试成功')
  })
})
