import { mkdir, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import type { BrowserCheckResult, BrowserChecker } from '../src/checks.ts'
import { GameService } from '../src/store.ts'
import { gameToolDefinitions } from '../src/tools.ts'
import { readDestinations, stripDestinations } from '@khorsheed/dsh-client-ui-agent-nav/src/destination.ts'

/** A checker that answers whatever the spec queued, recording what it saw. */
class FakeChecker implements BrowserChecker {
  next: BrowserCheckResult = { failures: [], passed: 1 }
  runs: { files: string[]; tests: string[] }[] = []
  async run(files: Record<string, unknown>, tests: Record<string, string>): Promise<BrowserCheckResult> {
    this.runs.push({ files: Object.keys(files).sort(), tests: Object.keys(tests) })
    return this.next
  }
  async dispose(): Promise<void> {}
}

let dir: string
let workspace: string
let checker: FakeChecker
let store: GameService
let trashed: string[]
let failTrash = false
const session = (id = 's1'): Session => ({ id, header: { cwd: workspace } }) as unknown as Session

async function put(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, text)
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'game-store-'))
  workspace = join(dir, 'ws')
  await mkdir(workspace)
  checker = new FakeChecker()
  const ctx = { fs: { sandboxMode: undefined }, get: () => undefined } as unknown as Context
  trashed = []
  store = new GameService(ctx, { stateRoot: join(dir, 'state') }, { checker, writer: put, trash: async folder => {
    if (failTrash) throw new Error('磁盘不同')
    const to = join(dir, 'trash', String(trashed.length))
    await mkdir(join(dir, 'trash'), { recursive: true })
    await rename(folder, to)
    trashed.push(folder)
    return to
  } })
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

async function created() {
  const result = await store.create({ title: 'Lighthouse', pitch: '守住灯塔到天亮', elementTypes: '角色、敌人', artStyle: 'pixel' }, session())
  if (!result.ok) throw new Error(JSON.stringify(result))
  return result.project
}

