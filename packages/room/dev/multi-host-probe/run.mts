import { spawn, execFile, type ChildProcess } from 'node:child_process'
import { randomBytes, createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile, rm, symlink, readlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { once } from 'node:events'
import { promisify } from 'node:util'
import { startLocalRelay } from '../../../collaboration/dev/local-relay.mts'
import { startAcceptanceEntry } from '../../../collaboration/dev/acceptance-entry.mts'

const repo = resolve(import.meta.dirname, '../../../..')
const harness = process.env.DSH_HARNESS ?? join(homedir(), 'code/deepseek-harness')
const plugin = import.meta.dirname
const officialMode = process.argv.includes('--official')
const participantsMode = process.argv.includes('--participants') || officialMode
const resume = officialMode && process.argv.includes('--resume')
const previous = resume ? JSON.parse(await readFile(join(plugin, 'lib/official-runtime.json'), 'utf8')) : undefined
const ownerCredential = previous ? JSON.parse(await readFile(join(previous.processes.cloud.home, 'owner-credential.json'), 'utf8')) : undefined
const relay = officialMode ? await startLocalRelay(harness, 4698, ownerCredential) : undefined
const acceptance = officialMode ? await startAcceptanceEntry() : undefined
const agentMode = process.argv.includes('--agent') || participantsMode
const entryMode = process.argv.includes('--entry')
const entryHost = process.argv.includes('--entry-cloud') ? 'cloud' : 'local'
const localOnlyMode = process.argv.includes('--local-only') || entryMode
const connectionsMode = process.argv.includes('--connections') || localOnlyMode
const selectorMode = process.argv.includes('--selector') || connectionsMode || participantsMode
const catalogMode = process.argv.includes('--catalog') || selectorMode
const switchMode = process.argv.includes('--switch') || catalogMode
const pageMode = process.argv.includes('--page') || switchMode
const nativeMode = process.argv.includes('--native') || pageMode
const agentProvider = process.env.PROBE_AGENT_PROVIDER ?? 'codex'
if (!['codex', 'kimi', 'claude-code'].includes(agentProvider)) throw new Error('Probe supports codex, kimi or claude-code')
const agentBin = process.env.PROBE_AGENT_BIN ?? (officialMode && agentProvider === 'kimi' ? join(homedir(), '.kimi-code/bin') : undefined)
const launchEnv = { ...process.env, ...(agentBin ? { PATH: `${agentBin}:${process.env.PATH ?? ''}` } : {}) }
// Fail before starting either host if the requested CLI cannot actually launch.
if (agentMode) {
  const cli = await promisify(execFile)(agentProvider === 'claude-code' ? 'claude' : agentProvider, ['--version'], { env: launchEnv, timeout: 15_000 })
  const version = /(\d+)\.(\d+)/.exec(cli.stdout)
  if (agentProvider === 'kimi' && (!version || Number(version[1]) < 2 || Number(version[1]) === 2 && Number(version[2]) < 1)) throw Error('This probe requires Kimi >= 2.1 for endpoint-key authentication; select the correct installation with PROBE_AGENT_BIN')
  console.log(`Agent CLI: ${cli.stdout.trim()}`)
}
const credentialSource = process.env.PROBE_AGENT_HOME ?? join(homedir(), '.dsh/local-agent', agentProvider)
await mkdir(join(plugin, 'lib/runs'), { recursive: true })
const runRoot = previous?.runRoot ?? await mkdtemp(join(plugin, 'lib/runs/run-'))
const firstPort = Number(process.env.PROBE_PORT ?? (officialMode ? 4696 : participantsMode ? 4496 : entryMode ? entryHost === 'cloud' ? 4096 : 3996 : localOnlyMode ? 3896 : connectionsMode ? 3796 : 3196))
const runtimeFile = officialMode ? 'official-runtime.json' : participantsMode ? 'participants-runtime.json' : entryMode ? `entry-${entryHost}-runtime.json` : localOnlyMode ? 'local-only-runtime.json' : connectionsMode ? 'connections-runtime.json' : 'runtime.json'
const hosts = [
  { id: 'local', origin: `http://127.0.0.1:${firstPort}/`, actors: [{ name: 'Alice', token: randomBytes(32).toString('hex') }] },
  { id: 'cloud', origin: `http://127.0.0.1:${firstPort + 1}/`, actors: (agentMode ? ['Alice', 'Bob', 'Viewer'] : ['Alice', 'Bob']).map(name => ({ name, token: randomBytes(32).toString('hex'), canRun: agentMode && name !== 'Viewer' })) },
]
if (entryMode) hosts.push({ id: 'cloud2', origin: `http://127.0.0.1:${firstPort + 2}/`, actors: [{ name: 'Alice', token: randomBytes(32).toString('hex') }] })
if (officialMode) hosts.splice(0, 1)
const children: ChildProcess[] = []
const runtime: any = { runRoot, hosts, officialMode, relay: relay?.origin, agentMode, agentProvider, participantsMode, nativeMode, pageMode, switchMode, catalogMode, selectorMode, connectionsMode, localOnlyMode, entryMode, entryHost, processes: {} }
const copiedCredentials: string[] = []
const aliases: string[] = []
let closing = false
async function stop() {
  if (closing) return; closing = true
  relay?.close()
  acceptance?.close()
  for (const child of children) {
    if (child.exitCode !== null || !child.pid) continue
    try { process.kill(-child.pid, 'SIGTERM') } catch { child.kill('SIGTERM') }
  }
  await Promise.all(aliases.map(path => rm(path, { force: true })))
  await Promise.all(copiedCredentials.map(path => rm(path, { force: true })))
}
process.on('SIGTERM', () => void stop())
process.on('SIGINT', () => void stop())

try {
  for (const host of hosts) {
    const home = join(runRoot, host.id)
    const profile = join(home, 'profiles/probe')
    const projectRoot = join(home, 'workspace')
    await mkdir(profile, { recursive: true }); await mkdir(projectRoot, { recursive: true })
    const packages: Record<string, string> = {
      '@khorsheed/dsh-room': join(repo, 'packages/room'),
      '@khorsheed/dsh-game': join(repo, 'packages/game'),
      '@khorsheed/dsh-room-multi-host-probe': plugin,
    }
    if (officialMode) {
      packages['@khorsheed/dsh-collaboration'] = join(repo, 'packages/collaboration')
      packages['@deepseek-ai/dsh-experimental-liveshare'] = join(harness, 'packages/experimental/liveshare')
    }
    if (connectionsMode && (!localOnlyMode || host.id === (entryMode ? entryHost : 'local'))) packages['@khorsheed/dsh-collaboration'] = join(repo, 'packages/collaboration')
    if (agentMode && host.id === 'cloud') {
      packages['@khorsheed/dsh-local-agent'] = join(repo, 'packages/local-agent')
      packages[`@khorsheed/dsh-local-agent-${agentProvider}`] = join(repo, `packages/local-agent-${agentProvider}`)
      const scopedHome = join(home, 'local-agent', agentProvider)
      await mkdir(scopedHome, { recursive: true })
      const credential = await readFile(join(credentialSource, 'endpoint-auth.json'), 'utf8')
      if (!JSON.parse(credential).apiKey) throw new Error('Probe needs the existing provider endpoint credential')
      const destination = join(scopedHome, 'endpoint-auth.json')
      await writeFile(destination, credential, { mode: 0o600 }); copiedCredentials.push(destination)
      await writeFile(join(scopedHome, 'models.json'), await readFile(join(credentialSource, 'models.json')), { mode: 0o600 })
    }
    await writeFile(join(profile, 'package.json'), JSON.stringify({ name: `probe-${host.id}`, private: true, dependencies: Object.fromEntries(Object.entries(packages).map(([name, path]) => [name, `link:${path}`])), dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', ...Object.keys(packages)] } } }))
    await writeFile(join(profile, 'pnpm-workspace.yaml'), 'packages:\n  - .\nnodeLinker: hoisted\nautoInstallPeers: false\n')
    await writeFile(join(profile, 'cordis.patch.yml'), '[]\n')
    const patch = join(profile, 'probe.patch.yml')
    await writeFile(patch, `- insert:\n    - id: credentials\n      name: '@deepseek-ai/dsh-credentials-local'\n      config:\n        path: ${JSON.stringify(join(home, 'credentials.yaml'))}\n    - id: game\n      name: '@khorsheed/dsh-game'\n      config:\n        stateRoot: ${JSON.stringify(join(home, 'game-state'))}\n    - id: ui-settings-models\n      name: '@deepseek-ai/dsh-client-ui-settings-models'\n      config:\n        credentialOnboarding: false\n`)
    if (catalogMode) await writeFile(patch, (await readFile(patch, 'utf8')) + "- id: session-query-sqlite\n  config:\n    path: ':memory:'\n    openAt: first-search\n- id: ui-settings-general\n  config:\n    welcomeNoticeVersion: '2026-09-28.1'\n")
    if (officialMode) {
      // macOS Unix socket paths cannot fit the deep worktree fixture directory.
      // Keep all state in the fixture, accessed through a short repository-owned alias.
      const common = (await promisify(execFile)('git', ['rev-parse', '--git-common-dir'], { cwd: repo })).stdout.trim()
      const alias = resolve(repo, common, '../.worktrees', 'cp-' + createHash('sha256').update(home).digest('hex').slice(0, 10))
      if (Buffer.byteLength(join(alias, 'member-bridge.sock')) >= 104) throw Error('Repository path is too long for the acceptance member socket')
      await symlink(join(home, 'local-agent'), alias).catch(async (error) => {
        if (error.code !== 'EEXIST' || await readlink(alias) !== join(home, 'local-agent')) throw error
      })
      aliases.push(alias)
      await writeFile(patch, (await readFile(patch, 'utf8')) + `- id: local-agent\n  config:\n    homesRoot: ${JSON.stringify(alias)}\n`)
    }
    if (relay && !resume) {
      await writeFile(join(home, 'owner-state.json'), JSON.stringify({ relayUrl: relay.origin, shares: [] }), { mode: 0o600 })
      await writeFile(join(home, 'owner-credential.json'), JSON.stringify({ relay: relay.origin, credential: relay.credential, expiresAt: relay.expiresAt, subjectId: 'owner', displayName: '验收宿主' }), { mode: 0o600 })
    }
    const configFile = join(home, 'probe-config.json')
    await writeFile(configFile, JSON.stringify({ ...host, projectRoot, hosts, officialMode, participantsMode, nativeMode, pageMode, switchMode, catalogMode, selectorMode, connectionsMode, localOnlyMode, entryMode, entryHost, agentMode: agentMode && host.id === 'cloud', agentProvider }), { mode: 0o600 })
    const install = spawn('pnpm', ['install'], { cwd: profile, stdio: ['ignore', 'pipe', 'pipe'] })
    let installation = ''; install.stdout?.on('data', x => { installation += x }); install.stderr?.on('data', x => { installation += x })
    const [code] = await once(install, 'exit'); if (code !== 0) throw new Error(installation)
    const child = spawn(process.execPath, [join(harness, 'apps/cli/lib/bin.js'), '--profile', 'probe', '--patch', patch, '--host', '127.0.0.1', '--port', new URL(host.origin).port, '--no-open'], {
      cwd: repo, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...launchEnv, DSH_HOME: home, DSH_MULTI_HOST_PROBE_CONFIG: configFile, ...(relay ? { LIVESHARE_OWNER_STATE_FILE: join(home, 'owner-state.json'), LIVESHARE_OWNER_CREDENTIAL_FILE: join(home, 'owner-credential.json'), LIVESHARE_OWNER_PROVIDER_ID: 'fixture', LIVESHARE_OWNER_TENANT_ID: 'local', LIVESHARE_OWNER_SUBJECT_ID: 'owner', LIVESHARE_ALLOWED_SUBJECTS: '' } : {}) },
    })
    children.push(child)
    const state = runtime.processes[host.id] = { pid: child.pid, home, projectRoot, origin: host.origin, url: undefined }
    const log: string[] = []
    const output = (chunk: Buffer) => {
      const text = chunk.toString(); log.push(text)
      const token = /[?&]token=([A-Za-z0-9_-]+)/.exec(text)?.[1]
      if (token) state.url = `${host.origin}?token=${token}`
      process.stdout.write(`[${host.id}] ${text.replace(/token=[^\s&]+/g, 'token=<redacted>')}`)
    }
    child.stdout?.on('data', output); child.stderr?.on('data', output)
    const deadline = Date.now() + 120_000
    while (!state.url && Date.now() < deadline) {
      if (child.exitCode !== null) throw new Error(`${host.id} exited: ${log.join('').replace(/token=[^\s&]+/g, 'token=<redacted>')}`)
      await new Promise(resolve => setTimeout(resolve, 250))
    }
    if (!state.url) throw new Error(`${host.id}: launch timed out`)
    if (officialMode) {
      const login = await fetch(state.url, { redirect: 'manual' })
      const cookie = login.headers.get('set-cookie')?.split(';')[0]
      if (login.status !== 303 || !cookie) throw Error('Acceptance owner login failed')
      const ready = await fetch(new URL('multi-host-probe/agent-state', host.origin), { headers: { cookie }, signal: AbortSignal.timeout(30_000) })
      if (!ready.ok || !(await ready.json()).ok) throw Error('Acceptance coordinator or diagnostics did not activate; inspect host startup errors')
      continue
    }
    const ready = await fetch(new URL('multi-host-probe/messages', host.origin), { headers: { authorization: `Bearer ${host.actors[0]!.token}` }, signal: AbortSignal.timeout(15_000) })
    if (!ready.ok) throw new Error(`${host.id}: probe route did not activate (HTTP ${ready.status})`)
    await ready.arrayBuffer()
  }
  await writeFile(join(plugin, 'lib', runtimeFile), JSON.stringify(runtime), { mode: 0o600 })
  console.log(`Ready: isolated hosts ${hosts.map(h => new URL(h.origin).port).join(' / ')}. Authentication is saved privately in lib/${runtimeFile}.`)
  await Promise.all(children.map(child => once(child, 'exit')))
} catch (error) { console.error(String(error).replace(/token=[^\s&]+/g, 'token=<redacted>')); await stop(); process.exitCode = 1 }
