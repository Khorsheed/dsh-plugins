import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { setTimeout as sleep } from 'node:timers/promises'
import type { seed } from './seed.mts'

// Reuse the workspace's existing browser test dependency.
const { chromium } = createRequire(new URL('../../packages/client-session-title-edit/package.json', import.meta.url))('playwright')
type Fixture = {
  origin: string
  cookie: string
  extra: { sessionId: string, title: string }[]
  places: Awaited<ReturnType<typeof seed>>
  rpc(method: string, args: object): Promise<any>
}

async function until(check: () => boolean | Promise<boolean>, label: string) {
  const deadline = Date.now() + 8000
  while (!await check()) {
    if (Date.now() > deadline) throw Error(label)
    await sleep(40)
  }
}

export async function verify({ origin, cookie, places, rpc, extra }: Fixture, interactive: boolean, workbench = false) {
  const executablePath = process.env.CHROME_PATH
  const channel = !executablePath && process.platform === 'darwin' && !existsSync(chromium.executablePath())
    ? 'chrome' : undefined
  const browser = await chromium.launch({ headless: !interactive, executablePath, channel })
  const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1420, height: 900 } })
  const page = await context.newPage()
  page.setDefaultTimeout(process.argv.includes('--delivery') ? 30000 : 9000)
  const errors: string[] = []
  const requests: string[] = []
  const streams = new Map<string, object>()
  page.on('pageerror', (error: Error) => errors.push(error.message))
  page.on('request', request => requests.push(new URL(request.url()).pathname))
  page.on('websocket', socket => {
    socket.on('close', () => {
      for (const [id, owner] of streams) if (owner === socket) streams.delete(id)
    })
    socket.on('framesent', ({ payload }) => {
      if (typeof payload !== 'string' || !payload.startsWith('{')) return
      const { type, endpoint, streamId } = JSON.parse(payload)
      if (type === 'open' && endpoint === 'library/followAssessment') streams.set(streamId, socket)
      if (type === 'cancel') streams.delete(streamId)
    })
  })
  // A new document destroys the JS context. CDP need not emit a close
  // event for the discarded socket. Count stream cancellations within it.
  async function load(path = '/') {
    streams.clear()
    await page.goto(origin + path, { waitUntil: 'domcontentloaded' })
    await bar.waitFor()
  }
  const bar = page.locator('[data-m0]')
  const click = (name: string) => bar.getByRole('button', { name, exact: true }).click()
  const panel = page.locator(workbench ? '[data-workbench-project]' : '[data-sidebar-right-open]')
  const answer = panel.locator('[data-question=q2] textarea')
  const speed = panel.locator('[aria-label=速度]')
  const ink = panel.locator('[aria-label=手写区域]')
  const players = page.locator('iframe[title^="流星"]')
  const mode = (kind: string) => page.locator('[data-sidebar-right-open][data-sidebar-right-panel=' + kind + ']').waitFor()
  async function visit(index: number) {
    const { title, sessionId, kind } = places[index]
    await click(title)
    await page.locator('[data-m0="' + title + '"]').waitFor()
    await page.locator('[data-sidebar-right-open][data-sidebar-right-session="' + sessionId + '"]').waitFor()
    if (kind === 'library') {
      await panel.getByText(title + ' · 写出公式').waitFor()
      await answer.waitFor()
      assert.equal(await answer.count(), 1)
    } else {
      await panel.getByText(title, { exact: true }).first().waitFor()
      await speed.waitFor()
    }
    await until(() => streams.size === (kind === 'library' ? 1 : 0), 'unexpected open assessment streams for ' + title)
    assert.equal(await players.count(), 0)
  }
  async function play(title: string, version: number, value: number) {
    await panel.locator('[aria-label="开始试玩 v' + version + '"]').click()
    const frame = page.frameLocator('iframe[title="' + title + ' v' + version + '"]')
    await frame.locator('#speed').getByText(String(value), { exact: true }).waitFor()
    assert.equal(await players.count(), 1)
    return frame
  }
  const state = async (i: number) => (await rpc('game/state', { sessionId: places[i].sessionId })).bound
  try {
    await context.addCookies(cookie.split('; ').map(pair => ({
      name: pair.split('=')[0], value: pair.slice(pair.indexOf('=') + 1), url: origin,
    })))
    if (workbench) {
      await page.goto(origin, { waitUntil: 'domcontentloaded' })
      const picker = page.locator('[data-personal-workbench]')
      const entry = page.getByText('个人工作台', { exact: true }).first()
      await entry.waitFor()
      assert.equal(await bar.count(), 0)
      if (interactive) {
        await entry.click()
        await page.waitForEvent('close', { timeout: 0 })
        return
      }
      await entry.click()
      if (process.argv.includes('--delivery')) {
        await picker.getByText('Introduction to Linear Algebra', { exact: true }).first().waitFor()
        const other = picker.getByRole('article').filter({ has: page.getByRole('heading', { name: '数学乙' }) })
        await other.getByRole('button', { name: '问助理' }).click()
        const chat = picker.locator('[data-personal-agent]')
        const input = chat.locator('[data-composer-input]:visible')
        await input.waitFor()
        await until(async () => (await input.innerText()).includes('数学乙'), 'missing initial desk quote')
        await input.press('End')
        await page.keyboard.insertText('帮我给线性代数衔接站出题')
        await input.press('Enter')
        const consent = chat.getByRole('region', { name: '允许联系这个会话吗？' })
        await consent.waitFor()
        assert(await consent.evaluate(e => !!e.closest('[data-composer-seat]')))
        const preview = await consent.innerText()
        assert.match(preview, /Introduction to Linear Algebra/)
        assert.match(preview, /帮我给线性代数衔接站出题/)
        assert.match(preview, /执行会话「数学甲」/)
        assert.doesNotMatch(preview, /projectId|resourceId|Work only in Library|bridge-vector-numpy|数学乙/)
        for (const width of [390, 1420]) {
          await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
          await until(async () => consent.evaluate(card => {
            const buttons = Array.from(card.querySelectorAll('button'))
            return buttons.length === 2 && buttons.every(btn => {
              const box = btn.getBoundingClientRect()
              const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
              return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight && btn.contains(top)
            })
          }), 'first contact actions obscured at width ' + width)
        }
        await consent.getByRole('button', { name: '允许联系' }).click()
        await consent.waitFor({ state: 'hidden' })
        await chat.getByRole('button', { name: '打开 →', exact: true }).first().click()
        await panel.getByText(/向量.*模长/).first().waitFor()
        assert.equal(await panel.getAttribute('data-project-session'), places[0].sessionId)
        assert(await chat.isVisible())
        const editor = chat.locator('[data-composer-input]:visible')
        await editor.waitFor()
        await until(async () => (await editor.innerText()).includes('数学甲'), 'no paper quote')
        assert(!(await editor.innerText()).includes('[Workbench]'))
        await editor.press('End')
        await page.keyboard.insertText('告诉我当前试卷')
        await editor.press('Enter')
        await chat.getByText('已识别当前试卷', { exact: true }).first().waitFor()
        await until(async () => (await editor.innerText()).includes('数学甲'), 'no quote on the next turn')
        assert.deepEqual(errors, [])
        console.log('PASS contact at 390px/1420px, coach delivery, saved station paper, exact desk result and follow-up')
        return
      }
      if (!places.length) {
        await picker.getByText('安装支持工作台的插件后，就可以在这里继续项目。').waitFor()
        assert.equal(await picker.locator('article').count(), 0)
        await picker.getByText('回到对话').click()
        await picker.waitFor({ state: 'detached' })
        assert.deepEqual(errors, [])
        console.log('PASS workbench without a provider, return to chat')
        return
      }
      const selected = () => page.locator('[data-row-key^="session:"][aria-selected=true]').first().getAttribute('data-row-key', { timeout: 900 }).catch(() => null)
      const before = await selected()
      const closeProject = async () => {
        assert.equal(await selected(), before)
        await panel.getByRole('button', { name: '返回桌面', exact: true }).click()
        await panel.waitFor({ state: 'detached' })
      }
      if (extra.length) {
        const modes = picker.getByRole('group', { name: '工作台类型' })
        const utilities = picker.getByRole('group', { name: '协作与设备' })
        const button = (name: string) => picker.getByRole('button', { name, exact: true }).first()
        for (const name of ['协作间', '协作设备']) {
          await utilities.getByText(name, { exact: true }).waitFor()
          assert.equal(await modes.getByText(name, { exact: true }).count(), 0)
        }
        // The Web shell may publish one empty standard draft after the picker is already visible.
        const count = async () => (await rpc('session/list', { _request: {} })).items.filter(
          (row: { blank: boolean, projections?: { values?: { agentPreset?: string } } }) =>
            !row.blank || row.projections?.values?.agentPreset !== 'standard').length
        const total = await count()
        for (const [index, label, body] of [[0, '章节', '章节'], [1, '逐字稿与预览', '素材'], [2, '工作区', '工作树'], [3, '总览', '资产现状']] as const) {
          await button(label).click()
          await panel.getByText(body, { exact: false }).first().waitFor()
          assert.equal(await panel.getAttribute('data-project-session'), extra[index].sessionId)
          await closeProject()
        }
        assert.equal(await count(), total)
        for (const [index, title, label, body] of [[0, '新书', '章节', '章节'], [1, '新片', '逐字稿与预览', '素材']] as const) {
          const sessionId = extra[index].sessionId
          if (index === 0) await rpc('canvas/bindCanvas', { sessionId, request: { canvasId: null } })
          else await rpc('videoStudio/bind', { request: { sessionId, projectId: null } })
          await button('刷新项目').click()
          const card = picker.locator('article').filter({ hasText: title })
          await card.getByText(/首次打开/).waitFor()
          let bound: string | null = null
          for (let n = 0; n < 2; n++) {
            await card.getByText(label, { exact: true }).click()
            await panel.getByText(body, { exact: true }).first().waitFor()
            const current = await panel.getAttribute('data-project-session')
            assert(current && current !== sessionId)
            if (bound) assert.equal(current, bound)
            bound = current
            await closeProject()
          }
        }
        assert.equal(await count(), total + 2)
        await button('协作间').click()
        await picker.getByText(/这页对话中没有协作间/).waitFor()
        await button('实验室').click()
        await picker.waitFor({ state: 'detached' })
        await entry.click()
        await button('协作设备').click()
        await page.getByText('添加开发机', { exact: true }).first().waitFor()
        assert(!requests.includes('/api/session/prompt'))
        assert.deepEqual(errors, [])
        console.log('PASS mode-owned panels, unbound catalogs, reuse, utility navigation, no project prompts')
        return
      }
      const project = (i: number) => picker.locator('article').filter({ hasText: places[i].title })
      const action = (i: number, label: string) => project(i).getByText(label, { exact: true }).click()
      const paper = async (i: number) => {
        await panel.getByText(places[i].title + ' · 写出公式').waitFor()
        await answer.waitFor()
        assert.equal(await panel.getAttribute('data-project-session'), places[i].sessionId)
      }
      if (places.some(place => place.kind === 'game')) {
        const filter = (name: string) => picker.getByRole('button', { name, exact: true }).click()
        await project(0).waitFor()
        await project(3).waitFor()
        assert.equal(await picker.locator('article').count(), 4)
        await filter('学习')
        assert.equal(await picker.locator('article').count(), 2)
        await action(0, '打开项目')
        await panel.getByText('直接考试', { exact: true }).click()
        await panel.getByText('开始作答', { exact: true }).click()
        await paper(0)
        await answer.fill('保留我的草稿')
        await closeProject()
        await filter('游戏开发')
        await project(1).waitFor()
        assert.equal(await picker.locator('article').count(), 2)
        const choices = project(1).getByRole('combobox')
        assert.equal(await choices.locator('option').count(), 2)
        await choices.selectOption(places[4].sessionId)
        await action(1, '试玩')
        await speed.waitFor()
        assert.equal(await panel.getAttribute('data-project-session'), places[4].sessionId)
        await play(places[1].title, 1, 3)
        await speed.press('ArrowRight')
        await until(async () => (await state(1)).paramOverrides.speed === 4, 'override not saved')
        await panel.getByRole('tab', { name: '策划' }).click()
        await closeProject()
        await project(1).waitFor()
        assert.equal(await choices.inputValue(), places[4].sessionId)
        await project(3).getByText('线上 v1 · 候选 v2').waitFor()
        await action(3, '试玩')
        await speed.waitFor()
        assert.equal(await speed.inputValue(), '3')
        await panel.getByText('先试玩候选', { exact: true }).click()
        await play(places[3].title, 2, 3)
        await closeProject()
        await filter('学习')
        await action(0, '继续答题')
        await paper(0)
        assert.equal(await answer.inputValue(), '保留我的草稿')
        assert.equal(await players.count(), 0)
        await page.reload({ waitUntil: 'domcontentloaded' })
        await entry.click()
        await action(1, '策划')
        await panel.getByRole('tab', { name: '策划', selected: true }).waitFor()
        await panel.getByRole('tab', { name: '试玩' }).click()
        await speed.waitFor()
        assert.equal(await speed.inputValue(), '4')
        await closeProject()
        await project(1).waitFor()
        const detach = async (i: number) => assert((await rpc('game/bind', {
          sessionId: places[i].sessionId, request: { projectId: null },
        })).ok)
        await detach(4)
        await action(1, '试玩')
        await picker.getByRole('alert').waitFor()
        await filter('游戏开发')
        await project(1).waitFor()
        await choices.waitFor({ state: 'detached' })
        await project(1).waitFor()
        await detach(1)
        await filter('学习')
        await filter('游戏开发')
        await project(3).waitFor()
        await project(1).getByText(/首次打开/).waitFor()
        assert.equal(await picker.locator('article').count(), 2)
        assert.equal((await state(3)).current.version, 1)
        assert.equal((await state(3)).candidate.version, 2)
        assert.equal(requests.filter(path => path === '/api/game/setParam').length, 1)
        for (const endpoint of ['session/prompt', 'game/bind', 'game/commit', 'game/confirm', 'library/saveSittingAnswer']) {
          assert(!requests.includes('/api/' + endpoint), endpoint)
        }
        // The Web shell may publish one empty standard draft after the picker is already visible.
        const count = async () => (await rpc('session/list', { _request: {} })).items.filter(
          (row: { blank: boolean, projections?: { values?: { agentPreset?: string } } }) =>
            !row.blank || row.projections?.values?.agentPreset !== 'standard').length
        const total = await count()
        await action(1, '试玩')
        await speed.waitFor()
        const newId = await panel.getAttribute('data-project-session')
        assert(newId && newId !== places[1].sessionId && newId !== places[4].sessionId)
        await closeProject()
        await page.reload({ waitUntil: 'domcontentloaded' })
        await entry.click()
        await action(1, '试玩')
        await speed.waitFor()
        assert.equal(await panel.getAttribute('data-project-session'), newId)
        assert.equal(await count(), total + 1)
        assert(!requests.includes('/api/session/prompt'))
        assert.deepEqual(errors, [])
        console.log('PASS unbound game, one background binding across reload, no chat turn')
        console.log('PASS four projects, mode filters, conversation preference, tab resume, candidate preview, stale sessions and isolated drafts')
        return
      }
      await project(0).waitFor()
      assert.equal(await picker.locator('article').count(), 2)
      const search = picker.getByRole('searchbox')
      await search.fill('甲')
      assert.equal(await picker.locator('article').count(), 1)
      await search.fill('')
      for (const i of [0, 1]) {
        await action(i, '打开项目')
        await panel.getByText('直接考试', { exact: true }).click()
        await panel.getByText('开始作答', { exact: true }).click()
        await paper(i)
        assert.equal(await answer.inputValue(), '')
        await answer.fill('独立草稿' + i)
        await closeProject()
        await project(i).getByText('继续答题').waitFor()
      }
      await action(0, '继续答题')
      await paper(0)
      assert.equal(await answer.inputValue(), '独立草稿0')
      await page.reload({ waitUntil: 'domcontentloaded' })
      await entry.click()
      await action(1, '继续答题')
      await paper(1)
      assert.equal(await answer.inputValue(), '独立草稿1')
      console.log('PASS installed workbench, two linked books, independent quizzes, search, project main view, reload')
      await closeProject()
      await project(0).waitFor()
      const { sessionId, params } = places[0]
      const bind = (binding: object | null) => rpc('library/bindTarget', { sessionId, request: { binding } })
      assert((await bind(null)).ok)
      await action(0, '继续答题')
      await picker.getByRole('alert').waitFor()
      assert.equal(await rpc('library/boundTarget', { sessionId }), null)
      await picker.getByRole('button', { name: '刷新项目' }).first().click()
      await project(0).getByText(/首次打开/).waitFor()
      await project(1).waitFor()
      assert((await bind({ projectId: params.projectId, resourceId: params.resourceId })).ok)
      console.log('PASS stale binding refused, refresh and recovery')
      await picker.getByText('回到对话').click()
      await picker.waitFor({ state: 'detached' })
      await page.setViewportSize({ width: 1194, height: 834 })
      await page.goto(origin + '/?mobile=1', { waitUntil: 'domcontentloaded' })
      for (const [width, height] of [[1194, 834], [834, 1194], [390, 844]]) {
        await page.setViewportSize({ width, height })
        if (width === 1194) await page.locator('[data-mobile-workbench]').click()
        await project(0).waitFor()
        assert(await picker.evaluate(node => node.scrollWidth <= node.clientWidth))
        await action(0, '继续答题')
        await paper(0)
        assert.equal(await answer.inputValue(), '独立草稿0')
        assert(await panel.evaluate(node => node.scrollWidth <= node.clientWidth))
        await panel.getByRole('button', { name: '返回桌面', exact: true }).click()
        if (width === 390) {
          await picker.getByText('回到对话').click()
          await page.locator('[data-mobile-toolbar]').waitFor()
        }
      }
      for (const endpoint of ['session/prompt', 'library/bindTarget', 'library/createRetake', 'library/saveSittingAnswer', 'library/finishSitting']) {
        assert(!requests.includes('/api/' + endpoint), endpoint)
      }
      assert.deepEqual(errors, [])
      console.log('PASS Mobile entry at 1194/834/390, native return, zero browser prompts or answer writes')
      return
    }
    await page.addInitScript(destinations => {
      if (window !== window.top) return
      if (location.hash === '#stale') destinations[3].params.projectId = destinations[1].params.projectId
      sessionStorage.setItem('m0.places', JSON.stringify(destinations))
    }, places)
    const presets = async () => {
      const { items } = await rpc('session/list', { _request: {} })
      return places.map(({ sessionId }) => items.find(item => (item.sessionId ?? item.id) === sessionId)?.projections?.values?.agentPreset)
    }
    const original = await presets()
    assert.deepEqual(original, ['dsh-learning', 'dsh-gamedev', 'dsh-learning', 'dsh-gamedev'])
    await load()
    if (interactive) {
      await page.waitForEvent('close', { timeout: 0 })
      return
    }
    await visit(0)
    await mode('push')
    assert.equal(await panel.locator('[data-question=q1]').count(), 1)
    const dockWidth = (await panel.boundingBox()).width
    const editor = await answer.elementHandle()
    await panel.locator('[data-question=q1] button').first().click()
    await panel.getByText('答对了', { exact: true }).waitFor()
    await answer.fill('甲 · 速度乘时间')
    await panel.locator('[data-question=q3]').getByText('手写', { exact: true }).click()
    await ink.scrollIntoViewIfNeeded()
    const box = await ink.boundingBox()
    assert(box)
    await page.mouse.move(box.x + 21, box.y + 23)
    await page.mouse.down()
    await page.mouse.move(box.x + 120, box.y + 57, { steps: 10 })
    await page.mouse.up()
    const stroke = await ink.locator('path').first().getAttribute('d')
    assert(stroke)
    async function restored() {
      await panel.getByText('答对了', { exact: true }).waitFor()
      assert.equal(await answer.inputValue(), '甲 · 速度乘时间')
      assert.equal(await ink.locator('path').first().getAttribute('d'), stroke)
    }
    await click('全屏')
    await mode('fullscreen')
    await restored()
    await click('并排')
    await mode('push')
    assert(await editor.evaluate(node => node.isConnected))
    assert.equal((await panel.boundingBox()).width, dockWidth)
    await visit(2)
    assert.equal(await answer.inputValue(), '')
    assert.equal(await ink.count(), 0)
    await answer.fill('乙 · 另一道题')
    await visit(0)
    await restored()
    console.log('PASS native quiz, single-answer receipt, text and ink, fullscreen and dock')

    await click('全屏')
    await visit(1)
    await mode('fullscreen')
    const frame = await play('流星甲', 1, 3)
    await speed.press('ArrowRight')
    await frame.locator('#speed').getByText('4', { exact: true }).waitFor()
    await until(async () => (await state(1)).paramOverrides.speed === 4, 'missing speed override')
    await visit(3)
    assert.equal(await speed.inputValue(), '3')
    await panel.getByText('先试玩候选', { exact: true }).click()
    const candidate = await play('流星乙', 2, 3)
    await candidate.getByText('候选版', { exact: true }).waitFor()
    for (let n = 0; n < 3; n++) {
      await visit(1)
      await panel.locator('[data-dirty=true] [aria-label=速度]').waitFor()
      assert.equal(await speed.inputValue(), '4')
      await play('流星甲', 1, 4)
      await visit(0)
      await restored()
    }
    console.log('PASS live v1, candidate v2, three round trips and assessment stream cancellation')

    const release = Promise.withResolvers<void>()
    const late = page.waitForEvent('requestfinished', r => r.url().endsWith('/api/game/state'))
    let intercepted = false
    await page.route('**/api/game/state', async route => {
      const response = await route.fetch()
      intercepted = true
      await release.promise
      await route.fulfill({ response })
    }, { times: 1 })
    await click('流星乙')
    try {
      await until(() => intercepted, 'game state was never intercepted')
      await visit(2)
    } finally { release.resolve() }
    await late
    await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
    assert.equal(await bar.getAttribute('data-m0'), '数学乙')
    assert.equal(await panel.getAttribute('data-sidebar-right-session'), places[2].sessionId)
    assert.equal(await answer.inputValue(), '乙 · 另一道题')
    await mode('fullscreen')
    await click('退出')
    await bar.waitFor({ state: 'detached' })
    await mode('push')
    await panel.getByRole('button', { name: '全屏', exact: true }).click()
    await mode('fullscreen')
    assert.equal(await answer.inputValue(), '乙 · 另一道题')
    await panel.getByRole('button', { name: '退出全屏', exact: true }).click()
    await mode('push')
    console.log('PASS late game response, exit and native controls')

    await load('/?probe=1#stale')
    await visit(0)
    await mode('push')
    await click('流星乙')
    await bar.getByText('绑定已变，请重新选择').waitFor()
    await restored()
    assert.equal(await panel.getAttribute('data-sidebar-right-session'), places[0].sessionId)
    console.log('PASS stale destination rejected, reload preserves local drafts')

    await page.setViewportSize({ width: 1194, height: 834 })
    await load('/?mobile=1')
    await visit(0)
    await page.locator('html[data-mobile-panel-docked]').waitFor()
    await restored()
    await visit(1)
    assert.equal(await speed.inputValue(), '4')
    await visit(0)
    await page.setViewportSize({ width: 834, height: 1194 })
    await page.locator('html[data-mobile-panel-open]').waitFor()
    await restored()
    await page.setViewportSize({ width: 390, height: 844 })
    await mode('fullscreen')
    await answer.focus()
    await page.setViewportSize({ width: 390, height: 460 })
    await restored()
    assert(await answer.evaluate(node => node === document.activeElement))
    await page.setViewportSize({ width: 390, height: 844 })
    await page.locator('[data-mobile-panel-navigation] > button').first().click()
    await page.locator('[data-mobile-panel-entry]').first().click()
    await restored()
    await visit(3)
    assert.equal(await speed.inputValue(), '3')
    await panel.locator('[aria-label="开始试玩 v1"]').waitFor()
    await visit(0)
    await restored()
    console.log('PASS Chromium mobile widths 1194, 834, 390, viewport shrink and return')

    for (const { kind, params, sessionId } of places) {
      if (kind !== 'library') continue
      const request = { projectId: params.projectId, assessmentId: params.quizId }
      const [binding, history, paper, list] = await Promise.all([
        rpc('library/boundTarget', { sessionId }), rpc('library/listAttempts', { request }),
        rpc('library/getSitting', { request }), rpc('library/listAssessments', { request: { projectId: params.projectId } }),
      ])
      assert.equal(binding.projectId, params.projectId)
      assert.equal(binding.resourceId, params.resourceId)
      assert.equal(list.assessments.length, 1)
      assert.equal(history.attempts.length, 0)
      assert.deepEqual(Object.keys(paper.sitting?.answers ?? {}), sessionId === places[0].sessionId ? ['q1'] : [])
    }
    const [a, b] = await Promise.all([state(1), state(3)])
    assert.deepEqual([a.id, b.id], [places[1].params.projectId, places[3].params.projectId])
    assert.deepEqual([a.current.version, b.current.version, b.candidate.version], [1, 1, 2])
    assert.equal(a.paramOverrides.speed, 4)
    assert.equal(b.paramOverrides.speed, undefined)
    const count = (method: string) => requests.filter(path => path === '/api/' + method).length
    assert.equal(count('library/saveSittingAnswer'), 1)
    assert.equal(count('game/setParam'), 1)
    assert.equal(count('session/prompt'), 0)
    assert.equal(count('game/commit'), 0)
    assert.deepEqual(await presets(), original)
    assert.deepEqual(errors, [])
    console.log('PASS bindings, one answer, no submitted papers, one parameter write, zero browser prompts')
  } catch (error) {
    if (process.argv.includes('--delivery')) console.error((await page.locator('body').innerText()).slice(-1100))
    console.error('Last toolbar status:', await bar.getAttribute('data-m0', { timeout: 300 }).catch(() => 'closed'), errors)
    throw error
  } finally {
    await browser.close()
  }
}
