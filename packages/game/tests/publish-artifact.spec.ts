import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const packageRoot = fileURLToPath(new URL('..', import.meta.url))

const driver = `
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import { dirname, join } from 'node:path'

const [entry, root, mode] = process.argv.slice(1)
if (mode === 'no-url') {
  const target = import.meta.resolve(entry)
  registerHooks({ load(url, context, next) {
    const loaded = next(url, context)
    return url === target
      ? { ...loaded, source: 'import.meta.url = undefined;\\n' + Buffer.from(loaded.source).toString('utf8') }
      : loaded
  } })
}

const { GameService } = await import(entry)
const { gameToolDefinitions } = await import('./lib/types/tools.js')
const put = async (path, content) => {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, content)
}
const store = new GameService({ get: () => undefined }, { stateRoot: join(root, 'state') }, {
  writer: put,
  checker: {
    async run(files) {
      for (const path of ['_dsh/dsh3d.js', '_dsh/three.module.js', '_dsh/addons/loaders/GLTFLoader.js']) {
        assert.ok(files[path]?.text, 'missing runtime file: ' + path)
      }
      return { passed: 1, failures: [] }
    },
    async dispose() {},
  },
})
const agent = { session: { id: 'fixture', header: { cwd: root } } }
const call = (name, args) => gameToolDefinitions(store).find(tool => tool.name === name).execute(args, { agent })
const path = join(root, 'project')
await put(join(path, 'game.json'), JSON.stringify({
  id: 'fixture', title: 'Fixture', pitch: 'Fixture', artStyle: 'flat',
  elementTypes: ['角色'], runtime: { kit: '3d-three', version: 1 },
}))
await put(join(path, 'index.html'), '<canvas></canvas>')
assert.match(await call('game_open', { path }), /fixture/)
assert.match(await call('game_publish', {}), /v1.*已进试玩区/)
assert.equal((await store.view('fixture')).current.version, 1)
`

it.each([
  ['./lib/types/store.js', 'native'],
  ['./lib/index.js', 'no-url'],
])('publishes a 3D fixture through %s (%s)', (entry, mode) => {
  const root = mkdtempSync(join(tmpdir(), 'game-publish-artifact-'))
  try {
    expect(() => execFileSync(process.execPath, ['--input-type=module', '-e', driver, entry, root, mode], {
      cwd: packageRoot, encoding: 'utf8',
    })).not.toThrow()
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
