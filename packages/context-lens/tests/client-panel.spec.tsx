// @vitest-environment jsdom
/**
 * The 请求明细 tab body under composed-props fakes: the mount → listTurns →
 * getTurn → getRequest render chain (turn switcher defaulting to the latest
 * turn, navigation-params turn selection, scope chips incl. the failed-run
 * page, the token tab's cards + four-segment detail + legend filter, the
 * timing tab's buckets/timeline/call-row click-through, the raw view, the
 * request-local JSON toggle, and the empty states).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type {
  AgentScopeOverview, BackfillInfo, CapturedRequest, ListTurnsResult, TurnListItem, TurnOverview, TurnTiming,
} from '../src/types.ts'
import type { InspectorTabProps } from '../src/client/contract.ts'
import type { RequestInspectorTabParams } from '../src/client/definition.tsx'
import { InspectorPanel, queuedText } from '../src/client/InspectorPanel.tsx'
import { zh } from '../src/client/locales.ts'

type Result<T> = { ok: true; value: T } | { ok: false; error: { code: string; message: string } }

/** A plain translate over the zh dictionary (the key-set source of truth). */
const t = ((key: keyof typeof zh, params?: Record<string, string>): string =>
  zh[key].replace(/\{(\w+)\}/g, (match, name: string) => params?.[name] ?? match)) as InspectorTabProps['t']

const TURNS: TurnListItem[] = [
  {
    sessionId: 's1', turnSeq: 1, hostTurn: 1, query: '第一条 query', startedAt: 1_000, endedAt: 2_000,
    requestCount: 1, scopeCount: 1, failedScopeCount: 0,
    totalInputTokens: 1_000, totalOutputTokens: 50, closingMessageId: 'm-1',
  },
  {
    sessionId: 's1', turnSeq: 2, hostTurn: 2, query: '第二条 query', startedAt: 3_000, endedAt: 9_000,
    requestCount: 3, scopeCount: 3, failedScopeCount: 1,
    totalInputTokens: 5_000, totalOutputTokens: 300, closingMessageId: 'm-2',
  },
]

const REQ101: CapturedRequest = {
  seq: 101, requestNumber: 101,
  scopeId: 'main',
  sessionId: 's1',
  startedAt: 3_100,
  status: 'ok',
  config: { provider: 'deepseek', model: 'deepseek-chat', maxTokens: 131_072 },
  usage: { inputTokens: 2_000, outputTokens: 100, cacheReadTokens: 8_000 },
  timing: { waitMs: 400, reasoningMs: 1_000, textMs: 800, totalMs: 4_200 },
  responseSummary: { kind: 'tool', name: 'read', hint: 'a.ts' },
  response: {
    reasoning: '本轮先把第二章结尾读进来，确认接续位置。',
    text: '好的，先读第二章结尾。',
    toolCalls: [{ name: 'read', arguments: '{"path":"a.ts"}' }],
  },
  segments: {
    system: [
      { index: 0, category: 'system', source: 'identity', preview: '你是…', full: '你是 Kimi，一个助手。', chars: 12, freshness: 'history' },
    ],
    tools: [
      { name: 'read', description: '读文件', parameters: '{\n "path": "string"\n}', chars: 40, added: false },
      { name: 'write', description: '写文件', parameters: '{}', chars: 60, added: true },
    ],
    history: [
      { index: 1, category: 'user', source: 'user', preview: '历史用户输入', full: '历史用户输入全文', chars: 8, freshness: 'history' },
    ],
    added: [
      {
        index: 2, category: 'assistant', source: 'model', toolCalls: ['read'], preview: '→ read',
        full: JSON.stringify({ reasoning: '先想一下', text: '读一下文件', calls: [{ id: 'c1', name: 'read', arguments: '{"path":"a.ts"}' }] }),
        chars: 70, durationMs: 900, freshness: 'new',
      },
      { index: 3, category: 'tool-result', source: 'read', preview: '文件内容', full: '文件内容全文', chars: 6, freshness: 'new' },
    ],
  },
}

const REQ102: CapturedRequest = {
  ...REQ101,
  seq: 102, requestNumber: 102,
  startedAt: 8_000,
  usage: { inputTokens: 500, outputTokens: 200, cacheReadTokens: 9_500 },
  timing: { waitMs: 300, textMs: 1_500, totalMs: 2_000 },
  responseSummary: { kind: 'text' },
  segments: { ...REQ101.segments },
}

const REQ201: CapturedRequest = {
  ...REQ101,
  seq: 201, requestNumber: 201,
  scopeId: 'child-1',
  config: {},
  startedAt: 5_000,
  usage: { inputTokens: 100, outputTokens: 20 },
  timing: { waitMs: 100, textMs: 200, totalMs: 400 },
  responseSummary: { kind: 'text' },
  segments: { system: [], tools: [], history: [], added: REQ101.segments.added },
}

const scope = (over: Partial<AgentScopeOverview>): AgentScopeOverview => ({
  scopeId: 'main',
  scopeSeq: 1,
  kind: 'main',
  status: 'ok',
  config: { provider: 'deepseek', model: 'deepseek-chat', maxTokens: 131_072 },
  startedAt: 3_000,
  endedAt: 9_000,
  requests: [],
  ...over,
})

const OVERVIEW2: TurnOverview = {
  turn: TURNS[1] as TurnListItem,
  scopes: [
    scope({
      scopeId: 'main',
      requests: [
        { seq: 101, requestNumber: 101, scopeId: 'main', status: 'ok', responseSummary: { kind: 'tool', name: 'read', hint: 'a.ts' }, startedAt: 3_100, usage: REQ101.usage, totalMs: 4_200, totalChars: 126 },
        { seq: 102, requestNumber: 102, scopeId: 'main', status: 'ok', responseSummary: { kind: 'text' }, startedAt: 8_000, usage: REQ102.usage, totalMs: 2_000, totalChars: 130 },
      ],
    }),
    scope({
      scopeId: 'child-1', scopeSeq: 2, kind: 'subagent', label: '提取 JSON', startedAt: 5_000, endedAt: 5_400,
      requests: [
        { seq: 201, requestNumber: 201, scopeId: 'child-1', status: 'ok', responseSummary: { kind: 'text' }, startedAt: 5_000, usage: REQ201.usage, totalMs: 400, totalChars: 76 },
      ],
    }),
    scope({
      scopeId: 'child-2', scopeSeq: 3, kind: 'subagent', label: '失败的提取', status: 'failed',
      error: 'provider timeout', startedAt: 6_000, endedAt: 7_500, requests: [],
    }),
  ],
}

const OVERVIEW1: TurnOverview = {
  turn: TURNS[0] as TurnListItem,
  scopes: [scope({
    requests: [
      { seq: 11, requestNumber: 11, scopeId: 'main', status: 'ok', responseSummary: { kind: 'text' }, startedAt: 1_100, usage: REQ101.usage, totalMs: 900, totalChars: 126 },
    ],
  })],
}

const TIMING2: TurnTiming = {
  turnSeq: 2,
  totalMs: 6_000,
  buckets: { waitMs: 700, reasoningMs: 1_000, toolArgsMs: 300, textMs: 2_500, toolExecMs: 700, otherMs: 1_900 },
  lanes: [
    { kind: 'wait', requestSeq: 101, scopeId: 'main', startedAt: 3_100, durationMs: 400 },
    { kind: 'reasoning', requestSeq: 101, scopeId: 'main', startedAt: 3_500, durationMs: 1_000 },
    { kind: 'tool-args', requestSeq: 101, scopeId: 'main', startedAt: 4_500, durationMs: 300, tool: 'read' },
    { kind: 'text', requestSeq: 101, scopeId: 'main', startedAt: 4_800, durationMs: 300 },
    { kind: 'tool-exec', requestSeq: 101, scopeId: 'main', startedAt: 5_100, durationMs: 700, tool: 'read' },
    { kind: 'wait', requestSeq: 201, scopeId: 'child-1', startedAt: 5_000, durationMs: 100 },
    { kind: 'text', requestSeq: 201, scopeId: 'child-1', startedAt: 5_100, durationMs: 200 },
    { kind: 'wait', requestSeq: 102, scopeId: 'main', startedAt: 8_000, durationMs: 200 },
    { kind: 'text', requestSeq: 102, scopeId: 'main', startedAt: 8_200, durationMs: 1_500 },
  ],
  tools: [{ tool: 'read', calls: 1, totalMs: 700, argsMs: 300 }],
}