describe('GameService', () => {
  it('only returns requested bindings and skips a missing or replaced manifest', async () => {
    const project = await created()
    await store.bind('other', project.id)
    await store.bind('unlisted', project.id)
    const row = { projectId: project.id, title: 'Lighthouse', current: null, candidate: null }
    expect(await store.boundProjects(['unknown', 'other', 's1', 's1'])).toEqual([
      { sessionId: 'other', ...row }, { sessionId: 's1', ...row },
    ])
    await store.bind('s1', null)
    expect(await store.boundProjects(['s1'])).toEqual([])
    expect(await store.boundProjects(['s1'], true)).toEqual([{ ...row, sessionId: '' }])
    expect(await store.boundProjects(['other'], true)).toEqual([{ ...row, sessionId: 'other' }])
    const file = join(project.root, 'game.json')
    const manifest = JSON.parse(await readFile(file, 'utf8'))
    await put(file, JSON.stringify({ ...manifest, id: 'replacement' }))
    expect(await store.boundProjects(['other'])).toEqual([])
    await rename(file, file + '.old')
    expect(await store.boundProjects(['other'])).toEqual([])
  })

  it('assigns a nested project to its closest registered workspace and serializes competing slider updates', async () => {
    const outer = await realpath(workspace)
    const nested = join(outer, 'nested')
    await mkdir(nested)
    const active = { ...session(), id: 'inner', header: { cwd: nested } } as Session
    const ctx = { get: () => ({
      list: () => [{ path: outer, sessionIds: ['outer'] }, { defaultEnvironmentId: 'nested-env', sessionIds: ['inner'] }],
      environments: { mainDirectory: (id: string) => id === 'nested-env' ? nested : undefined },
    }) }
    const games = new GameService(ctx as unknown as Context, { stateRoot: join(dir, 'state') }, { checker, writer: put })
    const project = await games.create({ title: 'Fog', pitch: 'p', elementTypes: '角色', artStyle: 'pixel' }, active)
    if (!project.ok) throw Error('Expected a project')
    const manifestPath = join(project.project.root, 'game.json')
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
    manifest.params = [{ key: 'speed', label: 'Speed', min: 1, max: 10, step: 1, value: 2 }]
    await put(manifestPath, JSON.stringify(manifest))
    expect(await games.workspaceGames('outer')).toEqual([])
    const writes = await Promise.all([3, 4].map(value => games.workspaceSetParam(active, project.project.id, 'speed', value, 2)))
    expect(writes.filter(result => result.ok)).toHaveLength(1)
    expect((await games.workspaceGames('inner'))[0]?.params[0]?.value).toBe(writes[0]?.ok ? 3 : 4)
  })

  it('refuses to create past the gate, then creates, binds and writes the first files', async () => {
    const refused = await store.create({ title: 'X' }, session())
    expect(refused).toMatchObject({ ok: false })
    expect('missing' in refused && refused.missing.length).toBe(3)

    const project = await created()
    expect(project.root).toBe(join(workspace, 'lighthouse'))
    expect((await store.boundProject('s1'))?.id).toBe(project.id)
    expect(JSON.parse(await readFile(join(project.root, 'game.json'), 'utf8'))).toMatchObject({ id: project.id, artStyle: 'pixel', autoConfirm: true })
    const view = await store.view(project.id)
    // The one-pager lives in game.json; no chapter restates it at creation.
    expect(view?.chapters[0]).toMatchObject({ id: 'pillars', status: 'todo', text: '' })
    expect(view?.chapters.find(c => c.id === 'core-loop')?.status).toBe('todo')
    expect(view?.hasEntry).toBe(false)

    const second = await store.create({ title: 'Lighthouse', pitch: 'p', elementTypes: '角色', artStyle: 'flat' }, session('s2'))
    expect(second.ok && second.project.root).toBe(join(workspace, 'lighthouse-2'))
  })

  it('reads the lightweight binding overview and unbinds', async () => {
    const project = await created()
    expect(await store.bindingOverview('s1')).toEqual({
      bound: { id: project.id, title: 'Lighthouse' },
      projects: [{ id: project.id, title: 'Lighthouse' }],
    })
    expect(await store.bindingOverview('s2')).toEqual({
      bound: null,
      projects: [{ id: project.id, title: 'Lighthouse' }],
    })
    expect(await store.bind('s1', null)).toEqual({ ok: true })
    expect((await store.bindingOverview('s1')).bound).toBeNull()
  })

  it('skips projects without an entry, deploys a passing turn, and skips an unchanged one', async () => {
    const project = await created()
    expect((await store.checkTurn(session(), 0, 2)).kind).toBe('skip')

    await put(join(project.root, 'index.html'), '<script type="module" src="src/main.js"></script>')
    await put(join(project.root, 'src/main.js'), 'window.dshGame = { ready: true, step() {}, input() {}, state() { return {} } }')
    await put(join(project.root, 'tests/move.test.js'), 'test("x", () => {})')
    await put(join(project.root, 'design/core-loop.md'), '# loop')
    const outcome = await store.checkTurn(session(), 0, 2)
    expect(outcome).toMatchObject({ kind: 'pass', deployed: { version: 1 } })
    expect(checker.runs[0]).toEqual({ files: ['_dsh/runtime.js', 'game.json', 'index.html', 'src/main.js'], tests: ['tests/move.test.js'] })

    const bundle = await store.bundle(project.id)
    expect(bundle.ok && Object.keys(bundle.bundle.files).sort()).toEqual(['_dsh/runtime.js', 'game.json', 'index.html', 'src/main.js'])
    expect((await store.view(project.id))?.chapters.find(c => c.id === 'playtest')?.text).toContain('v1 通过检查')

    // A design-doc edit is not a build change.
    await put(join(project.root, 'design/core-loop.md'), '# loop v2')
    expect((await store.checkTurn(session(), 0, 2)).kind).toBe('skip')
    expect(checker.runs).toHaveLength(1)
  })

  it('records failures, gives up at the cap, and keeps the play area on the last good version', async () => {
    const project = await created()
    await put(join(project.root, 'index.html'), '<p>hi</p>')
    expect((await store.checkTurn(session(), 0, 2)).kind).toBe('pass')

    await put(join(project.root, 'index.html'), '<p>broken</p>')
    await put(join(project.root, 'elements/a.json'), '{"id":"a","name":"甲","type":"道具"}')
    checker.next = { failures: [{ where: 'smoke', message: '运行报错' }], passed: 0 }
    const first = await store.checkTurn(session(), 0, 2)
    expect(first.kind).toBe('fail')
    if (first.kind !== 'fail') return
    expect(first.record.failures.map(f => f.where)).toEqual(['elements/a.json', 'smoke'])
    expect(first.record.gaveUp).toBeUndefined()

    const last = await store.checkTurn(session(), 2, 2)
    expect(last).toMatchObject({ kind: 'fail', record: { gaveUp: true } })
    // Given up on this exact build: the next turn does not re-run it.
    expect((await store.checkTurn(session(), 0, 2)).kind).toBe('skip')
    expect((await store.view(project.id))?.current?.version).toBe(1)
  })

  it('keeps a poster per version, never another build\'s', async () => {
    const project = await created()
    await put(join(project.root, 'index.html'), '<p>v1</p>')
    checker.next = { failures: [], passed: 1, screenshot: Buffer.from('poster-one').toString('base64') }
    await store.checkTurn(session(), 0, 2)
    await put(join(project.root, 'index.html'), '<p>broken</p>')
    checker.next = { failures: [{ where: 'smoke', message: 'boom' }], passed: 0, screenshot: Buffer.from('broken').toString('base64') }
    await store.checkTurn(session(), 0, 2)
    const one = await store.checkShot(project.id, 1)
    expect(one.ok && Buffer.from(one.webp, 'base64').toString()).toBe('poster-one')
    expect((await store.checkShot(project.id, 2)).ok).toBe(false)
  })

  it('leaves a candidate when auto-confirm is off, and confirm promotes it', async () => {
    const project = await created()
    expect(await store.setAutoConfirm(project.id, false, session())).toEqual({ ok: true })
    await put(join(project.root, 'index.html'), '<p>hi</p>')
    expect(await store.checkTurn(session(), 0, 2)).toMatchObject({ kind: 'pass', deployed: null, candidate: { version: 1 } })
    expect((await store.bundle(project.id)).ok).toBe(false)
    expect(await store.confirm(project.id, session())).toEqual({ ok: true, version: 1 })
    expect((await store.view(project.id))).toMatchObject({ current: { version: 1 }, candidate: null })
  })

  it('names the elements a candidate changed and added against the live version', async () => {
    const made = await store.create({ runtime: '3d', title: 'Hills', pitch: '在山里找东西', elementTypes: '角色、敌人', artStyle: 'ink' }, session())
    if (!made.ok) throw new Error(JSON.stringify(made))
    const project = made.project
    await put(join(project.root, 'index.html'), '<p>hi</p>')
    const fox = (look: object) => JSON.stringify([{ id: 'fox', name: '狐', type: '角色', look }, { id: 'tree', name: '树', type: '敌人' }])
    const recipe = { kind: 'parts3d', base: 'quadruped', parts: [{ type: 'tail', count: 1 }], palette: {}, motion: {} }
    await put(join(project.root, 'elements/a.json'), fox(recipe))
    await store.checkTurn(session(), 0, 2)
    expect((await store.view(project.id))?.candidateDiff).toBeNull()

    expect(await store.setAutoConfirm(project.id, false, session())).toEqual({ ok: true })
    const base = await store.turnBaseline('s1')
    await put(join(project.root, 'elements/a.json'), fox({ ...recipe, parts: [{ type: 'tail', count: 9 }] }))
    await put(join(project.root, 'elements/b.json'), JSON.stringify({ id: 'rock', name: '石', type: '敌人' }))
    expect(await store.checkTurn(session(), 0, 2)).toMatchObject({ kind: 'pass', candidate: { version: 2 } })
    expect((await store.view(project.id))?.candidateDiff).toEqual({ changed: ['fox'], added: ['rock'] })

    // The turn report carries the 3D look before and after, for the card's side-by-side.
    const report = await store.recordTurn('s1', 4, base!)
    const fx = report?.elements.find(e => e.id === 'fox')
    expect(fx?.what).toBe('look')
    expect(JSON.parse(fx!.looks!.after).parts[0].count).toBe(9)
    expect(JSON.parse(fx!.looks!.before!).parts[0].count).toBe(1)
  })

  it('deletes a project to the trash or only from the list, behind its guards', async () => {
    const exists = (p: string) => stat(p).then(() => true, () => false)
    const one = await created()
    // Only from the list: the folder stays, the row and the binding go.
    expect(await store.deleteProject(one.id, 'forget', session())).toEqual({ ok: true })
    expect(await exists(join(one.root, 'game.json'))).toBe(true)
    expect(await store.boundProject('s1')).toBeUndefined()
    expect((await store.listProjects()).some(p => p.id === one.id)).toBe(false)

    const two = await created()
    await store.bind('s2', two.id)
    // A folder that no longer holds this project is never trashed.
    const manifest = await readFile(join(two.root, 'game.json'), 'utf8')
    await writeFile(join(two.root, 'game.json'), manifest.replace(two.id, 'g_other'))
    expect(await store.deleteProject(two.id, 'trash', session())).toEqual({ ok: false, error: 'not-a-project' })
    await writeFile(join(two.root, 'game.json'), manifest)
    // Nor the calling session's own workspace.
    expect(await store.deleteProject(two.id, 'trash', ({ id: 's1', header: { cwd: two.root } }) as unknown as Session)).toEqual({ ok: false, error: 'is-workspace' })
    // A failed move changes nothing.
    failTrash = true
    expect(await store.deleteProject(two.id, 'trash', session())).toEqual({ ok: false, error: 'trash-failed', reason: '磁盘不同' })
    failTrash = false
    expect((await store.listProjects()).some(p => p.id === two.id)).toBe(true)
    // To the trash: folder moved, row and every binding gone.
    const done = await store.deleteProject(two.id, 'trash', session())
    expect(done).toMatchObject({ ok: true, trashedTo: join(dir, 'trash', '0') })
    expect(trashed).toEqual([two.root])
    expect(await exists(two.root)).toBe(false)
    expect(await store.boundProject('s1')).toBeUndefined()
    expect(await store.boundProject('s2')).toBeUndefined()
    expect(await store.deleteProject(two.id, 'trash', session())).toEqual({ ok: false, error: 'not-found' })
  })

  it('adopts an existing folder and logs play sessions', async () => {
    const root = join(workspace, 'old')
    await put(join(root, 'game.json'), JSON.stringify({ id: 'g_old', title: '旧游戏' }))
    const adopted = await store.adopt(root)
    expect(adopted).toMatchObject({ ok: true, project: { id: 'g_old', title: '旧游戏' } })
    expect(await store.adopt(join(workspace, 'none'))).toEqual({ ok: false, error: 'not-found' })
    await store.logPlay('g_old', { version: 2, seconds: 40, errors: ['boom'] }, session())
    expect((await store.view('g_old'))?.chapters.find(c => c.id === 'playtest')?.text).toContain('试玩 v2 40 秒，报错 1 次：boom')
  })
})

