import { describe, expect, it } from 'vitest'
import { credentialHint } from '../src/credential-hint.ts'

describe('credentialHint', () => {
  it('shows only a bounded mask without echoing the credential', () => {
    const value = 'sk-abcdefghijklwxyz'
    const hint = credentialHint(value)
    expect(hint).toBe('sk-…wxyz')
    expect(hint).not.toContain(value)
    expect(credentialHint(value)).toBe(hint)
  })

  it('omits hints for short or blank credentials', () => {
    expect(credentialHint('short')).toBeUndefined()
    expect(credentialHint('')).toBeUndefined()
    expect(credentialHint(undefined)).toBeUndefined()
  })
})
