import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { mkdir, writeFile, mkdtemp, appendFile, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { verify } from './verify.mts'
import { seed } from './seed.mts'

const empty = process.argv.includes('--empty-workbench')
const projects = process.argv.includes('--projects')
const discovery = process.argv.includes('--discovery')
const delivery = process.argv.includes('--delivery')
const modes = discovery || process.argv.includes('--modes')
const workbench = delivery || modes || projects || empty || process.argv.includes('--workbench')
const games = discovery || projects || !workbench
const lab = import.meta.dirname
const repo = resolve(lab, '../..')
const harness = process.env.DSH_HARNESS ?? join(homedir(), 'code/deepseek-harness')
if (!workbench) execFileSync(join(repo, 'node_modules/.bin/tsdown'), [], { cwd: lab, stdio: 'inherit' })
const host = '127.0.0.1'
const server = createServer()
server.listen(0, host)
await once(server, 'listening')
const address = server.address()
assert(address && typeof address !== 'string')
const origin = 'http://' + host + ':' + address.port
const port = address.port
server.close()
const base = join(lab, 'lib')
await mkdir(base, { recursive: true })
const home = await mkdtemp(join(base, 'instance-'))
try {
  await run()
} finally {
  await rm(home, { recursive: true, force: true })
}

async function run() {
  const profile = join(home, 'profiles/m0')
  const documents = join(home, 'documents')
  await mkdir(documents)
  await mkdir(profile, { recursive: true })
  const plugins = workbench ? ['personal-workbench', 'mobile', ...(empty ? [] : ['library']), ...(games ? ['game'] : [])]
    : ['library', 'game', 'mobile', 'workbench-m0']
  if (delivery) plugins.push('room')
  if (modes) plugins.push('canvas', 'canvas-novel', 'video-studio', 'worktrees', 'asset-manager', 'room', 'eval', 'collaboration')
  const dependencies = Object.fromEntries(plugins.map(id =>
    ['@khorsheed/dsh-' + id, 'link:' + (id === 'workbench-m0' ? lab : join(repo, 'packages', id))]))
  await writeFile(join(profile, 'package.json'), JSON.stringify({
    name: 'workbench-lab', private: true, dependencies,
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', ...Object.keys(dependencies)] } },
  }))
  await writeFile(join(profile, 'pnpm-workspace.yaml'), 'packages: ["."]\nnodeLinker: hoisted\nautoInstallPeers: false\n')
  await writeFile(join(profile, 'cordis.patch.yml'), '[]\n')
  const preset = (id: string, name: string, tool: string) => ({
    id: 'preset-' + id, name: '@deepseek-ai/dsh-agent-preset',
    config: { id, name, plugins: [
      { id: 'persona', name: '@deepseek-ai/dsh-persona', config: { prefix: 'Offline UI fixture.' } },
      { id: tool.replace('/', '-'), name: '@khorsheed/dsh-' + tool },
    ] },
  })
  const patch = join(home, 'lab.patch.yml')
  await writeFile(patch, JSON.stringify([
    { insert: [delivery ? { id: 'delivery-mock', name: join(lab, 'delivery.mjs') } : discovery ? { id: 'discovery-mock', name: join(lab, 'discovery.mjs') } : { id: 'llm-mock', name: join(harness, 'packages/experimental/llm-mock/lib/index.js'), config: { reply: 'M0 · 本地固定回复' } }] },
    { id: 'agent-default-model', config: { provider: 'mock', model: 'mock' } },
    { id: 'credentials', config: { path: join(home, 'credentials.yaml') } },
    { id: 'ui-settings-models', config: { credentialOnboarding: false } },
    { id: 'ui-settings-general', config: { welcomeNoticeVersion: '2026-09-28.1' } },
    { id: 'workspace-controller', config: { documentsDirectory: documents } },
    { id: 'session-query-sqlite', config: { path: ':memory:', openAt: 'first-search' } },
    ...(games ? [{ id: 'game-agent', disabled: true }] : []),
    ...(!empty ? [{ insert: [preset('dsh-learning', '学习', 'library/tool'),
      ...(modes ? [preset('dsh-writing', '写作', 'canvas/agent'), preset('dsh-video', '剪辑', 'video-studio/tool'),
        preset('dsh-dev', '编程', 'worktrees/tool'), preset('dsh-assets', '资产', 'asset-manager/tool')] : []),
      ...(games ? [preset('dsh-gamedev', '游戏开发', 'game/agent')] : [])] }] : []),
  ]))
  execFileSync('pnpm', ['install', '--ignore-workspace', '--offline'], { cwd: profile, stdio: 'inherit' })
  const child = spawn(process.execPath, [join(harness, 'apps/cli/lib/bin.js'), '--profile', 'm0', '--patch', patch,
    '--host', host, '--port', String(port), '--no-open'], {
    cwd: documents, env: { DSH_HOME: home, DSH_HARNESS: harness, HOME: home, PATH: process.env.PATH, LANG: 'zh_CN.UTF-8' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const exited = once(child, 'exit')
  let token = ''
  let diagnostic = ''
  function consume(chunk: Buffer) {
    const line = String(chunk)
    diagnostic = (diagnostic + line).slice(-6000)
    token ||= /[?&]token=([A-Za-z0-9_-]+)(?=[^A-Za-z0-9_-])/.exec(diagnostic)?.[1] ?? ''
  }
  child.stdout.on('data', consume)
  child.stderr.on('data', consume)
  const stop = () => child.kill('SIGTERM')
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  try {
    const deadline = Date.now() + 60000
    while (!token && child.exitCode === null && child.signalCode === null && Date.now() < deadline) await sleep(100)
    assert(token, 'No launch URL')
    const login = await fetch(origin + '/?token=' + token, { redirect: 'manual' })
    const cookie = login.headers.getSetCookie().map(s => s.split(';')[0]).join('; ')
    assert(cookie)
    const rpc = async (method: string, args: object) => {
      const response = await fetch(origin + '/api/' + method, {
        method: 'POST', headers: { cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ type: 'client-request', rpcId: crypto.randomUUID(), method, payload: { args } }),
      })
      const result = (await response.json()).result
      if (!result?.ok) throw Error(method + ': ' + JSON.stringify(result?.error))
      return result.value
    }
    while (true) {
      try { await rpc('session/list', { _request: {} }); break }
      catch (e) { if (Date.now() > deadline) throw e; await sleep(200) }
    }
    const places = empty ? [] : await seed(home, rpc, games, discovery || delivery)
    if (projects) {
      const { workspace } = await rpc('workspace/create', { request: { path: await mkdtemp(join(documents, 'discussion-')) } })
      const { sessionId } = await rpc('session/create', { request: { workspaceId: workspace.workspaceId, agentPreset: 'dsh-gamedev' } })
      const title = '另一段对话'
      await rpc('session/rename', { request: { sessionId, title } })
      const first = places[1]
      assert((await rpc('game/bind', { sessionId, request: { projectId: first.params.projectId } })).ok)
      places.push({ ...first, sessionId, title })
    }
    const extra: { sessionId: string, title: string }[] = []
    if (modes) {
      for (const key of ['writing', 'video', 'dev', 'assets']) {
        const { workspace } = await rpc('workspace/create', { request: { path: await mkdtemp(join(documents, key + '-')) } })
        const { sessionId } = await rpc('session/create', { request: { workspaceId: workspace.workspaceId, agentPreset: 'dsh-' + key } })
        const title = key + '工作台'
        await rpc('session/rename', { request: { sessionId, title } })
        if (key === 'video') await rpc('videoStudio/createProject', { request: { name: '新片', sessionId } })
        if (key === 'writing') {
          const book = await rpc('canvas/createCanvas', { sessionId, request: { title: '新书', genreId: 'novel' } })
          assert(book.ok)
          const bound = await rpc('canvas/bindCanvas', { sessionId, request: { canvasId: book.board.id } })
          assert(bound.ok)
        }
        extra.push({ title, sessionId })
      }
    }
    // Pin the existing presets. A blank Session can be reused under a different default on page load.
    for (const { sessionId, title } of [...places, ...extra]) {
      await rpc('session/prompt', { request: { sessionId, requestId: crypto.randomUUID(), mode: 'queue',
        content: [{ type: 'text', text: discovery && sessionId === places[0].sessionId ? '上次复习了消元法' : '打开' + title }] } })
      const settled = await rpc('session/wait', { request: { sessionId } })
      assert(JSON.stringify(settled).includes('本地固定回复'), JSON.stringify(settled).slice(0, 350))
    }
    if (discovery) {
      const { sessionId } = await rpc('session/create', { request: { agentPreset: 'dsh-personal' } })
      const count = async () => (await rpc('session/list', { _request: {} })).items.length
      const before = await count()
      await rpc('session/prompt', { request: { sessionId, requestId: crypto.randomUUID(), mode: 'queue',
        content: [{ type: 'text', text: '当前项目是写作 · AI 心理学。帮我出一下线性代数第二章的题目，结合上次复习的内容。' }] } })
      const result = await rpc('session/wait', { request: { sessionId } })
      assert(JSON.stringify(result).includes('discovery-verified'), JSON.stringify(result).slice(-1800))
      assert.equal(await count(), before)
      console.log('PASS: all seven modes, exact textbook chapter, cross-workspace search, recent and exact messages, no new sessions')
      return
    }
    if (games) {
      const { sessionId, params: { projectId } } = places[3]
      const { bound } = await rpc('game/state', { sessionId })
      assert((await rpc('game/setAutoConfirm', { sessionId, request: { projectId, on: false } })).ok)
      await appendFile(join(bound.root, 'src/main.js'), '\ndocument.querySelector("b").textContent = "候选版"\n')
      const candidate = await rpc('game/commit', { sessionId, request: { projectId } })
      assert(candidate.ok && candidate.kind === 'candidate' && candidate.version === 2)
    }
    await verify({ origin, cookie, places, rpc, extra }, process.argv.includes('--interactive'), workbench)
  } catch (error) {
    if (!token || discovery) console.error(diagnostic.replace(/token=[^\s&]+/g, 'token=<redacted>'))
    throw error
  } finally {
    stop()
    await exited
  }
}
