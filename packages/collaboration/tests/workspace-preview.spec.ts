import { mkdtemp, mkdir, writeFile, symlink, rm, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { workspacePreview } from '../src/access/workspace-preview.ts'

it.skipIf(!['darwin', 'linux'].includes(process.platform))('previews a real workspace file and keeps reads tied to the member root and session', async () => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'dsh-member-preview-')))
  try {
    const root = join(base, 'project')
    await mkdir(root)
    await writeFile(join(root, 'notes.txt'), 'first\nsecond\n')
    await writeFile(join(base, 'private.txt'), 'other workspace')
    await symlink(base, join(root, 'link'))
    const read = async (path: string, session = 'shared', method = 'read') => {
      const name = 'workspaceFiles/' + method
      return workspacePreview(new Request('http://localhost/api/' + name, { method: 'POST',
        body: JSON.stringify({ type: 'client-request', rpcId: 'test', method: name, payload: { args: { workspaceFileScopeId: session, path, range: { offset: 2, limit: 1 }, options: {} } } }) }), [{ path: root, sessionIds: ['shared'] }])
    }
    expect((await (await read('notes.txt')).json()).result.value.text).toBe('second')
    for (const path of ['../private.txt', 'link/private.txt']) expect((await (await read(path)).json()).result.ok).toBe(false)
    expect((await (await read('notes.txt', 'different')).json()).result.ok).toBe(false)
    const bytes = await (await read('notes.txt', 'shared', 'readBytes')).formData()
    expect(await (bytes.get('bytes-0') as Blob).text()).toBe('first\nsecond\n')
  } finally { await rm(base, { recursive: true, force: true }) }
})
