/** Two real DSH hosts, isolated profiles and a deterministic model adapter. */
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const pkg = resolve(import.meta.dirname, '..'),
  harness = process.env.DSH_HARNESS ?? join(homedir(), 'code/deepseek-harness')
// Test profiles link back to these packages. Keep them outside the packer's lib tree.
const base = resolve(pkg, '../../scratch-machine-task-lab')
await mkdir(base, { recursive: true })
const root = await mkdtemp(join(base, 'run-'))
const children = new Set<ReturnType<typeof spawn>>()
async function launch(port: number, name: string) {
  const home = join(root, name),
    profile = join(home, 'profiles', 'task-lab'),
    patch = join(profile, 'cordis.patch.yml'),
    workspace = join(home, 'project')
  await mkdir(profile, { recursive: true })
  await mkdir(join(workspace, 'packages', 'room'), { recursive: true })
  const version = name + '-' + crypto.randomUUID()
  await writeFile(join(workspace, 'packages', 'room', 'package.json'), JSON.stringify({ version }))
  const deps = {
    '@khorsheed/dsh-room': 'link:' + resolve(pkg, '../room'),
    '@khorsheed/dsh-collaboration': 'link:' + pkg,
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
    - id: task-model
      name: ${JSON.stringify(join(import.meta.dirname, 'task-model.mjs'))}
- id: ui-settings-general
  config:
    welcomeNoticeVersion: '2026-09-28.1'
- id: ui-settings-models
  config:
    credentialOnboarding: false
- id: agent-default-model
  config:
    provider: task-lab
    model: test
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
        join(harness, 'apps/cli/lib/bin.js'),
        '--profile',
        'task-lab',
        '--host',
        '127.0.0.1',
        '--port',
        String(port),
        '--no-open',
      ],
      { cwd: pkg, env: { ...process.env, DSH_HOME: home }, stdio: ['ignore', 'pipe', 'pipe'] },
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
    return { call, rpc, login, origin, proc, workspace, version, safeLog }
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
async function verifyHistoryUI(login: string, sourceSession: string, expected: string) {
  const require = createRequire(new URL('../../game/package.json', import.meta.url))
  const browser = await require('puppeteer-core').launch({
    executablePath: process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    headless: true,
  })
  try {
    const page = await browser.newPage()
    await page.setViewport({ width: 1440, height: 1000 })
    await page.evaluateOnNewDocument('globalThis.__name = value => value')
    await page.goto(login, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('[aria-label="插件"]')
    await page.click('[aria-label="插件"]')
    await page.waitForSelector('[aria-label="查看 开发机连接"]')
    await page.click('[aria-label="查看 开发机连接"]')
    await page.waitForSelector('[data-collaboration-manager]')
    await page.waitForFunction(() =>
      [...document.querySelectorAll('button')].some((el) => el.textContent === '任务历史 →'),
    )
    const trigger = '[aria-label="Cloud的更多操作"]'
    await page.click(trigger)
    await page.waitForSelector('[role=menuitem]')
    const renameItem = await page.evaluateHandle(() =>
      [...document.querySelectorAll<HTMLButtonElement>('[role=menuitem]')].find(el => el.textContent === '重命名')!,
    )
    assert.equal(await renameItem.evaluate((el: HTMLElement) => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)')
    await renameItem.asElement()!.click()
    const editor = '[aria-label="连接新名称"]'
    await page.waitForSelector(editor)
    for (const width of [1440, 390]) {
      await page.setViewport({ width, height: 950 })
      const fits = await page.$eval(editor, (el: HTMLInputElement) => {
        const card = el.closest('section')!.getBoundingClientRect()
        return [el, ...el.form!.querySelectorAll('button')].every(ctrl => {
          const rect = ctrl.getBoundingClientRect()
          return rect.width > 0 && rect.left >= card.left && rect.right <= card.right
        }) && el.offsetWidth <= 260
      })
      assert(fits, 'rename editor and both actions must fit the card')
    }
    await page.focus(editor)
    await page.keyboard.press('Escape')
    await page.waitForSelector(editor, {hidden:true})
    await page.setViewport({ width: 1440, height: 1000 })
    await page.evaluate(() =>
      [...document.querySelectorAll('button')].find((el) => el.textContent === '任务历史 →')!.click(),
    )
    const search = 'input[placeholder="短 ID 或完整 ID"]'
    await page.waitForSelector(search)
    for (const width of [1440, 390]) {
      await page.setViewport({ width, height: 950 })
      const filters = await page.$$eval('label select', (selects: HTMLSelectElement[]) =>
        selects
          .filter((el) => /发出者|接收者/.test(el.parentElement?.textContent ?? ''))
          .map((el) => ({ pad: getComputedStyle(el).paddingRight, arrow: getComputedStyle(el).backgroundPositionX })),
      )
      assert.equal(filters.length, 2)
      for (const filter of filters) {
        assert.equal(filter.pad, '32px')
        assert.match(filter.arrow, /12px/)
      }
    }
    await page.setViewport({ width: 1440, height: 1000 })
    await page.type(search, sourceSession)
    await page.waitForFunction(() => document.body.innerText.includes('1 个会话'))
    await page.evaluate(() => {
      const row = [...document.querySelectorAll('button')].find((el) => el.querySelector('time'))
      if (!row) throw Error('missing session')
      row.click()
    })
    await page.waitForFunction((text: string) => document.body.innerText.includes(text), {}, expected)
    assert(
      (await page.evaluate(() => document.body.innerText)).includes('Read the version in packages/room/package.json'),
    )
    console.log('Verified history search, request and reply, plus dropdown insets at desktop and phone widths.')
  } finally {
    await browser.close()
  }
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
      (await cloud.call('/api/collaboration.task-history', { method: 'peers' })).peers.length === 1 ? true : undefined,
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
  const ask = async (h: typeof mac, ws: string, source: any, name: string, expected: string) => {
    const { sessionId } = await h.rpc('session/create', { request: { workspaceId: ws } })
    const result = await h.rpc('room/invite', {
      request: {
        sessionId,
        provider: 'dsh-workspace-reader',
        machineId: source.id,
        name,
        firstTask: 'Read the version in packages/room/package.json',
      },
    })
    assert(result.ok, JSON.stringify(result.error))
    const detail = async () =>
      h.call('/api/collaboration.task-history', {
        method: 'history',
        id: source.id,
        filter: { group: 'out/' + sessionId },
      })
    const row: any = await until(async () => {
      const records = (await detail()).details
      const record = records?.find((r: any) => r.task.operation === 'message' && r.receipt?.finishedAt)
      if (record?.receipt.error) throw Error(record.receipt.error)
      return record
    }, 'version reply')
    assert(row.receipt.reply.includes(expected), 'reply did not contain target workspace version')
    await until(async () => {
      const state = await h.rpc('room/getState', { request: { sessionId } })
      return state.ok && state.value.latestSpeechSeq !== undefined ? true : undefined
    }, 'member speech in originating Room')
    return { sessionId, execution: row.receipt.sessionId, detail }
  }
  const first = await ask(cloud, cloudWs, source, 'mac-reader', mac.version)
  console.log('Verified cloud Room invitation, native Mac session and workspace-file reply.')
  const old = mac.proc,
    closed = once(old, 'exit')
  old.kill('SIGTERM')
  await closed
  mac = await left.start()
  await delay(4500)
  const follow = await cloud.rpc('room/postMessage', {
    request: { sessionId: first.sessionId, text: '@mac-reader Read packages/room/package.json again' },
  })
  assert(follow.ok, JSON.stringify(follow.error))
  await until(async () => {
    const records = (await first.detail()).details.filter(
      (r: any) => r.task.operation === 'message' && r.receipt?.reply?.includes(mac.version),
    )
    return records.length === 2 && records.every((r: any) => r.receipt.sessionId === first.execution) ? true : undefined
  }, 'same session after restart')
  console.log('Verified reconnection and conversation continuity after receiver restart.')
  await cloud.call('/api/collaboration.task-history', { method: 'set-workspace', id: source.id, workspaceId: cloudWs })
  const cloudSource = await machine(mac)
  await ask(mac, macWs, cloudSource, 'cloud-reader', cloud.version)
  console.log('Verified reverse invitation and actual workspace reply.')
  if (process.env.MACHINE_TASK_BROWSER === '1') await verifyHistoryUI(mac.login, first.sessionId, mac.version)
} finally {
  for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM')
}
