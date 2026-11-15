import { describe, expect, it } from 'vitest'
import { connectionFailure, connectionFailureStatus, recoveryPage } from '../src/recovery.ts'

describe('connection failure recovery', () => {
  it('distinguishes account/permission/invitation failures from an outage without changing authority', () => {
    expect(connectionFailure(401, true).detail).toContain('账号')
    expect(connectionFailure(401, false).detail).toContain('授权')
    expect(connectionFailure(403, true).title).toContain('没有访问权限')
    expect(connectionFailure(410, true).title).toBe('邀请已结束')
    for (const status of [401, 403, 410]) expect(connectionFailure(status, true).retry).toBe(false)
    for (const status of [429, 500, 502, 503, 504]) expect(connectionFailure(status, true).retry).toBe(true)
  })
  it('clears the consumed single-use handoff before retrying the document, never a submitted message', () => {
    const html = recoveryPage(503, true, 'http://127.0.0.1:4796')
    expect(html).toContain("history.replaceState(null,'','/collaboration/view/'+location.hash)")
    expect(html).toContain('location.reload()')
    expect(html).toContain('http://127.0.0.1:4796/collaboration/return/')
    expect(html).not.toContain('fetch(')
    expect(recoveryPage(403, true, 'http://127.0.0.1:4796')).not.toContain('id="retry"')
  })
  it('refuses an untrusted return destination instead of constructing an open redirect', () => {
    for (const origin of ['https://evil.example.test', 'javascript:alert(1)', 'http://a@localhost', 'http://localhost/?token=private']) {
      expect(() => recoveryPage(503, true, origin)).toThrow()
    }
  })
  it('does not describe known expired entry authorization as a temporary outage', () => {
    expect(connectionFailureStatus('sign-in-required')).toBe(401)
    expect(connectionFailureStatus('participant-sign-in-required')).toBe(401)
    expect(connectionFailureStatus('participant-path-denied')).toBe(403)
    expect(connectionFailureStatus('not-found')).toBe(410)
    expect(connectionFailureStatus(undefined)).toBe(502)
  })
})
