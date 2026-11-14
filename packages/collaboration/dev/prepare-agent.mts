import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { createRequire } from 'node:module'
const yaml = createRequire(new URL('../../../package.json', import.meta.url))('yaml')
const repo = resolve(import.meta.dirname, '../../..')
const source = process.env.COLLABORATION_AGENT_HOME ?? join(homedir(), '.dsh/local-agent/kimi')
const endpoint = JSON.parse(await readFile(join(source, 'endpoint-auth.json'), 'utf8'))
if (!endpoint.apiKey) throw Error('The existing Kimi endpoint is not configured')
for (const name of ['development', 'development-target']) {
  const runtime = JSON.parse(await readFile(new URL(`../lib/${name}/runtime.json`, import.meta.url), 'utf8'))
  const profile = join(runtime.home, 'profiles/collaboration-dev')
  const manifest = JSON.parse(await readFile(join(profile, 'package.json'), 'utf8'))
  for (const pkg of ['local-agent', 'local-agent-kimi', 'room']) {
    const id = '@khorsheed/dsh-' + pkg
    manifest.dependencies[id] = 'link:' + join(repo, 'packages', pkg)
    if (!manifest.dsh.profile.bundles.includes(id)) manifest.dsh.profile.bundles.push(id)
  }
  await writeFile(join(profile, 'package.json'), JSON.stringify(manifest))
  const patch = yaml.parse(await readFile(join(profile, 'cordis.patch.yml'), 'utf8'))
  const upsert = (row: any) => {
    const index = patch.findIndex((value: any) => value.id === row.id)
    if (index >= 0) patch[index] = row; else patch.push(row)
  }
  upsert({ id: 'llm-pi-ai', config: { providers: { 'kimi-coding': { displayName: 'Kimi 验收', apiKeyEnv: 'COLLABORATION_ACCEPTANCE_KIMI', baseURL: endpoint.baseUrl ?? 'https://api.kimi.com/coding/v1', models: [{ id: 'k3-256k', maxTokens: 8192 }] } } } })
  upsert({ id: 'agent-default-model', config: { provider: 'kimi-coding', model: 'k3-256k', reasoningEffort: 'low' } })
  upsert({ id: 'local-agent-kimi', config: { model: 'k3.1-pro' } })
  const presetIndex = patch.findIndex((row: any) => row.insert?.some((child: any) => child.id === 'preset-collaboration-acceptance'))
  if (presetIndex >= 0) patch.splice(presetIndex, 1)
  patch.push({ insert: [{
    id: 'preset-collaboration-acceptance', name: '@deepseek-ai/dsh-agent-preset', config: {
      id: 'collaboration-acceptance', name: '开发验收', order: 2,
      plugins: [
        { id: 'persona', name: '@deepseek-ai/dsh-persona', config: { prefix: 'You are a coding agent. Work in the selected session workspace. Use the existing Room tools only when the user requests ongoing collaboration.' } },
        { id: 'tool-bash', name: '@deepseek-ai/dsh-tool-bash' },
        { id: 'tool-fs', name: '@deepseek-ai/dsh-tool-fs' },
        { id: 'tool-fs-search', name: '@deepseek-ai/dsh-tool-fs-search', config: { sampleOverCapGlobResults: false } },
        { id: 'room-tool', name: '@khorsheed/dsh-room/tool' },
        { id: 'tool-subagent-kimi', name: '@khorsheed/dsh-local-agent-kimi/tool' },
      ],
    },
  }] })
  await writeFile(join(profile, 'cordis.patch.yml'), yaml.stringify(patch))
  const scoped = join(runtime.home, 'local-agent/kimi')
  await mkdir(scoped, { recursive: true, mode: 0o700 })
  await writeFile(join(scoped, 'endpoint-auth.json'), JSON.stringify(endpoint), { mode: 0o600 })
  await writeFile(join(scoped, 'models.json'), await readFile(join(source, 'models.json')), { mode: 0o600 })
  const login = await fetch(runtime.url, { redirect: 'manual' })
  const cookie = login.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
  const response = await fetch(new URL('/api/credentials/set', runtime.url), { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ type: 'client-request', rpcId: crypto.randomUUID(), method: 'credentials/set', payload: { args: { ref: 'COLLABORATION_ACCEPTANCE_KIMI', value: endpoint.apiKey } } }) })
  if (!(await response.json()).result.ok) throw Error('Could not save the isolated model credential')
  console.log('Prepared real model and existing Room/local-agent packages:', name)
}
