import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'

const script = fileURLToPath(new URL('../src/tunnel-sidecar.ts', import.meta.url))
const dirs: string[] = []
afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true }) })

const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-mobile-sidecar-'))
  dirs.push(dir)
  const binary = join(dir, 'cloudflared')
  // Announces like cloudflared (on stderr), records its pid, then idles.
  writeFileSync(binary, `#!/bin/sh\necho $$ > "${join(dir, 'child.pid')}"\necho "|  https://live-one-two-three.trycloudflare.com  |" >&2\nexec sleep 60\n`)
  chmodSync(binary, 0o755)
  return { dir, binary, stateFile: join(dir, 'state', 'mobile-quick-tunnel.sidecar.json') }
}
const run = (config: object) => spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', script, JSON.stringify(config)], { stdio: 'ignore' })
const childPid = (dir: string) => Number(readFileSync(join(dir, 'child.pid'), 'utf8'))

it.skipIf(process.platform === 'win32')('publishes the tunnel domain, then takes cloudflared down with it on SIGTERM', async () => {
  const { dir, binary, stateFile } = fixture()
  const sidecar = run({ binary, port: 3080, stateFile })
  try {
    await vi.waitFor(() => {
      expect(JSON.parse(readFileSync(stateFile, 'utf8'))).toMatchObject({ pid: sidecar.pid, port: 3080, host: 'live-one-two-three.trycloudflare.com' })
    }, { timeout: 10_000, interval: 50 })
    const child = childPid(dir)
    expect(alive(child)).toBe(true)
    sidecar.kill('SIGTERM')
    await vi.waitFor(() => expect(alive(child)).toBe(false), { timeout: 5000, interval: 50 })
    expect(existsSync(stateFile)).toBe(false)
  } finally {
    sidecar.kill('SIGKILL')
  }
}, 20_000)

it.skipIf(process.platform === 'win32')('stops by itself once the supervisor lease lapses (host stopped or plugin uninstalled)', async () => {
  const { dir, binary, stateFile } = fixture()
  const sidecar = run({ binary, port: 3080, stateFile, graceMs: 2000, heartbeatMs: 50 })
  try {
    await vi.waitFor(() => expect(existsSync(join(dir, 'child.pid'))).toBe(true), { timeout: 10_000, interval: 50 })
    const child = childPid(dir)
    await vi.waitFor(() => expect(alive(sidecar.pid!) || alive(child)).toBe(false), { timeout: 5000, interval: 50 })
    expect(existsSync(stateFile)).toBe(false)
  } finally {
    sidecar.kill('SIGKILL')
  }
}, 20_000)

it.skipIf(process.platform === 'win32')('keeps a sanitized cloudflared failure for the supervisor', async () => {
  const { dir, binary, stateFile } = fixture()
  writeFileSync(binary, `#!/bin/sh\necho 'quick tunnel provisioning failed with status 429' >&2\necho 'Post "https://api.trycloudflare.com/tunnel?token=private-value": context deadline exceeded' >&2\nexit 1\n`)
  chmodSync(binary, 0o755)
  const sidecar = run({ binary, port: 3080, stateFile })
  try {
    await vi.waitFor(() => {
      const state = JSON.parse(readFileSync(stateFile, 'utf8'))
      expect(alive(sidecar.pid!)).toBe(false)
      expect(state.error).toContain('status 429')
      expect(state.error).toContain('context deadline exceeded')
      expect(state.error).not.toContain('https://')
      expect(state.error).not.toContain('private-value')
    }, { timeout: 10_000, interval: 50 })
  } finally {
    sidecar.kill('SIGKILL')
  }
}, 20_000)

it.skipIf(process.platform === 'win32')('leaves a replacement sidecar\'s state file alone when it exits', async () => {
  const { dir, binary, stateFile } = fixture()
  const sidecar = run({ binary, port: 3080, stateFile, heartbeatMs: 60_000 })
  try {
    await vi.waitFor(() => expect(JSON.parse(readFileSync(stateFile, 'utf8')).host).toBeTruthy(), { timeout: 10_000, interval: 50 })
    const child = childPid(dir)
    writeFileSync(stateFile, JSON.stringify({ pid: 1, port: 3080, host: 'next-one-two-three.trycloudflare.com', startedAt: 0, heartbeatAt: 0 }))
    sidecar.kill('SIGTERM')
    await vi.waitFor(() => expect(alive(child)).toBe(false), { timeout: 5000, interval: 50 })
    expect(JSON.parse(readFileSync(stateFile, 'utf8')).pid).toBe(1)
  } finally {
    sidecar.kill('SIGKILL')
  }
}, 20_000)
