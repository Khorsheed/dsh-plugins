import { describe, expect, it } from 'vitest'
import { credentialHint } from '../src/credential-hint.ts'

describe('credentialHint', () => {
  it('shows a bounded mask and a stable fingerprint without echoing the credential', () => {
    const value = 'sk-abcdefghijklwxyz'
    const hint = credentialHint(value)
    expect(hint).toMatch(/^sk-…wxyz · [0-9a-f]{8}$/)
    expect(hint).not.toContain(value)
    expect(credentialHint(value)).toBe(hint)
  })

  it('uses only a fingerprint for short or blank credentials', () => {
    expect(credentialHint('short')).toMatch(/^… · [0-9a-f]{8}$/)
    expect(credentialHint('')).toBeUndefined()
    expect(credentialHint(undefined)).toBeUndefined()
  })
})