describe('game_publish', () => {
  const publish = async (id = 's1'): Promise<string> => {
    const tool = gameToolDefinitions(store).find(d => d.name === 'game_publish')!
    const run = tool.execute as unknown as (args: object, exec: object) => Promise<string>
    return run({}, { agent: { session: session(id) } })
  }

  it('cuts a version mid-turn, and never gives a failing build up', async () => {
    expect(await publish()).toContain('还没有游戏项目')
    const project = await created()
    expect(await publish()).toContain('还没有 index.html')

    await put(join(project.root, 'index.html'), '<p>hi</p>')
    expect(await publish()).toContain('v1 通过检查（1 个用例），已进试玩区')
    expect((await store.view(project.id))?.current).toMatchObject({ version: 1, by: 'agent' })
    expect(await publish()).toContain('没有新改动：这一版已经检查过，试玩区是 v1')
    expect(checker.runs).toHaveLength(1)

    await put(join(project.root, 'index.html'), '<p>broken</p>')
    checker.next = { failures: [{ where: 'smoke', message: '运行报错' }], passed: 0 }
    const failed = await publish()
    expect(failed).toContain('没通过检查，没有发版（试玩区仍是 v1）')
    expect(failed).toContain('- smoke：运行报错')
    // An explicit publish has no fix cap: the end-of-turn loop still gets to check this build.
    expect((await store.checkTurn(session(), 0, 2)).kind).toBe('fail')
  })

  it('reports a candidate when auto-confirm is off', async () => {
    const project = await created()
    await store.setAutoConfirm(project.id, false, session())
    await put(join(project.root, 'index.html'), '<p>hi</p>')
    expect(await publish()).toContain('v1 通过检查，作为候选等用户在右栏确认')
  })
})

