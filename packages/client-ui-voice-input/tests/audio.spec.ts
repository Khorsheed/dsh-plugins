import { describe, expect, it } from 'vitest'
import { audioBase64, encodeWave } from '../src/audio.ts'

describe('encodeWave', () => {
  it('writes a canonical 16 kHz mono PCM16 header', () => {
    const wav = encodeWave(new Float32Array([0, 0.5, -0.5, 1, -1]))
    expect(wav.length).toBe(44 + 5 * 2)
    const view = new DataView(wav.buffer)
    expect(String.fromCharCode(...wav.subarray(0, 4))).toBe('RIFF')
    expect(view.getUint32(4, true)).toBe(wav.length - 8)
    expect(String.fromCharCode(...wav.subarray(8, 12))).toBe('WAVE')
    expect(view.getUint32(16, true)).toBe(16)
    expect(view.getUint16(20, true)).toBe(1)
    expect(view.getUint16(22, true)).toBe(1)
    expect(view.getUint32(24, true)).toBe(16000)
    expect(view.getUint32(28, true)).toBe(32000)
    expect(view.getUint16(32, true)).toBe(2)
    expect(view.getUint16(34, true)).toBe(16)
    expect(String.fromCharCode(...wav.subarray(36, 40))).toBe('data')
    expect(view.getUint32(40, true)).toBe(10)
  })

  it('quantizes samples with sign-aware scaling and clamps overflow', () => {
    const wav = encodeWave(new Float32Array([1.5, -1.5, 0]))
    const view = new DataView(wav.buffer)
    expect(view.getInt16(44, true)).toBe(32767)
    expect(view.getInt16(46, true)).toBe(-32768)
    expect(view.getInt16(48, true)).toBe(0)
  })
})

describe('audioBase64', () => {
  it('round-trips bytes through canonical base64', () => {
    const bytes = new Uint8Array(20000).map((_, at) => at % 251)
    const encoded = audioBase64(bytes)
    expect(encoded.startsWith('data:')).toBe(false)
    const decoded = Uint8Array.from(atob(encoded), char => char.charCodeAt(0))
    expect(decoded).toEqual(bytes)
  })
})
