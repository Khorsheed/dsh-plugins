import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
for (const name of ['development', 'development-target']) {
  const runtime = JSON.parse(await readFile(new URL(`../lib/${name}/runtime.json`, import.meta.url), 'utf8'))
  const login = await fetch(runtime.url, { redirect: 'manual' })
  const cookie = login.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
  const rpc = async (method: string, args: object) => {
    const response = await fetch(new URL('/api/' + method, runtime.url), { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ type: 'client-request', rpcId: crypto.randomUUID(), method, payload: { args } }) })
    const result = (await response.json()).result
    if (!result.ok) throw Error(method + ': ' + result.error.code)
    return result.value
  }
  for (const [directory, title] of [['game', '演示游戏'], ['notes', '开发备忘']]) {
    const path = join(runtime.home, 'documents', directory!)
    await mkdir(path, { recursive: true })
    try { await writeFile(join(path, 'README.md'), `# ${title}\n\n独立开发实例中的验收项目。\n`, { flag: 'wx' }) } catch (e: any) { if (e.code !== 'EEXIST') throw e }
    const created = await rpc('workspace/create', { request: { path } })
    await rpc('workspace/rename', { request: { workspaceId: created.workspace.workspaceId, title } })
    if (created.created) await rpc('session/create', { request: { workspaceId: created.workspace.workspaceId } })
  }
  console.log('Prepared native workspaces:', name)
}