describe('working changes and who published', () => {
  it('finds files anyone changed against the live version, and tags each version with its publisher', async () => {
    const project = await created()
    await put(join(project.root, 'index.html'), '<p>v1</p>')
    await put(join(project.root, 'src/main.js'), 'window.dshGame = { ready: true }')
    let changes = await store.changes(project.id)
    expect(changes).toMatchObject({ ok: true, against: null, hasEntry: true, busy: 'recent' })
    expect(changes.ok && changes.files.map(f => f.path).sort()).toEqual(['game.json', 'index.html', 'src/main.js'])

    expect((await store.checkTurn(session(), 0, 2)).kind).toBe('pass')
    expect((await store.view(project.id))?.current?.by).toBe('turn')
    changes = await store.changes(project.id)
    expect(changes).toMatchObject({ ok: true, against: 1, count: 0, failed: null })

    // A CLI member writes a file and adds another, outside any turn; a design note is not a build change.
    await put(join(project.root, 'src/main.js'), 'window.dshGame = { ready: true, step() {} }')
    await put(join(project.root, 'src/scenes.js'), 'export {}')
    await put(join(project.root, 'design/core-loop.md'), '# loop')
    changes = await store.changes(project.id)
    expect(changes.ok && changes.files).toEqual([{ path: 'src/main.js', kind: 'changed' }, { path: 'src/scenes.js', kind: 'added' }])

    // A failing check after the newest change is reported on the bar; the user's next pass is tagged as theirs.
    checker.next = { failures: [{ where: 'smoke', message: '运行报错' }], passed: 0 }
    expect(await store.commit(project.id, session())).toMatchObject({ ok: true, kind: 'failed' })
    expect((await store.changes(project.id))).toMatchObject({ ok: true, failed: [{ where: 'smoke', message: '运行报错' }] })
    checker.next = { failures: [], passed: 1 }
    expect(await store.commit(project.id, session())).toEqual({ ok: true, kind: 'deployed', version: 2 })
    const view = await store.view(project.id)
    expect(view?.versions.map(v => [v.version, v.by])).toEqual([[2, 'user'], [1, 'turn']])
    expect(await store.changes(project.id)).toMatchObject({ ok: true, against: 2, count: 0 })
  })

  it('reports a running turn on a bound session as busy', async () => {
    const project = await created()
    await put(join(project.root, 'index.html'), '<p>v1</p>')
    store.setTurnActive('s1', true)
    expect(await store.changes(project.id)).toMatchObject({ ok: true, busy: 'turn' })
    store.setTurnActive('s1', false)
    expect(await store.changes(project.id)).toMatchObject({ ok: true, busy: 'recent' })
  })
})