interface BenchOptions {
  /** listTurns' room-records flag (batch 5 S8). */
  readonly roomRecords?: 'none' | 'some' | undefined
  readonly openMemberAt?: ((memberSession: string, at: number) => void) | undefined
  readonly turns?: TurnListItem[] | undefined
  readonly backfill?: BackfillInfo | undefined
  readonly listError?: boolean | undefined
  /** Fail the FIRST listTurns call this way, succeed after (retry coverage). */
  readonly listFailFirst?: 'refusal' | 'reject' | undefined
  readonly params?: RequestInspectorTabParams | undefined
  readonly revision?: number | undefined
  /** Per-test getTurn override (replaces the turnSeq 1/2 routing). */
  readonly overview?: ((turnSeq: number) => TurnOverview | undefined) | undefined
  /** Per-test getRequest override (merged over the fixture routing). */
  readonly requests?: Record<number, CapturedRequest> | undefined
  /** The log's host-turn range (turns outside the list are not loaded). */
  readonly range?: { first: number; last: number } | undefined
  /** The ordinal count of the currently loaded window. */
  readonly total?: number | undefined
  /** Runs when the panel asks the session to page history back. */
  readonly onLoadThrough?: (() => void) | undefined
  /** Coordinator handoffs on the session trend. */
  readonly handoffs?: readonly { at: number; name: string }[] | undefined
  /** The plugin-level hand-over to a member's session (absent: the host cannot open sessions). */
  readonly openInMemberSession?: ((memberSession: string, target: { callId: string; hostTurn?: number; request?: { startedAt: number; requestNumber?: number } }) => void) | undefined
  /** The sidebar's own session (default s1). */
  readonly sessionId?: string | undefined
}

function bench(opts: BenchOptions = {}) {
  let listAttempts = 0
  const mocks = {
    getSessionTrend: vi.fn(async () => ({ ok: true, value: { turns: opts.turns ?? TURNS, backfill: { state: 'complete' }, ...opts.handoffs === undefined ? {} : { handoffs: opts.handoffs }, requests: [...OVERVIEW1.scopes.flatMap(scope => scope.requests.map(request => ({ ...request, turnSeq: 1 }))), ...OVERVIEW2.scopes.flatMap(scope => scope.requests.map(request => ({ ...request, turnSeq: 2 })))] } })),
    listTurns: vi.fn(async (): Promise<Result<ListTurnsResult>> => {
      const attempt = listAttempts
      listAttempts += 1
      if (opts.listError !== true && opts.listFailFirst === 'reject' && attempt === 0) {
        // The gateway runtime's exact-arity gate rejects before any network traffic.
        throw new Error('client api: requestInspector/listTurns expected 2 argument(s), got 1')
      }
      if (opts.listError === true || (opts.listFailFirst !== undefined && attempt === 0)) {
        return { ok: false, error: { code: 'x', message: 'boom' } }
      }
      return { ok: true, value: { turns: opts.turns ?? TURNS, backfill: opts.backfill ?? { state: 'complete' }, ...opts.range === undefined ? {} : { range: opts.range }, ...opts.total === undefined ? {} : { total: opts.total }, ...opts.roomRecords === undefined ? {} : { roomRecords: opts.roomRecords } } }
    }),
    loadThrough: vi.fn(async (_sessionId: string, _seq: number): Promise<void> => { opts.onLoadThrough?.() }),
    loadTurns: vi.fn(async (): Promise<Result<ListTurnsResult>> => ({ ok: true, value: { turns: opts.turns ?? TURNS, backfill: { state: 'complete' }, ...opts.range === undefined ? {} : { range: opts.range }, ...opts.total === undefined ? {} : { total: opts.total } } })),
    getTurn: vi.fn(async (_sessionId: string, turnSeq: number): Promise<Result<TurnOverview | undefined>> => ({
      ok: true,
      value: opts.overview !== undefined
        ? opts.overview(turnSeq)
        : turnSeq === 2 ? OVERVIEW2 : turnSeq === 1 ? OVERVIEW1 : undefined,
    })),
    getRequest: vi.fn(async (_sessionId: string, seq: number): Promise<Result<CapturedRequest | undefined>> => ({
      ok: true,
      value: opts.requests?.[seq] ?? (seq === 101 ? REQ101 : seq === 102 ? REQ102 : seq === 201 ? REQ201 : seq === 11 ? { ...REQ101, seq: 11, requestNumber: 11, responseSummary: { kind: 'text' } } : undefined),
    })),
    getTurnTiming: vi.fn(async (): Promise<Result<TurnTiming | undefined>> => ({ ok: true, value: TIMING2 })),
  }
  // The signal is per tab occurrence — one controller per bench, never per render.
  const signal = new AbortController().signal
  const props = {
    sessionId: opts.sessionId ?? 's1',
    ...opts.openInMemberSession === undefined ? {} : { openInMemberSession: opts.openInMemberSession },
    ...opts.openMemberAt === undefined ? {} : { openMemberAt: opts.openMemberAt },
    useTabInfo: () => ({
      sidebar: { expanded: true, fullscreen: false },
      panel: { id: 'p1' },
      tab: {
        navigation: { address: 'dsh-page://context-lens', params: opts.params, revision: opts.revision ?? 0 },
        signal,
      },
    }),
    t,
    ...mocks,
  } as unknown as InspectorTabProps
  const { container } = render(<InspectorPanel {...props} />)
  return { mocks, container }
}

/** Expand a segment block / row by its summary text. */
function openDetails(name: string | RegExp): void {
  const summary = screen.getByText(name).closest('summary')
  if (summary === null) throw new Error(`summary not found: ${String(name)}`)
  fireEvent.click(summary)
}

afterEach(() => {
  cleanup()
})

