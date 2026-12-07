import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { afterEach, describe, expect, it } from 'vitest'
import type { Browser, Page } from 'playwright'

const harness = process.env.DSH_HARNESS
const TITLE = 'Editor layout probe'
const QUESTION = 'Edit this historical model request.'
const resources: { scaffold?: { close(): Promise<void> }; browser?: Browser } = {}

interface TestSession {
  readonly append: (
    type: 'turn/start' | 'turn/end' | 'step/start' | 'step/end' | 'request/header' | 'assistant/message',
    data: unknown,
    options?: { readonly surfaceOp: 'append' },
  ) => { readonly seq: number }
}

interface TestScaffold {
  readonly authenticatedUrl: string
  readonly workspaceCwd: string
  readonly ctx: {
    readonly workspaceRegistry: { create(path: string): Promise<{ id: string }> }
    readonly sessions: { get(id: string): TestSession | undefined }
    readonly agents: { get(id: string): { session: TestSession } | undefined }
    readonly sessionController: {
      modelCatalog(): Promise<{ groups: readonly { id: string; models: readonly { id: string; name: string }[] }[] }>
      resolveAgent(id: string): Promise<{ agent: { session: TestSession } } | { error: unknown }>
    }
  }
  readonly hostFetch(path: string, init?: RequestInit): Promise<Response>
  readonly close(): Promise<void>
}

afterEach(async () => {
  await resources.browser?.close()
  await resources.scaffold?.close()
  resources.browser = undefined
  resources.scaffold = undefined
})

function archive(scaffoldUrl: string): Uint8Array<ArrayBuffer> {
  const { zipSync, strToU8 } = createRequire(scaffoldUrl)('fflate') as typeof import('fflate')
  const at = (seconds: number): string => new Date(Date.UTC(2026, 10, 11, 2, 0, seconds)).toISOString()
  const file = {
    id: 'editor-layout', title: TITLE, current_message_id: 2, inserted_at: at(0),
    messages: [
      { id: 1, parent_id: null, role: 'USER', status: 'FINISHED', inserted_at: at(10), fragments: [{ type: 'REQUEST', content: QUESTION }] },
      { id: 2, parent_id: 1, role: 'ASSISTANT', status: 'FINISHED', inserted_at: at(12), fragments: [{ type: 'RESPONSE', content: 'Historical response.' }] },
    ],
  }
  return new Uint8Array(zipSync({
    'manifest.json': strToU8(JSON.stringify({ export_format_version: 3 })),
    'chat_session_index.json': strToU8(JSON.stringify([{
      id: file.id, title: file.title, pinned: false, inserted_at: file.inserted_at,
      updated_at: file.messages[1]!.inserted_at, message_count: file.messages.length, files: [],
    }])),
    [`chat_sessions/${file.id}.json`]: strToU8(JSON.stringify(file)),
  }))
}

async function boot(): Promise<{ scaffold: TestScaffold; page: Page; sessionId: string; errors: string[] }> {
  const packageRoot = fileURLToPath(new URL('..', import.meta.url))
  const scaffoldUrl = pathToFileURL(join(harness!, 'apps/web/tests/scaffold.ts')).href
  const { launchWebScaffold } = await import(scaffoldUrl) as { launchWebScaffold(options: object): Promise<TestScaffold> }
  const scaffold = await launchWebScaffold({
    profile: { packages: [
      { dir: packageRoot, enabled: true },
      { dir: join(harness!, 'packages/experimental/deepseek-chat-import'), enabled: true },
    ] },
  })
  resources.scaffold = scaffold
  const workspace = await scaffold.ctx.workspaceRegistry.create(scaffold.workspaceCwd)
  const response = await scaffold.hostFetch(`/api/deepseek-chat-import/archive?workspaceId=${encodeURIComponent(workspace.id)}`, {
    method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: archive(scaffoldUrl),
  })
  expect(response.status).toBe(200)
  const lines = (await response.text()).split('\n').filter(line => line.trim() !== '')
  const outcome = JSON.parse(lines.at(-1)!) as {
    type: string
    outcome: { ok: true; value: { sessionIds: string[] } } | { ok: false; error: { reason: string; message: string } }
  }
  expect(outcome.type).toBe('outcome')
  expect(outcome.outcome).toMatchObject({ ok: true, value: { conversationCount: 1, skipped: [] } })
  const sessionId = outcome.outcome.ok ? outcome.outcome.value.sessionIds[0]! : ''
  expect(sessionId).not.toBe('')
  const { chromium } = createRequire(scaffoldUrl)('playwright') as typeof import('playwright')
  const { newEnglishPage } = await import(pathToFileURL(join(harness!, 'apps/web/tests/support.ts')).href) as {
    newEnglishPage(browser: Browser): Promise<Page>
  }
  resources.browser = await chromium.launch()
  const page = await newEnglishPage(resources.browser)
  const errors: string[] = []
  page.on('pageerror', error => { errors.push(error.message) })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
  await page.getByRole('treeitem').filter({ has: page.getByText(TITLE, { exact: true }) }).click({ timeout: 20_000 })
  await page.getByText(QUESTION, { exact: true }).first().waitFor({ timeout: 20_000 })
  return { scaffold, page, sessionId, errors }
}