describe('content data', () => {
  it('ships design JSON in the build, keeps design prose out, and fails the check on broken JSON', async () => {
    const project = await created()
    await put(join(project.root, 'index.html'), '<p>v1</p>')
    await put(join(project.root, 'design/scenes/a.json'), '{ "id": "a",')
    await put(join(project.root, 'design/levels.md'), '# 关卡')
    const failed = await store.checkTurn(session(), 0, 2)
    expect(failed.kind === 'fail' && failed.record.failures).toEqual([{ where: 'design/scenes/a.json', message: expect.stringContaining('不是合法的 JSON') }])
    await put(join(project.root, 'design/scenes/a.json'), '{ "id": "a" }')
    expect((await store.checkTurn(session(), 0, 2)).kind).toBe('pass')
    expect(await store.workingFile(project.id, 'design/scenes/a.json')).toMatchObject({ ok: true })
    expect(await store.workingFile(project.id, 'design/levels.md')).toMatchObject({ ok: false })
  })
})

describe('content schema', () => {
  it('checks references against design/schema.json when the project declares one', async () => {
    const project = await created()
    await put(join(project.root, 'index.html'), '<p>v1</p>')
    await put(join(project.root, 'design/rooms.json'), JSON.stringify({ rooms: [{ id: 'hall', links: ['cellar'] }] }))
    await put(join(project.root, 'design/schema.json'), JSON.stringify({
      schema: 1, ids: { room: { from: 'design/rooms.json#rooms[].id' } }, refs: { 'design/rooms.json#rooms[].links[]': 'room' },
    }))
    const failed = await store.checkTurn(session(), 0, 2)
    expect(failed.kind === 'fail' && failed.record.failures).toEqual([{ where: 'design/rooms.json › rooms[0].links[0]', message: '「cellar」不是已有的 room' }])
    await put(join(project.root, 'design/rooms.json'), JSON.stringify({ rooms: [{ id: 'hall', links: ['cellar'] }, { id: 'cellar', links: [] }] }))
    expect((await store.checkTurn(session(), 0, 2)).kind).toBe('pass')
  })
})

