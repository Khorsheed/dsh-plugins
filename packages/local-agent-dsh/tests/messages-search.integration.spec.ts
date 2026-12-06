import { createServer } from 'node:http'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import { DeepSeekSearchProvider } from '@deepseek-ai/dsh-web-search-deepseek'
import { describe, expect, it } from 'vitest'
import { messagesSearchLaunchEnv } from '../src/model-launch.ts'
import { messagesSearchLayer } from '../src/provision.ts'
import { mirrorDshSession } from '../src/session-mirror.ts'
import { expectValidReleasedLog } from './expect-valid-log.ts'
import { createSession } from '../../../build/session-test.ts'


function fakeCtx(): Context {
  return { get: () => undefined, logger: { warn: () => undefined } } as unknown as Context
}

describe('explicit Messages search through the official provider', () => {
  it('sends the configured request and mirrors its native audit event', async () => {
    const requests: Array<{ body: Record<string, unknown>; apiKey: string | undefined }> = []
    const server = createServer((request, response) => {
      let text = ''
      request.setEncoding('utf8')
      request.on('data', chunk => { text += chunk })
      request.on('end', () => {
        requests.push({ body: JSON.parse(text) as Record<string, unknown>, apiKey: request.headers['x-api-key'] })
        response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
          content: [
            { type: 'text', text: 'A result.', citations: [{ type: 'web_search_result_location', url: 'https://result.test', cited_text: 'rc5 excerpt' }] },
            { type: 'web_search_tool_result', content: [{ type: 'web_search_result', url: 'https://result.test', title: 'rc5 result' }] },
          ],
        }))
      })
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const home = mkdtempSync(join(tmpdir(), 'dsh-messages-provider-'))
    try {
      const address = server.address()
      if (address === null || typeof address === 'string') throw new Error('missing loopback port')
      const config = {
        baseURL: `http://127.0.0.1:${address.port}/anthropic/v1`,
        apiKeyEnv: 'MESSAGES_SEARCH_KEY', model: 'search-model', maxTokens: 2048, maxUses: 3,
      }
      expect(messagesSearchLayer(config)).toContain('searchProvider: deepseek-official')
      const ctx = new Context()
      ctx.provide('credentials', { resolve: async (ref: string) => ref === 'MESSAGES_SEARCH_KEY' ? { value: 'fixture-search-key' } : undefined })
      const env = await messagesSearchLaunchEnv(ctx, { messagesSearch: config })
      const native = createSession(SessionId('messages-native'))
      native.append('turn/start', { turn: 1 })
      const provider = new DeepSeekSearchProvider(() => ({
        baseURL: config.baseURL,
        apiKey: env.MESSAGES_SEARCH_KEY,
        model: config.model,
        apiVersion: '2023-06-01',
        maxTokens: config.maxTokens,
        maxUses: config.maxUses,
        recordRequest: request => native.append('web/deepseek-search-llm-request', request),
      }))
      const result = await provider.search({ query: 'rc5' })
      expect(result.sources).toEqual([{ url: 'https://result.test', title: 'rc5 result', snippet: 'rc5 excerpt' }])
      native.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
      const dir = join(home, 'sessions', 'wd_test', 'messages-native')
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'session.jsonl'), [
        JSON.stringify({ type: 'session', version: 0, id: 'messages-native' }),
        ...native.snapshotEvents().map(event => JSON.stringify(event)),
      ].join('\n') + '\n')
      const child = createSession(SessionId('messages-child'))
      child.append('turn/start', { turn: 1 })
      const mirrored = await mirrorDshSession(fakeCtx(), child, home, 'messages-native')
      child.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
      expect(mirrored.texts).toEqual([])
      expect(mirrored.usage).toBeUndefined()
      expect(requests).toHaveLength(1)
      expect(requests[0]?.apiKey).toBe('fixture-search-key')
      expect(requests[0]?.body).toMatchObject({
        model: 'search-model', max_tokens: 2048,
        tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 3 }],
      })
      expect(child.snapshotEvents().filter(event => event.type === 'web/deepseek-search-llm-request')).toHaveLength(1)
      expect(child.snapshotEvents().filter(event => event.type === 'assistant/message')).toHaveLength(0)
      expectValidReleasedLog(child)
    } finally {
      await new Promise(resolve => server.close(resolve))
      rmSync(home, { recursive: true, force: true })
    }
  }, 20_000)
})
