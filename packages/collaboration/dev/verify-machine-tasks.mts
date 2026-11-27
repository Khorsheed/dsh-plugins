/** Two real DSH hosts sharing their local Room catalogs over the paired connection. */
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
  await mkdir(workspace, { recursive: true })
  const deps = {
    '@khorsheed/dsh-room': 'link:' + resolve(pkg, '../room'),
    '@khorsheed/dsh-collaboration': 'link:' + pkg,
    '@khorsheed/dsh-local-agent': 'link:' + resolve(pkg, '../local-agent'),
    '@khorsheed/dsh-local-agent-codex': 'link:' + resolve(pkg, '../local-agent-codex'),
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
async function verifyHistoryUI(login: string) {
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
    console.log('Verified the history filters and dropdown insets at desktop and phone widths.')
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
  const checkCatalog = async (receiver: typeof mac, offered: typeof source) => {
    const local = await receiver.rpc('room/listProviders', { request: {} })
    assert(local.providers.some((row: {provider: string}) => row.provider === 'codex-local'), 'missing real local-agent provider')
    assert.deepEqual(offered.providers.map(({ directory, ...row }: { directory?: unknown }) => row), local.providers)
    assert.equal(offered.cwd, receiver.workspace)
    assert.deepEqual(offered.presets, local.presets)
    assert.equal(offered.canInvite, false)
  }
  await checkCatalog(mac, source)
  const old = mac.proc, closed = once(old, 'exit')
  old.kill('SIGTERM')
  await closed
  mac = await left.start()
  await cloud.call('/api/collaboration.task-history', { method: 'set-workspace', id: source.id, workspaceId: cloudWs })
  await checkCatalog(cloud, await machine(mac))
  console.log('Verified native Room catalogs in both directions and reconnection after restart.')
  if (process.env.MACHINE_TASK_BROWSER === '1') await verifyHistoryUI(mac.login)
} finally {
  for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM')
}
