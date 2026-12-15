/**
 * An external CLI member's compaction (local-agent's `local-agent/compaction`)
 * read from the member's log: one compaction request with the call's usage and
 * the summary as its output, filed under the turn it belongs to.
 */
import { describe, expect, it } from 'vitest'
import { foldLogRows, openCursor, type SessionLogRow } from '../src/log-lane.ts'

const turn = (n: number, at: number): SessionLogRow[] => [
  { type: 'turn/start', seq: at, time: at, data: { turn: n } },
  { type: 'turn/end', seq: at + 1, time: at + 10, data: { turn: n, reason: { kind: 'completed' } } },
]

describe('CLI member compactions', () => {
  it('a /compact between turns has no turn, only the execution its records bracket; a CLI\'s own one belongs to the turn it ran in', () => {
    const rows: SessionLogRow[] = [
      ...turn(1, 100),
      { type: 'local-agent/execution', seq: 150, time: 205, data: { phase: 'start', executionId: 'e-compact', caller: 'room', operation: 'compact', parentSessionId: 'room', admittedAt: 205 } },
      { type: 'local-agent/compaction', seq: 200, time: 300, data: {
        source: 'manual', outcome: 'completed', provider: 'kimi-cli', model: 'k3.1-pro', summary: '前情提要',
        beforeTokens: 288_536, afterTokens: 44_671, usage: { inputTokens: 266_149, outputTokens: 2_819, cacheReadTokens: 18_944 },
        startedAt: 210, endedAt: 290, boundarySeq: 199,
      } },
      { type: 'local-agent/execution', seq: 201, time: 310, data: { phase: 'end', executionId: 'e-compact', outcome: 'done', turns: [], endedAt: 310 } },
      { type: 'turn/start', seq: 400, time: 400, data: { turn: 2 } },
      { type: 'local-agent/compaction', seq: 401, time: 450, data: { source: 'auto', outcome: 'failed', provider: 'codex-local', error: 'boom', startedAt: 440, endedAt: 450, boundarySeq: 400 } },
      { type: 'turn/end', seq: 402, time: 500, data: { turn: 2, reason: { kind: 'completed' } } },
    ]
    const built = foldLogRows(openCursor(), rows).filter(request => request.purpose === 'compaction')
    expect(built).toHaveLength(2)
    expect(built[0]).toMatchObject({
      executionId: 'e-compact', status: 'ok', startedAt: 210, settledAt: 290, responseSummary: { kind: 'compaction' },
      config: { provider: 'kimi-cli', model: 'k3.1-pro' },
      usage: { inputTokens: 266_149, outputTokens: 2_819, cacheReadTokens: 18_944 },
      compaction: { applied: true, inputPartial: true, betweenTurns: true, source: 'manual', beforeTokens: 288_536, afterTokens: 44_671 },
    })
    // Never filed under the turn that closed last: no record says it belongs there.
    expect(built[0]!.hostTurn).toBeUndefined()
    expect(built[0]!.compaction!.hostTurn).toBeUndefined()
    expect(JSON.stringify(built[0]!.response)).toContain('前情提要')
    // No request number of its own: its index sits between the requests around it.
    expect(built[0]!.logIndex).toBe(-0.5)
    expect(built[0]!.requestNumber).toBeUndefined()
    expect(built[1]).toMatchObject({ hostTurn: 2, status: 'failed', error: 'boom', compaction: { source: 'auto', applied: false } })
    expect(built[1]!.compaction!.betweenTurns).toBeUndefined()
    expect(built[1]!.executionId).toBeUndefined()
  })

  it('counts the host usage message only through its compaction request', () => {
    const rows: SessionLogRow[] = [
      { type: 'turn/start', seq: 1, time: 100, data: { turn: 1 } },
      { type: 'step/start', seq: 2, time: 101, data: { turn: 1, step: 1 } },
      { type: 'assistant/message', seq: 3, time: 102, surfaceOp: 'append', data: {
        turn: 1, step: 1, message: { id: 'usage-compact', role: 'assistant', content: [], source: { kind: 'model', provider: 'codex-local', model: 'gpt-6.3-astra' } },
        stream: [], usage: { inputTokens: 176218, outputTokens: 2951 },
      } },
      { type: 'step/end', seq: 4, time: 103, data: { turn: 1, step: 1 } },
      { type: 'local-agent/compaction', seq: 5, time: 104, data: {
        source: 'auto', outcome: 'completed', provider: 'codex-local', model: 'gpt-6.3-astra', summary: '压缩摘要',
        usage: { inputTokens: 176218, outputTokens: 2951 }, startedAt: 20, endedAt: 80_983, boundarySeq: 4, mirror: { turn: 1, step: 1 },
      } },
      { type: 'turn/end', seq: 6, time: 105, data: { turn: 1, reason: { kind: 'completed' } } },
    ]
    const built = foldLogRows(openCursor(), rows)
    expect(built.filter(request => request.purpose === 'compaction')).toHaveLength(1)
    expect(built.filter(request => request.purpose !== 'compaction' && request.usage !== undefined)).toHaveLength(0)
    expect(built.find(request => request.purpose === 'compaction')).toMatchObject({
      usage: { inputTokens: 176218, outputTokens: 2951 }, startedAt: 20, settledAt: 80_983,
      compaction: { source: 'auto', hostTurn: 1 }, responseSummary: { kind: 'compaction' },
    })
  })

  it('carries what the source did not report, as written', () => {
    const rows: SessionLogRow[] = [
      ...turn(1, 100),
      { type: 'local-agent/compaction', seq: 200, time: 300, data: { source: 'manual', outcome: 'completed', provider: 'claude-code', startedAt: 210, endedAt: 290, boundarySeq: 199, unrecorded: ['usage', 'before-after', 'summary'] } },
    ]
    const [request] = foldLogRows(openCursor(), rows).filter(row => row.purpose === 'compaction')
    expect(request).toMatchObject({ status: 'ok', compaction: { source: 'manual', unrecorded: ['usage', 'before-after', 'summary'] } })
    expect(request!.usage).toBeUndefined()
    expect(request!.compaction!.beforeTokens).toBeUndefined()
  })

  it('its input is the member\'s folded context at that moment; a bodiless log rebuilds it by its own index', () => {
    const rows: SessionLogRow[] = [
      { type: 'turn/start', seq: 0, time: 0, data: { turn: 1 } },
      { type: 'user/message', seq: 1, time: 1, surfaceOp: 'append', data: { id: 'u1', role: 'user', content: [{ type: 'text', text: '写第四章' }], source: { kind: 'user' } } },
      { type: 'assistant/message', seq: 2, time: 2, surfaceOp: 'append', data: { turn: 1, message: { id: 'a2', role: 'assistant', content: [{ type: 'text', text: '写好了' }] }, usage: { inputTokens: 10, outputTokens: 2 } } },
      { type: 'turn/end', seq: 3, time: 3, data: { turn: 1, reason: { kind: 'completed' } } },
      { type: 'local-agent/compaction', seq: 4, time: 9, data: { source: 'manual', outcome: 'completed', provider: 'kimi-cli', summary: '摘要', startedAt: 5, endedAt: 9, boundarySeq: 3 } },
    ]
    const full = foldLogRows(openCursor(), rows)
    const compaction = full.find(request => request.purpose === 'compaction')!
    expect(compaction.logIndex).toBe(0.5)
    expect(JSON.stringify(compaction.segments)).toContain('写第四章')
    expect(JSON.stringify(compaction.segments)).toContain('写好了')
    const bodiless = openCursor()
    bodiless.materialize = () => false
    expect(foldLogRows(bodiless, rows).find(request => request.purpose === 'compaction')!.bodiless).toBe(true)
    const rebuild = openCursor()
    rebuild.materialize = (_host, index) => index === 0.5
    const rebuilt = foldLogRows(rebuild, rows).filter(request => request.bodiless !== true && request.logIndex === 0.5)
    expect(rebuilt).toHaveLength(1)
    expect(rebuilt[0]!.totalChars).toBeGreaterThan(0)
  })

  it('the context after it is the kept user messages plus the CLI\'s summary note; the replacement is reported for the change list', () => {
    const rows: SessionLogRow[] = [
      { type: 'turn/start', seq: 0, time: 0, data: { turn: 1 } },
      { type: 'user/message', seq: 1, time: 1, surfaceOp: 'append', data: { id: 'u1', role: 'user', content: [{ type: 'text', text: '写第四章' }], source: { kind: 'user' } } },
      { type: 'assistant/message', seq: 2, time: 2, surfaceOp: 'append', data: { turn: 1, message: { id: 'a2', role: 'assistant', content: [{ type: 'text', text: '写好了' }] }, usage: { inputTokens: 10, outputTokens: 2 } } },
      { type: 'turn/end', seq: 3, time: 3, data: { turn: 1, reason: { kind: 'completed' } } },
      { type: 'local-agent/compaction', seq: 4, time: 9, data: { source: 'manual', outcome: 'completed', provider: 'kimi-cli', summary: '摘要', contextSummary: '前言\n摘要', keptUserMessages: 1, startedAt: 5, endedAt: 9, boundarySeq: 3 } },
      { type: 'turn/start', seq: 5, time: 10, data: { turn: 2 } },
      { type: 'user/message', seq: 6, time: 11, surfaceOp: 'append', data: { id: 'u6', role: 'user', content: [{ type: 'text', text: '继续' }], source: { kind: 'user' } } },
      { type: 'assistant/message', seq: 7, time: 12, surfaceOp: 'append', data: { turn: 2, message: { id: 'a7', role: 'assistant', content: [{ type: 'text', text: '好' }] }, usage: { inputTokens: 5, outputTokens: 1 } } },
      { type: 'turn/end', seq: 8, time: 13, data: { turn: 2, reason: { kind: 'completed' } } },
    ]
    const facts: unknown[] = []
    const built = foldLogRows(openCursor(), rows, { replacement: fact => facts.push(fact) })
    const next = built.find(request => request.hostTurn === 2)!
    const text = JSON.stringify(next.segments)
    expect(text).toContain('写第四章')
    expect(text).toContain('前言')
    expect(text).not.toContain('写好了')
    expect(facts).toEqual([{ newId: 'cli-compaction:4', replacedIds: ['a2'], kind: 'compaction', sourceKind: 'local-agent', sourceOp: 'manual', eventSeq: 4, replacedSeqs: [2], compactionId: 'cli:4' }])
  })

  it('a failed compaction leaves the context as it was', () => {
    const rows: SessionLogRow[] = [
      { type: 'user/message', seq: 1, time: 1, surfaceOp: 'append', data: { id: 'u1', role: 'user', content: [{ type: 'text', text: 'hi' }], source: { kind: 'user' } } },
      { type: 'local-agent/compaction', seq: 2, time: 3, data: { source: 'manual', outcome: 'failed', provider: 'kimi-cli', error: 'x', startedAt: 2, endedAt: 3, boundarySeq: 1 } },
    ]
    const facts: unknown[] = []
    foldLogRows(openCursor(), rows, { replacement: fact => facts.push(fact) })
    expect(facts).toEqual([])
  })
})
