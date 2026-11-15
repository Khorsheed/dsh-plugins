import { spawn } from 'node:child_process'
import { mkdir, writeFile, appendFile, open } from 'node:fs/promises'
import { once } from 'node:events'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'

const target = process.env.COLLABORATION_DEV_TARGET === '1'
const port = Number(process.env.COLLABORATION_DEV_PORT ?? (target ? 4297 : 4296))
if (!Number.isSafeInteger(port) || port < 1024 || port > 65535) throw Error('Invalid development port')
const pkg = resolve(import.meta.dirname, '..'), root = join(pkg, process.env.COLLABORATION_DEV_PORT ? `lib/development-${port}` : target ? 'lib/development-target' : 'lib/development')
const home = join(root, 'instance'), profile = join(home, 'profiles/collaboration-dev')
const harness = process.env.DSH_HARNESS ?? join(homedir(), 'code/deepseek-harness')
await mkdir(profile, { recursive: true })
const initialize = async (path: string, value: string) => { try { await writeFile(path, value, { flag: 'wx' }) } catch (e: any) { if (e.code !== 'EEXIST') throw e } }
const dependencies = { ...(target ? {} : { '@khorsheed/dsh-collaboration': 'link:' + pkg }),
  ...(process.env.COLLABORATION_DEV_LIVESHARE === '1' ? { '@deepseek-ai/dsh-experimental-liveshare': 'link:' + join(harness, 'packages/experimental/liveshare') } : {}) }
await initialize(join(profile, 'package.json'), JSON.stringify({ name: 'collaboration-development', private: true, dependencies, dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', ...Object.keys(dependencies)] } } }))
await writeFile(join(profile, 'pnpm-workspace.yaml'), 'packages:\n  - .\nnodeLinker: hoisted\nautoInstallPeers: false\n')
await initialize(join(profile, 'cordis.patch.yml'), '[]\n')
const patch = join(root, 'development.patch.yml')
await writeFile(patch, `- insert:\n    - id: credentials\n      name: '@deepseek-ai/dsh-credentials-local'\n      config:\n        path: ${JSON.stringify(join(home, 'credentials.yaml'))}\n- id: ui-settings-models\n  config:\n    credentialOnboarding: false\n- id: session-query-sqlite\n  config:\n    path: ':memory:'\n    openAt: first-search\n- id: ui-settings-general\n  config:\n    welcomeNoticeVersion: '2026-09-28.1'\n`)
await mkdir(join(home, 'documents'), { recursive: true })
await appendFile(patch, `- id: workspace-controller\n  config:\n    documentsDirectory: ${JSON.stringify(join(home, 'documents'))}\n`)
if (process.env.COLLABORATION_DEV_PARTICIPANT) {
  const account = process.env.COLLABORATION_DEV_PARTICIPANT
  if (!['alice', 'bob'].includes(account)) throw Error('Invalid fixture account')
  await appendFile(patch, `- insert:\n    - id: collaboration-fixture-account\n      name: ${JSON.stringify(join(import.meta.dirname, 'fixture-account.mjs'))}\n      config:\n        account: ${account}\n        relay: 'http://127.0.0.1:4698'\n`)
}
const install = spawn('pnpm', ['install'], { cwd: profile, stdio: 'ignore' })
if ((await once(install, 'exit'))[0] !== 0) throw Error('Development profile install failed')
const log = await open(join(root, 'host.log'), 'a', 0o600)
const child = spawn(process.execPath, [join(harness, 'apps/cli/lib/bin.js'), '--profile', 'collaboration-dev', '--patch', patch, '--host', '127.0.0.1', '--port', String(port), '--no-open'], { cwd: pkg, env: { ...process.env, PATH: `${process.env.COLLABORATION_AGENT_BIN ?? join(homedir(), '.kimi-code/bin')}:${process.env.PATH ?? ''}`, DSH_HOME: home }, stdio: ['ignore', 'pipe', 'pipe'] })
let saved = false
const consume = async (data: Buffer) => {
  const text = data.toString(), token = /[?&]token=([A-Za-z0-9_-]+)/.exec(text)?.[1]
  await log.appendFile(text.replace(/token=[^\s&]+/g, 'token=<redacted>'))
  if (token && !saved) {
    saved = true
    await writeFile(join(root, 'runtime.json'), JSON.stringify({ home, pid: child.pid, url: `http://127.0.0.1:${port}/?token=${token}` }), { mode: 0o600 })
    console.log(`Development host ready on ${port}; native login URL is stored privately in its development runtime.json.`)
  }
}
child.stdout!.on('data', data => { void consume(data) }); child.stderr!.on('data', data => { void consume(data) })
process.on('SIGTERM', () => child.kill('SIGTERM')); process.on('SIGINT', () => child.kill('SIGINT'))
await once(child, 'exit'); await log.close()
