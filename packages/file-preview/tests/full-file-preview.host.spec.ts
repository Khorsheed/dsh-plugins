import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { afterEach, describe, expect, it } from 'vitest'
import type { Browser, Page } from 'playwright'

const harness = process.env.DSH_HARNESS
const TITLE = 'Large HTML preview'
const RESPONSE = 'Inspect the generated large HTML document.'
const FILE_NAME = 'large-game.html'
const MARKER = '\n<!-- browser-full-file-edit-accepted -->\n'
const resources: { scaffold?: { close(): Promise<void> }; browser?: Browser } = {}

interface TestSession {
  readonly append: (
    type: 'turn/start' | 'turn/end' | 'step/start' | 'step/end' | 'tool/call' | 'tool/result',
    data: unknown,
    options?: { readonly surfaceOp: 'append'; readonly sourceEventSeqs?: readonly number[] },
  ) => { readonly seq: number }
}

interface TestScaffold {
  readonly authenticatedUrl: string
  readonly workspaceCwd: string
  readonly ctx: {
    readonly workspaceRegistry: { create(path: string): Promise<{ id: string }> }
    readonly sessions: { get(id: string): TestSession | undefined }
    readonly agents: { get(id: string): { session: TestSession } | undefined }
    readonly filePreview: { list(id: string): Promise<{ entries: { path: string }[] }> }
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
    id: 'large-html', title: TITLE, current_message_id: 2, inserted_at: at(0),
    messages: [
      { id: 1, parent_id: null, role: 'USER', status: 'FINISHED', inserted_at: at(10), fragments: [{ type: 'REQUEST', content: 'Show the generated document.' }] },
      { id: 2, parent_id: 1, role: 'ASSISTANT', status: 'FINISHED', inserted_at: at(12), fragments: [{ type: 'RESPONSE', content: RESPONSE }] },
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
  const { launchWebScaffold } = await import(scaffoldUrl) as {
    launchWebScaffold(options: object): Promise<TestScaffold>
  }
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
  page.on('console', message => {
    if (message.type() === 'error' && /Content Security Policy|Fetch API cannot load/.test(message.text())) errors.push(message.text())
  })
  await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
  await page.getByRole('treeitem').filter({ has: page.getByText(TITLE, { exact: true }) }).click({ timeout: 20_000 })
  await page.getByText(RESPONSE, { exact: true }).waitFor({ timeout: 20_000 })
  return { scaffold, page, sessionId, errors }
}

describe.skipIf(harness === undefined || !existsSync(join(harness, 'packages/experimental/deepseek-chat-import/package.json')))('large-file browser workflow', () => {
  it('loads, edits and saves a complete HTML file beyond the automatic cap', async () => {
    const { scaffold, page, sessionId, errors } = await boot()
    const original = `<!doctype html><html><head><title>Large game</title></head><body><script>
      window.payload = "${'x'.repeat(12_550_000)}"
      void (async () => {
        const url = URL.createObjectURL(new Blob(['embedded-texture'], { type: 'text/plain' }))
        window.embeddedTexture = await fetch(url).then(response => response.text())
        document.body.dataset.blobReady = 'true'
      })()
    </script></body></html>`
    await writeFile(join(scaffold.workspaceCwd, FILE_NAME), original)
    const session = scaffold.ctx.agents.get(sessionId)?.session ?? scaffold.ctx.sessions.get(sessionId)
    expect(session).toBeDefined()
    const { createToolResultMessage } = createRequire(pathToFileURL(join(harness!, 'apps/web/tests/scaffold.ts')))('@deepseek-ai/dsh-llm') as typeof import('@deepseek-ai/dsh-llm')
    session!.append('turn/start', { turn: 2 })
    session!.append('step/start', { turn: 2, step: 1 })
    const call = session!.append('tool/call', {
      turn: 2, step: 1, callId: 'write-large-html', name: 'write',
      arguments: JSON.stringify({ file_path: FILE_NAME }),
    })
    session!.append('tool/result', {
      turn: 2, step: 1,
      message: createToolResultMessage({ callId: 'write-large-html', content: [{ type: 'text', text: 'Wrote the large document.' }], isError: false }),
    }, { surfaceOp: 'append', sourceEventSeqs: [call.seq] })
    session!.append('step/end', { turn: 2, step: 1 })
    session!.append('turn/end', { turn: 2, reason: { kind: 'completed' } })
    expect(await scaffold.ctx.filePreview.list(sessionId)).toMatchObject({ entries: [{ path: FILE_NAME }] })

    await page.getByRole('button', { name: 'Session panel', exact: true }).click()
    await page.getByRole('row', { name: FILE_NAME, exact: true }).click()
    await page.getByRole('button', { name: 'Load complete file', exact: true }).click()
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    const editor = page.getByRole('textbox', { name: 'Edit file content', exact: true })
    expect(await editor.inputValue()).toBe(original)
    await editor.fill(original + MARKER)
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await editor.waitFor({ state: 'detached', timeout: 30_000 })
    expect(await readFile(join(scaffold.workspaceCwd, FILE_NAME), 'utf8')).toBe(original + MARKER)
    await page.getByRole('tab', { name: 'Source', exact: true }).click()
    await page.locator('[data-quote-source] code').filter({ hasText: MARKER }).waitFor({ timeout: 30_000 })
    await page.getByRole('tab', { name: 'Render', exact: true }).click()
    await page.getByRole('button', { name: 'Run', exact: true }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Run', exact: true }).click()
    const iframe = await page.locator('iframe[title="Run scripts"]').elementHandle()
    const frame = await iframe?.contentFrame()
    await frame!.waitForFunction(() => document.body.dataset.blobReady === 'true', { timeout: 30_000 })
    expect(await frame!.evaluate(() => (window as unknown as { embeddedTexture?: string }).embeddedTexture)).toBe('embedded-texture')
    expect(errors).toEqual([])
  }, 120_000)
})
