/** One instruction on the source host, two native members on the receiver, then replay their completed requests. */
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const pkg = resolve(import.meta.dirname, '..'),
  harness = process.env.DSH_HARNESS ?? join(homedir(), 'code/deepseek-harness')
// Test profiles link back to these packages. Keep them outside the packer's lib tree.
const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: pkg, encoding: 'utf8' }).trim()
const base = resolve(common, '../scratch-machine-task-lab')
await mkdir(base, { recursive: true })
const root = await mkdtemp(join(base, 'run-'))
const children = new Set<ReturnType<typeof spawn>>()
const harnessName = process.env.PROBE_AGENT_PROVIDER === 'codex' ? 'codex' : 'kimi'
const provider = harnessName === 'codex' ? 'codex-local' : 'kimi-cli'
const model = process.env.PROBE_AGENT_MODEL ?? (harnessName === 'codex' ? 'gpt-6.1-sol' : 'k3.1-pro')
async function launch(port: number, name: string) {
  const home = join(root, name),
    profile = join(home, 'profiles', 'task-lab'),
    patch = join(profile, 'cordis.patch.yml'),
    workspace = join(home, 'project')
  await mkdir(profile, { recursive: true })
  await mkdir(workspace, { recursive: true })
  const providerHome = join(home, 'local-agent', harnessName)
  const source = process.env.PROBE_AGENT_HOME ?? join(homedir(), '.dsh/local-agent', harnessName)
  await mkdir(providerHome, { recursive: true, mode: 0o700 })
  for (const file of ['endpoint-auth.json', 'models.json']) await copyFile(join(source, file), join(providerHome, file))
  const deps = {
    '@khorsheed/dsh-room': 'link:' + resolve(pkg, '../room'),
    '@khorsheed/dsh-collaboration': 'link:' + pkg,
    '@khorsheed/dsh-local-agent': 'link:' + resolve(pkg, '../local-agent'),
    ['@khorsheed/dsh-local-agent-' + harnessName]: 'link:' + resolve(pkg, '../local-agent-' + harnessName),
  }
  await writeFile(
    join(profile, 'package.json'),
    JSON.stringify({
      name: 'machine-task-fixture',
      private: true,
      dependencies: deps,
      dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', ...Object.keys(deps)] } },
    }),
  )
  await writeFile(
    join(profile, 'pnpm-workspace.yaml'),
    'packages:\n  - .\nnodeLinker: hoisted\nautoInstallPeers: false\n',
  )
  await writeFile(
    patch,
    `- insert:
    - id: credentials
      name: '@deepseek-ai/dsh-credentials-local'
      config:
        path: ${JSON.stringify(join(home, 'credentials.yaml'))}
- id: ui-settings-general
  config:
    welcomeNoticeVersion: '2026-09-28.1'
- id: ui-settings-models
  config:
    credentialOnboarding: false
- id: local-agent-${harnessName}
  config:
    model: ${JSON.stringify(model)}${harnessName === 'codex' ? '\n    sandbox: read-only' : ''}
- id: workspace-controller
  config:
    documentsDirectory: ${JSON.stringify(workspace)}
`,
  )
  execFileSync('pnpm', ['install', '--offline'], { cwd: profile, stdio: 'ignore' })
  const start = async () => {
    const proc = spawn(
      process.execPath,
      [
        ...(name === 'mac' ? ['--import', join(import.meta.dirname, 'replay-machine-exchange.mjs')] : []),
        join(harness, 'apps/cli/lib/bin.js'),
        '--profile',
        'task-lab',
        '--host',
        '127.0.0.1',
        '--port',
        String(port),
        '--no-open',
      ],
      { cwd: pkg, env: { ...process.env, DSH_HOME: home, PATH: [process.env.PATH, ...(harnessName === 'kimi' ? [join(homedir(), '.kimi-code/bin')] : [])].join(':'), MACHINE_REPLAY_LOG: join(home, 'replayed.txt') }, stdio: ['ignore', 'pipe', 'pipe'] },
    )
    children.add(proc)
    let output = ''
    const capture = (buf: Buffer) => {
      output = (output + buf.toString()).slice(-100000)
    }
    proc.stdout.on('data', capture)
    proc.stderr.on('data', capture)
    const safeLog = () =>
      writeFile(join(home, 'boot.log'), output.replace(/token=[^\s&]+/g, 'token=<redacted>'), { mode: 0o600 })
    let login = ''
    for (let i = 0; i < 240; i++) {
      const match = output.match(/https?:\/\/[^\s]+\?token=[\w-]+/)
      if (match) {
        login = match[0]
        break
      }
      if (proc.exitCode !== null) break
      await delay(250)
    }
    await safeLog()
    if (!login) throw Error('Host failed to start; inspect the private lab boot.log in ' + home)
    const origin = 'http://127.0.0.1:' + port
    const response = await fetch(login, { redirect: 'manual' })
    const cookie = response.headers
      .getSetCookie()
      .find((c) => c.startsWith('dsh-auth-'))
      ?.split(';')[0]
    assert(cookie, 'missing DSH login cookie')
    const call = async (path: string, body: object) => {
      const r = await fetch(origin + path, {
        method: 'POST',
        headers: { cookie, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!r.ok) throw Error(path + ' HTTP ' + r.status)
      return r.json()
    }
    const rpc = async (method: string, args: object) => {
      const { result } = await call('/api/' + method, {
        type: 'client-request',
        rpcId: crypto.randomUUID(),
        method,
        payload: { args },
      })
      assert(result.ok, method + ' ' + result.error?.message)
      return result.value
    }
    return { call, rpc, login, origin, proc, workspace, safeLog }
  }
  return { start }
}
async function until<T>(fn: () => Promise<T | undefined>, label: string, ms = 75000) {
  const deadline = Date.now() + ms
  do {
    const value = await fn()
    if (value !== undefined) return value
    await delay(400)
  } while (Date.now() < deadline)
  throw Error('Timed out: ' + label)
}
try {
  const [left, right] = await Promise.all([launch(4782, 'mac'), launch(4783, 'cloud')])
  let mac = await left.start()
  const cloud = await right.start()
  const registry = (host: typeof mac, method: string, payload: object = {}) =>
    host.call('/api/collaboration.registry', { method, payload }).then((r) => {
      assert(r.ok, JSON.stringify(r.error))
      return r.value
    })
  const workspace = async (h: typeof mac) => {
    const r = await h.rpc('workspace/create', { request: { path: h.workspace } })
    return r.workspace.workspaceId as string
  }
  const [macWs, cloudWs] = await Promise.all([workspace(mac), workspace(cloud)])
  const initial = await registry(mac, 'state')
  const saved = await registry(mac, 'update', {
    action: 'add',
    revision: initial.revision,
    name: 'Cloud',
    address: cloud.origin + '/',
  })
  const dest = saved.machines[0].id
  const auth = await mac.call('/api/collaboration.access', { id: dest, method: 'authorize', loginUrl: cloud.login })
  assert(auth.ok, JSON.stringify(auth.error))
  await until(
    async () =>
      (await cloud.call('/api/collaboration.task-peers', { method: 'peers' })).peers.length === 1 ? true : undefined,
    'pair enrollment',
  )
  assert.equal(
    (await cloud.rpc('room/listProviders', { request: {} })).machines?.length ?? 0,
    0,
    'pairing alone must not advertise a workspace',
  )
  await registry(mac, 'update', { action: 'task-workspace', id: dest, workspaceId: macWs, revision: saved.revision })
  const machine = async (h: typeof mac) =>
    until(async () => (await h.rpc('room/listProviders', { request: {} })).machines?.[0], 'machine offer')
  const source: any = await machine(cloud)
  const checkCatalog = async (receiver: typeof mac, offered: typeof source) => {
    const local = await receiver.rpc('room/listProviders', { request: {} })
    assert(local.providers.some((row: {provider: string}) => row.provider === provider), 'missing real local-agent provider')
    assert.deepEqual(offered.providers.map(({ directory, ...row }: { directory?: unknown }) => row), local.providers)
    assert.equal(offered.cwd, receiver.workspace)
    assert.deepEqual(offered.presets, local.presets)
    assert.equal(offered.canInvite, true)
  }
  await checkCatalog(mac, source)
  const { sessionId } = await cloud.rpc('session/create', { request: { workspaceId: cloudWs } })
  async function action(method: string, request: object) {
    const result = await cloud.rpc('room/' + method, { request: { sessionId, ...request } })
    assert(result.ok, JSON.stringify(result.error))
    return result.value
  }
  const state = () => action('getState', {})
  const names = ['ReaderA', 'ReaderB']
  const markers = names.map(() => randomUUID())
  await Promise.all(names.map((name, i) => writeFile(join(mac.workspace, name + '.txt'), markers[i]!)))
  await action('invite', { name: 'Coordinator', provider })
  const coordinator = (await state()).members.find((m: any) => m.name === 'Coordinator')
  await action('setCoordinator', { memberId: coordinator.id, expectedRevision: 0 })
  const invitations = names.map(name => ({ machineId: source.id, provider, name,
    firstTask: '读取当前工作目录里的 ' + name + '.txt，回复文件内容。' }))
  await action('postMessage', { text: '@Coordinator 请在 Mac 上创建这两名成员并派发首个任务。逐项用下面的完整参数调用 room_invite，每个对象调用一次。' +
    '工具回执应有 pendingFirstTask=true。无需自己读文件。\n' + JSON.stringify(invitations) })
  const events = async (host: typeof mac, id: string) => {
    const page = await host.rpc('session/events', { request: { address: { kind: 'session', sessionId: id }, maxMessages: 100 } })
    return page.records.map((row: any) => row.event ?? row)
  }
  const replies = await until(async () => {
    const log = await events(cloud, sessionId)
    const replies = names.map((name, i) => log.find((e: any) => e.type === 'room/speech' && e.data.member === name && e.data.text.includes(markers[i])))
    if (replies.every(Boolean)) return replies
    for (const member of names) {
      const rejection = log.find((e: any) => e.type === 'room/speech' && e.data.member === member && !e.data.text)
      if (rejection) throw Error(member + ' returned an empty response')
    }
    const roster = await state()
    if (roster.members.some((m: any) => names.includes(m.name) && m.machine?.id !== source.id)) throw Error('Coordinator invited on the wrong host')
    const failed = roster.runs.find((r: any) => r.state === 'failed')
    if (failed) throw Error(failed.member + ': ' + failed.error)
  }, 'two replies in the originating Room', 360000)
  await until(async () => {
    const replays = await readFile(join(root, 'mac/replayed.txt'), 'utf8').catch(() => '')
    return names.every(name => ['invite', 'message'].every(op => replays.split('\n').includes(op + ' ' + name))) || undefined
  }, 'redelivery of both confirmed invitations and tasks')
  const workspaces = await mac.rpc('session/list', { _request: {} })
  const roomIds: string[] = []
  for (const item of workspaces.items) {
    const id = item.sessionId ?? item.id
    const value = await mac.rpc('room/getState', { request: { sessionId: id } })
    if (value.ok && names.some(name => value.value.members.some((m: any) => m.name === name))) roomIds.push(id)
  }
  assert.equal(roomIds.length, 1)
  const target = await mac.rpc('room/getState', { request: { sessionId: roomIds[0] } })
  const localMembers = target.value.members.filter((m: any) => m.kind === 'cli')
  assert.deepEqual(localMembers.map((m: any) => m.name).sort(), names)
  const targetLog = await events(mac, roomIds[0]!)
  for (const member of localMembers) {
    assert(member.childSessionId)
    assert.equal(targetLog.filter((e: any) => e.type === 'room/dispatch' && e.data.targets.includes(member.name)).length, 1)
    assert.equal(targetLog.filter((e: any) => e.type === 'room/speech' && e.data.member === member.name).length, 1)
    assert.equal((await state()).members.find((m: any) => m.name === member.name).machine.sessionId, member.childSessionId)
  }
  const finalLog = await events(cloud, sessionId)
  for (const name of names) assert.equal(finalLog.filter((e: any) => e.type === 'room/speech' && e.data.member === name).length, 1)
  console.log(JSON.stringify({ sourceSession: sessionId, targetSession: roomIds[0], members: localMembers.map((m: any) => ({name: m.name, sessionId: m.childSessionId})), replies: replies.map(e => ({member: e.data.member, text: e.data.text})) }))
} finally {
  await Promise.all([...children].map(async child => {
    if (child.exitCode !== null || child.signalCode !== null) return
    const exited = once(child, 'exit')
    const force = setTimeout(() => child.kill('SIGKILL'), 5000)
    child.kill('SIGTERM')
    try { await exited } finally { clearTimeout(force) }
  }))
  await rm(root, { recursive: true, force: true })
}
