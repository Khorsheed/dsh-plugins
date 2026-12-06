// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import { InspectorService } from '../src/service.ts'
import { foldLogRows, messagesSearchRequestOf, openCursor, reconstructSession, type SessionLogRow } from '../src/log-lane.ts'
import { InspectorStore } from '../src/store.ts'
import { SearchFacts } from '../src/client/SearchFacts.tsx'
import { zh } from '../src/client/locales.ts'
import type { InspectorTabProps } from '../src/client/contract.ts'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { createLiveSession } from '../../../build/session-test.ts'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'


const data = {
  endpoint: 'https://search.example/anthropic/v1/messages',
  apiVersion: '2023-06-01',
  body: {
    model: 'search-model',
    max_tokens: 2048,
    messages: [{ role: 'user', content: [{ type: 'text', text: 'Perform a web search for the query: rc5' }] }],
    tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 3 }],
    thinking: { type: 'disabled' },
  },
}

const rows: SessionLogRow[] = [
  { type: 'turn/start', seq: 0, time: 10, data: { turn: 1 } },
  { type: 'web/deepseek-search-llm-request', seq: 1, time: 20, data },
  { type: 'turn/end', seq: 2, time: 30, data: { turn: 1, reason: { kind: 'completed' } } },
]

const t = ((key: keyof typeof zh, params?: Record<string, string>) =>
  zh[key].replace(/\{(\w+)\}/g, (match, name: string) => params?.[name] ?? match)) as InspectorTabProps['t']

afterEach(cleanup)

describe('Messages search facts', () => {
  it('captures a real live Session event without manufacturing a model request or usage', async () => {
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    await ctx.plugin(PersistedSessionDataService)
    const service = new InspectorService(ctx)
    const session = (await createLiveSession(ctx, SessionId('search-live')))
    session.append('turn/start', { turn: 1 })
    session.append('web/deepseek-search-llm-request', data as never)
    session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    const overview = await service.getTurn(String(session.id), 1)
    const main = overview?.scopes.find(scope => scope.scopeId === 'main')
    expect(main?.requests).toHaveLength(0)
    expect(main?.searchRequests).toHaveLength(1)
    expect(main?.searchRequests?.[0]).toMatchObject({
      endpoint: data.endpoint, apiVersion: data.apiVersion,
      model: 'search-model', maxTokens: 2048, maxUses: 3,
    })
    expect(main?.searchRequests?.[0]).not.toHaveProperty('usage')
    service.dispose()
  })

  it('backfills the same facts and dedupes a child log by durable seq', () => {
    const reconstructed = reconstructSession(rows)
    expect(reconstructed[0]?.requests).toHaveLength(0)
    expect(reconstructed[0]?.searchRequests).toHaveLength(1)
    const store = new InspectorStore()
    store.insertLogTurns('root', reconstructed)
    expect(store.getTurn('root', 1)?.scopes[0]?.searchRequests).toHaveLength(1)

    const childStore = new InspectorStore()
    childStore.turnStart('root', 1, 10)
    childStore.subagentCatalog('root', 'child-search', 'dsh', 20)
    for (let pass = 0; pass < 2; pass += 1) {
      foldLogRows(openCursor(), rows, {
        searchRequest: (hostTurn, request) => childStore.appendLogMessagesSearch('root', 'child-search', hostTurn, request),
      })
    }
    childStore.turnEnd('root', 1, { kind: 'completed' }, 30)
    const child = childStore.getTurn('root', 1)?.scopes.find(scope => scope.scopeId === 'child-search')
    expect(child?.searchRequests).toHaveLength(1)
    expect(child?.requests).toHaveLength(0)
  })

  it('rejects malformed rows instead of presenting guesses', () => {
    expect(messagesSearchRequestOf({ endpoint: data.endpoint }, { seq: 1, time: 2 })).toBeUndefined()
    expect(messagesSearchRequestOf({ ...data, body: null }, { seq: 1, time: 2 })).toBeUndefined()
  })

  it('renders endpoint, limits and the exact body with an explicit no-usage notice', () => {
    const request = messagesSearchRequestOf(data, { seq: 1, time: 20 })!
    const { container } = render(<SearchFacts requests={[request]} t={t} />)
    expect(container.textContent).toContain('Messages 搜索（1）')
    expect(container.textContent).toContain('未记录响应或 token usage')
    expect(container.textContent).toContain(data.endpoint)
    expect(container.textContent).toContain('search-model')
    expect(container.textContent).toContain('输出上限 2048')
    expect(container.textContent).toContain('服务端搜索上限 3')
    expect(container.textContent).toContain('"max_tokens": 2048')
    expect(container.textContent).toContain('web_search_20250305')
  })
})