describe('InspectorPanel · token tab', () => {
  it('mounts at the latest turn: query line, scope chips, request cards, the selected request detail', async () => {
    bench()
    await waitFor(() => expect(screen.getByText('#101 · read:a.ts')).toBeTruthy())
    // The query line and the turn switcher default to turn 2 (the latest).
    expect(screen.getByText('第二条 query')).toBeTruthy()
    const trigger = screen.getByRole('button', { name: zh['turn.switch'] })
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu')
    expect(trigger.textContent).toContain('2 / 2')
    expect(screen.getByText('第二条 query')).toBeTruthy()
    // Scope chips: 主对话 + one per delegation run (never merged), anchored by
    // the per-session scope ordinal — the failed 0-request run gets its #N too.
    expect(screen.getByRole('tab', { name: /主对话\s*2/ })).toBeTruthy()
    expect(screen.getByRole('tab', { name: /提取 JSON/ })).toBeTruthy()
    expect(screen.getByRole('tab', { name: /失败的提取/ })).toBeTruthy()
    // The detail anchor + the four blocks.
    expect(screen.getByRole('region', { name: zh['lens.exchange'] })).toBeTruthy()
    // The anchor names the response; the selected card's title repeats it.
    expect(screen.getByRole('button', { name: '#101 · read:a.ts' })).toBeTruthy()
    expect(screen.getByText(zh['lens.layerSystem'])).toBeTruthy()
    expect(screen.getByText(zh['lens.layerTools'])).toBeTruthy()
    expect(screen.getByText(zh['lens.layerHistory'])).toBeTruthy()
    expect(screen.getAllByText(new RegExp(zh['lens.layerAdded'])).length).toBeGreaterThan(0)
  })

  it('labels missing provider usage instead of presenting it as a zero count', async () => {
    const { usage: _usage, ...withoutUsage } = REQ101
    bench({ requests: { 101: withoutUsage } })
    await waitFor(() => expect(screen.getByText('#101 · read:a.ts')).toBeTruthy())
    expect(screen.getAllByText(zh['usage.unreported']).length).toBeGreaterThanOrEqual(2)
    expect(screen.getByText('输出 未上报 · 首字 0.4s')).toBeTruthy()
  })

  it('keeps history collapsed and added open; rows expand to verbatim text', async () => {
    bench()
    await waitFor(() => expect(screen.getByText('#101 · read:a.ts')).toBeTruthy())
    // Added is open by default: the tool-result row is visible; history is collapsed.
    await waitFor(() => expect(screen.getByText('文件内容')).toBeTruthy())
    expect(screen.queryByText('历史用户输入')).toBeNull()
    // Expand 历史上下文 → the user row appears; expanding it shows the full text.
    openDetails(zh['lens.layerHistory'])
    await waitFor(() => expect(screen.getByText('历史用户输入')).toBeTruthy())
    openDetails('历史用户输入')
    await waitFor(() => expect(screen.getByText('历史用户输入全文')).toBeTruthy())
  })

  it('unfolds an assistant row into reasoning / text / tool_call sections', async () => {
    bench()
    await waitFor(() => expect(screen.getByText('#101 · read:a.ts')).toBeTruthy())
    const row = screen.getByText('→ read').closest('details')
    if (row === null) throw new Error('assistant row not found')
    openDetails('→ read')
    // The 输出 block renders its own reasoning/text/tool_call labels — scope to the row.
    await waitFor(() => expect(within(row).getByText('先想一下')).toBeTruthy())
    expect(within(row).getByText('reasoning')).toBeTruthy()
    expect(within(row).getByText('读一下文件')).toBeTruthy()
    expect(within(row).getByText('tool_call · read')).toBeTruthy()
  })

  it('expands 工具定义 to the compact grid of tool cells', async () => {
    bench()
    await waitFor(() => expect(screen.getByText('#101 · read:a.ts')).toBeTruthy())
    // The tools block is collapsed: 'write' appears only in a tool cell.
    expect(screen.queryByText('write')).toBeNull()
    openDetails(zh['lens.layerTools'])
    await waitFor(() => expect(screen.getByText('write')).toBeTruthy())
    expect(screen.getAllByText('read').length).toBeGreaterThanOrEqual(2)
  })

  it('filters the detail rows by a legend category and clears back', async () => {
    bench()
    await waitFor(() => expect(screen.getByText('#101 · read:a.ts')).toBeTruthy())
    openDetails(zh['lens.layerHistory'])
    await waitFor(() => expect(screen.getByText('历史用户输入')).toBeTruthy())
    // Click the 用户消息 legend entry → only user rows stay in history/added.
    fireEvent.click(screen.getByRole('button', { name: new RegExp(zh['cat.user']) }))
    expect(screen.getByRole('button', { name: new RegExp(zh['cat.user']) }).getAttribute('aria-pressed')).toBe('true')
    // Exchange is independent of the composition filter.
    expect(within(screen.getByRole('region', { name: zh['lens.exchange'] })).getByText('文件内容全文')).toBeTruthy()
    expect(screen.getByText('历史用户输入')).toBeTruthy()
    // Clicking the same legend entry clears the filter.
    fireEvent.click(screen.getByRole('button', { name: new RegExp(zh['cat.user']) }))
    await waitFor(() => expect(screen.getByText('文件内容')).toBeTruthy())
  })

  it('switches the selected request from the card list', async () => {
    bench()
    await waitFor(() => expect(screen.getByText('#101 · read:a.ts')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: /#102 · 助手回复/ }))
    await waitFor(() => expect(screen.getByText('#102 · 助手回复', { selector: 'b' })).toBeTruthy())
  })
})

describe('InspectorPanel · turn switcher / navigation params', () => {
  it('switches turns from the menu', async () => {
    bench()
    await waitFor(() => expect(screen.getByText('第二条 query')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: zh['turn.switch'] }))
    // Newest first; rows carry the request count and token totals.
    const items = screen.getAllByRole('menuitem')
    expect(items[0]?.textContent).toContain('turn 2')
    expect(items[1]?.textContent).toContain('turn 1')
    expect(items[1]?.textContent).toContain('1 请求')
    expect(items[1]?.textContent).toContain('输入 1.0k')
    expect(items[1]?.textContent).toContain('输出 50')
    fireEvent.click(items[1] as HTMLElement)
    await waitFor(() => expect(screen.getByText('#11 · 助手回复')).toBeTruthy())
    expect(screen.getByText('第一条 query')).toBeTruthy()
    expect(screen.getByRole('button', { name: zh['turn.switch'] }).textContent).toContain('1 / 2')
  })

  it('applies navigation params on the first revision (the turn action entry)', async () => {
    bench({ params: { turnSeq: 1 }, revision: 1 })
    await waitFor(() => expect(screen.getByText('#11 · 助手回复')).toBeTruthy())
    expect(screen.getByRole('button', { name: zh['turn.switch'] }).textContent).toContain('1 / 2')
  })
})

describe('InspectorPanel · scope chips', () => {
  it('shows the failure state page for a failed run with 0 requests', async () => {
    bench()
    await waitFor(() => expect(screen.getByRole('tab', { name: /失败的提取/ })).toBeTruthy())
    fireEvent.click(screen.getByRole('tab', { name: /失败的提取/ }))
    await waitFor(() => expect(screen.getByText(zh['run.failed'])).toBeTruthy())
    expect(screen.getByText('provider timeout')).toBeTruthy()
    expect(screen.getByText(/0 次模型调用/)).toBeTruthy()
  })

  it('switches to a delegation run and renders its (honestly empty) system/tools', async () => {
    bench()
    await waitFor(() => expect(screen.getByRole('tab', { name: /提取 JSON/ })).toBeTruthy())
    fireEvent.click(screen.getByRole('tab', { name: /提取 JSON/ }))
    await waitFor(() => expect(screen.getByText('#201 · 助手回复')).toBeTruthy())
    // The child-lane scope has no captured system/tools: the blocks render the empty states.
    openDetails(zh['lens.layerSystem'])
    await waitFor(() => expect(screen.getByText(zh['seg.systemEmpty'])).toBeTruthy())
    openDetails(zh['lens.layerTools'])
    await waitFor(() => expect(screen.getByText(zh['seg.toolsEmpty'])).toBeTruthy())
  })
})

describe('InspectorPanel · a room member\'s calls', () => {
  // Turn 2 as a room round; its child-1 run is the member 443e7c65's.
  const ROOM_TURNS: TurnListItem[] = [TURNS[0]!, { ...TURNS[1]!, room: { targets: ['尼尔盖曼'] } }]
  const MEMBER_OVERVIEW: TurnOverview = { ...OVERVIEW2, turn: ROOM_TURNS[1]!, scopes: OVERVIEW2.scopes.map(s => s.scopeId === 'child-1' ? { ...s, scopeId: '443e7c65' } : s) }
  const MEMBER_REQ: CapturedRequest = {
    ...REQ201, scopeId: '443e7c65',
    segments: { ...REQ201.segments, added: [{ index: 3, category: 'tool-result', source: 'edit', preview: 'Replaced 1 occurrence', full: 'Replaced 1 occurrence in 第1章.md', chars: 26, toolCallId: 'tool_x', sourceTurn: 53, freshness: 'new' }] },
  }
  const memberBench = (open?: BenchOptions['openInMemberSession'], sessionId = 'room-a') => bench({
    sessionId, turns: ROOM_TURNS, openInMemberSession: open,
    overview: n => n === 2 ? MEMBER_OVERVIEW : n === 1 ? OVERVIEW1 : undefined,
    requests: { 201: MEMBER_REQ },
  })
  const toMemberRun = async () => {
    await waitFor(() => expect(screen.getByRole('tab', { name: /提取 JSON/ })).toBeTruthy())
    fireEvent.click(screen.getByRole('tab', { name: /提取 JSON/ }))
    await waitFor(() => expect(screen.getByText('Replaced 1 occurrence')).toBeTruthy())
    openDetails('Replaced 1 occurrence')
  }

  it('offers 在成员会话中查看 on a member run; it keeps the panel\'s place, then hands the call over', async () => {
    const open = vi.fn()
    memberBench(open)
    await toMemberRun()
    expect(screen.queryByRole('button', { name: '在会话中查看 ↗' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '在成员会话中查看 ↗' }))
    // The call (paged to via its own turn) and the request the reader was on (#201), so the
    // member's lens opens on the same context, not on the call's earlier turn.
    expect(open).toHaveBeenCalledWith('443e7c65', expect.objectContaining({
      callId: 'tool_x', hostTurn: 53, request: expect.objectContaining({ requestNumber: 201 }),
    }))
    // The room's panel unmounts with its Sidebar; on remount it is back on the member run.
    cleanup()
    memberBench(open)
    await waitFor(() => expect(screen.getByText('Replaced 1 occurrence')).toBeTruthy())
    expect(screen.getByRole('tab', { name: /提取 JSON/ }).getAttribute('aria-selected')).toBe('true')
    // Mounted again on the way back (the Sidebar re-adopting its store): still the same place.
    cleanup()
    memberBench(open)
    await waitFor(() => expect(screen.getByText('Replaced 1 occurrence')).toBeTruthy())
    expect(screen.getByRole('tab', { name: /提取 JSON/ }).getAttribute('aria-selected')).toBe('true')
    // Once the reader moves on, the kept place is dropped: a later mount opens as usual.
    fireEvent.click(screen.getByRole('tab', { name: /主对话|Main/ }))
    cleanup()
    memberBench(open)
    await waitFor(() => expect(screen.getByRole('tab', { name: /提取 JSON/ })).toBeTruthy())
    expect(screen.getByRole('tab', { name: /提取 JSON/ }).getAttribute('aria-selected')).toBe('false')
  })

  it('the hand-over carries the reading (filter, open row); the way back reopens that row', async () => {
    const open = vi.fn()
    memberBench(open, 'room-view')
    await toMemberRun()
    fireEvent.click(screen.getByRole('button', { name: '在成员会话中查看 ↗' }))
    expect(open).toHaveBeenCalledWith('443e7c65', expect.objectContaining({
      view: { filterCat: null, focus: { layer: 'added', position: 0 } },
    }))
    cleanup()
    memberBench(open, 'room-view')
    // Back on the member run with the same row open (its full text shows).
    await waitFor(() => expect(screen.getByText('Replaced 1 occurrence in 第1章.md', { selector: 'pre' })).toBeTruthy())
  })

  it('no hand-over without a way to open sessions: no button', async () => {
    memberBench(undefined, 'room-b')
    await toMemberRun()
    expect(screen.queryByRole('button', { name: /在成员会话中查看|在会话中查看/ })).toBeNull()
  })

  it('a locateCall navigation selects the call\'s turn and lands on the call row', async () => {
    const port = document.createElement('div')
    port.setAttribute('data-conversation-scroll', '')
    const row = document.createElement('div')
    row.setAttribute('data-chat-call-id', 'tool_y')
    port.appendChild(row)
    document.body.appendChild(port)
    const scrolled = vi.fn()
    Object.defineProperty(Element.prototype, 'scrollIntoView', { value: scrolled, configurable: true })
    try {
      bench({ params: { locateCall: { callId: 'tool_y', hostTurn: 1 } }, revision: 1 })
      await waitFor(() => expect(screen.getByRole('button', { name: zh['turn.switch'] }).textContent).toContain('1 / 2'))
      await waitFor(() => expect(scrolled.mock.instances).toContain(row))
    } finally {
      port.remove()
    }
  })
})

describe('InspectorPanel · a handed-over reading', () => {
  it('a locateCall navigation reads the same request the same way: its filter on, its row open', async () => {
    bench({ params: { locateCall: { callId: 'tool_none', hostTurn: 2, request: { startedAt: 3_100, requestNumber: 101 }, view: { filterCat: 'user', focus: { layer: 'history', position: 0 } } } }, revision: 1 })
    await waitFor(() => expect(screen.getByText('历史用户输入全文')).toBeTruthy())
    // The filter is on: the tool result row is filtered out.
    expect(screen.queryByText('文件内容')).toBeNull()
  })
})

describe('InspectorPanel · timing tab', () => {
  it('renders the whole-turn buckets, the per-tool breakdown and the call rows', async () => {
    const { container } = bench()
    await waitFor(() => expect(screen.getByText('#101 · read:a.ts')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: zh['view.time'] }))
    await waitFor(() => expect(screen.getByText(new RegExp('^' + zh['lens.toolTime']))).toBeTruthy())
    expect(screen.getByText(zh['time.total'])).toBeTruthy()
    // The legend and the call-row chips share the bucket vocabulary.
    expect(screen.getAllByText(zh['time.bucket.wait']).length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText(zh['time.bucket.other']).length).toBeGreaterThanOrEqual(1)
    // The per-tool row.
    expect(screen.getByText('read')).toBeTruthy()
    // Every agent remains visible on the timeline, including the child.
    const sub = screen.getByRole('button', { name: '#201 ' + zh['time.bucket.wait'] })
    fireEvent.click(sub)
    // …landing on the token tab with the run's scope selected and #201 in detail.
    await waitFor(() => expect(screen.getByText('#201 · 助手回复')).toBeTruthy())
    expect(screen.getByRole('button', { name: zh['view.token'] }).getAttribute('aria-pressed')).toBe('true')
  })

  it('the session map switches turns without leaving the timing view', async () => {
    bench()
    await waitFor(() => expect(screen.getByText('#101 · read:a.ts')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: zh['view.time'] }))
    await waitFor(() => expect(screen.getByText(zh['time.total'])).toBeTruthy())
    const bars = screen.getAllByRole('button', { name: /^turn 1 #/ })
    fireEvent.click(bars[0]!)
    await waitFor(() => expect(screen.getByText('第一条 query')).toBeTruthy())
    expect(screen.getByRole('button', { name: zh['view.time'] }).getAttribute('aria-pressed')).toBe('true')
  })

  it('filters the timing view to the selected delegation run', async () => {
    const { container } = bench()
    await waitFor(() => expect(screen.getByText('#101 · read:a.ts')).toBeTruthy())
    fireEvent.click(screen.getByRole('tab', { name: /提取 JSON/ }))
    fireEvent.click(screen.getByRole('button', { name: zh['view.time'] }))
    await waitFor(() => expect(screen.getByText(zh['time.totalScope'])).toBeTruthy())
    // Non-tool details contain only this run, while the shared timeline keeps all scopes.
    const rows = container.querySelectorAll('[class*="ttDetail"]')
    expect(rows).toHaveLength(1)
    expect(rows[0]?.textContent).toContain('#201')
    expect(screen.queryByText('read', { selector: 'td' })).toBeNull()
  })
})

describe('InspectorPanel · request-local JSON view', () => {
  it('keeps navigation and metrics while JSON replaces only the request sections, with no footer', async () => {
    bench()
    await screen.findByText('#101 · read:a.ts')
    expect(screen.queryByRole('button', { name: /wire body/ })).toBeNull()
    expect(screen.queryByRole('button', { name: zh['view.structured'] })).toBeNull()
    const toggle = screen.getByRole('button', { name: zh['view.raw'] })
    fireEvent.click(toggle)
    expect(screen.getByText(/"seq": 101/)).toBeTruthy()
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('navigation', { name: zh['view.token'] })).toBeTruthy()
    expect(screen.getByText('196 字符')).toBeTruthy()
    expect(screen.queryByRole('region', { name: zh['lens.exchange'] })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '#102 · 助手回复' }))
    await screen.findByText(/"seq": 102/)
    fireEvent.click(screen.getByRole('button', { name: zh['view.raw'] }))
    expect(screen.getByRole('region', { name: zh['lens.exchange'] })).toBeTruthy()
  })
})