describe('model looks', () => {
  it('fails the check when a glTF look points at a file the project does not have', async () => {
    const result = await store.create({ title: 'Models', pitch: 'p', elementTypes: '角色', artStyle: 'ink', runtime: '3d' }, session())
    if (!result.ok) throw new Error(JSON.stringify(result))
    const root = result.project.root
    await put(join(root, 'index.html'), '<p>3d</p>')
    await put(join(root, 'elements/yumin.json'), JSON.stringify({ id: 'yumin', name: '羽民', type: '角色', look: { kind: 'gltf', src: 'assets/yumin.glb' } }))
    const failed = await store.checkTurn(session(), 0, 2)
    expect(failed.kind === 'fail' && failed.record.failures.map(f => f.message)).toEqual([expect.stringContaining('assets/yumin.glb，项目里没有这个文件')])
    await put(join(root, 'assets/yumin.glb'), 'glb')
    expect((await store.checkTurn(session(), 0, 2)).kind).toBe('pass')
    const file = await store.workingFile(result.project.id, 'assets/yumin.glb')
    expect(file).toEqual({ ok: true, file: { type: 'model/gltf-binary', b64: Buffer.from('glb').toString('base64') } })
    expect(await store.workingFile(result.project.id, '../outside.glb')).toMatchObject({ ok: false })
    expect(await store.workingFile(result.project.id, '.game/checks.json')).toMatchObject({ ok: false })
  })
})

describe('live version polling', () => {
  it('reports none, then the version the agent published, with who and when', async () => {
    expect(await store.liveVersion('nobody')).toBeNull()
    const project = await created()
    expect(await store.liveVersion('s1')).toEqual({ projectId: project.id, version: 0, kind: 'none', at: null })
    await put(join(project.root, 'index.html'), '<p>v1</p>')
    await store.checkTurn(session(), 0, Number.POSITIVE_INFINITY, 'agent')
    expect(await store.liveVersion('s1')).toMatchObject({ projectId: project.id, version: 1, kind: 'deployed', by: 'agent' })
  })
})