describe.skipIf(harness === undefined || !existsSync(join(harness, 'packages/experimental/deepseek-chat-import/package.json')))('message editor layout', () => {
  it('keeps the host composer metrics, distinguishes the text field, and keeps the current-model menu in the viewport', async () => {
    const { scaffold, page, sessionId, errors } = await boot()
    const resolved = await scaffold.ctx.sessionController.resolveAgent(sessionId)
    if (!('agent' in resolved)) throw new Error(`imported session could not resume: ${JSON.stringify(resolved.error)}`)
    const session = resolved.agent.session
    expect(session).toBeDefined()
    const { createAssistantMessage } = createRequire(pathToFileURL(join(harness!, 'apps/web/tests/scaffold.ts')))('@deepseek-ai/dsh-llm') as typeof import('@deepseek-ai/dsh-llm')
    const catalog = await scaffold.ctx.modelController.catalog()
    const group = catalog.groups[0]!
    const model = group.models[0]!
    session!.append('turn/start', { turn: 2 })
    session!.append('request/header', { header: { config: { provider: group.id, model: model.id } }, reason: 'initial' })
    session!.append('step/start', { turn: 2, step: 1 })
    session!.append('assistant/message', {
      turn: 2, step: 1,
      message: createAssistantMessage({ content: [{ type: 'text', text: 'A native answer.' }], source: { provider: group.id, model: model.id } }),
    }, { surfaceOp: 'append' })
    session!.append('step/end', { turn: 2, step: 1 })
    session!.append('turn/end', { turn: 2, reason: { kind: 'completed' } })

    const reference = await page.locator('[data-composer-card]').first().evaluate(element => ({
      width: element.getBoundingClientRect().width,
      background: getComputedStyle(element).backgroundColor,
      borderRadius: getComputedStyle(element).borderRadius,
      fontSize: getComputedStyle(element).fontSize,
    }))
    const messageFont = await page.getByText(QUESTION, { exact: true }).first().evaluate(element => getComputedStyle(element).fontSize)
    await page.getByText(QUESTION, { exact: true }).first().hover()
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    const editor = page.locator('[data-message-tools-edit-box]')
    await editor.waitFor()
    const before = await editor.evaluate(element => {
      const input = element.querySelector('textarea')
      const style = getComputedStyle(element)
      return {
        editorWidth: element.getBoundingClientRect().width,
        stackWidth: element.parentElement?.getBoundingClientRect().width,
        editorBorder: style.border,
        boxSizing: style.boxSizing,
        background: style.backgroundColor,
        borderRadius: style.borderRadius,
        fontSize: style.fontSize,
        inputBorder: input ? getComputedStyle(input).border : null,
        inputBackground: input ? getComputedStyle(input).backgroundColor : null,
        inputRadius: input ? Number.parseFloat(getComputedStyle(input).borderRadius) : null,
        inputWidth: input?.getBoundingClientRect().width,
        inputHeight: input?.getBoundingClientRect().height,
        inputFont: input ? getComputedStyle(input).fontSize : null,
      }
    })
    expect(before.editorWidth).toBe(before.stackWidth)
    expect(before.stackWidth).toBeGreaterThan(402.46875)
    expect(before.editorWidth).toBeLessThanOrEqual(reference.width)
    expect(before.editorBorder).toMatch(/^0px/)
    expect(before.boxSizing).toBe('border-box')
    expect(before.background).toBe(reference.background)
    expect(before.borderRadius).toBe(reference.borderRadius)
    expect(before.fontSize).toBe(reference.fontSize)
    expect(before.inputFont).toBe(messageFont)
    expect(before.inputBorder).not.toMatch(/^0px/)
    expect(before.inputBackground).not.toBe(before.background)
    expect(before.inputRadius).toBeGreaterThan(0)
    expect(before.inputWidth).toBeCloseTo(before.editorWidth - 16, 1)
    expect(before.inputHeight).toBeGreaterThanOrEqual(36)
    expect(before.inputHeight).toBeLessThanOrEqual(40)

    const trigger = editor.locator('button').first()
    const anchor = await trigger.boundingBox()
    expect(anchor).not.toBeNull()
    await trigger.click()
    const menu = page.getByRole('menu')
    await menu.waitFor()
    await page.getByRole('menuitemradio', { name: 'DeepSeek-V4-Flash', exact: true }).click()
    await trigger.click()
    await page.waitForFunction(() => {
      const menu = document.querySelector('[role="menu"]')
      const selected = menu?.querySelector('[data-current-model="true"]')
      if (menu === null || selected === null || selected === undefined) return false
      const bounds = menu.getBoundingClientRect()
      const current = selected.getBoundingClientRect()
      return current.top >= bounds.top && current.bottom <= bounds.bottom
    })
    const after = await menu.evaluate(element => {
      const rect = element.getBoundingClientRect()
      const style = getComputedStyle(element)
      const material = element.firstElementChild
      const groups = element.querySelector('.scrollable')
      const current = element.querySelector('[data-current-model="true"]')?.getBoundingClientRect()
      return {
        portal: element.parentElement === document.body,
        left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom,
        width: rect.width, height: rect.height,
        background: material === null ? style.backgroundColor : getComputedStyle(material).backgroundColor,
        opacity: style.opacity, zIndex: style.zIndex,
        position: style.position, overflow: groups === null ? style.overflowY : getComputedStyle(groups).overflowY,
        scrollHeight: groups?.scrollHeight ?? element.scrollHeight, clientHeight: groups?.clientHeight ?? element.clientHeight,
        currentVisible: current !== undefined && current.top >= rect.top && current.bottom <= rect.bottom,
        centerText: document.elementFromPoint(rect.left + rect.width / 2, rect.top + Math.min(80, rect.height / 2))?.textContent,
      }
    })
    expect(after.portal).toBe(true)
    expect(after.position).toBe('fixed')
    expect(after.background).not.toBe('rgba(0, 0, 0, 0)')
    expect(after.background).not.toBe('transparent')
    expect(after.opacity).toBe('1')
    expect(after.zIndex).toBe('1100')
    expect(after.width).toBe(280)
    expect(after.left).toBeCloseTo(anchor!.x, 1)
    expect(after.overflow).toBe('auto')
    expect(after.left).toBeGreaterThanOrEqual(0)
    expect(after.right).toBeLessThanOrEqual(page.viewportSize().width)
    expect(after.top).toBeGreaterThanOrEqual(0)
    expect(after.bottom).toBeLessThanOrEqual(page.viewportSize().height)
    expect(after.currentVisible).toBe(true)
    expect(after.scrollHeight).toBeGreaterThanOrEqual(after.clientHeight)
    expect(after.centerText).toContain('DeepSeek-V4-Flash')

    await page.keyboard.press('Escape')
    await page.setViewportSize({ width: 560, height: 800 })
    await page.waitForFunction(() => {
      const editor = document.querySelector('[data-message-tools-edit-box]')
      if (editor === null) return false
      const button = Array.from(editor.querySelectorAll('button')).at(-1)
      return button !== undefined && button.getBoundingClientRect().right <= editor.getBoundingClientRect().right
    })
    expect(errors).toEqual([])
  }, 120_000)
})