describe('InspectorPanel · empty and error states', () => {
  it('reports a session without captured turns', async () => {
    bench({ turns: [] })
    await waitFor(() => expect(screen.getByText(zh['state.noTurns'])).toBeTruthy())
  })

  it('distinguishes an unreadable log from a genuinely empty session', async () => {
    bench({ turns: [], backfill: { state: 'broken', reason: 'unknown event type "future/event"' } })
    await waitFor(() => expect(screen.getByText(/日志不可读/)).toBeTruthy())
    expect(screen.getByText(/future\/event/)).toBeTruthy()
    expect(screen.queryByText(zh['state.noTurns'])).toBeNull()
  })

  it('shows turns the log holds but the panel has not loaded as a cell that loads them', async () => {
    const { mocks } = bench({ range: { first: 1, last: 40 } })
    await waitFor(() => expect(screen.getByText('#101 · read:a.ts')).toBeTruthy())
    const cell = await screen.findByRole('button', { name: '第 3–40 轮未载入 · 载入更新 30 轮' })
    fireEvent.click(cell)
    // A newer run loads the 30 turns starting at its first turn.
    await waitFor(() => expect(mocks.loadTurns).toHaveBeenCalledWith('s1', 32))
    // The switcher counts against the whole log.
    expect(screen.getByRole('button', { name: zh['turn.switch'] }).textContent).toContain('/ 40')
  })

  it('uses the full log range as the switcher denominator when only a window is loaded', async () => {
    bench({ range: { first: 1, last: 103 }, total: 2 })
    await waitFor(() => expect(screen.getByRole('button', { name: zh['turn.switch'] }).textContent).toContain('2 / 103'))
  })

  it('uses room ordinals for both numbers when host turns cover only the first round', async () => {
    bench({ turns: [TURNS[0]!, { ...TURNS[1]!, ordinal: 5, room: { targets: ['Ada'] } }], range: { first: 1, last: 1 }, total: 5 })
    await waitFor(() => expect(screen.getByRole('button', { name: zh['turn.switch'] }).textContent).toContain('5 / 5'))
  })

  it('reports a listTurns failure', async () => {
    bench({ listError: true })
    await waitFor(() => expect(screen.getByText(/boom/)).toBeTruthy())
  })

  it('a refused listTurns shows the error with a retry action; the retry refetches and recovers', async () => {
    const { mocks } = bench({ listFailFirst: 'refusal' })
    await waitFor(() => expect(screen.getByText(/boom/)).toBeTruthy())
    // The failure is an explicit error state — never the spinner.
    expect(screen.queryByText(zh['state.loading'])).toBeNull()
    const callsBefore = mocks.listTurns.mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: zh['state.retry'] }))
    await waitFor(() => expect(screen.getByText('#101 · read:a.ts')).toBeTruthy())
    expect(mocks.listTurns.mock.calls.length).toBeGreaterThan(callsBefore)
    expect(screen.queryByText(/boom/)).toBeNull()
  })

  it('a call rejected before any network traffic (the arity gate shape) lands in the error state, not loading', async () => {
    const { mocks } = bench({ listFailFirst: 'reject' })
    await waitFor(() => expect(screen.getByText(/expected 2 argument\(s\), got 1/)).toBeTruthy())
    expect(screen.queryByText(zh['state.loading'])).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: zh['state.retry'] }))
    await waitFor(() => expect(screen.getByText('#101 · read:a.ts')).toBeTruthy())
    expect(mocks.listTurns.mock.calls.length).toBeGreaterThanOrEqual(2)
  })

  it('reports a turn whose capture left the buffer', async () => {
    // Turn 3 is in the list but getTurn returns undefined (evicted between reads).
    const evicted: TurnListItem = {
      sessionId: 's1', turnSeq: 3, query: '被淘汰的 turn', startedAt: 10_000,
      requestCount: 1, scopeCount: 1, failedScopeCount: 0, totalInputTokens: 1, totalOutputTokens: 1,
    }
    bench({ turns: [...TURNS, evicted], params: { turnSeq: 3 }, revision: 1 })
    await waitFor(() => expect(screen.getByText(zh['state.turnMissing'])).toBeTruthy())
  })
})

