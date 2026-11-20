/** Three isolated native hosts. All credentials and runtime links remain in ignored private files. */
import { mkdir, readFile, writeFile, open, symlink, readlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
const repo = resolve(import.meta.dirname, '../../..'), pkg = resolve(import.meta.dirname, '..')
const harness = process.env.DSH_HARNESS ?? join(homedir(), 'code/deepseek-harness')
const oidc = process.argv.includes('--oidc')
const canvas = process.argv.includes('--canvas')
const game = oidc || canvas || process.argv.includes('--game')
const targetPort = oidc ? 5198 : canvas ? 5098 : game ? 4998 : 4898
const root = join(pkg, oidc ? 'dev/lib/oidc-acceptance' : canvas ? 'dev/lib/canvas-demo' : game ? 'dev/lib/game-acceptance' : 'lib/product-acceptance'), runtimeFile = join(root, 'runtime.json')
await mkdir(root, { recursive: true, mode: 0o700 })
const identityFile = join(root, 'accounts.json')
if (!oidc) try { await readFile(identityFile) } catch { await writeFile(identityFile, JSON.stringify({ origin: `http://127.0.0.1:${targetPort}`, keys: { alice: randomBytes(32).toString('base64url'), bob: randomBytes(32).toString('base64url') } }), { mode: 0o600 }) }
const source = process.env.COLLABORATION_AGENT_HOME ?? join(homedir(), '.dsh/local-agent/kimi')
const endpoint = game ? undefined : JSON.parse(await readFile(join(source, 'endpoint-auth.json'), 'utf8'))
if (!game && !endpoint.apiKey) throw Error('Kimi credential source is unavailable')
const processes: Record<string, any> = {}, children: ReturnType<typeof spawn>[] = []
const stop = () => { for (const child of children) if (child.exitCode === null) child.kill('SIGTERM') }
process.on('SIGTERM', stop); process.on('SIGINT', stop)
try {
  for (const [role, port] of [['target', targetPort], ['alice', targetPort - 2], ['bob', targetPort - 1]] as const) {
    if (oidc && role === 'alice') continue
    const home = join(root, role), profile = join(home, 'profiles/product'), documents = join(home, 'documents')
    await mkdir(profile, { recursive: true }); await mkdir(documents, { recursive: true })
    const names = role !== 'target' ? ['collaboration'] : game ? ['collaboration', 'game', ...(canvas ? ['canvas', 'room', 'local-agent', 'local-agent-kimi'] : [])] : ['collaboration', 'room', 'local-agent', 'local-agent-kimi']
    const dependencies = Object.fromEntries(names.map(name => ['@khorsheed/dsh-' + name, name === 'collaboration' && process.env.COLLABORATION_TARBALL ? 'file:' + resolve(process.env.COLLABORATION_TARBALL) : 'link:' + join(repo, 'packages', name)]))
    await writeFile(join(profile, 'package.json'), JSON.stringify({ name: 'collaboration-acceptance-' + role, private: true, dependencies, dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', ...Object.keys(dependencies)] } } }))
    await writeFile(join(profile, 'pnpm-workspace.yaml'), 'packages:\n  - .\nnodeLinker: hoisted\nautoInstallPeers: false\n')
    try { await writeFile(join(profile, 'cordis.patch.yml'), '[]\n', { flag: 'wx' }) } catch (e: any) { if (e.code !== 'EEXIST') throw e }
    const rows: any[] = [
      { insert: [{ id: 'credentials', name: '@deepseek-ai/dsh-credentials-local', config: { path: join(home, 'credentials.yaml') } },
        ...(oidc ? [] : [{ id: 'collaboration-product-account', name: join(import.meta.dirname, 'product-accounts.mjs'), config: { role, file: identityFile } }])] },
      ...(oidc && role === 'target' ? [{ id: 'collaboration', config: { browserLogin: { issuer: 'http://127.0.0.1:5200/dex', clientId: 'dsh-collaboration', publicOrigin: 'http://localhost:5199' } } }] : []),
      { id: 'ui-settings-models', config: { credentialOnboarding: false } },
      { id: 'ui-settings-general', config: { welcomeNoticeVersion: '2026-09-28.1' } },
      { id: 'session-query-sqlite', config: { path: ':memory:', openAt: 'first-search' } },
      { id: 'workspace-controller', config: { documentsDirectory: documents } },
    ]
    if (role === 'target' && !game) {
      const agentHome = join(home, 'local-agent/kimi'); await mkdir(agentHome, { recursive: true, mode: 0o700 })
      await writeFile(join(agentHome, 'endpoint-auth.json'), JSON.stringify(endpoint), { mode: 0o600 })
      await writeFile(join(agentHome, 'models.json'), await readFile(join(source, 'models.json')), { mode: 0o600 })
      const common = resolve(repo, '../cp-product-agent')
      await symlink(join(home, 'local-agent'), common).catch(async e => { if (e.code !== 'EEXIST' || await readlink(common) !== join(home, 'local-agent')) throw e })
      rows.push({ id: 'local-agent', config: { homesRoot: common } }, { id: 'local-agent-kimi', config: { model: 'k3.1-pro' } },
        { id: 'llm-pi-ai', config: { providers: { 'kimi-coding': { displayName: 'Kimi 验收', apiKeyEnv: 'KIMI_ACCEPTANCE_KEY', baseURL: endpoint.baseUrl ?? 'https://api.kimi.com/coding/v1', models: [{ id: 'k3-256k', maxTokens: 8192 }] } } } },
        { id: 'agent-default-model', config: { provider: 'kimi-coding', model: 'k3-256k', reasoningEffort: 'low' } },
        { id: 'agent-preset-registry', config: { default: 'collaboration-acceptance' } },
        { insert: [{ id: 'preset-collaboration-acceptance', name: '@deepseek-ai/dsh-agent-preset', config: {
          id: 'collaboration-acceptance', name: '协作开发', order: 2, plugins: [
            { id: 'persona', name: '@deepseek-ai/dsh-persona', config: { prefix: 'Work in the selected workspace. This is an ordinary Session until the user requests a Room. Use room_invite for an ongoing Kimi member only when requested.' } },
            { id: 'tool-bash', name: '@deepseek-ai/dsh-tool-bash' }, { id: 'tool-fs', name: '@deepseek-ai/dsh-tool-fs' },
            { id: 'tool-fs-search', name: '@deepseek-ai/dsh-tool-fs-search', config: { sampleOverCapGlobResults: false } },
            { id: 'room-tool', name: '@khorsheed/dsh-room/tool' }, { id: 'tool-subagent-kimi', name: '@khorsheed/dsh-local-agent-kimi/tool' },
          ],
        } }] })
    }
    const patch = join(home, 'development.patch.yml'); await writeFile(patch, JSON.stringify(rows, null, 2))
    const install = spawn('pnpm', ['install', '--ignore-workspace'], { cwd: profile, stdio: 'ignore' })
    if ((await once(install, 'exit'))[0] !== 0) throw Error(role + ' profile install failed')
    const log = await open(join(home, 'host.log'), 'a', 0o600)
    const child = spawn(process.execPath, [join(harness, 'apps/cli/lib/bin.js'), '--profile', 'product', '--patch', patch, '--host', '127.0.0.1', '--port', String(port), '--no-open'], {
      cwd: repo, env: { ...process.env, DSH_HOME: home, PATH: join(homedir(), '.kimi-code/bin') + ':' + process.env.PATH }, stdio: ['ignore', 'pipe', 'pipe'],
    }); children.push(child)
    const state = processes[role] = { home, port, origin: `http://127.0.0.1:${port}`, pid: child.pid, url: '' }
    const consume = (data: Buffer) => {
      const text = data.toString(), token = /[?&]token=([A-Za-z0-9_-]+)/.exec(text)?.[1]
      if (token) state.url = `${state.origin}/?token=${token}`
      void log.appendFile(text.replace(/token=[^\s&]+/g, 'token=<redacted>'))
    }
    child.stdout!.on('data', consume); child.stderr!.on('data', consume)
    const deadline = Date.now() + 90000
    while (!state.url && Date.now() < deadline && child.exitCode === null) await new Promise(resolve => setTimeout(resolve, 250))
    if (!state.url) throw Error(role + ' did not start; inspect its private host.log')
    const login = await fetch(state.url, { redirect: 'manual' }); state.cookie = login.headers.getSetCookie().map(s => s.split(';')[0]).join('; ')
    if (!state.cookie) throw Error(role + ' native login failed')
    const readyDeadline = Date.now() + 60000
    let ready = false
    while (!ready && Date.now() < readyDeadline) {
      const method = 'session/list'
      const response = await fetch(state.origin + '/api/' + method, { method: 'POST', headers: { cookie: state.cookie, 'content-type': 'application/json' }, body: JSON.stringify({ type: 'client-request', rpcId: crypto.randomUUID(), method, payload: { args: { _request: {} } } }) })
      try { ready = (await response.json()).result?.ok === true } catch {}
      if (!ready) await new Promise(resolve => setTimeout(resolve, 300))
    }
    if (!ready) throw Error(role + ' API readiness timed out')
    const registry = await (await fetch(state.origin + '/api/collaboration.registry', { method: 'POST', headers: { cookie: state.cookie, 'content-type': 'application/json' }, body: JSON.stringify({ method: 'state' }) })).json()
    if (registry.value.entry.name === '此宿主') await fetch(state.origin + '/api/collaboration.registry', { method: 'POST', headers: { cookie: state.cookie, 'content-type': 'application/json' }, body: JSON.stringify({ method: 'update', payload: { action: 'rename', revision: registry.value.revision, id: registry.value.entry.id, name: role === 'target' ? '共同开发机' : role === 'alice' ? 'Alice 的本地宿主' : 'Bob 的本地宿主' } }) })
    if (role === 'target' && !game) {
      const method = 'credentials/set', response = await fetch(state.origin + '/api/' + method, { method: 'POST', headers: { cookie: state.cookie, 'content-type': 'application/json' }, body: JSON.stringify({ type: 'client-request', rpcId: crypto.randomUUID(), method, payload: { args: { ref: 'KIMI_ACCEPTANCE_KEY', value: endpoint.apiKey } } }) })
      if (!(await response.json()).result.ok) throw Error('Target model credential setup failed')
    }
    await writeFile(runtimeFile, JSON.stringify({ root, processes }), { mode: 0o600 })
    console.log(`Native ${role} ready on ${port}; private login saved to runtime.json`)
  }
  await Promise.all(children.map(child => once(child, 'exit')))
} catch (error) { stop(); console.error(String(error)); process.exitCode = 1 }
