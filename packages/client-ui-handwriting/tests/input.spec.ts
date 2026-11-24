import { describe, expect, it } from 'vitest'
import { canDrawWithPointer, pressureForPointer } from '../src/input.ts'

describe('Web pointer input', () => {
  it('accepts pen and mouse input without painting touch contacts', () => {
    expect(canDrawWithPointer({ pointerType: 'pen' })).toBe(true)
    expect(canDrawWithPointer({ pointerType: 'mouse' })).toBe(true)
    expect(canDrawWithPointer({ pointerType: 'touch' })).toBe(false)
  })

  it('uses Apple Pencil pressure and keeps mouse pressure constant', () => {
    expect(pressureForPointer({ pointerType: 'pen', pressure: 0.35 }, 1)).toBe(0.35)
    expect(pressureForPointer({ pointerType: 'mouse', pressure: 0.5 }, 1)).toBe(0.7)
  })

  it('falls back when pressure is unavailable', () => {
    expect(pressureForPointer({ pointerType: 'pen', pressure: 0 }, 1)).toBe(0.7)
    expect(pressureForPointer({ pointerType: 'pen', pressure: Number.NaN }, 1)).toBe(0.7)
  })

  it('clamps pressure and supports a uniform stroke', () => {
    expect(pressureForPointer({ pointerType: 'pen', pressure: 0.01 }, 1)).toBe(0.05)
    expect(pressureForPointer({ pointerType: 'pen', pressure: 2 }, 1)).toBe(1)
    expect(pressureForPointer({ pointerType: 'pen', pressure: 0.4 }, 0)).toBe(0.7)
  })

  it('scales pressure variation around the uniform stroke', () => {
    expect(pressureForPointer({ pointerType: 'pen', pressure: 0.4 }, 0.5)).toBeCloseTo(0.55, 6)
    expect(pressureForPointer({ pointerType: 'pen', pressure: 1 }, 0.5)).toBeCloseTo(0.85, 6)
  })
})
