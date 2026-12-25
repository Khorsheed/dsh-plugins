/** Real provider acceptance: one source help thread, one remote Room, two independent file reads. */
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
const keep = process.env.PROBE_KEEP === '1'
console.log('Lab:', root)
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
  const [left, right] = await Promise.all([launch(Number(process.env.PROBE_B_PORT ?? 4782), 'mac'), launch(Number(process.env.PROBE_A_PORT ?? 4783), 'cloud')])
  const mac = await left.start()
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
  const entry = await registry(mac, 'state')
  const initial = await registry(mac, 'update', { action: 'rename', id: entry.entry.id, name: 'Mac 测试机', revision: entry.revision })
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
  const peerRows = async (host: typeof mac) => (await host.call('/api/collaboration.task-peers', { method: 'peers' })).peers
  const changePeer = (host: typeof mac, id: string, method: string, patch: object = {}) =>
    host.call('/api/collaboration.task-peers', { id, method, ...patch })
  await changePeer(mac, dest, 'background', { enabled: true })
  const reverse = await until(async () => (await peerRows(cloud)).find((p: any) => p.supported), 'grant protocol')
  await changePeer(cloud, reverse.id, 'rename', { alias: 'A子的电脑' })
  await changePeer(cloud, reverse.id, 'request')
  await until(async () => (await peerRows(mac)).find((p: any) => p.decision === 'pending'), 'incoming authorization request')
  await changePeer(mac, dest, 'deny')
  await until(async () => (await peerRows(cloud)).find((p: any) => p.outgoing === 'denied'), 'refusal')
  await changePeer(cloud, reverse.id, 'request')
  await until(async () => (await peerRows(mac)).find((p: any) => p.decision === 'pending'), 'second request')
  await changePeer(mac, dest, 'allow', { workspaceId: macWs })
  await changePeer(cloud, reverse.id, 'allow', { workspaceId: cloudWs })
  await until(async () => (await peerRows(mac)).find((p: any) => p.outgoing === 'granted'), 'opposite grant')
  await changePeer(mac, dest, 'release')
  await until(async () => (await peerRows(mac)).find((p: any) => p.outgoing === 'none'), 'release')
  await changePeer(mac, dest, 'revoke')
  await until(async () => (await peerRows(cloud)).find((p: any) => p.outgoing === 'none'), 'revocation')
  await changePeer(mac, dest, 'allow', { workspaceId: macWs })
  const beforeRemoval = await registry(mac, 'state')
  const removed = await registry(mac, 'update', { action: 'remove', id: dest, revision: beforeRemoval.revision })
  assert(!removed.machines.some((m: any) => m.id === dest))
  await until(async () => (await peerRows(cloud)).find((p: any) => p.outgoing === 'granted'), 'grant before release')
  await changePeer(cloud, reverse.id, 'release')
  await changePeer(cloud, reverse.id, 'allow', { workspaceId: cloudWs })
  const restored = await registry(mac, 'update', { action: 'add', address: cloud.origin + '/', name: 'Cloud', revision: removed.revision })
  assert.equal(restored.machines[0].id, dest)
  assert.equal(restored.machines[0].backgroundTasks, undefined)
  await changePeer(mac, dest, 'background', { enabled: true })
  await until(async () => (await peerRows(cloud)).find((p: any) => p.outgoing === 'none'), 'release acknowledged after reconnect')
  assert.equal((await mac.call('/api/collaboration.access', { method: 'check', id: dest })).value.state, 'sign-in-required')
  await until(async () => (await peerRows(mac)).find((p: any) => p.outgoing === 'granted'), 'restored grant without Web login')
  await changePeer(mac, dest, 'allow', { workspaceId: macWs })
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
  assert.equal(source.name, 'A子的电脑')
  await checkCatalog(mac, source)
  const { sessionId } = await cloud.rpc('session/create', { request: { workspaceId: cloudWs } })
  async function action(method: string, request: object) {
    const result = await cloud.rpc('room/' + method, { request: { sessionId, ...request } })
    assert(result.ok, JSON.stringify(result.error))
    return result.value
  }
  const state = () => action('getState', {})
  const names = ['ReaderA', 'ReaderB']
  const markers = ['候选版本 1.4.2', '回归检查 18 项，17 项通过，1 项待复核'].map(text => text + '。核对码 ' + randomUUID().slice(0, 8))
  await Promise.all(names.map((name, i) => writeFile(join(mac.workspace, name + '.txt'), markers[i]!)))
  await action('invite', { name: 'Coordinator', provider })
  const coordinator = (await state()).members.find((m: any) => m.name === 'Coordinator')
  await action('setCoordinator', { memberId: coordinator.id, expectedRevision: 0 })
  // These isolated hosts use the configured CLI model as their normal Room coordinator.
  const remote = await action('invite', { name: 'MacCoordinator', provider, machineId: source.id })
  const targetId = remote.roomSessionId
  const target = async (method: string, request: object = {}) => {
    const result = await mac.rpc('room/' + method, { request: { sessionId: targetId, ...request } })
    assert(result.ok, JSON.stringify(result.error))
    return result.value
  }
  const remoteCoordinator = (await target('getState')).members.find((m: any) => m.name === 'MacCoordinator')
  await target('setCoordinator', { memberId: remoteCoordinator.id, expectedRevision: 0 })
  const query = '请分别派 ReaderA 和 ReaderB 读取自己同名的 .txt 文件，两人都回报后，向发起会话返回一份包含两份文件原文的结果。'
  await action('postMessage', { text: `@Coordinator 请在已连接的「A子的电脑」的同一个 Room 里创建 ReaderA 和 ReaderB，两人都使用 ${harnessName}。`
    + '建好后，把下面这句话原样发给那个 Room 的协调者。收到答复后，把含核对码的两行文件原文展示给我。\n' + query })
  const events = async (host: typeof mac, id: string) => {
    const page = await host.rpc('session/events', { request: { address: { kind: 'session', sessionId: id }, maxMessages: 200 } })
    return page.records.map((row: any) => row.event ?? row)
  }
  const answer = await until(async () => {
    const log = await events(cloud, sessionId)
    const error = log.find((e: any) => e.type === 'room/help-state' && e.data.state === 'failed')
    assert(!error, error?.data.error)
    const reply = log.find((e: any) => e.type === 'room/help-message' && e.data.kind === 'reply')
    if (reply) {
      assert(markers.every(value => reply.data.text.includes(value)), 'incomplete coordinator reply: ' + reply.data.text)
      return reply.data.text
    }
  }, 'aggregated help reply', 360000)
  const leftLog = await events(cloud, sessionId), rightLog = await events(mac, targetId)
  const members = (await target('getState')).members.filter((m: any) => names.includes(m.name))
  assert.equal(members.length, 2)
  assert(members.every((m: any) => m.childSessionId && !m.machine))
  assert.equal(new Set(members.map((m: any) => m.childSessionId)).size, 2)
  const help = leftLog.find((e: any) => e.type === 'room/help')
  const received = rightLog.filter((e: any) => e.type === 'room/help-in')
  assert.equal(received.length, 1)
  assert(!rightLog.some((e: any) => e.type === 'room/help'), 'the receiver should return its answer on the incoming request')
  assert.equal(received[0].data.text, help.data.text)
  assert.equal(received[0].data.from, 'Coordinator')
  assert.equal(received[0].data.member, 'MacCoordinator')
  assert.equal(received[0].data.id, help.data.id)
  assert.equal(leftLog.filter((e: any) => e.type === 'room/help-message' && e.data.kind === 'reply').length, 1)
  for (const [i, name] of names.entries()) {
    assert(!(await state()).members.some((m: any) => m.name === name))
    assert(rightLog.some((e: any) => e.type === 'room/dispatch' && e.data.origin === 'coordinator' && e.data.targets.includes(name)))
    assert(rightLog.some((e: any) => e.type === 'room/speech' && e.data.member === name && e.data.text.includes(markers[i])))
  }
  await until(async () => (await readFile(join(root, 'mac/replayed.txt'), 'utf8').catch(() => '')).includes('help ') || undefined, 'confirmed help replay')
  const final = await events(mac, targetId)
  assert.equal(final.filter((e: any) => e.type === 'room/help-in' && e.data.id === help.data.id).length, 1)
  await until(async () => (await events(cloud, sessionId)).some((e: any) => e.type === 'room/speech' && e.data.member === 'Coordinator' && markers.every(value => e.data.text.includes(value))) || undefined, 'answer delivered to the asking coordinator')
  for (const [host, id, title] of [[cloud, sessionId, '跨宿主求助 · 发起会话'], [mac, targetId, '跨宿主求助 · Mac 执行会话']] as const)
    await host.rpc('session/rename', { request: { sessionId: id, title } })
  console.log(JSON.stringify({ source: cloud.origin + '/#session=' + sessionId, target: mac.origin + '/#session=' + targetId, answer }))
  if (keep) {
    const entry = '<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>双宿主体验</title><p><a href="' + cloud.login + '#session=' + sessionId + '">A · 发起会话</a></p><p><a href="' + mac.login + '#session=' + targetId + '">B · Mac 执行会话</a></p>'
    await writeFile(join(root, '体验入口.html'), entry, { mode: 0o600 })
    await new Promise<void>(resolve => { process.once('SIGTERM', resolve); process.once('SIGINT', resolve) })
  }
} finally {
  await Promise.all([...children].map(async child => {
    if (child.exitCode !== null || child.signalCode !== null) return
    const exited = once(child, 'exit')
    const force = setTimeout(() => child.kill('SIGKILL'), 5000)
    child.kill('SIGTERM')
    try { await exited } finally { clearTimeout(force) }
  }))
  if (!keep) await rm(root, { recursive: true, force: true })
}
