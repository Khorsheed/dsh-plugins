import { afterEach, describe, expect, it, vi } from 'vitest'
import { ViewAdmissions, composeGraph, composePage } from '../src/page-carrier.ts'

afterEach(() => vi.useRealTimers())
const entry = 'http://127.0.0.1:4296'
const issue = (admissions: ViewAdmissions, id = 'target-a') => {
  const url = new URL(admissions.issue(id, entry, '4297'))
  return { origin: url.origin, key: url.searchParams.get('handoff')! }
}

describe('isolated native view admissions', () => {
  it('binds single-use handoffs and cookies to exactly one target origin', () => {
    const admissions = new ViewAdmissions(), ticket = issue(admissions)
    expect(admissions.exchange(ticket.key, 'http://machine-target-b.localhost:4297')).toBeUndefined()
    const session = admissions.exchange(ticket.key, ticket.origin)!
    expect(session.admission.id).toBe('target-a')
    expect(admissions.exchange(ticket.key, ticket.origin)).toBeUndefined()
    expect(admissions.admit(session.key, entry)).toBeUndefined()
    expect(admissions.admit(session.key, ticket.origin)?.id).toBe('target-a')
    expect(JSON.stringify(session)).not.toContain(ticket.key)
  })
  it('expires pending handoffs and established views independently', () => {
    vi.useFakeTimers()
    const admissions = new ViewAdmissions(), expired = issue(admissions), valid = issue(admissions)
    const session = admissions.exchange(valid.key, valid.origin)!
    vi.advanceTimersByTime(60_000)
    expect(admissions.exchange(expired.key, expired.origin)).toBeUndefined()
    expect(admissions.admit(session.key, valid.origin)).toBeDefined()
    vi.advanceTimersByTime(8 * 3600_000)
    expect(admissions.admit(session.key, valid.origin)).toBeUndefined()
  })
  it('revokes all admissions for the removed target without affecting other machines', () => {
    const admissions = new ViewAdmissions(), pending = issue(admissions), a = issue(admissions), b = issue(admissions, 'target-b')
    const sa = admissions.exchange(a.key, a.origin)!, sb = admissions.exchange(b.key, b.origin)!
    admissions.revoke('target-a')
    expect(admissions.exchange(pending.key, pending.origin)).toBeUndefined()
    expect(admissions.admit(sa.key, a.origin)).toBeUndefined()
    expect(admissions.admit(sb.key, b.origin)).toBeDefined()
  })
  it('refuses origins without a validated isolated routing deployment and invalid target identifiers', () => {
    const admissions = new ViewAdmissions()
    for (const origin of ['https://entry.example.test', 'http://entry.example.test', 'https://localhost:4297']) expect(() => admissions.issue('target-a', origin, '4297')).toThrow()
    for (const id of ['../escape', 'user@host', 'target?query']) expect(() => admissions.issue(id, entry, '4297')).toThrow()
  })
})

const row = { id: '@khorsheed/dsh-collaboration', rev: 'entry-v1', url: 'entry-only.js', inject: ['native'] }
const graph = { rev: 'target-v1', release: 'fixture', entries: [{ id: 'native', rev: 'native-v1', url: 'native.js' }], batches: [{ phase: 'application', url: 'native.js', entries: ['native'] }] }
describe('native boot and HMR composition', () => {
  it('preserves target modules and adds the same entry extension for initial and subsequent graphs', () => {
    const original = structuredClone(graph)
    const composed = composeGraph(graph, row)
    expect(graph).toEqual(original)
    expect(composed.entries[0]).toEqual(graph.entries[0])
    expect(composed.entries[1]).toEqual({ ...row, url: '__entry/client.js' })
    expect(composeGraph(composed, row)).toEqual(composed)
    const update = composeGraph({ ...graph, rev: 'target-v2' }, row)
    expect(update.rev).not.toBe(composed.rev)
    expect(update.entries).toEqual(composed.entries)
  })
  it('keeps the target client and its batch across independent installs and hot reloads', () => {
    for (const rev of ['cloud-install', 'cloud-reload']) {
      const targetRow = { ...row, rev, url: 'plugins/target.js' }
      const target = { ...graph, entries: [...graph.entries, targetRow],
        batches: [...graph.batches, { phase: 'application', url: targetRow.url, rev, entries: [row.id] }] }
      expect(composeGraph(target, row)).toEqual(target)
    }
  })
  it('keeps the native document and escapes injected metadata while composing the public transport', () => {
    const html = `<html><head><link rel="manifest" href="manifest.json"></head><body><main>native</main><script>globalThis["__DSH_BOOT__"] = ${JSON.stringify(graph)}</script><script>(globalThis.__DSH_BOOT_READY__ = true)</script></body></html>`
    const page = composePage(html, row, { name: '</script><script>unsafe()</script>' })
    expect(page).toContain('<main>native</main>')
    expect(page).toContain('__DSH_TRANSPORT__')
    expect(page).toContain('__entry/client.js')
    expect(page).toContain('crossorigin="use-credentials"')
    expect(page).not.toContain('<script>unsafe()')
    expect(page).not.toContain('<iframe')
    expect(() => composePage('<html></html>', row, {})).toThrow('Unsupported')
  })
})