describe('InspectorPanel · scroll-sync + 最新', () => {
  const scrollIntoView = vi.fn()
  const scrollTo = vi.fn()
  let port: HTMLElement | null = null

  beforeEach(() => {
    scrollIntoView.mockClear()
    scrollTo.mockClear()
    // jsdom implements neither primitive.
    Object.defineProperty(Element.prototype, 'scrollIntoView', { value: scrollIntoView, configurable: true })
    Object.defineProperty(Element.prototype, 'scrollTo', { value: scrollTo, configurable: true })
  })

  afterEach(() => {
    port?.remove()
    port = null
  })

  /** Append a fake conversation scrollport with the given host turns. */
  function mountConversation(turns: number[]): void {
    port = document.createElement('div')
    port.setAttribute('data-conversation-scroll', '')
    for (const n of turns) {
      const row = document.createElement('div')
      row.setAttribute('data-chat-turn', String(n))
      port.appendChild(row)
    }
    document.body.appendChild(port)
  }

  it('switching turns scrolls the conversation to that turn anchor', async () => {
    mountConversation([1, 2])
    bench()
    await waitFor(() => expect(screen.getByText('第二条 query')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: zh['turn.switch'] }))
    fireEvent.click(screen.getByRole('menuitem', { name: /turn 1/ }))
    await waitFor(() => expect(screen.getByText('第一条 query')).toBeTruthy())
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' })
    expect(scrollIntoView.mock.instances[0]).toBe(port?.querySelector('[data-chat-turn="1"]'))
  })

  it('reselecting the current turn from the menu re-syncs the conversation without resetting its request', async () => {
    mountConversation([1, 2])
    bench()
    await waitFor(() => expect(screen.getByText('#101 · read:a.ts')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: /^turn 2 #102 · / }))
    await waitFor(() => expect(screen.getByText('#102 · 助手回复', { selector: 'b' })).toBeTruthy())
    scrollIntoView.mockClear()
    fireEvent.click(screen.getByRole('button', { name: zh['turn.switch'] }))
    fireEvent.click(screen.getByRole('menuitem', { name: /turn 2/ }))
    await waitFor(() => expect(scrollIntoView.mock.instances[0]).toBe(port?.querySelector('[data-chat-turn="2"]')))
    expect(screen.getByText('#102 · 助手回复', { selector: 'b' })).toBeTruthy()
  })

  it('clicking another request bar in the current turn still re-syncs the conversation', async () => {
    mountConversation([1, 2])
    bench()
    await waitFor(() => expect(screen.getByText('#101 · read:a.ts')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: /^turn 2 #102 · / }))
    await waitFor(() => expect(screen.getByText('#102 · 助手回复', { selector: 'b' })).toBeTruthy())
    expect(scrollIntoView.mock.instances[0]).toBe(port?.querySelector('[data-chat-turn="2"]'))
  })

  it('pages the chat history back before landing on a turn it has not rendered', async () => {
    mountConversation([2])
    const turns = [{ ...TURNS[0]!, startSeq: 5 }, TURNS[1]!]
    const { mocks } = bench({ turns, onLoadThrough: () => {
      // The session's loader renders the older turn above the loaded one.
      const row = document.createElement('div')
      row.setAttribute('data-chat-turn', '1')
      port?.prepend(row)
    } })
    await waitFor(() => expect(screen.getByText('第二条 query')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: zh['turn.switch'] }))
    fireEvent.click(screen.getByRole('menuitem', { name: /turn 1/ }))
    await waitFor(() => expect(mocks.loadThrough).toHaveBeenCalledWith('s1', 5))
    await waitFor(() => expect(scrollIntoView.mock.instances.at(-1)).toBe(port?.querySelector('[data-chat-turn="1"]')))
  })

  it('pages the chat history back before landing on a room round whose message it has not rendered', async () => {
    mountConversation([2])
    const round = { ...TURNS[0]!, hostTurn: undefined, ordinal: 1, room: { targets: ['coco'], messageId: 'u-r1' }, startSeq: 5 }
    const turns = [round, TURNS[1]!]
    const { mocks } = bench({ turns, onLoadThrough: () => {
      const row = document.createElement('div')
      row.setAttribute('data-chat-node-key', 'node:u-r1')
      port?.prepend(row)
    } })
    await waitFor(() => expect(screen.getByText('第二条 query')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: zh['turn.switch'] }))
    fireEvent.click(screen.getByRole('menuitem', { name: /turn 1|第 1 轮/ }))
    await waitFor(() => expect(mocks.loadThrough).toHaveBeenCalledWith('s1', 5))
    await waitFor(() => expect(scrollIntoView.mock.instances.at(-1)).toBe(port?.querySelector('[data-chat-node-key="node:u-r1"]')))
  })

  it('pages a manual restart continuation to its own room-auto-continue node', async () => {
    mountConversation([9])
    const round = { ...TURNS[0]!, turnSeq: -1_001_777, hostTurn: undefined, ordinal: 140, room: { targets: ['人物建模大师'], continuationSeq: 1777 }, startSeq: 1777 }
    const turns = [round, TURNS[1]!]
    const { mocks } = bench({ turns, overview: seq => seq === round.turnSeq ? { ...OVERVIEW1, turn: round } : OVERVIEW2, onLoadThrough: () => {
      const row = document.createElement('div')
      row.setAttribute('data-chat-flow-kind', 'room-auto-continue')
      row.setAttribute('data-chat-anchor-key', '18:room-auto-continue1777')
      port?.appendChild(row)
    } })
    await waitFor(() => expect(screen.getByText('第二条 query')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: zh['turn.switch'] }))
    fireEvent.click(screen.getByRole('menuitem', { name: /turn 140|第 140 轮/ }))
    await waitFor(() => expect(mocks.loadThrough).toHaveBeenCalledWith('s1', 1777))
    await waitFor(() => expect(scrollIntoView.mock.instances.at(-1)).toBe(port?.querySelector('[data-chat-flow-kind="room-auto-continue"]')))
  })

  it('opening from the action row scroll-syncs to the navigated turn', async () => {
    mountConversation([1, 2])
    bench({ params: { turnSeq: 1 }, revision: 1 })
    await waitFor(() => expect(screen.getByText('#11 · 助手回复')).toBeTruthy())
    expect(scrollIntoView.mock.instances[0]).toBe(port?.querySelector('[data-chat-turn="1"]'))
  })

  it('no conversation mounted → silent no-op, the panel still switches', async () => {
    bench()
    await waitFor(() => expect(screen.getByText('第二条 query')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: zh['turn.switch'] }))
    fireEvent.click(screen.getByRole('menuitem', { name: /turn 1/ }))
    await waitFor(() => expect(screen.getByText('第一条 query')).toBeTruthy())
    expect(scrollIntoView).not.toHaveBeenCalled()
  })

  it('the 最新 button hides at the latest turn and, from an older turn, jumps and bottoms out', async () => {
    mountConversation([1, 2])
    bench()
    await waitFor(() => expect(screen.getByText('第二条 query')).toBeTruthy())
    expect(screen.queryByRole('button', { name: zh['turn.latest'] })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: zh['turn.switch'] }))
    fireEvent.click(screen.getByRole('menuitem', { name: /turn 1/ }))
    await waitFor(() => expect(screen.getByRole('button', { name: zh['turn.latest'] })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: zh['turn.latest'] }))
    await waitFor(() => expect(screen.getByText('第二条 query')).toBeTruthy())
    expect(scrollTo).toHaveBeenCalledTimes(1)
  })

  it('the 最新 button targets the latest REAL turn, skipping a trailing pseudo-turn', async () => {
    mountConversation([1, 2])
    const pseudo: TurnListItem = {
      sessionId: 's1', turnSeq: -1, query: 'compaction', startedAt: 10_000,
      requestCount: 1, scopeCount: 1, failedScopeCount: 0, totalInputTokens: 10, totalOutputTokens: 5,
    }
    bench({ turns: [...TURNS, pseudo] })
    // The default selection is the pseudo-turn (last in the list) — the button shows.
    await waitFor(() => expect(screen.getByRole('button', { name: zh['turn.latest'] })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: zh['turn.latest'] }))
    await waitFor(() => expect(screen.getByText('第二条 query')).toBeTruthy())
    expect(scrollTo).toHaveBeenCalledTimes(1)
  })
})

