import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { MachineRegistry } from '../src/registry.ts'
import { TargetAccess, targetCredentialKey, targetLoginUrl } from '../src/target-access.ts'
import type { CredentialRecord } from '@deepseek-ai/dsh-credentials'

const origin = 'https://cloud.example.test', launch = origin + '/?token=disposable-fixture'
const cookie = 'dsh-auth-fixture=v1.fixture.signature'
const roots: string[] = []
afterEach(async () => { await Promise.all(roots.splice(0).map(path => rm(path, { recursive: true, force: true }))) })
async function setup() {
  const parent = join(import.meta.dirname, '../lib/test-access'); await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, 'case-')); roots.push(directory)
  const records = new Map<string, CredentialRecord>()
  const vault = {
    readRecord: vi.fn(async (key: string) => records.get(key)),
    modifyRecord: vi.fn(async (key: string, change: (value: CredentialRecord | undefined) => Promise<CredentialRecord | undefined>) => {
      const value = await change(records.get(key)); if (value) records.set(key, value); return value
    }),
    deleteRecord: vi.fn(async (key: string) => { records.delete(key) }),
  }
  let access: TargetAccess
  const registry = new MachineRegistry(directory, id => access.forget(id))
  await registry.read()
  const state = await registry.update({ revision: 0, action: 'add', name: 'Cloud', address: origin })
  const machine = state.machines[0]!
  const request = vi.fn<typeof fetch>(async (url, options) => {
    expect(options?.redirect).toBe('manual')
    if (String(url) === launch) return new Response(null, { status: 303, headers: { location: './', 'set-cookie': cookie + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=3600' } })
    expect(String(url)).toBe(origin + '/api/session/list')
    expect((options?.headers as any).cookie).toBe(cookie)
    const { rpcId } = JSON.parse(options!.body as string)
    return Response.json({ type: 'server-response', rpcId, result: { ok: true, value: { items: [] } } })
  })
  access = new TargetAccess(registry, vault, request)
  return { directory, registry, vault, records, request, access, machine }
}
const signal = () => new AbortController().signal

describe('native target authentication', () => {
  it('pins the launch credential to exactly the saved target and never follows login redirects', async () => {
    const { access, machine, request } = await setup()
    for (const input of ['https://other.example.test/?token=disposable-fixture', origin + '/connect?token=disposable-fixture', launch + '&next=other', launch + '&token=second', launch + '#secret', 'https://u:p@cloud.example.test/?token=disposable-fixture']) {
      expect(() => targetLoginUrl(origin, input)).toThrow('启动登录链接')
      await expect(access.authorize(machine.id, input, signal())).rejects.toMatchObject({ code: 'invalid-login' })
    }
    expect(request).not.toHaveBeenCalled()
    request.mockResolvedValueOnce(new Response(null, { status: 303, headers: { location: 'https://other.example.test/' } }))
    await expect(access.authorize(machine.id, launch, signal())).rejects.toMatchObject({ code: 'unsupported-login' })
    expect(request).toHaveBeenCalledTimes(1)
  })
  it('reads admission from the authorized target and distinguishes closed from unreadable', async () => {
    const { access, machine, request } = await setup()
    expect(await access.admission(machine.id, signal())).toBeNull()
    expect(request).not.toHaveBeenCalled()
    await access.authorize(machine.id, launch, signal())
    request.mockImplementationOnce(async (url, options) => {
      expect(String(url)).toBe(origin + '/api/collaborationMembers/context')
      expect(options?.redirect).toBe('manual')
      expect((options?.headers as Record<string, string>).cookie).toBe(cookie)
      const body = JSON.parse(String(options?.body))
      expect(body.payload.args.request).toEqual({ view: 'panel', admissionOnly: true, includeTitles: false })
      return Response.json({ type: 'server-response', rpcId: body.rpcId, result: { ok: true, value: { enabled: false } } })
    })
    expect(await access.admission(machine.id, signal())).toBe(false)
    request.mockImplementationOnce(async (_url, options) => Response.json({ type: 'server-response', rpcId: JSON.parse(String(options?.body)).rpcId,
      result: { ok: true, value: { state: { enabled: true } } } }))
    expect(await access.admission(machine.id, signal())).toBe(true)
    request.mockResolvedValueOnce(new Response(null, { status: 403 }))
    expect(await access.admission(machine.id, signal())).toBeNull()
  })
  it('stores only the target-issued cookie in the credential provider and restores after entry restart', async () => {
    const { access, machine, records, registry, vault, request, directory } = await setup()
    expect((await access.check(machine.id, signal())).state).toBe('sign-in-required')
    const status = await access.authorize(machine.id, launch, signal())
    expect(status.state).toBe('authenticated')
    expect(JSON.stringify(status)).not.toContain(cookie)
    expect(JSON.stringify([...records.values()])).not.toContain('disposable-fixture')
    expect(JSON.stringify([...records.values()])).toContain(cookie)
    expect(await readFile(join(directory, 'registry.json'), 'utf8')).not.toContain(cookie)
    expect((await new TargetAccess(registry, vault, request).check(machine.id, signal())).state).toBe('authenticated')
    await access.disconnect(machine.id)
    expect(records.size).toBe(0)
    expect((await access.check(machine.id, signal())).state).toBe('sign-in-required')
  })
  it('does not mistake a public landing page or malformed RPC for successful authentication', async () => {
    const { access, machine, request, records } = await setup()
    request.mockResolvedValueOnce(new Response('landing', { status: 200 }))
    await expect(access.authorize(machine.id, launch, signal())).rejects.toMatchObject({ code: 'unsupported-login' })
    request.mockImplementationOnce(async () => new Response(null, { status: 303, headers: { location: './', 'set-cookie': cookie + '; HttpOnly; Max-Age=3600' } }))
    request.mockResolvedValueOnce(Response.json({ type: 'server-response', rpcId: 'wrong', result: { ok: true, value: { items: [] } } }))
    expect((await access.authorize(machine.id, launch, signal())).state).toBe('unsupported')
    expect(records.size).toBe(0)
  })
  it('distinguishes rejected/expired authorization from a temporary outage without exposing target errors', async () => {
    const { access, machine, request, records } = await setup()
    await access.authorize(machine.id, launch, signal())
    request.mockResolvedValueOnce(new Response(null, { status: 401 }))
    expect((await access.check(machine.id, signal())).state).toBe('sign-in-required')
    request.mockRejectedValueOnce(Error('private detail ' + launch))
    const outage = await access.check(machine.id, signal())
    expect(outage.state).toBe('unavailable'); expect(JSON.stringify(outage)).not.toContain('disposable-fixture')
    expect(records.size).toBe(1)
    const record = records.get(targetCredentialKey(machine.id)) as any
    record.payload.expiresAt = 0
    request.mockClear()
    expect((await access.check(machine.id, signal())).state).toBe('sign-in-required')
    expect(request).not.toHaveBeenCalled()
  })
  it('cleans up credentials before deleting a target; vault failure retains its recoverable entry', async () => {
    const { access, machine, records, registry, vault } = await setup()
    await access.authorize(machine.id, launch, signal())
    vault.deleteRecord.mockRejectedValueOnce(Error('vault temporarily offline'))
    await expect(registry.update({ revision: 1, action: 'remove', id: machine.id })).rejects.toThrow()
    expect((await registry.read()).machines).toHaveLength(1)
    await registry.update({ revision: 1, action: 'remove', id: machine.id })
    expect(records.size).toBe(0)
    await expect(access.check(machine.id, signal())).rejects.toMatchObject({ code: 'not-found' })
  })
  it('never sends a stored credential to a different origin after its binding changes', async () => {
    const { access, machine, records, request } = await setup()
    await access.authorize(machine.id, launch, signal())
    const record = records.get(targetCredentialKey(machine.id)) as any
    record.payload.origin = 'https://other.example.test'
    request.mockClear()
    expect((await access.check(machine.id, signal())).state).toBe('sign-in-required')
    expect(request).not.toHaveBeenCalled()
  })
})