describe('publishing takes the user to the result', () => {
  const publish = async (args: object = {}): Promise<string> => {
    const tool = gameToolDefinitions(store).find(d => d.name === 'game_publish')!
    return (tool.execute as unknown as (a: object, e: object) => Promise<string>)(args, { agent: { session: session('s1') } })
  }

  it('names where the version landed: what it changed, play when code or nothing comparable changed; never claims the tab opened', async () => {
    const project = await created()
    await put(join(project.root, 'index.html'), '<p>v1</p>')
    await put(join(project.root, 'elements/a.json'), JSON.stringify([{ id: 'fox', name: '九尾狐', type: '角色' }, { id: 'bi', name: '毕方', type: '角色' }]))
    // A first version has nothing to compare with: play.
    const first = await publish()
    expect(stripDestinations(first)).toContain('用户在右栏游戏页签的「试玩」能看到')
    expect(first).not.toContain('右栏会打开')
    expect(readDestinations(first)).toEqual([{ id: `game:${project.id}:v1`, kind: 'game', params: { projectId: project.id, view: 'play' }, label: 'v1 已上线', follow: 'always' }])

    // Only one element changed: its page, named in the label.
    await put(join(project.root, 'elements/a.json'), JSON.stringify([{ id: 'fox', name: '九尾狐', type: '角色', hp: 3 }, { id: 'bi', name: '毕方', type: '角色' }]))
    const second = await publish()
    expect(second).toContain('「元素」里的「九尾狐」')
    expect(readDestinations(second)[0]).toMatchObject({ params: { projectId: project.id, view: 'elements', elementId: 'fox' }, label: 'v2：改了九尾狐' })

    // Two elements and some code: the elements it touched win — the grid. A note becomes the card's words.
    await put(join(project.root, 'elements/a.json'), JSON.stringify([{ id: 'fox', name: '九尾狐', type: '角色', hp: 4 }, { id: 'bi', name: '毕方', type: '角色', hp: 1 }]))
    await put(join(project.root, 'index.html'), '<p>v3</p>')
    const third = await publish({ note: '看看毕方的翅膀' })
    expect(readDestinations(third)[0]).toMatchObject({ params: { view: 'elements' }, label: '看看毕方的翅膀' })
    expect(readDestinations(third)[0]?.params).not.toHaveProperty('elementId')
    // Code only: play.
    await put(join(project.root, 'index.html'), '<p>v4</p>')
    const fourth = await publish({})
    expect(readDestinations(fourth)[0]).toMatchObject({ params: { view: 'play' } })
    // The place is no longer the agent's to pick: show is gone from the tool.
    const tool = gameToolDefinitions(store).find(d => d.name === 'game_publish')!
    expect(Object.keys((tool as unknown as { parameters: { properties: Record<string, unknown> } }).parameters.properties)).toEqual(['note'])
  })

  it('game_open names the project it switched to as the play area', async () => {
    const project = await created()
    const open = gameToolDefinitions(store).find(d => d.name === 'game_open')!
    const answer = await (open.execute as unknown as (a: object, e: object) => Promise<string>)({ project: project.id }, { agent: { session: session('s1') } })
    expect(readDestinations(answer)).toEqual([expect.objectContaining({ kind: 'game', params: { projectId: project.id, view: 'play' } })])
  })

  it('lists elements newest first by their file\'s last change', async () => {
    const project = await created()
    await put(join(project.root, 'elements/old.json'), JSON.stringify({ id: 'old', name: '旧', type: '角色' }))
    await new Promise(r => setTimeout(r, 20))
    await put(join(project.root, 'elements/new.json'), JSON.stringify({ id: 'new', name: '新', type: '角色' }))
    const view = await store.view(project.id)
    const at = (id: string): number => view?.elements.find(e => e.id === id)?.updatedAt ?? 0
    expect(at('new')).toBeGreaterThan(at('old'))
  })
})