describe('InspectorPanel · 输出 section', () => {
  /** A one-scope, one-request turn-2 overview routing to the given capture. */
  function singleBench(detail: CapturedRequest) {
    const item = {
      seq: detail.seq, ...detail.requestNumber === undefined ? {} : { requestNumber: detail.requestNumber }, scopeId: 'main', status: detail.status, responseSummary: detail.responseSummary,
      startedAt: detail.startedAt,
      ...(detail.usage === undefined ? {} : { usage: detail.usage }),
      ...(detail.timing.totalMs === undefined ? {} : { totalMs: detail.timing.totalMs }),
      totalChars: 100,
    }
    const overview: TurnOverview = { turn: TURNS[1] as TurnListItem, scopes: [scope({ requests: [item] })] }
    return bench({ overview: seq => (seq === 2 ? overview : undefined), requests: { [detail.seq]: detail } })
  }

  it('renders the response verbatim — reasoning, text, and one row per tool call — expanded by default', async () => {
    bench()
    await waitFor(() => expect(screen.getByText('#101 · read:a.ts')).toBeTruthy())
    const out = screen.getByRole('region', { name: zh['out.title'] })
    expect(within(out).getByText('100 tok')).toBeTruthy()
    expect(within(out).getByText('本轮先把第二章结尾读进来，确认接续位置。')).toBeTruthy()
    expect(within(out).getByText('好的，先读第二章结尾。')).toBeTruthy()
    expect(within(out).getByText('read')).toBeTruthy()
    const value = within(out).getByRole('button', { name: 'path' })
    expect(value.textContent).toBe('a.ts')
    fireEvent.click(value)
    expect(value.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(value)
    expect(value.getAttribute('aria-expanded')).toBe('false')
  })

  it('shows 进行中 while the response is still streaming', async () => {
    const { usage: _usage, response: _response, ...rest } = REQ101
    singleBench({ ...rest, seq: 109, status: 'streaming' })
    await waitFor(() => expect(screen.getByText(zh['out.streaming'])).toBeTruthy())
  })

  it('shows the error text when the call failed before any block', async () => {
    const { response: _response, ...rest } = REQ101
    singleBench({ ...rest, seq: 110, status: 'failed', error: 'provider timeout' })
    await waitFor(() => expect(screen.getByText('provider timeout')).toBeTruthy())
    // Nothing fabricated in place of the absent response.
    expect(screen.queryByText('本轮先把第二章结尾读进来，确认接续位置。')).toBeNull()
  })

  it('renders the inert header with no body when an ok call has no captured response', async () => {
    const { response: _response, ...rest } = REQ101
    singleBench({ ...rest, seq: 111, status: 'ok' })
    await waitFor(() => expect(screen.getByText(zh['out.title'])).toBeTruthy())
    const block = screen.getByText(zh['out.title']).closest('div')
    if (block === null) throw new Error('输出 header not found')
    expect(block.textContent).toContain('100 tok')
    expect(screen.getByText(zh['lens.noResponse'])).toBeTruthy()
    // Inert: not a <details>, nothing expanded, nothing invented.
    expect(screen.getByText(zh['out.title']).closest('details')).toBeNull()
    expect(screen.queryByText('本轮先把第二章结尾读进来，确认接续位置。')).toBeNull()
  })
})

describe('InspectorPanel · 新增 provenance label', () => {
  it('labels the added assistant rows with the previous request in the same scope (within a turn)', async () => {
    bench()
    await waitFor(() => expect(screen.getByText('#101 · read:a.ts')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: /#102 · 助手回复/ }))
    await waitFor(() => expect(screen.getByText('← #101 的响应')).toBeTruthy())
  })

  it('resolves the previous request across turns for a turn’s first request in the scope', async () => {
    bench()
    // Default: turn 2, first main request #101 → previous = turn 1’s last main request (#11).
    await waitFor(() => expect(screen.getByText('← #11 的响应')).toBeTruthy())
  })

  it('labels nothing for the first request ever in a scope', async () => {
    bench()
    await waitFor(() => expect(screen.getByText('#101 · read:a.ts')).toBeTruthy())
    // Turn 1's only main request (#11): no previous turn exists.
    fireEvent.click(screen.getByRole('button', { name: zh['turn.switch'] }))
    fireEvent.click(screen.getByRole('menuitem', { name: /turn 1/ }))
    await waitFor(() => expect(screen.getByText('#11 · 助手回复')).toBeTruthy())
    expect(screen.queryByText(/← #\d+ 的响应/)).toBeNull()
  })
})

describe('Context Lens room decisions', () => {
  const decision = {
    id: 'd1', seq: 30, at: 2_500, scenario: 'report-timing', outcome: 'later', probability: 0.31, model: 'jev-latest', latencyMs: 900, cached: false,
    inputTokens: 538, outputTokens: 6, about: { from: '剪刀手', to: 'dsh' },
    request: { state: { coordinatorNotes: ['等两位都改完再看'], userWaitingSeconds: 102 }, questions: [{ id: 'deliver_now', type: 'noul', instructions: 'Should the results be handed over now?' }] },
    response: [{ id: 'deliver_now', answer: 0.31 }],
  }

  it('defaults to 房间决策 when the latest room round has decisions but no agent scopes', async () => {
    const onlyDecisions: TurnListItem = {
      ...TURNS[1]!, hostTurn: undefined, room: { targets: ['codex-game-master'] },
      requestCount: 0, scopeCount: 0, closingMessageId: undefined,
    }
    bench({
      turns: [TURNS[0]!, onlyDecisions],
      overview: seq => seq === onlyDecisions.turnSeq
        ? { turn: onlyDecisions, scopes: [], roomDecisions: [decision] } as never
        : OVERVIEW1,
    })
    const tab = await screen.findByRole('tab', { name: /房间决策/ })
    await waitFor(() => expect(tab.getAttribute('aria-selected')).toBe('true'))
    expect(screen.queryByText(zh['state.emptyScope'])).toBeNull()
    expect(screen.getByRole('button', { name: /#1 · 自动判断汇报时机/ }).textContent).toContain('538 → 6')
    expect(screen.getByText('等两位都改完再看', { exact: false })).toBeTruthy()
  })

  it('a 房间 tab after the agents lists the room\'s model calls; the detail shows the state, question, candidates and toggles to JSON; a jump lands on it', async () => {
    const turns = TURNS.map(turn => turn.turnSeq === 2 ? { ...turn, roomDecisionIds: ['d1'] } : turn)
    bench({ turns, overview: seq => seq === 2 ? { ...OVERVIEW2, roomDecisions: [decision] } as never : seq === 1 ? OVERVIEW1 : undefined,
      params: { roomDecision: 'd1' }, revision: 1 })
    const tab = await screen.findByRole('tab', { name: /房间/ })
    await waitFor(() => expect(tab.getAttribute('aria-selected')).toBe('true'))
    expect(screen.getByRole('button', { name: /#1 · 自动判断汇报时机/ }).textContent).toContain('538 → 6')
    expect(screen.getByText('等两位都改完再看', { exact: false })).toBeTruthy()
    expect(screen.getByText('Should the results be handed over now?')).toBeTruthy()
    expect(screen.getByText('剪刀手 的结果稍后统一汇报给 dsh')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: zh['view.raw'] }))
    expect(screen.getAllByText(/"deliver_now"/, { selector: 'pre' })).toHaveLength(2)
    // Only the room tab reads selected, and the main tab switches back.
    const selected = () => screen.getAllByRole('tab').filter(entry => entry.getAttribute('aria-selected') === 'true')
    expect(selected()).toEqual([tab])
    const main = screen.getAllByRole('tab')[0]!
    fireEvent.click(main)
    await waitFor(() => expect(selected()).toEqual([main]))
  })
})

describe('Context Lens inspecting another session', () => {
  it('reads the named session and selects the turn its message closed', async () => {
    const { mocks } = bench({ params: { sessionId: 'child-gm', messageId: 'm-1' }, revision: 1 })
    await waitFor(() => expect(mocks.listTurns).toHaveBeenCalledWith('child-gm'))
    await waitFor(() => expect(mocks.getTurn).toHaveBeenCalledWith('child-gm', 1))
  })
})

describe('Context Lens session trend', () => {
  it('keeps the session map on the main conversation while a participant is selected', async () => {
    bench()
    await screen.findByText('#101 · read:a.ts')
    const mainBars = () => screen.getAllByRole('button', { name: /^turn \d+ #\d+ · / }).map(bar => bar.getAttribute('aria-label'))
    const before = mainBars()
    expect(before).not.toContain('turn 2 #201 · 0%')
    fireEvent.click(screen.getByRole('tab', { name: /提取 JSON/ }))
    await waitFor(() => expect(screen.getByRole('tab', { name: /提取 JSON/ }).getAttribute('aria-selected')).toBe('true'))
    // The map does not switch to the participant; the tabs below do.
    expect(mainBars()).toEqual(before)
    expect(screen.queryByRole('button', { name: 'turn 2 #201 · 0%' })).toBeNull()
  })

  it('keeps a draggable range in sync with the overflowing map in both directions', async () => {
    bench()
    await screen.findByText('#101 · read:a.ts')
    const strip = screen.getByRole('region', { name: '主对话 · 输入走势' }).firstElementChild as HTMLElement
    Object.defineProperties(strip, {
      clientWidth: { configurable: true, value: 200 },
      scrollWidth: { configurable: true, value: 600 },
    })
    fireEvent.scroll(strip)
    const slider = screen.getByRole('slider', { name: zh['trend.scroll'] }) as HTMLInputElement
    expect(slider.max).toBe('400')
    fireEvent.change(slider, { target: { value: '150' } })
    expect(strip.scrollLeft).toBe(150)
    strip.scrollLeft = 275
    fireEvent.scroll(strip)
    expect(slider.value).toBe('275')
  })

  it('handoffs in one gap share one marker naming who holds the room; the tooltip keeps the chain', async () => {
    bench({ handoffs: [{ at: 500, name: 'kimi' }, { at: 2_500, name: '剪刀手' }, { at: 2_600, name: '剪刀手五号' }] })
    await screen.findByText('#101 · read:a.ts')
    expect(screen.getByText('kimi 接手')).toBeTruthy()
    const merged = screen.getByText('剪刀手五号 接手 +1').parentElement!
    expect(merged.getAttribute('title')).toBe('剪刀手 接手 → 剪刀手五号 接手')
    expect(screen.queryByText('剪刀手 接手')).toBeNull()
  })
})


describe('Context Lens composition filters', () => {
  it('counts only excess copies, exposes every duplicate, and leaves totals and exchange unchanged', async () => {
    const full = 'identical repeated tool failure message, longer than forty characters'
    const repeated = (index: number) => ({ index, category: 'tool-result' as const, source: 'read', full, preview: 'repeated failure', chars: full.length, freshness: 'history' as const })
    const history = [repeated(4), { ...repeated(5), full: full + 'different tail', preview: 'same prefix, different tail', chars: full.length + 14 }, repeated(6), repeated(7)]
    const detail = { ...REQ101, segments: { ...REQ101.segments, history } }
    bench({ requests: { 101: detail } })
    await screen.findByText('#101 · read:a.ts')
    const composition = screen.getByRole('region', { name: zh['lens.composition'] })
    const duplicate = within(composition).getByRole('button', { name: /只看重复/ })
    expect(duplicate.textContent).toContain(String(full.length * 2))
    const layer = within(composition).getByText(zh['lens.layerHistory']).closest('summary')!
    const original = layer.textContent?.slice(1)
    fireEvent.click(duplicate)
    expect(layer.parentElement?.hasAttribute('open')).toBe(true)
    expect(layer.textContent?.slice(1)).toBe(original)
    expect(within(composition).getAllByText('repeated failure')).toHaveLength(3)
    expect(within(composition).getAllByText('×3')).toHaveLength(3)
    expect(within(composition).queryByText('same prefix, different tail')).toBeNull()
    expect(within(screen.getByRole('region', { name: zh['lens.exchange'] })).getByText('文件内容全文')).toBeTruthy()
    // Category and duplicates are one exclusive filter, not two hidden constraints.
    fireEvent.click(within(composition).getByRole('button', { name: /工具结果/ }))
    expect(duplicate.getAttribute('aria-pressed')).toBe('false')
    expect(within(composition).getByText('same prefix, different tail')).toBeTruthy()
    fireEvent.click(duplicate)
    fireEvent.click(screen.getByRole('button', { name: '#102 · 助手回复' }))
    await screen.findByText('#102 · 助手回复', { selector: 'b' })
    expect(screen.queryByRole('button', { name: /只看重复/ })).toBeNull()
    expect(screen.getByText('文件内容')).toBeTruthy()
  })
})


describe('agent-local display numbers', () => {
  it('shows ordinals while selection and JSON retain internal query IDs; removes trend prose', async () => {
    const overview = structuredClone(OVERVIEW2)
    overview.scopes[0]!.requests[0]!.requestNumber = 2
    overview.scopes[0]!.requests[1]!.requestNumber = 3
    const { mocks, container } = bench({
      overview: () => overview,
      requests: { 101: { ...REQ101, requestNumber: 2 }, 102: { ...REQ102, requestNumber: 3 } },
    })
    await screen.findByRole('button', { name: '#2 · read:a.ts' })
    expect(screen.queryByRole('button', { name: '#101 · read:a.ts' })).toBeNull()
    expect(container.textContent).not.toContain('输入走势')
    expect(container.textContent).not.toContain('高度＝输入 tokens')
    fireEvent.click(screen.getByRole('button', { name: '#3 · 助手回复' }))
    await waitFor(() => expect(mocks.getRequest.mock.calls.some(call => call[1] === 102)).toBe(true))
    fireEvent.click(screen.getByRole('button', { name: zh['view.raw'] }))
    await screen.findByText(/"seq": 102/)
  })

  it('does not fall back to internal seq when historical numbering is unknown', async () => {
    const overview = structuredClone(OVERVIEW1)
    delete overview.scopes[0]!.requests[0]!.requestNumber
    const { requestNumber: _number, ...unknown } = REQ101
    bench({ turns: [TURNS[0]!], overview: () => overview, requests: { 11: { ...unknown, seq: 11 } } })
    await screen.findByRole('button', { name: '#— · 助手回复' })
    expect(screen.queryByRole('button', { name: '#11 · 助手回复' })).toBeNull()
    expect(screen.getAllByTitle(zh['req.numberUnknown']).length).toBeGreaterThan(0)
  })
})

describe('compression provenance navigation', () => {
  it('opens an auxiliary compaction across turns, then returns to the exact source request', async () => {
    const auxiliaryTurn: TurnListItem = { ...TURNS[0]!, turnSeq: -1, hostTurn: undefined, query: 'compaction', startedAt: 2500 }
    const auxiliary: CapturedRequest = { ...REQ101, seq: 301, requestNumber: undefined, purpose: 'compaction', responseSummary: { kind: 'compaction' }, compaction: { id: 'c', inputPartial: true, replacedCount: 2, before: { turnSeq: 1, scopeId: 'main', seq: 11 } } }
    const source: CapturedRequest = { ...REQ101, segments: { ...REQ101.segments, added: [{ index: 5, category: 'compaction', source: 'compact-checkpoint', full: 'Summary body', preview: 'Summary body', chars: 12, freshness: 'new', compactionId: 'c', compactionRequest: { turnSeq: -1, scopeId: 'main', seq: 301 } }] } }
    bench({ turns: [TURNS[0]!, auxiliaryTurn, TURNS[1]!], requests: { 101: source, 301: auxiliary }, overview: seq => seq === -1 ? { turn: auxiliaryTurn, scopes: [{ ...OVERVIEW1.scopes[0]!, requests: [{ ...OVERVIEW1.scopes[0]!.requests[0]!, seq: 301, requestNumber: undefined, responseSummary: { kind: 'compaction' } }] }] } : seq === 1 ? OVERVIEW1 : OVERVIEW2 })
    fireEvent.click(await screen.findByRole('button', { name: '查看压缩调用及原历史 ↗' }))
    await screen.findByText('日志恢复 · 压缩指令未记录 ⓘ')
    expect(screen.getByText('记录间隔')).toBeTruthy()
    expect(screen.getByText('日志未保留完整输入，不比较缓存前缀。')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '← 返回来源请求' }))
    await screen.findByRole('button', { name: '查看压缩调用及原历史 ↗' })
    expect(screen.getByRole('button', { name: '#101 · read:a.ts' }).getAttribute('aria-pressed')).toBe('true')
  })
})

describe('Context Lens room rounds without records (batch 5 S8)', () => {
  const OLD: TurnListItem = { ...TURNS[0]!, turnSeq: -1_000_020, hostTurn: undefined, ordinal: 1, query: '你好', room: { targets: ['coco'], unrecorded: true }, closingMessageId: undefined, requestCount: 0, scopeCount: 0 }
  const NEW: TurnListItem = { ...TURNS[1]!, turnSeq: -1_000_040, hostTurn: undefined, ordinal: 2, query: '写测试', room: { targets: ['coco'] }, closingMessageId: undefined }
  const GROUP: TurnListItem = { ...TURNS[0]!, turnSeq: -1_000_000, hostTurn: undefined, query: '', roomUnattributed: true, closingMessageId: undefined, requestCount: 1 }
  const fallback = { turn: OLD, scopes: [], roomFallback: { members: [{ name: 'coco', sessionId: 'child-coco', startedAt: 5_050, endedAt: 8_050 }, { name: 'ada', startedAt: 5_060 }] } }
  const member = { ...OVERVIEW2.scopes[1]!, scopeId: 'child-coco', kind: 'subagent' as const, label: 'coco',
    execution: { executionId: 'e3', cause: 'member', fromMember: 'kimi', unrecorded: ['call-boundaries', 'per-call-usage'] } }
  const overview = (seq: number): TurnOverview | undefined => seq === OLD.turnSeq ? fallback as never
    : seq === NEW.turnSeq ? { ...OVERVIEW2, turn: NEW, scopes: [member] } as never
      : seq === GROUP.turnSeq ? { turn: GROUP, scopes: [{ ...OVERVIEW2.scopes[1]!, scopeId: 'compaction:unattributed:child-coco', kind: 'compaction', label: 'coco',
        compaction: { member: { name: 'coco', source: 'auto', unrecorded: ['usage', 'before-after', 'summary'] } } }] } as never
        : undefined

  it('an old round in a mixed room says so on the round and opens the member\'s own lens at that time', async () => {
    const open = vi.fn()
    // Its own session: the door keeps this panel's place, which must not leak into the other cases.
    bench({ turns: [OLD, NEW, GROUP], roomRecords: 'some', overview, openMemberAt: open, params: { turnSeq: OLD.turnSeq }, revision: 1, sessionId: 'room-fallback' })
    expect(await screen.findByText(zh['room.fallbackTitle'])).toBeTruthy()
    // Mixed: no session-wide notice.
    expect(screen.queryByText(zh['room.fallbackSession'])).toBeNull()
    // A run whose session was never recorded has no door.
    expect(screen.getByText('ada（未记录成员会话）')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: `${zh['room.fallbackOpen']} · coco` }))
    expect(open).toHaveBeenCalledWith('child-coco', 5_050)
  })

  it('a room with no recorded round says it once at the top; each round keeps only its doors', async () => {
    bench({ turns: [OLD], roomRecords: 'none', overview, openMemberAt: vi.fn() })
    expect(await screen.findByText(zh['room.fallbackSession'])).toBeTruthy()
    expect(screen.queryByText(zh['room.fallbackTitle'])).toBeNull()
    expect(await screen.findByRole('button', { name: `${zh['room.fallbackOpen']} · coco` })).toBeTruthy()
  })

  it('a recorded round\'s member view says why it ran and what its source does not report', async () => {
    bench({ turns: [OLD, NEW, GROUP], roomRecords: 'some', overview, params: { turnSeq: NEW.turnSeq }, revision: 1 })
    expect(await screen.findByText('起因：成员 kimi 发来')).toBeTruthy()
    expect(screen.getByText('来源不记录：调用边界、逐次用量')).toBeTruthy()
    expect(screen.getByText(zh['exec.callBoundaries'])).toBeTruthy()
  })

  it('switches by sender, query, run or exact request without replacing the session map', async () => {
    const runs = [
      { id: 'a', requestSeqs: [101], messages: [{ origin: 'human', text: '检查场景' }] },
      { id: 'b', requestSeqs: [102], messages: [{ origin: 'report', sender: '美术', text: '栈道已更新', sourceRunId: 'c' }] },
    ]
    const target = { ...OVERVIEW2.scopes[0]!, runs }
    const source = { ...OVERVIEW2.scopes[1]!, runs: [{ id: 'c', requestSeqs: [201], messages: [{ origin: 'member', sender: '协调员', text: '请延长码头' }] }] }
    bench({ overview: () => ({ ...OVERVIEW2, scopes: [target, source] }) })
    const first = await screen.findByRole('button', { name: '第 1 次运行' })
    const chart = screen.getByRole('button', { name: /turn 2 #102/ })
    expect(screen.queryByRole('button', { name: /^#102 ·/ })).toBeNull()
    fireEvent.click(first)
    const field = screen.getByRole('combobox')
    for (const value of ['美术', '栈道', '2', '#102']) {
      fireEvent.change(field, { target: { value } })
      expect(screen.getAllByRole('option')).toHaveLength(1)
      expect(screen.getByRole('option').textContent).toContain('栈道')
    }
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(chart.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: /^#102 ·/ }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByText('请延长码头', { exact: false })).toBeTruthy()
    fireEvent.click(screen.getByTitle(zh['run.source']))
    expect(await screen.findByText('请延长码头')).toBeTruthy()
    fireEvent.click(await screen.findByRole('button', { name: /返回来源请求/ }))
    fireEvent.click(await screen.findByRole('button', { name: '第 2 次运行' }))
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' })
    expect(screen.queryByRole('listbox')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: zh['run.prev'] }))
    expect(screen.getByText('检查场景')).toBeTruthy()
    fireEvent.click(chart)
    expect(screen.getByText('栈道已更新')).toBeTruthy()
  })

  it('keeps the search field focused until a sidebar pointer click selects a run', async () => {
    const scope = { ...OVERVIEW2.scopes[0]!, runs: [
      { id: 'first', requestSeqs: [101], messages: [{ origin: 'human', text: '检查场景' }] },
      { id: 'second', requestSeqs: [102], messages: [{ origin: 'member', sender: '美术', text: '更新栈道' }] },
    ] }
    const { container: pane } = bench({ overview: () => ({ ...OVERVIEW2, scopes: [scope] }) })
    const trigger = await screen.findByRole('button', { name: '第 1 次运行' })
    // The sidebar captures pointerdown and focuses its pane for non-control targets.
    pane.tabIndex = -1
    pane.addEventListener('pointerdown', event => {
      const control = (event.target as Element).closest('button, input, textarea, select, a, [contenteditable], [tabindex]')
      if (!control || control === pane) pane.focus()
    }, true)
    fireEvent.click(trigger)
    const field = screen.getByRole('combobox')
    const title = within(screen.getByRole('listbox')).getByText('更新栈道')
    fireEvent.pointerDown(title)
    expect(document.activeElement).toBe(field)
    fireEvent.click(title)
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(screen.getByRole('button', { name: '第 2 次运行' })).toBe(document.activeElement)
    expect(screen.getByRole('button', { name: /^#102 ·/ }).getAttribute('aria-pressed')).toBe('true')
  })

  it('keeps both an empty run and unmapped requests accessible without copying the previous detail', async () => {
    const multi = { ...OVERVIEW2.scopes[0]!, runs: [
      { id: 'a', requestSeqs: [101], messages: [{ origin: 'human', text: '原始任务' }] },
      { id: 'b', requestSeqs: [], messages: [{ origin: 'report', sender: 'Ada', text: '第一条汇报' }, { origin: 'report', sender: 'Bea', text: '第二条汇报' }] },
    ] }
    bench({ overview: () => ({ ...OVERVIEW2, scopes: [multi] }) })
    fireEvent.click(await screen.findByRole('button', { name: zh['run.next'] }))
    expect(screen.getByText(zh['state.noRequests'])).toBeTruthy()
    expect(screen.getByText('第一条汇报')).toBeTruthy()
    expect(screen.queryByText('第二条汇报')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '展开全部 2 条消息' }))
    expect(screen.getByText('第二条汇报')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: zh['run.next'] }))
    expect(screen.getByRole('button', { name: /^#102 ·/ }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: zh['run.unassigned'] })).toBeTruthy()
    expect(screen.queryByText('第二条汇报')).toBeNull()
  })

  it('preserves the current request on cancel and can select a later request within the same run', async () => {
    const multi = { ...OVERVIEW2.scopes[0]!, runs: [
      { id: 'a', requestSeqs: [101, 102], messages: [{ origin: 'human', text: '第一条任务' }] },
      { id: 'b', requestSeqs: [], messages: [{ origin: 'member', sender: 'Ada', text: '后续任务' }] },
    ] }
    bench({ overview: () => ({ ...OVERVIEW2, scopes: [multi] }) })
    const trigger = await screen.findByRole('button', { name: '第 1 次运行' })
    fireEvent.click(trigger)
    const field = screen.getByRole('combobox')
    fireEvent.change(field, { target: { value: '#999' } })
    expect(screen.getByText(zh['run.empty'])).toBeTruthy()
    fireEvent.change(field, { target: { value: '#102' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    fireEvent.click(trigger)
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' })
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(screen.getByRole('button', { name: /^#102 ·/ }).getAttribute('aria-pressed')).toBe('true')
  })

  it('keeps legacy execution notes under one disclosure in the reader', async () => {
    const repeated = { ...member, execution: undefined, executions: [member.execution!, { executionId: 'e4', cause: 'execution' }] }
    const repeatedOverview = (seq: number): TurnOverview | undefined => seq === NEW.turnSeq
      ? { ...OVERVIEW2, turn: NEW, scopes: [repeated] } as never : overview(seq)
    bench({ turns: [OLD, NEW, GROUP], roomRecords: 'some', overview: repeatedOverview, params: { turnSeq: NEW.turnSeq }, revision: 1 })
    expect(await screen.findByText('起因：成员 kimi 发来')).toBeTruthy()
    expect(screen.getByText('起因：上一轮汇报触发')).toBeTruthy()
  })

  it('the 未归轮 group is never the landing turn, and shows unreported compaction facts as 未记录', async () => {
    bench({ turns: [OLD, NEW, GROUP], roomRecords: 'some', overview })
    // Lands on the latest round, not the group.
    expect(await screen.findByText('起因：成员 kimi 发来')).toBeTruthy()
    cleanup()
    bench({ turns: [OLD, NEW, GROUP], roomRecords: 'some', overview, params: { turnSeq: GROUP.turnSeq }, revision: 1 })
    expect(await screen.findByText(zh['room.unattributedNote'])).toBeTruthy()
    expect(screen.getByText('未记录：用量、前后大小、摘要')).toBeTruthy()
    // It belongs to no round: no 「在本轮中」.
    expect(screen.getByText('coco 的 CLI 自动压缩了上下文')).toBeTruthy()
    expect(screen.queryByText(/在本轮中/)).toBeNull()
  })

  it('a locateTime navigation selects the turn holding that moment', async () => {
    bench({ params: { locateTime: { at: 3_500 } }, revision: 1 })
    await waitFor(() => expect(screen.getByText('第二条 query')).toBeTruthy())
  })
})

describe('room round wait (room-timeline-order H1)', () => {
  it('says the wait in minutes and seconds', () => {
    expect(t('query.queued', { duration: queuedText(79_000, t as never) })).toBe('排队 1 分 19 秒后开始')
    expect(t('query.queued', { duration: queuedText(42_400, t as never) })).toBe('排队 42 秒后开始')
  })
})
